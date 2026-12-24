package com.best.client.net

/**
 * Speed of a download from its (time, bytes so far) points, without the start, while the connection
 * still speeds up. The same rules as the Windows app, so both show the same number.
 */
class SpeedMeter {

    private val at = ArrayList<Double>().apply { add(0.0) } // seconds
    private val got = ArrayList<Long>().apply { add(0L) }

    /** Another point; true once the number has settled: at least 2 s of data and less than 5% change within half a second. */
    fun add(ms: Long, bytes: Long): Boolean {
        val secs = ms / 1000.0
        if (secs - at.last() < 0.1) return false
        at.add(secs)
        got.add(bytes)
        if (secs < 2) return false
        val before = at.indexOfLast { it <= secs - 0.5 }
        if (before < 1) return false
        val now = speed(at.size - 1)
        return now > 0 && Math.abs(now - speed(before)) / now < 0.05
    }

    /** The end of the download; decimal MB/s. */
    fun end(ms: Long, bytes: Long): Double {
        at.add(maxOf(ms / 1000.0, 0.001))
        got.add(bytes)
        return speed(at.size - 1)
    }

    private fun speed(last: Int): Double {
        val from = minOf(1.0, at[last] * 0.3)
        val start = (0..last).last { at[it] <= from }
        return if (at[last] > at[start]) (got[last] - got[start]) / (at[last] - at[start]) / 1e6 else 0.0
    }
}
