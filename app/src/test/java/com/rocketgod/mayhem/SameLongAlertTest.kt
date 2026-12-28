package com.rocketgod.mayhem

import com.rocketgod.mayhem.core.audio.SAME_BAUD
import com.rocketgod.mayhem.core.audio.SAME_EVENTS
import com.rocketgod.mayhem.core.audio.SameDecoder
import com.rocketgod.mayhem.core.audio.SameEvent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.PI
import kotlin.math.ceil
import kotlin.math.sin

/** Twin of web/test/same-long-alert.test.mjs. */
class SameLongAlertTest {
    private val rate = 24_000

    /** One copy of a header as sent: sixteen preamble bytes, then the text, LSB first, mark 2083.3 Hz and space 1562.5 Hz. */
    private fun copy(text: String): FloatArray {
        val bits = (List(16) { 0xab } + text.map { it.code }).flatMap { v -> List(8) { (v shr it) and 1 } }
        var ph = 0.0
        return FloatArray(ceil(bits.size * rate / SAME_BAUD).toInt()) { i ->
            ph += 2 * PI * (if (bits[(i * SAME_BAUD / rate).toInt().coerceAtMost(bits.size - 1)] != 0) 2083.33 else 1562.5) / rate
            sin(ph).toFloat()
        }
    }

    private fun oneAlert(n: Int) {
        val head = "ZCZC-WXR-TOR-" + List(n) { "0201%02d".format(2 * it + 1) }.joinToString("-") + "+0045-3580123-KICT/NWS-"
        val quiet = FloatArray(rate)
        // each copy with a different letter spoilt: only all three together give the text back
        val air = listOf(0.3, 0.5, 0.8).fold(quiet) { a, f -> val at = (f * head.length).toInt(); a + copy(head.replaceRange(at, at + 1, "#")) + quiet } + FloatArray(3 * rate)
        val out = ArrayList<SameEvent>()
        val d = SameDecoder { if (it.event == "header") out += it }
        for (i in air.indices step 1000) { val c = air.copyOfRange(i, minOf(i + 1000, air.size)); d.onFm(c, c.size, rate) }
        assertEquals(listOf(head to 3), out.map { it.raw to it.repeats })
    }

    @Test fun `an alert for 3 counties is told once, from its three copies`() = oneAlert(3)
    @Test fun `an alert for 31 counties is told once, from its three copies`() = oneAlert(31)
    @Test fun `the event codes added since 2017 have names`() { for (c in listOf("SQW", "SSW", "SSA", "BLU", "MEP")) assertTrue(c, c in SAME_EVENTS) }
}
