package com.rocketgod.mayhem.core.ham

import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.roundToInt
import kotlin.math.sin
import kotlin.math.sqrt

/*
 * The demodulator for what Meteor-M N2-3 and N2-4 send as LRPT (72k mode): OQPSK at 72 000 symbols a second,
 * root-raised-cosine roll-off 0.5, the K=7 code over NRZ-M data. Twin of web/src/dsp/ham/lrpt-oqpsk.ts. The parameters are
 * SatDump's (pipeline meteor_m2-x_lrpt) and Mayhem v3.0.0's (lrpt_demod.cpp); the loops are written here.
 *
 * Q runs half a symbol behind I, so a plain QPSK receiver sees one rail right and the other in mid-change. Here the
 * matched filter's output is read twice a symbol: I counts at the first instant, Q at the second.
 *  - Coarse frequency: OQPSK squared has two lines, at twice the offset plus and minus the symbol rate.
 *  - Timing: Gardner on each rail at its own instants. Carrier: a decision-directed loop at both.
 *  - A 180° slip only turns every coded bit over, which NRZ-M does not notice. A 90° one makes the other rail lead, so
 *    G1 and G2 are paired one step apart: pairOf's four ways. (The two signs of G2 also cover a mirrored spectrum.)
 */

private const val IN_RATE = 240_000.0
private const val SYM_RATE = 72_000.0
private const val SPS = IN_RATE / SYM_RATE
private const val TAPS = 33
private const val MID = (TAPS - 1) / 2
private const val ACQ_N = 4096
private const val ACQ_BLOCKS = 12
private const val ACQ_MAX_HZ = 15_000

/** Root-raised-cosine taps, unity DC gain. */
private fun rrc(alpha: Double, sps: Double, n: Int): FloatArray {
    val h = DoubleArray(n) { i ->
        val t = (i - (n - 1) / 2.0) / sps; val a = 4 * alpha * t
        if (t == 0.0) 1 - alpha + 4 * alpha / PI
        else if (abs(abs(a) - 1) < 1e-6) alpha / sqrt(2.0) * ((1 + 2 / PI) * sin(PI / (4 * alpha)) + (1 - 2 / PI) * cos(PI / (4 * alpha)))
        else (sin(PI * t * (1 - alpha)) + a * cos(PI * t * (1 + alpha))) / (PI * t * (1 - a * a))
    }
    val sum = h.sum()
    return FloatArray(n) { (h[it] / sum).toFloat() }
}

internal class OqpskDemod {
    /** One symbol: I at its instant and Q half a symbol later, about ±1 each. */
    var onSymbol: (Double, Double) -> Unit = { _, _ -> }
    /** Set by the framer: the symbol clock goes narrow and the coarse search stops. */
    var locked = false
    private var period = SPS
    private var level = 0.5
    private val h = rrc(0.5, SPS, TAPS)
    private val dI = FloatArray(TAPS * 2); private val dQ = FloatArray(TAPS * 2); private var pos = 0
    private val fI = FloatArray(8); private val fQ = FloatArray(8)   // the last filtered samples
    private var agc = 1.0; private var theta = 0.0; private var omega = 0.0
    private var n = 0L; private var next = SPS / 2 + MID; private var lead = true
    private var i0 = 0.0; private var q0 = 0.0; private var i1 = 0.0; private var pI = 0.0; private var pQ = 0.0
    private val aRe = FloatArray(ACQ_N); private val aIm = FloatArray(ACQ_N); private var aN = 0
    private val aPow = DoubleArray(ACQ_N); private var aBlocks = 0

    fun reset() {
        dI.fill(0f); dQ.fill(0f); fI.fill(0f); fQ.fill(0f); pos = 0
        agc = 1.0; theta = 0.0; omega = 0.0; n = 0; next = SPS / 2 + MID; lead = true; period = SPS; level = 0.5
        i0 = 0.0; q0 = 0.0; i1 = 0.0; pI = 0.0; pQ = 0.0; locked = false; aN = 0; aBlocks = 0; aPow.fill(0.0)
    }

    val freqHz: Double get() = omega * IN_RATE / (2 * PI)

    fun push(buf: FloatArray, count: Int) {
        for (k in 0 until count) {
            val x = buf[2 * k] * agc; val y = buf[2 * k + 1] * agc
            agc += 0.002 * agc * max(-50.0, 1 - sqrt(x * x + y * y))
            if (!(agc < 1e6)) agc = 1e6
            if (!locked) acquire(x, y)
            // to DC, then the matched filter (each sample is kept twice, so the filter reads one straight run)
            val c = cos(theta); val s = sin(theta)
            theta += omega; if (theta > PI) theta -= 2 * PI else if (theta < -PI) theta += 2 * PI
            val i = (x * c + y * s).toFloat(); val q = (y * c - x * s).toFloat()
            dI[pos] = i; dI[pos + TAPS] = i; dQ[pos] = q; dQ[pos + TAPS] = q
            pos = if (pos + 1 == TAPS) 0 else pos + 1
            var a = 0f; var b = 0f
            for (t in 0 until TAPS) { a += h[t] * dI[pos + t]; b += h[t] * dQ[pos + t] }
            val at = (n and 7).toInt(); fI[at] = a; fQ[at] = b
            while (next <= n - 2) strobe()
            n++
        }
    }

    /** The filtered signal at [next] (cubic through the four samples around it), and the loops that hang on it. */
    private fun strobe() {
        val whole = floor(next); val u = next - whole; val at = whole.toLong().toInt()
        val g = 1 / max(1e-3, level)
        val w0 = -g * u * (u - 1) * (u - 2) / 6; val w1 = g * (u + 1) * (u - 1) * (u - 2) / 2; val w2 = -g * (u + 1) * u * (u - 2) / 2; val w3 = g * (u + 1) * u * (u - 1) / 6
        val a = (at - 1) and 7; val b = at and 7; val c = (at + 1) and 7; val d = (at + 2) and 7
        val i = w0 * fI[a] + w1 * fI[b] + w2 * fI[c] + w3 * fI[d]
        val q = w0 * fQ[a] + w1 * fQ[b] + w2 * fQ[c] + w3 * fQ[d]
        val te: Double; val pe: Double; val v: Double
        if (lead) { te = (i - pI) * i1; pI = i; i0 = i; q0 = q; pe = if (i >= 0) q else -q; v = i }
        else { te = (q - pQ) * q0; pQ = q; i1 = i; pe = if (q >= 0) -i else i; v = q }
        val p = pe.coerceIn(-1.0, 1.0); val t = te.coerceIn(-1.0, 1.0)
        theta += 0.02 * p; omega = (omega + 2.5e-5 * p).coerceIn(-0.5, 0.5)   // wide enough to follow the app's Doppler steps, up to 50 Hz a second
        period = (period - (if (locked) 1e-5 else 4e-5) * t).coerceIn(SPS * 0.998, SPS * 1.002)
        next += period / 2 - (if (locked) 0.01 else 0.025) * t
        level += 0.0005 * level * (v * v - 1)
        if (!(level > 1e-3)) level = 1e-3 else if (level > 10) level = 10.0
        if (!lead) onSymbol(i0, q)
        lead = !lead
    }

    private fun acquire(x: Double, y: Double) {
        aRe[aN] = (x * x - y * y).toFloat(); aIm[aN] = (2 * x * y).toFloat()
        if (++aN < ACQ_N) return
        aN = 0
        fftInPlace(aRe, aIm, false)
        // every block counts the same: the first one holds the level's jump at the start
        var all = 1e-9; for (k in 0 until ACQ_N) all += aRe[k] * aRe[k] + aIm[k] * aIm[k]
        for (k in 0 until ACQ_N) aPow[k] += (aRe[k] * aRe[k] + aIm[k] * aIm[k]) / all
        if (++aBlocks < ACQ_BLOCKS) return
        aBlocks = 0
        val d0 = floor(SYM_RATE * ACQ_N / IN_RATE).toInt(); val top = (2 * ACQ_MAX_HZ * ACQ_N / IN_RATE).roundToInt()
        fun at(k: Int) = aPow[(k + 2 * ACQ_N) % ACQ_N]
        var best = 0; var bestP = 0.0; var sum = 0.0
        for (k in -top..top) {
            // the lines fall between bins: the stronger neighbor of each
            val v = max(at(k + d0), at(k + d0 + 1)) + max(at(k - d0), at(k - d0 - 1))
            sum += v; if (v > bestP) { bestP = v; best = k }
        }
        aPow.fill(0.0)
        val hz = best * IN_RATE / ACQ_N / 2
        // near enough already: the carrier loop does the rest and a fresh guess would only knock it off
        if (bestP > 3 * sum / (2 * top + 1) && abs(hz - freqHz) > 120) omega = 2 * PI * hz / IN_RATE
    }
}

/** How (I, Q) symbols become (G1, G2) pairs, four ways: does the other rail lead (1), and is G2 upside down (2). */
internal fun pairOf(soft: ByteArray, sym: Long, way: Int, out: ByteArray, at: Int) {
    val n = soft.size; val k = ((sym * 2) % n).toInt()
    if ((way and 1) != 0) { out[at] = soft[(k + n - 1) % n]; out[at + 1] = soft[k] } else { out[at] = soft[k]; out[at + 1] = soft[k + 1] }
    if ((way and 2) != 0) out[at + 1] = (-out[at + 1]).toByte()
}

/** The sync word after NRZ-M and the code. Its first six symbols hang on the frame before, so they are not used. */
private const val SKIP = 6
private val SYNC: IntArray = run {
    var w = 0; var last = 0
    for (i in 31 downTo 0) { last = last xor ((SYNCWORD ushr i) and 1); w = (w shl 1) or last }
    val pairs = convEncode32(w)
    IntArray(64) { if ((pairs[it / 2] and (if (it % 2 == 0) 2 else 1)) != 0) 1 else -1 }
}

/** How well the sync word fits at a symbol: which [way] and a [score] of 0 to 1. Either polarity counts. */
internal class SyncFit {
    var way = 0; private set
    var score = 0.0; private set
    fun at(soft: ByteArray, sym: Long) {
        val n = soft.size; val from = ((sym * 2) % n).toInt()
        way = 0; score = 0.0
        for (lead in 0..1) {
            var c1 = 0; var c2 = 0; var mag = 0
            for (k in SKIP until 32) {
                val at = (from + 2 * k) % n
                val a = soft[if (lead == 1) (at + n - 1) % n else at].toInt(); val b = soft[if (lead == 1) at else at + 1].toInt()
                c1 += a * SYNC[2 * k]; c2 += b * SYNC[2 * k + 1]; mag += abs(a) + abs(b)
            }
            if (mag == 0) continue
            val plus = abs(c1 + c2).toDouble() / mag; val minus = abs(c1 - c2).toDouble() / mag
            if (plus > score) { score = plus; way = lead }
            if (minus > score) { score = minus; way = lead or 2 }
        }
    }
}

/** NRZ-M undone in place: a 1 is a change. */
internal fun nrzm(b: ByteArray) {
    var last = 0
    for (i in b.indices) { val v = b[i].toInt() and 0xff; b[i] = (v xor (v shr 1) xor (last shl 7)).toByte(); last = v and 1 }
}
