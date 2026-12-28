package com.best.client.vpn

import android.annotation.SuppressLint
import android.content.Context
import android.net.ConnectivityManager
import android.os.Handler
import android.os.SystemClock
import com.best.client.web.Headless
import com.best.client.web.SubsJob
import org.json.JSONArray
import org.json.JSONObject

/**
 * The server in use has stopped answering: another one of the same subscription takes its place.
 * This class decides when to look and does the move; which server works is found by the same code
 * as the tests of the list (js/switch.js), in Best's page or, while it is closed, in one without a
 * window. Nothing answers (usually the phone has no internet): Best stays where it is and looks
 * again later, less and less often. Main thread only.
 */
class Switcher(
    private val ctx: Context,
    private val main: Handler,
    private val current: () -> Session?,
    /** Asks the server in use once more. */
    private val recheck: () -> Unit,
    private val go: (Session) -> Unit,
) {
    private class Run(val id: Int) {
        var round = 0
        var waiting = false
    }

    private var run: Run? = null
    private var headless: Headless? = null
    private val left = HashMap<String, Long>()
    private var remadeAt = 0L
    private val next = Runnable { attempt() }
    private val tooLong = Runnable { answer(run?.id ?: -1, JSONObject()) }

    init { active = this }

    fun look() {
        if (run != null) return
        run = Run(++runs)
        Logs.add(ctx, "warning", "Best", "The server has stopped answering; looking for one that works")
        attempt()
    }

    /** The server answers again, or the user disconnected or chose a server. */
    fun cancel() {
        run = null
        main.removeCallbacks(next)
        endLook()
    }

    /** This one could not even be started. */
    fun avoid(id: String) { left[id] = SystemClock.elapsedRealtime() }

    fun close() {
        cancel()
        if (active === this) active = null
    }

    private fun endLook() {
        main.removeCallbacks(tooLong)
        headless?.close()
        headless = null
    }

    private fun attempt() {
        val r = run ?: return
        val s = current() ?: return cancel()
        main.removeCallbacks(next)
        endLook()
        if (!online(ctx)) return later(r)
        val now = SystemClock.elapsedRealtime()
        left.values.removeAll { now - it > LEFT_MS }
        val task = JSONObject().put("run", r.id).put("from", s.id).put("round", r.round).put("left", JSONArray(left.keys))
        r.waiting = true
        main.postDelayed(tooLong, LOOK_MS)
        val page = SubsJob.page
        if (page != null) page.emit("vpn.look", task)
        else try { headless = Headless(ctx.applicationContext, task, THREADS) { answer(r.id, JSONObject()) } } catch (_: Exception) { answer(r.id, JSONObject()) }
    }

    private fun later(r: Run) {
        r.waiting = false
        main.postDelayed(next, AGAIN_MS[minOf(r.round, AGAIN_MS.size - 1)])
    }

    /** What the page found: "alive" (the server in use works after all), "moved" with the new `session`, or nothing. */
    private fun answer(id: Int, a: JSONObject): Boolean {
        val r = run
        if (r == null || r.id != id || !r.waiting) return false // too late: the user or the server has decided meanwhile
        val s = current()
        endLook()
        if (s == null) { cancel(); return false }
        when (a.optString("result")) {
            "moved" -> {
                val to = try { Session.fromJson(a.getJSONObject("session")) } catch (_: Exception) { null }
                if (to != null) {
                    left[s.id] = SystemClock.elapsedRealtime()
                    cancel()
                    Logs.add(ctx, "info", "Best", "Moved to another server: ${to.name}")
                    if (SubsJob.page == null) SubsJob.choose(ctx, to.id)
                    go(to)
                    return true
                }
            }
            // Only the connection is stuck: made again when that did not pass by itself.
            "alive" -> if (r.round > 0 && (remadeAt == 0L || SystemClock.elapsedRealtime() - remadeAt > LEFT_MS)) {
                remadeAt = SystemClock.elapsedRealtime()
                go(s.copy(note = ""))
            } else recheck()
            else -> if (r.round == 0) Logs.add(ctx, "warning", "Best", "No other server answers either; trying again later")
        }
        later(r)
        r.round++
        return false
    }

    /** Best's window opens or closes: a page that was looking is gone, another one looks again. */
    private fun pageChanged() {
        val r = run ?: return
        if (!r.waiting) return
        endLook()
        r.waiting = false
        main.postDelayed(next, PAGE_MS)
    }

    companion object {
        private val AGAIN_MS = longArrayOf(20_000, 60_000, 180_000, 300_000)
        private const val LEFT_MS = 300_000L // a server just left is not tried again for so long, unless there is no other
        private const val LOOK_MS = 90_000L
        private const val PAGE_MS = 5000L
        private const val THREADS = 24
        @SuppressLint("StaticFieldLeak") // let go in close(), with its service
        private var active: Switcher? = null
        private var runs = 0

        fun looked(a: JSONObject): Boolean = active?.answer(a.optInt("run", -1), a) ?: false

        fun pageChanged() { active?.pageChanged() }

        /** Best itself is outside the VPN, so this is the phone's own network. */
        fun online(ctx: Context): Boolean = try {
            ctx.getSystemService(ConnectivityManager::class.java).activeNetwork != null
        } catch (_: Exception) { true }
    }
}
