package com.rocketgod.mayhem

import com.rocketgod.mayhem.core.PacketLog
import com.rocketgod.mayhem.core.apps.BtleDecoder
import org.junit.Assert.assertEquals
import org.junit.Test
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.log10
import kotlin.math.roundToInt
import kotlin.math.sin

/** Twin of web/test/ble-level.test.mjs. */
class BleLevelTest {
    private val rate = 4_000_000; private val sps = 4; private val ch = 37
    private fun lsb(bytes: List<Int>) = bytes.flatMap { v -> List(8) { (v shr it) and 1 } }

    /** An advertisement as sent: preamble, access address, whitened PDU and CRC. */
    private fun bits(pdu: List<Int>): List<Int> {
        var crc = 0x555555; val p = lsb(pdu)
        for (b in p) { val fb = ((crc shr 23) and 1) xor b; crc = (crc shl 1) and 0xffffff; if (fb != 0) crc = crc xor 0x00065b }
        var l = 0x40 or ch
        return lsb(listOf(0xaa, 0xd6, 0xbe, 0x89, 0x8e)) + (p + List(24) { (crc shr (23 - it)) and 1 }).map { b -> val o = l and 1; l = (l ushr 1) or (o shl 6); if (o != 0) l = l xor 0x04; b xor o }
    }

    /** FSK, 250 kHz each way, [amp] counts either side of the radio's middle value. */
    private fun packet(pdu: List<Int>, amp: Double): ByteArray {
        val b = bits(pdu); val iq = ByteArray(2 * sps * b.size); var ph = 0.0
        for (i in 0 until sps * b.size) {
            ph += 2 * PI * (if (b[i / sps] != 0) 1 else -1) * 250_000 / rate
            iq[2 * i] = (127.4 + amp * cos(ph)).roundToInt().toByte(); iq[2 * i + 1] = (127.4 + amp * sin(ph)).roundToInt().toByte()
        }
        return iq
    }

    @Test fun `a packet gives its own strength, not that of a louder one in the same buffer`() {
        val db = ArrayList<Double>()
        val d = BtleDecoder(PacketLog()); d.channel = ch; d.onAdv = { _, level, _ -> db += level }; d.reset(rate)
        val pdu = listOf(0x42, 13, 0x56, 0x34, 0x12, 0xee, 0xff, 0xc0, 2, 0x01, 0x06, 3, 0x09, 0x4d, 0x4d); val gap = ByteArray(4000) { 127 }
        val iq = gap + packet(pdu, 110.0) + gap + packet(pdu, 11.0) + gap
        d.onIq(iq, iq.size, rate)
        assertEquals(2, db.size)
        assertEquals("the loud one", 20 * log10(110 / 128.0), db[0], 1.0)
        assertEquals("the difference", 20.0, db[0] - db[1], 1.5)
    }
}
