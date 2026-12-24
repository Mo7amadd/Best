package com.best.client.web

import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.Context
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.webkit.WebView
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebMessageCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import com.best.client.data.Store
import com.best.client.vpn.Logs
import com.best.client.vpn.VpnState
import java.util.concurrent.Executors
import org.json.JSONArray
import org.json.JSONObject

/**
 * Updates the subscriptions while Best is closed, at the interval chosen in Settings (off: this
 * job does not exist). Android's own scheduler wakes it, so nothing of Best keeps running for it.
 * With Best's page open, the page does the work; otherwise the same code runs in a page without
 * a window (background.html) for a few seconds.
 */
class SubsJob : JobService() {

    private var headless: Headless? = null

    override fun onStartJob(params: JobParameters): Boolean {
        if (!due(this)) return false
        finish = {
            finish = null
            headless?.close()
            headless = null
            main.removeCallbacks(tooLong)
            jobFinished(params, false) // not done now: the next round looks again
        }
        main.postDelayed(tooLong, MAX_MS)
        val open = page
        if (open != null) {
            open.emit("subs.auto", null)
        } else if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            try { headless = Headless(applicationContext) } catch (_: Exception) { finish?.invoke(); return false }
        } else {
            finish?.invoke()
        }
        return true
    }

    override fun onStopJob(params: JobParameters): Boolean {
        finish?.invoke()
        return false
    }

    private val tooLong = Runnable { finish?.invoke() }

    /** The page without a window and what it may ask for: the lists, a download, the log. Nothing else. */
    private class Headless(private val ctx: Context) : WebViewCompat.WebMessageListener {
        private val io = Executors.newFixedThreadPool(2) { r -> Thread(r, "best-subs") }
        private val store = Store(ctx)
        private var closed = false
        private val web: WebView = BestWebView.create(ctx, this) { finish?.invoke() }

        init { web.loadUrl("${WebAssets.ORIGIN}/app/background.html") }

        override fun onPostMessage(view: WebView, message: WebMessageCompat, sourceOrigin: Uri, isMainFrame: Boolean, replyProxy: JavaScriptReplyProxy) {
            if (!isMainFrame || sourceOrigin.toString() != WebAssets.ORIGIN || closed) return
            val req = try { JSONObject(message.data ?: return) } catch (_: Exception) { return }
            val id = req.optInt("id", -1)
            val a = req.optJSONObject("a") ?: JSONObject()
            val name = req.optString("m")
            if (name == "subs.autoDone") { finish?.invoke(); return }
            io.execute {
                val answer = JSONObject().put("id", id)
                try {
                    val r: Any? = when (name) {
                        "store.read" -> store.read(a.getString("name"))
                        "net.fetch" -> SubFetch.fetch(ctx, a)
                        "net.preresolve" -> SubFetch.preResolve(a)
                        "vpn.connected" -> VpnState.current.phase == VpnState.Phase.CONNECTED
                        "logs.add" -> { Logs.add(ctx, a.optString("level", "info"), "Best", a.optString("text").take(400)); true }
                        "subs.save" -> save(a)
                        else -> throw IllegalArgumentException("UNKNOWN_METHOD")
                    }
                    answer.put("ok", true).put("r", r ?: JSONObject.NULL)
                } catch (e: Exception) {
                    answer.put("ok", false).put("e", codeOf(e))
                }
                main.post { if (!closed) replyProxy.postMessage(answer.toString()) }
            }
        }

        /** All three lists together, and never once Best's own page has opened: it has read them already. */
        private fun save(a: JSONObject): Boolean = synchronized(lock) {
            if (pageActive) throw IllegalStateException("BUSY")
            for (n in listOf("servers", "ui", "subs")) store.write(n, a.getString(n))
            true
        }

        fun close() {
            if (closed) return
            closed = true
            io.shutdownNow()
            web.stopLoading()
            web.destroy()
        }
    }

    companion object {
        private const val JOB = 41
        private const val HOUR = 3600_000L
        private const val MAX_MS = 5 * 60_000L
        private val main = Handler(Looper.getMainLooper())
        private val lock = Any()

        /** Best's page while its window exists (main thread). */
        var page: NativeBridge? = null
        private var pageActive = false

        /** Ends the running job (main thread); null when none runs. */
        private var finish: (() -> Unit)? = null

        /** Before the window's page reads the lists. */
        fun pageOpened(ctx: Context) {
            finish?.invoke()
            synchronized(lock) { pageActive = true }
            val app = ctx.applicationContext
            Thread { sync(app) }.start() // after a force stop Android has forgotten the job
        }

        fun pageClosed(bridge: NativeBridge?) {
            if (bridge == null || page !== bridge) return // a newer window has taken over
            page = null
            finish?.invoke()
            synchronized(lock) { pageActive = false }
        }

        /** The window's page has updated what was due. */
        fun pageDone() {
            main.post { if (page != null) finish?.invoke() }
        }

        /** Hours between updates of each enabled subscription and when it was last updated; empty when switched off. */
        private fun plan(ctx: Context): List<Pair<Int, Long>> = try {
            val store = Store(ctx)
            val every = JSONObject(store.read("settings") ?: "{}").optInt("subAutoUpdateHours", 0)
            val subs = JSONArray(store.read("subs") ?: "[]")
            if (every <= 0) emptyList() else (0 until subs.length()).mapNotNull { subs.optJSONObject(it) }.filter { it.optBoolean("enabled", true) }
                .map { (it.optInt("autoUpdateHours", 0).takeIf { h -> h > 0 } ?: every) to it.optLong("updatedAt", 0) }
        } catch (_: Exception) { emptyList() }

        /** The page looks again, by the same rule; this only saves starting it for nothing. */
        private fun due(ctx: Context) = plan(ctx).any { (hours, last) -> System.currentTimeMillis() - last > hours * HOUR * 0.9 }

        /** Schedules the job, changes its interval or removes it, as the saved settings say. */
        fun sync(ctx: Context) {
            val scheduler = ctx.getSystemService(JobScheduler::class.java) ?: return
            val shortest = plan(ctx).minOfOrNull { it.first }
            val old = scheduler.allPendingJobs.firstOrNull { it.id == JOB }
            if (shortest == null) { if (old != null) scheduler.cancel(JOB); return }
            // Looked at more often than updated, so that a missed round does not cost a whole interval.
            val period = (shortest * HOUR / 3).coerceIn(HOUR, 8 * HOUR)
            if (old?.intervalMillis == period) return
            try {
                scheduler.schedule(
                    JobInfo.Builder(JOB, ComponentName(ctx, SubsJob::class.java))
                        .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                        .setPeriodic(period)
                        .setPersisted(true)
                        .build()
                )
            } catch (_: Exception) { } // without it Best still updates them while it is open
        }
    }
}
