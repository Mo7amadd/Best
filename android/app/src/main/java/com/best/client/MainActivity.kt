package com.best.client

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.net.VpnService
import android.provider.Settings
import android.os.Build
import android.os.Bundle
import android.view.Gravity
import android.webkit.WebView
import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat
import androidx.core.content.IntentCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.webkit.WebViewFeature
import com.best.client.scan.ScanActivity
import com.best.client.web.BestWebView
import com.best.client.web.NativeBridge
import com.best.client.web.SubsJob
import com.best.client.web.WebAssets
import kotlin.math.max
import kotlin.math.roundToInt

class MainActivity : ComponentActivity() {

    private var web: WebView? = null
    private var bridge: NativeBridge? = null
    private var vpnCallback: ((Boolean) -> Unit)? = null

    private val vpnPermission = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        val cb = vpnCallback
        vpnCallback = null
        cb?.invoke(result.resultCode == RESULT_OK)
    }

    private val notificationPermission = registerForActivityResult(ActivityResultContracts.RequestPermission()) { }

    // One picker at a time; a new request answers a pending one with "nothing".
    private var scanCallback: ((ScanActivity.Contract.Result) -> Unit)? = null
    private var uriCallback: ((Uri?) -> Unit)? = null

    private val scanner = registerForActivityResult(ScanActivity.Contract()) { res ->
        val cb = scanCallback
        scanCallback = null
        cb?.invoke(res)
    }

    /** Android's photo picker: Best sees only the one picture chosen, and needs no storage permission. */
    private val photoPicker = registerForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri -> takeUri(uri) }

    private val filePicker = registerForActivityResult(ActivityResultContracts.OpenDocument()) { uri -> takeUri(uri) }

    /** Android's "save as" screen: the user picks where a file (a backup) goes. */
    private val fileSaver = registerForActivityResult(ActivityResultContracts.CreateDocument("application/octet-stream")) { uri -> takeUri(uri) }

    private fun takeUri(uri: Uri?) {
        val cb = uriCallback
        uriCallback = null
        cb?.invoke(uri)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        setBars(light = false)
        super.onCreate(savedInstanceState)
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            setContentView(TextView(this).apply {
                setText(R.string.webview_too_old)
                setTextColor(Color.WHITE)
                setPadding(64, 64, 64, 64)
                gravity = Gravity.CENTER
                textSize = 17f
            })
            return
        }
        // From here on this page keeps the subscriptions; an update that runs without a window stops first.
        SubsJob.pageOpened(this)
        val b = NativeBridge(this)
        bridge = b
        SubsJob.page = b
        val w = createWebView(b)
        web = w
        setContentView(w)

        ViewCompat.setOnApplyWindowInsetsListener(w) { _, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
            val ime = insets.getInsets(WindowInsetsCompat.Type.ime())
            val d = resources.displayMetrics.density
            b.setInsets((bars.top / d).roundToInt(), (max(bars.bottom, ime.bottom) / d).roundToInt(), (bars.left / d).roundToInt(), (bars.right / d).roundToInt())
            WindowInsetsCompat.CONSUMED
        }

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() = b.emit("back", null)
        })

        handleShare(intent)
        w.loadUrl(WebAssets.START_URL)
    }

    private fun createWebView(b: NativeBridge): WebView {
        // The page crashed: start over cleanly instead of letting the app die.
        val w = BestWebView.create(this, b) { recreate() }
        w.setBackgroundColor(ContextCompat.getColor(this, R.color.bg))
        w.isVerticalScrollBarEnabled = false
        w.isHorizontalScrollBarEnabled = false
        w.overScrollMode = WebView.OVER_SCROLL_NEVER
        return w
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handleShare(intent)
    }

    private fun handleShare(intent: Intent?) {
        when {
            intent?.action == ACTION_SCAN -> bridge?.onLink("scan:")
            // best://install-sub?url=… (and the same links made for v2rayNG): the page asks first.
            intent?.action == Intent.ACTION_VIEW && intent.data?.scheme in LINK_SCHEMES -> bridge?.onLink(intent.dataString ?: return)
            // A config file opened with Best (a file manager, a chat); the page asks before adding here too.
            intent?.action == Intent.ACTION_VIEW && intent.data?.scheme == "content" -> bridge?.onFile(intent.data ?: return)
            intent?.action == Intent.ACTION_SEND && intent.type in FILE_TYPES ->
                bridge?.onFile(try { IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri::class.java) } catch (_: Exception) { null }?.takeIf { it.scheme == "content" } ?: return)
            // Any app can send this; a broken extra must not bring Best down (the page asks before adding).
            intent?.action == Intent.ACTION_SEND && intent.type == "text/plain" ->
                bridge?.onShared((try { intent.getStringExtra(Intent.EXTRA_TEXT) } catch (_: Exception) { null })?.take(200_000) ?: return)
            else -> return
        }
        setIntent(Intent(this, MainActivity::class.java))
    }

    /** Transparent system bars over the page, with icons that suit the UI theme. */
    fun setBars(light: Boolean) {
        val style = if (light) SystemBarStyle.light(Color.TRANSPARENT, Color.TRANSPARENT) else SystemBarStyle.dark(Color.TRANSPARENT)
        enableEdgeToEdge(style, style)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) window.isNavigationBarContrastEnforced = false
    }

    /** Asks Android for the VPN permission when needed (only the first time, or after another VPN took it). */
    fun requestVpn(cb: (Boolean) -> Unit) {
        val ask = try { VpnService.prepare(this) } catch (_: Exception) { null }
        if (ask == null) return cb(true)
        vpnCallback = cb
        vpnPermission.launch(ask)
    }

    fun scanQr(texts: ScanActivity.Contract.Texts, cb: (ScanActivity.Contract.Result) -> Unit) {
        scanCallback?.invoke(ScanActivity.Contract.Result(null, null))
        scanCallback = cb
        scanner.launch(texts)
    }

    fun pickPhoto(cb: (Uri?) -> Unit) {
        uriCallback?.invoke(null)
        uriCallback = cb
        photoPicker.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly))
    }

    fun pickFile(cb: (Uri?) -> Unit) {
        uriCallback?.invoke(null)
        uriCallback = cb
        filePicker.launch(arrayOf("text/*", "application/json", "application/yaml", "application/x-yaml", "application/octet-stream", *FILE_TYPES.toTypedArray()))
    }

    fun saveFile(name: String, cb: (Uri?) -> Unit) {
        uriCallback?.invoke(null)
        uriCallback = cb
        fileSaver.launch(name)
    }

    /** Android's list of VPN apps, where "Always-on VPN" and "Block connections without VPN" are. */
    fun openVpnSettings() {
        try { startActivity(Intent(Settings.ACTION_VPN_SETTINGS)) } catch (_: Exception) { startActivity(Intent(Settings.ACTION_SETTINGS)) }
    }

    /** Android's page where the user lets Best install its own updates. */
    fun openInstallSettings() {
        if (Build.VERSION.SDK_INT < 26) return
        try {
            startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:$packageName")))
        } catch (_: Exception) {
            startActivity(Intent(Settings.ACTION_SETTINGS))
        }
    }

    /** Android 13+: the connection notification needs this permission; Best works without it too. */
    fun requestNotifications() {
        if (Build.VERSION.SDK_INT < 33) return
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) return
        notificationPermission.launch(Manifest.permission.POST_NOTIFICATIONS)
    }

    companion object {
        const val ACTION_SCAN = "com.best.client.SCAN"
        private val LINK_SCHEMES = setOf("best", "v2rayng")
        private val FILE_TYPES = setOf("application/x-openvpn-profile", "application/ovpn")
    }

    override fun onDestroy() {
        SubsJob.pageClosed(bridge)
        bridge?.dispose()
        bridge = null
        web?.let {
            it.stopLoading()
            it.destroy()
        }
        web = null
        super.onDestroy()
    }
}
