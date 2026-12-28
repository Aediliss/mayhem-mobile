package com.rocketgod.mayhem

import com.rocketgod.mayhem.core.fleet.nxdnSacch
import com.rocketgod.mayhem.core.fleet.nxdnScrambler
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Test

/** Twin of web/test/nxdn-scrambler.test.mjs. */
class NxdnScramblerTest {
    @Test fun `the scrambler is X9 + X4 + 1`() {
        val s = nxdnScrambler(182)
        for (n in 0 until 173) assertEquals("symbol $n", s[n + 4] xor s[n], s[n + 9])
    }

    /**
     * The first 38 symbols after the frame sync of one frame each of the Signal Identification Wiki's NXDN48 and NXDN96
     * recordings. Symbol levels: 1 = +1, 3 = +3, 2 = -1, 4 = -3. The LICH is 8 symbols, then the SACCH is 30.
     */
    @Test fun `frames recorded off the air pass their checks`() {
        val s = nxdnScrambler(182)
        for ((frame, lich, ran) in listOf(
            Triple("43334334424432212132332322433244422114", "10101110", 1),
            Triple("43333444112141212411112211242311124223", "10100000", 0),
        )) {
            val v = frame.mapIndexed { i, c -> (when (c) { '1' -> 1; '2' -> -1; '3' -> 3; else -> -3 }) * (if (s[i] != 0) -1 else 1) }
            assertEquals(lich, v.take(8).joinToString("") { if (it < 0) "1" else "0" })
            val sacch = nxdnSacch(v.drop(8).flatMap { listOf(if (it < 0) 1 else 0, if (it > 2 || it < -2) 1 else 0) }.toIntArray()).sacch
            assertNotNull("the SACCH fails its CRC", sacch)
            assertEquals(ran, sacch!!.slice(2..7).joinToString("").toInt(2))
        }
    }
}
