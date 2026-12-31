import type { AuthSnapshot } from '../domain/types';

export interface PendingExitDeps {
  peekPendingExit: () => Promise<boolean>;
  clearPendingExit: () => Promise<void>;
  getSnapshot: () => Promise<AuthSnapshot>;
  lockSession: () => Promise<void>;
}

/** True only when the native layer recorded a genuine exit/fresh launch AND the DB session is currently unlocked. */
export function isPendingExitApplicable(pendingExit: boolean, snapshot: AuthSnapshot | null): boolean {
  return pendingExit === true && snapshot?.state === 'unlocked';
}

/**
 * Applies the native genuine-exit marker before any app content is shown (or
 * when a fresh task attaches to an already-running JS runtime):
 *
 *  - no marker: returns the current snapshot untouched (temporary backgrounding,
 *    Home button, app switch, pickers, share sheet and in-app navigation never
 *    set the marker);
 *  - marker + unlocked session: locks the DB session, verifies the locked state
 *    and only then clears the marker; a failure keeps the marker for retry and
 *    surfaces the error so callers can hide app content (fail closed);
 *  - marker + already locked/login/setup: clears the stale marker without
 *    unlocking or changing any session.
 *
 * Never unlocks a session and never touches business data.
 */
export async function reconcilePendingExit(deps: PendingExitDeps): Promise<AuthSnapshot> {
  const before = await deps.getSnapshot();
  const pending = await deps.peekPendingExit();
  if (!pending) return before;
  if (!isPendingExitApplicable(pending, before)) {
    await deps.clearPendingExit();
    return before;
  }
  await deps.lockSession();
  const after = await deps.getSnapshot();
  if (after.state === 'unlocked') {
    throw new Error('session-lock-not-applied');
  }
  await deps.clearPendingExit();
  return after;
}

/** Unlocked sessions have a fixed 7-day expiry; foreground resume enforces it. */
export function isSessionExpired(snapshot: AuthSnapshot | null, nowMs: number): boolean {
  if (!snapshot || snapshot.state !== 'unlocked' || !snapshot.session) return false;
  return snapshot.session.expiresAt <= nowMs;
}
