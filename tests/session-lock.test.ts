import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  isPendingExitApplicable,
  isSessionExpired,
  reconcilePendingExit,
} from '../src/core/sessionLock';
import type { AuthSnapshot } from '../src/domain/types';
import { OWNER_SETUP, createTestContext, setupTestOwner } from './helpers/fixtures';

const MINUTE = 60_000;

test('pending exit marker locks an unlocked session before content is shown', async () => {
  const ctx = await createTestContext();
  await setupTestOwner(ctx);
  const { auth } = ctx.services;
  await auth.setBiometricEnabled(OWNER_SETUP.password, true);
  assert.equal((await auth.getAuthSnapshot()).state, 'unlocked');

  let pending = true;
  let cleared = 0;
  const deps = {
    peekPendingExit: async () => pending,
    clearPendingExit: async () => {
      pending = false;
      cleared += 1;
    },
    getSnapshot: () => auth.getAuthSnapshot(),
    lockSession: () => auth.lock(),
  };

  // Simulates launching the app after a genuine exit: session becomes locked
  // and the persisted DB flag is set before the marker is cleared.
  const locked = await reconcilePendingExit(deps);
  assert.equal(locked.state, 'locked');
  assert.equal(locked.session?.locked, true);
  assert.equal(cleared, 1);
  assert.equal(pending, false);
  assert.equal((await ctx.db.get<{ locked: number }>('SELECT locked FROM app_session WHERE id = 1'))?.locked, 1);

  // A later resume with no new exit marker never unlocks.
  const resumed = await reconcilePendingExit(deps);
  assert.equal(resumed.state, 'locked');
  assert.equal(cleared, 1);

  // Existing password and biometric unlock paths still work after an exit lock.
  await auth.unlockWithPassword(OWNER_SETUP.password);
  assert.equal((await auth.getAuthSnapshot()).state, 'unlocked');
  pending = true;
  assert.equal((await reconcilePendingExit(deps)).state, 'locked');
  await auth.unlockWithBiometrics();
  assert.equal((await auth.getAuthSnapshot()).state, 'unlocked');

  // Temporary backgrounding/Home/app switch/pickers never set the marker, so
  // reconciliation is a no-op and the session stays unlocked.
  pending = false;
  const stillUnlocked = await reconcilePendingExit(deps);
  assert.equal(stillUnlocked.state, 'unlocked');
  assert.equal((await auth.getAuthSnapshot()).state, 'unlocked');
  assert.equal(cleared, 2);

  await ctx.db.close();
});

test('stale exit markers are cleared for setup, locked and logged-out states without unlocking', async () => {
  // Setup state (no owner yet): first cold launch marker must be harmless.
  const fresh = await createTestContext();
  let pending = true;
  let cleared = 0;
  const setupSnapshot = await reconcilePendingExit({
    peekPendingExit: async () => pending,
    clearPendingExit: async () => {
      pending = false;
      cleared += 1;
    },
    getSnapshot: () => fresh.services.auth.getAuthSnapshot(),
    lockSession: () => fresh.services.auth.lock(),
  });
  assert.equal(setupSnapshot.state, 'setup');
  assert.equal(cleared, 1);
  assert.equal(pending, false);

  await setupTestOwner(fresh);
  await fresh.services.auth.lock();
  pending = true;
  const lockedSnapshot = await reconcilePendingExit({
    peekPendingExit: async () => pending,
    clearPendingExit: async () => {
      pending = false;
      cleared += 1;
    },
    getSnapshot: () => fresh.services.auth.getAuthSnapshot(),
    lockSession: () => fresh.services.auth.lock(),
  });
  assert.equal(lockedSnapshot.state, 'locked');
  assert.equal(cleared, 2);

  await fresh.services.auth.unlockWithPassword(OWNER_SETUP.password);
  await fresh.services.auth.logout(OWNER_SETUP.password);
  pending = true;
  const loginSnapshot = await reconcilePendingExit({
    peekPendingExit: async () => pending,
    clearPendingExit: async () => {
      pending = false;
      cleared += 1;
    },
    getSnapshot: () => fresh.services.auth.getAuthSnapshot(),
    lockSession: () => fresh.services.auth.lock(),
  });
  assert.equal(loginSnapshot.state, 'login');
  assert.equal(loginSnapshot.session, null);
  assert.equal(cleared, 3);
  await fresh.db.close();
});

test('expired session behind an exit marker ends in login state, not unlocked', async () => {
  const ctx = await createTestContext();
  await setupTestOwner(ctx);
  const { auth } = ctx.services;
  let pending = true;
  let cleared = 0;
  const deps = {
    peekPendingExit: async () => pending,
    clearPendingExit: async () => {
      pending = false;
      cleared += 1;
    },
    getSnapshot: () => auth.getAuthSnapshot(),
    lockSession: () => auth.lock(),
  };

  // No exit marker but expired session: helper must not lock/modify anything.
  pending = false;
  ctx.clock.advance(7 * 24 * 60 * MINUTE + 1);
  const expired = await reconcilePendingExit(deps);
  assert.equal(expired.state, 'login');
  assert.equal(cleared, 0);
  const expiredUnlocked: AuthSnapshot = {
    state: 'unlocked',
    owner: expired.owner,
    session: {
      createdAt: ctx.clock.now - 8 * 24 * 60 * MINUTE,
      expiresAt: ctx.clock.now - 1,
      lastActiveAt: ctx.clock.now - 8 * 24 * 60 * MINUTE,
      locked: false,
    },
  };
  assert.equal(isSessionExpired(expiredUnlocked, ctx.clock.now), true);
  assert.equal(isSessionExpired({ ...expiredUnlocked, session: { ...expiredUnlocked.session!, expiresAt: ctx.clock.now + 1 } }, ctx.clock.now), false);
  assert.equal(isSessionExpired(expired, ctx.clock.now), false);

  // A marker arriving on an expired/missing session is cleared safely.
  pending = true;
  const stale = await reconcilePendingExit(deps);
  assert.equal(stale.state, 'login');
  assert.equal(cleared, 1);
  await ctx.db.close();
});

test('lock failure keeps the exit marker pending for retry (fail closed)', async () => {
  const unlocked: AuthSnapshot = {
    state: 'unlocked',
    owner: null,
    session: { createdAt: 1, expiresAt: 2, lastActiveAt: 1, locked: false },
  };
  assert.equal(isPendingExitApplicable(true, unlocked), true);
  assert.equal(isPendingExitApplicable(true, { ...unlocked, state: 'locked' }), false);
  assert.equal(isPendingExitApplicable(false, unlocked), false);
  assert.equal(isPendingExitApplicable(true, null), false);

  let pending = true;
  let cleared = 0;
  let lockAttempts = 0;
  const deps = {
    peekPendingExit: async () => pending,
    clearPendingExit: async () => {
      pending = false;
      cleared += 1;
    },
    getSnapshot: async () => unlocked,
    lockSession: async () => {
      lockAttempts += 1;
      if (lockAttempts === 1) throw new Error('db-busy');
    },
  };

  await assert.rejects(() => reconcilePendingExit(deps), /db-busy/);
  assert.equal(pending, true, 'marker must stay pending when locking fails');
  assert.equal(cleared, 0);

  // Retry succeeds; marker only clears after the locked state is confirmed.
  const second = await reconcilePendingExit({
    ...deps,
    lockSession: async () => {
      lockAttempts += 1;
    },
    getSnapshot: async () => (lockAttempts >= 2 ? { ...unlocked, state: 'locked' as const } : unlocked),
  });
  assert.equal(second.state, 'locked');
  assert.equal(pending, false);
  assert.equal(cleared, 1);
});
