package com.best.client.web

import android.content.Context
import com.best.client.BuildConfig
import com.best.client.net.DeviceId
import com.best.client.net.Fetcher
import com.best.client.net.PreResolve
import org.json.JSONObject

/** Downloading subscriptions, for the app's page and for the background update. */
internal object SubFetch {

    fun fetch(ctx: Context, a: JSONObject): JSONObject {
        val url = a.getString("url")
        val ua = a.optString("userAgent").ifBlank { "Best/${BuildConfig.VERSION_NAME}" }
        val direct = a.optBoolean("direct", false)
        // Subscriptions only: the device id for panels that limit devices (Settings → Send a device ID).
        val extra = if (a.optBoolean("hwid", false)) DeviceId.headers(ctx, url, a.optString("deviceName").take(80)) else emptyMap()
        val res = Fetcher.get(url, ua, direct, extra)
        return JSONObject()
            .put("status", res.status)
            .put("device", res.device)
            .put("body", res.body)
            .put("userInfo", res.userInfo ?: JSONObject.NULL)
            .put("title", res.title ?: JSONObject.NULL)
            .put("updateHours", res.updateHours ?: JSONObject.NULL)
            .put("supportUrl", res.supportUrl?.take(600) ?: JSONObject.NULL)
            .put("webPageUrl", res.webPageUrl?.take(600) ?: JSONObject.NULL)
            .put("announce", res.announce?.take(2000) ?: JSONObject.NULL)
    }

    fun preResolve(a: JSONObject): Any? =
        PreResolve.resolve(a.optString("resolver"), a.optString("name").take(253), a.optBoolean("ipv4Only", false), tunnel = !a.optBoolean("direct", false))
}

private val CODE = Regex("^[A-Z][A-Z0-9_]{1,40}$")

/** Error codes only (the UI translates them); never stack traces or paths. */
internal fun codeOf(e: Exception): String {
    val m = e.message.orEmpty()
    return if (CODE.matches(m)) m else when (e) {
        is org.json.JSONException -> "BAD_ARGUMENTS"
        is java.net.SocketTimeoutException -> "TIMEOUT"
        is java.net.UnknownHostException -> "DNS_FAILED"
        is javax.net.ssl.SSLException -> "TLS_FAILED"
        is java.io.IOException -> "NETWORK"
        else -> "FAILED"
    }
}
