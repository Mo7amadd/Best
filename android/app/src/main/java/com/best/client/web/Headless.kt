package com.best.client.web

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
import com.best.client.net.Measure
import com.best.client.vpn.GeoFiles
import com.best.client.vpn.Logs
import com.best.client.vpn.Switcher
import com.best.client.vpn.VpnState
import java.util.Locale
import java.util.concurrent.Executors
import org.json.JSONObject

/**
 * Best's page without a window (background.html), for work while Best is closed: it updates the
 * subscriptions (SubsJob), or with a [task] finds a server that works (Switcher). It may only ask
 * for what these need. Main thread only; [done] is called when it has finished or crashed.
 */
class Headless(private val ctx: Context, private val task: JSONObject?, threads: Int, private val done: () -> Unit) : WebViewCompat.WebMessageListener {

    private val main = Handler(Looper.getMainLooper())
    private val io = Executors.newFixedThreadPool(threads) { r -> Thread(r, "best-page") }
    private val store = Store(ctx)
    private var closed = false
    private val web: WebView

    init {
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) throw IllegalStateException("FAILED")
        web = BestWebView.create(ctx, this) { finished() }
        web.loadUrl("${WebAssets.ORIGIN}/app/background.html")
    }

    private fun finished() { if (!closed) done() }

    override fun onPostMessage(view: WebView, message: WebMessageCompat, sourceOrigin: Uri, isMainFrame: Boolean, replyProxy: JavaScriptReplyProxy) {
        if (!isMainFrame || sourceOrigin.toString() != WebAssets.ORIGIN || closed) return
        val req = try { JSONObject(message.data ?: return) } catch (_: Exception) { return }
        val id = req.optInt("id", -1)
        val a = req.optJSONObject("a") ?: JSONObject()
        when (val name = req.optString("m")) {
            "subs.autoDone" -> finished()
            "vpn.looked" -> if (task != null) Switcher.looked(a) // closes this page
            else -> io.execute {
                val answer = JSONObject().put("id", id)
                try {
                    answer.put("ok", true).put("r", run(name, a) ?: JSONObject.NULL)
                } catch (e: Exception) {
                    answer.put("ok", false).put("e", codeOf(e))
                }
                main.post { if (!closed) replyProxy.postMessage(answer.toString()) }
            }
        }
    }

    private fun run(name: String, a: JSONObject): Any? = when (name) {
        "task" -> task
        "store.read" -> store.read(a.getString("name"))
        "logs.add" -> { Logs.add(ctx, a.optString("level", "info"), "Best", a.optString("text").take(400)); true }
        else -> if (task == null) when (name) {
            "net.fetch" -> SubFetch.fetch(ctx, a)
            "net.preresolve" -> SubFetch.preResolve(a)
            "vpn.connected" -> VpnState.current.phase == VpnState.Phase.CONNECTED
            "subs.save" -> SubsJob.save(store, a)
            else -> throw IllegalArgumentException("UNKNOWN_METHOD")
        } else when (name) {
            "app.info" -> JSONObject().put("sdk", android.os.Build.VERSION.SDK_INT).put("locale", Locale.getDefault().toLanguageTag())
            "geo.info" -> JSONObject().put("ext", GeoFiles.extInfo(ctx))
            "net.resolve" -> Measure.resolve(a)
            "net.tcping" -> Measure.tcping(a)
            "core.delay" -> Measure.delay(ctx, a)
            else -> throw IllegalArgumentException("UNKNOWN_METHOD")
        }
    }

    fun close() {
        if (closed) return
        closed = true
        io.shutdownNow()
        web.stopLoading()
        // Never from inside its own callback.
        main.post { web.destroy() }
    }
}
