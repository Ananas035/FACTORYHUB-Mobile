import { NativeModules, Platform } from 'react-native';

interface SessionGuardNativeModule {
  peekPendingLock(): Promise<boolean>;
  clearPendingLock(): Promise<boolean>;
}

function getGuardModule(): SessionGuardNativeModule | null {
  if (Platform.OS !== 'android') return null;
  const candidate = (NativeModules as Record<string, unknown>).FactoryHubSessionGuard as
    | Partial<SessionGuardNativeModule>
    | undefined;
  if (
    !candidate ||
    typeof candidate.peekPendingLock !== 'function' ||
    typeof candidate.clearPendingLock !== 'function'
  ) {
    return null;
  }
  return candidate as SessionGuardNativeModule;
}

/** Reads the persisted native genuine-exit marker without clearing it. */
export async function peekPendingExit(): Promise<boolean> {
  const guard = getGuardModule();
  if (!guard) return false;
  return Boolean(await guard.peekPendingLock());
}

/** Clears the marker only after the JS layer has locked (or verified locked) the session. */
export async function clearPendingExit(): Promise<void> {
  const guard = getGuardModule();
  if (!guard) return;
  await guard.clearPendingLock();
}

/** True when the native genuine-exit detector is compiled into the Android build. */
export function hasNativeExitGuard(): boolean {
  return getGuardModule() !== null;
}
