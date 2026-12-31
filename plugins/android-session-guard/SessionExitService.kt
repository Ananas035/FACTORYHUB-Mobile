package com.factoryhub.mobile

import android.app.Service
import android.content.Intent
import android.os.IBinder

/**
 * Minimal started (never foreground) service whose only job is receiving
 * Service.onTaskRemoved() when the user swipes FACTORYHUB out of Recents.
 * Android does not reliably call Activity.onDestroy() in that case, while a
 * running service does receive onTaskRemoved(). If the OS stopped this helper
 * while the app was in the background, the next fresh-task MainActivity
 * creation still records the exit before any UI is shown.
 */
class SessionExitService : Service() {
  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int = START_NOT_STICKY

  override fun onTaskRemoved(rootIntent: Intent?) {
    SessionGuard.onTaskRemoved(applicationContext)
    stopSelf()
    super.onTaskRemoved(rootIntent)
  }
}
