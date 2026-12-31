package com.factoryhub.mobile

import android.content.Context
import android.content.SharedPreferences
import android.os.Bundle

/**
 * FACTORYHUB genuine-exit marker.
 *
 * The marker is only set for events that prove the user left the app's task or
 * that Android created a brand-new task for FACTORYHUB:
 *
 *  - MainActivity.onCreate with savedInstanceState == null (fresh task launch,
 *    including a relaunch after Recents swipe-away, Back-exit or force-stop).
 *  - MainActivity.onDestroy with isFinishing == true (the activity is really
 *    closing, not being recreated by a configuration change or reclaimed by
 *    the OS while the task stays in Recents).
 *  - SessionExitService.onTaskRemoved (the user removed the task from Recents
 *    while the helper service was alive).
 *
 * Plain backgrounding (Home, app switch, system photo/document pickers, share
 * sheet, biometric prompt) does not call any of these and therefore never sets
 * the marker. The marker is persisted in private SharedPreferences so it
 * survives process death; JavaScript peeks it before showing app content on
 * launch/resume, locks the database session, and only then clears the marker.
 */
object SessionGuard {
  private const val PREFS_NAME = "factoryhub_session_guard"
  private const val KEY_PENDING_LOCK = "pending_lock"
  private const val KEY_REASON = "pending_lock_reason"

  @Volatile
  private var pendingInMemory: Boolean = false

  fun onMainActivityCreated(context: Context, savedInstanceState: Bundle?) {
    if (savedInstanceState == null) {
      markPendingLock(context, "fresh_task_launch")
    }
  }

  fun onMainActivityDestroyed(context: Context, isFinishing: Boolean) {
    if (isFinishing) {
      markPendingLock(context, "activity_finished")
    }
  }

  fun onTaskRemoved(context: Context) {
    markPendingLock(context, "task_removed")
  }

  @Synchronized
  fun markPendingLock(context: Context, reason: String) {
    val editor = prefs(context.applicationContext)
      .edit()
      .putBoolean(KEY_PENDING_LOCK, true)
      .putString(KEY_REASON, reason)
    // commit() (not apply()) so the marker survives immediate process death
    // right after task removal or activity finish.
    editor.commit()
    pendingInMemory = true
  }

  @Synchronized
  fun peekPendingLock(context: Context): Boolean {
    if (pendingInMemory) return true
    return prefs(context.applicationContext).getBoolean(KEY_PENDING_LOCK, false)
  }

  @Synchronized
  fun clearPendingLock(context: Context) {
    prefs(context.applicationContext)
      .edit()
      .remove(KEY_PENDING_LOCK)
      .remove(KEY_REASON)
      .commit()
    pendingInMemory = false
  }

  private fun prefs(context: Context): SharedPreferences =
    context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
}
