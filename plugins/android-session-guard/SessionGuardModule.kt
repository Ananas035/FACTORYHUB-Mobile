package com.factoryhub.mobile

import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.module.annotations.ReactModule

/**
 * JS bridge for the native genuine-exit marker. Only peeks and clears the
 * marker; the actual session lock is performed atomically by AuthService in
 * the SQLCipher database before the marker is cleared.
 */
@ReactModule(name = SessionGuardModule.NAME)
class SessionGuardModule(private val reactContext: ReactApplicationContext) :
  ReactContextBaseJavaModule(reactContext) {

  override fun getName(): String = NAME

  @ReactMethod
  fun peekPendingLock(promise: Promise) {
    try {
      promise.resolve(SessionGuard.peekPendingLock(reactContext))
    } catch (error: Throwable) {
      promise.reject("ERR_SESSION_GUARD", error)
    }
  }

  @ReactMethod
  fun clearPendingLock(promise: Promise) {
    try {
      SessionGuard.clearPendingLock(reactContext)
      promise.resolve(true)
    } catch (error: Throwable) {
      promise.reject("ERR_SESSION_GUARD", error)
    }
  }

  companion object {
    const val NAME = "FactoryHubSessionGuard"
  }
}
