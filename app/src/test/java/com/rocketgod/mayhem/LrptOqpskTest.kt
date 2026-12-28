package com.rocketgod.mayhem

import com.rocketgod.mayhem.core.ham.HamDemod
import com.rocketgod.mayhem.core.ham.IqTap
import com.rocketgod.mayhem.core.ham.LrptDecoder
import com.rocketgod.mayhem.core.ham.SYNCWORD
import com.rocketgod.mayhem.core.ham.descramble
import com.rocketgod.mayhem.core.ham.rsFix
import com.rocketgod.mayhem.core.sat.SATS
import com.rocketgod.mayhem.core.sat.SatKind
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import java.util.Random
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.pow
import kotlin.math.sin
import kotlin.math.sqrt

/** Meteor LRPT as Meteor-M N2-3 / N2-4 send it (OQPSK, NRZ-M). Twin of web/test/lrpt.test.mjs. */
class LrptOqpskTest {
    // ---- the sending side: RS(255,223) x4, randomizer, NRZ-M, K=7 code, OQPSK (RRC 0.5) at 240 ksps
    private val exp = IntArray(510); private val log = IntArray(256)
    init { var x = 1; for (i in 0 until 255) { exp[i] = x; exp[i + 255] = x; log[x] = i; x = x shl 1; if (x and 256 != 0) x = x xor 0x187 } }
    private fun mul(a: Int, b: Int) = if (a == 0 || b == 0) 0 else exp[log[a] + log[b]]
    /** Generator polynomial with roots alpha^(11 * (112 + i)), highest power first. */
    private val gen: IntArray = (0 until 32).fold(intArrayOf(1)) { g, i ->
        val r = exp[(11 * (112 + i)) % 255]; IntArray(g.size + 1) { k -> (if (k < g.size) g[k] else 0) xor (if (k > 0) mul(g[k - 1], r) else 0) }
    }

    /** The 892 data bytes of a frame, as the whole CADU sent (randomized, with its sync word). */
    private fun cadu(data: ByteArray): ByteArray {
        val c = ByteArray(1024)
        for (k in 0 until 4) c[k] = (SYNCWORD ushr (24 - 8 * k)).toByte()
        data.copyInto(c, 4)
        for (i in 0 until 4) {
            val r = IntArray(33)
            for (j in 0 until 223) { val f = (data[4 * j + i].toInt() and 0xff) xor r[0]; for (k in 0 until 32) r[k] = r[k + 1] xor mul(f, gen[k + 1]) }
            for (j in 0 until 32) c[4 + 4 * (223 + j) + i] = r[j].toByte()
        }
        descramble(c)   // its own inverse
        return c
    }

    private fun rrc(t: Double): Double {
        val a = 0.5
        return if (abs(t) < 1e-6) 1 - a + 4 * a / PI
        else if (abs(abs(4 * a * t) - 1) < 1e-6) a / sqrt(2.0) * ((1 + 2 / PI) * sin(PI / (4 * a)) + (1 - 2 / PI) * cos(PI / (4 * a)))
        else (sin(PI * t * (1 - a)) + 4 * a * t * cos(PI * t * (1 + a))) / (PI * t * (1 - 16 * a * a * t * t))
    }

    /** CADUs to complex baseband at 240 ksps, about 0.5 in amplitude. [ramp] is a drift in Hz a second. */
    private fun air(frames: List<ByteArray>, hz: Double = 0.0, ramp: Double = 0.0, phase: Double = 0.0, swap: Boolean = false): FloatArray {
        var last = 0; var reg = 0
        val sent = IntArray(frames.size * 8192) { b ->
            last = last xor ((frames[b / 8192][b % 8192 / 8].toInt() shr (7 - b % 8)) and 1); reg = (reg shr 1) or (last shl 6)
            ((Integer.bitCount(reg and 0x79) and 1) shl 1) or (Integer.bitCount(reg and 0x5b) and 1)
        }
        // ten samples hold three symbols, so with the stagger the pulse only ever falls on sixtieths of a symbol
        val pulse = DoubleArray(14 * 60 + 1) { rrc(it / 60.0 - 7) }
        val n = sent.size * 10 / 3; val out = FloatArray(2 * n)
        for (k in 0 until n) {
            var x = 0.0; var y = 0.0; val c0 = k * 3 / 10
            for (j in maxOf(0, c0 - 5)..minOf(sent.size - 1, c0 + 6)) {
                val at = k * 18 - j * 60 + 7 * 60
                x += (if (sent[j] and 2 != 0) 1 else -1) * pulse[at]; y += (if (sent[j] and 1 != 0) 1 else -1) * pulse[at - 30]
            }
            if (swap) { val z = x; x = y; y = z }
            val s = k / 240_000.0; val p = phase + 2 * PI * (hz * s + ramp * s * s / 2)
            out[2 * k] = (0.5 * (x * cos(p) - y * sin(p))).toFloat(); out[2 * k + 1] = (0.5 * (x * sin(p) + y * cos(p))).toFloat()
        }
        return out
    }

    /** Noise for an Eb/N0, per bit of data (72 000 a second less the parity). */
    private fun noisy(iq: FloatArray, ebDb: Double, seed: Long): FloatArray {
        val r = Random(seed); val p = iq.sumOf { (it * it).toDouble() } / (iq.size / 2)
        val s = sqrt(p / (72_000.0 * 223 / 255) / 10.0.pow(ebDb / 10) * 240_000 / 2)
        return FloatArray(iq.size) { (iq[it] + s * r.nextGaussian()).toFloat() }
    }

    private val frames = Random(5).let { r -> List(14) { ByteArray(892).also(r::nextBytes) } }
    private val sent = frames.map(::cadu)

    private fun LrptDecoder.feed(iq: FloatArray) { for (i in iq.indices step 19_998) { val b = iq.copyOfRange(i, minOf(i + 19_998, iq.size)); onIq240(b, b.size / 2) } }
    /** Which of the frames come out (-1 = one that was never sent). */
    private fun heard(iq: FloatArray): List<Int> {
        val got = ArrayList<Int>(); val d = LrptDecoder()
        d.onFrame = { c -> val x = c.copyOfRange(4, 896); got += frames.indexOfFirst { it.contentEquals(x) } }
        d.feed(iq)
        return got
    }
    private fun check(what: String, got: List<Int>) = assertTrue("$what: $got", got.size >= 10 && -1 !in got && got.zipWithNext().all { (a, b) -> b == a + 1 })

    @Test fun `made-up signals, off frequency, drifting, turned, mirrored, weak`() {
        for (eb in listOf(20.0, 4.0)) {
            check("plain, $eb dB", heard(noisy(air(sent), eb, 7)))
            check("drifting, $eb dB", heard(noisy(air(sent, hz = 3300.0, ramp = -45.0, phase = 1.0), eb, 7)))
            check("far off, $eb dB", heard(noisy(air(sent, hz = -9000.0, phase = 2.0), eb, 7)))
            check("mirrored, $eb dB", heard(noisy(air(sent, hz = 700.0, phase = 3.0, swap = true), eb, 7)))
        }
    }

    @Test fun `noise and a bare carrier give nothing`() {
        val r = Random(9); val d = LrptDecoder()
        d.onFrame = { fail("a frame out of noise") }; d.onStrip = { _, _, _, _ -> fail("a strip out of noise") }; d.onLog = { fail(it) }
        d.feed(FloatArray(2 * 240_000 * 4) { (0.3 * r.nextGaussian()).toFloat() })
        d.reset(); d.feed(FloatArray(480_000) { val p = 2 * PI * 0.01 * (it / 2); ((if (it % 2 == 0) cos(p) else sin(p)) + 0.05 * r.nextGaussian()).toFloat() })
        assertTrue(!d.stats().lock)
    }

    @Test fun `Reed-Solomon mends a spoilt byte wherever it is, and says so when there are too many`() {
        val c = sent[0].clone(); descramble(c)
        for (at in 0 until 255) { val d = c.clone(); d[4 + 4 * at] = (d[4 + 4 * at].toInt() xor 0x5a).toByte(); assertEquals(1, rsFix(d)); assertArrayEquals("byte $at", c, d) }   // one place used to stay wrong
        val y = c.clone(); for (k in 0 until 17) y[4 + 60 * k] = (y[4 + 60 * k].toInt() xor (k + 1)).toByte()
        assertEquals(-1, rsFix(y))
    }

    @Test fun `at every span the picture tap runs at 240 kHz`() {
        for (rate in listOf(1_920_000, 3_840_000, 7_680_000, 15_360_000, 19_200_000)) {
            var n = 0; val ham = HamDemod(); ham.reset(rate); ham.set(HamDemod.Params(offsetHz = -250_000.0, mode = HamDemod.Mode.NFM, lo = 0.0, hi = 20_000.0))
            ham.iqTaps = listOf(object : IqTap { override fun onIq240(buf: FloatArray, count: Int) { n += count } })
            val iq = ByteArray(rate / 50) { 127 }; repeat(10) { ham.onIq(iq, iq.size, rate) }   // 0.1 s
            assertTrue("$rate: $n", abs(n - 24_000) < 30)
        }
    }

    @Test fun `both Meteors are on 137,9 MHz, and M2-4 keeps its other channel`() {
        fun down(name: String) = SATS.first { it.name == name }.services.filter { it.kind == SatKind.LRPT }.map { it.down }
        assertEquals(listOf(137_900_000L), down("METEOR M2-3")); assertEquals(listOf(137_900_000L, 137_100_000L), down("METEOR M2-4"))
    }
}
