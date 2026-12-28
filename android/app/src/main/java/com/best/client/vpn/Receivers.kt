package com.best.client.vpn

import android.app.Activity
import android.app.AlertDialog
import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.os.PowerManager
import android.os.SystemClock
import android.view.View
import android.widget.RemoteViews
import com.best.client.R
import com.best.client.data.Store
import java.util.Locale
import org.json.JSONObject

/** Options the page keeps in its "ui" store that the receivers below need. */
internal fun uiFlag(ctx: Context, key: String): Boolean = try {
    JSONObject(Store(ctx).read("ui") ?: "{}").optBoolean(key, false)
} catch (_: Exception) {
    false
}

/** "Connect after the phone starts": the last connection, only when the user turned it on. */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(ctx: Context, intent: Intent) {
        if (intent.action != Intent.ACTION_BOOT_COMPLETED) return
        if (!uiFlag(ctx, "bootConnect")) return
        val session = Session.load(ctx) ?: return
        val allowed = session.mode != "vpn" || try { android.net.VpnService.prepare(ctx) == null } catch (_: Exception) { false }
        if (!allowed) return
        try { BestVpnService.start(ctx, session) } catch (_: Exception) { }
    }
}

/**
 * Home-screen widget: one tap connects or disconnects. Three entries in the launcher's list (one
 * cell, one row, two rows); each can be resized and then takes the look that fits its new size.
 */
open class BestWidget : AppWidgetProvider() {
    override fun onUpdate(ctx: Context, manager: AppWidgetManager, ids: IntArray) = refresh(ctx)

    override fun onAppWidgetOptionsChanged(ctx: Context, manager: AppWidgetManager, id: Int, options: Bundle) = refresh(ctx)

    companion object {
        private const val SPEED_EVERY = 3
        private var ticks = 0

        /** The ones that show the speed. */
        private var live: Map<Int, Int> = emptyMap()

        fun refresh(ctx: Context) {
            val manager = AppWidgetManager.getInstance(ctx) ?: return
            val next = HashMap<Int, Int>()
            for ((cls, own) in listOf(BestWidgetSmall::class.java to R.layout.widget_small, BestWidget::class.java to R.layout.widget_best, BestWidgetLarge::class.java to R.layout.widget_large)) {
                for (id in manager.getAppWidgetIds(ComponentName(ctx, cls))) if (update(ctx, manager, id, own)) next[id] = own
            }
            live = next
        }

        /** Each second while connected (main thread); the speed is drawn less often, and only while the screen is on. */
        fun tick(ctx: Context) {
            if (live.isEmpty() || ++ticks % SPEED_EVERY != 0) return
            if (ctx.getSystemService(PowerManager::class.java)?.isInteractive == false) return
            val manager = AppWidgetManager.getInstance(ctx) ?: return
            for ((id, own) in live) update(ctx, manager, id, own)
        }

        /** True when this widget shows the speed. */
        private fun update(ctx: Context, manager: AppWidgetManager, id: Int, own: Int): Boolean {
            val o = manager.getAppWidgetOptions(id)
            val tall = fit(own, o.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH), o.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT))
            val wide = fit(own, o.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_WIDTH), o.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT))
            manager.updateAppWidget(id, if (tall == wide) draw(ctx, tall) else RemoteViews(draw(ctx, wide), draw(ctx, tall)))
            return tall == R.layout.widget_large || wide == R.layout.widget_large
        }

        /** The look for a size in dp; `own` is the widget's first look, used while its size is not known. */
        private fun fit(own: Int, w: Int, h: Int): Int = when {
            w <= 0 || h <= 0 -> own
            w < 130 -> R.layout.widget_small
            w >= 200 && h >= (if (own == R.layout.widget_large) 120 else 140) -> R.layout.widget_large
            else -> R.layout.widget_best
        }

        private fun draw(ctx: Context, layout: Int): RemoteViews {
            val s = VpnState.current
            val on = s.phase == VpnState.Phase.CONNECTED
            val busy = s.phase == VpnState.Phase.CONNECTING || s.phase == VpnState.Phase.STOPPING
            val state = ctx.getString(if (on) R.string.widget_on else if (busy) R.string.widget_busy else R.string.widget_off)
            val tap = PendingIntent.getBroadcast(
                ctx, 0, Intent(ctx, WidgetToggleReceiver::class.java),
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
            )
            val v = RemoteViews(ctx.packageName, layout)
            v.setImageViewResource(R.id.widget_power, if (on) R.drawable.widget_power_on else R.drawable.widget_power_off)
            v.setContentDescription(R.id.widget_power, "$state. ${ctx.getString(R.string.shortcut_toggle)}")
            if (layout == R.layout.widget_small) {
                // The button cannot say "please wait" in words.
                v.setInt(R.id.widget_power, "setImageAlpha", if (busy) 120 else 255)
                v.setOnClickPendingIntent(R.id.widget_root, tap)
                return v
            }
            v.setTextViewText(R.id.widget_state, state)
            v.setTextViewText(R.id.widget_name, (s.name.ifBlank { Session.load(ctx)?.name ?: "" }).take(40))
            if (layout == R.layout.widget_best) {
                v.setOnClickPendingIntent(R.id.widget_root, tap)
                return v
            }
            // The large one: the button connects, the rest opens Best.
            v.setOnClickPendingIntent(R.id.widget_power, tap)
            v.setOnClickPendingIntent(R.id.widget_root, PendingIntent.getActivity(
                ctx, 0, Intent(ctx, com.best.client.MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
            ))
            val t = if (on) VpnState.traffic else VpnState.Traffic(0, 0, 0, 0)
            v.setTextViewText(R.id.widget_down, "↓ ${BestVpnService.rate(t.downRate)}")
            v.setTextViewText(R.id.widget_up, "↑ ${BestVpnService.rate(t.upRate)}")
            v.setTextViewText(R.id.widget_down_total, size(t.downTotal))
            v.setTextViewText(R.id.widget_up_total, size(t.upTotal))
            v.setViewVisibility(R.id.widget_time, if (on) View.VISIBLE else View.INVISIBLE)
            v.setChronometer(R.id.widget_time, if (on) s.since else SystemClock.elapsedRealtime(), null, on)
            return v
        }

        private fun size(bytes: Long): String {
            val mb = bytes / 1048576.0
            return if (mb >= 1000) String.format(Locale.US, "%.2f GB", mb / 1024) else String.format(Locale.US, "%.1f MB", mb)
        }
    }
}

/** One cell: only the button. */
class BestWidgetSmall : BestWidget()

/** Two rows: also the speed and how long it has been connected. */
class BestWidgetLarge : BestWidget()

/** The widget's tap. Not exported: only the widget's own PendingIntent reaches it. */
class WidgetToggleReceiver : BroadcastReceiver() {
    override fun onReceive(ctx: Context, intent: Intent) {
        VpnToggle.toggle(ctx)
    }
}

/**
 * Launcher shortcut "Connect / disconnect": toggles and closes at once. Not exported; started by
 * the launcher on Best's behalf through its published shortcut.
 */
class ShortcutActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        VpnToggle.toggle(this)
        finish()
    }
}

/**
 * Tasker (and other "Locale" plug-in hosts): connect, disconnect or toggle. Off unless the user
 * allows it in Best's settings, because any app on the phone could send this request.
 */
class TaskerReceiver : BroadcastReceiver() {
    override fun onReceive(ctx: Context, intent: Intent) {
        if (intent.action != ACTION_FIRE || !uiFlag(ctx, "allowTasker")) return
        // Extras from another app: a broken one must not bring Best (and its VPN) down.
        val action = try { intent.getBundleExtra(EXTRA_BUNDLE)?.getString(KEY_ACTION) ?: intent.getStringExtra(KEY_ACTION) } catch (_: Exception) { null }
        when (action) {
            "start" -> VpnToggle.start(ctx)
            "stop" -> VpnToggle.stop(ctx)
            "toggle" -> VpnToggle.toggle(ctx)
        }
    }

    companion object {
        const val ACTION_FIRE = "com.twofortyfouram.locale.intent.action.FIRE_SETTING"
        const val EXTRA_BUNDLE = "com.twofortyfouram.locale.intent.extra.BUNDLE"
        const val EXTRA_BLURB = "com.twofortyfouram.locale.intent.extra.BLURB"
        const val KEY_ACTION = "best_action"
    }
}

/** Tasker's "edit" screen: pick what the action does. */
class TaskerEditActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val keys = arrayOf("start", "stop", "toggle")
        val labels = arrayOf(getString(R.string.tasker_start), getString(R.string.tasker_stop), getString(R.string.tasker_toggle))
        AlertDialog.Builder(this)
            .setTitle(R.string.app_name)
            .setItems(labels) { _, which ->
                val bundle = Bundle().apply { putString(TaskerReceiver.KEY_ACTION, keys[which]) }
                setResult(RESULT_OK, Intent()
                    .putExtra(TaskerReceiver.EXTRA_BUNDLE, bundle)
                    .putExtra(TaskerReceiver.EXTRA_BLURB, labels[which]))
                finish()
            }
            .setOnCancelListener { setResult(RESULT_CANCELED); finish() }
            .show()
    }
}
