import assert from 'node:assert/strict';
import { test } from 'node:test';

import { errorKey, errorParams } from '../src/domain/errors';
import {
  OWNER_SETUP,
  createTestContext,
  expectAppError,
  setupTestOwner,
} from './helpers/fixtures';

const MINUTE = 60_000;

test('first run starts in setup state and rejects weak setup input', async () => {
  const ctx = await createTestContext();
  const { auth } = ctx.services;

  const initial = await auth.getAuthSnapshot();
  assert.equal(initial.state, 'setup');
  assert.equal(initial.owner, null);
  assert.equal(initial.session, null);

  await expectAppError(auth.setupOwner({ ...OWNER_SETUP, password: 'short1' }), 'err_password_policy');
  await expectAppError(auth.setupOwner({ ...OWNER_SETUP, password: 'allletters' }), 'err_password_policy');
  await expectAppError(auth.setupOwner({ ...OWNER_SETUP, email: 'not-an-email' }), 'err_email_invalid');
  await expectAppError(auth.setupOwner({ ...OWNER_SETUP, phone: '12' }), 'err_phone_invalid');
  await expectAppError(auth.setupOwner({ ...OWNER_SETUP, pin: '12345' }), 'err_pin_format');

  const stillSetup = await auth.getAuthSnapshot();
  assert.equal(stillSetup.state, 'setup');
  await ctx.db.close();
});

test('owner setup creates a singleton account and unlocked session without a recovery-code screen', async () => {
  const ctx = await createTestContext();
  const { auth, settings } = ctx.services;

  const { recoveryCode } = await auth.setupOwner(OWNER_SETUP);
  assert.equal(recoveryCode, null, 'setup no longer generates or returns a mandatory recovery code');

  // Setup creates the owner and an unlocked session immediately.
  const beforeComplete = await auth.getAuthSnapshot();
  assert.equal(beforeComplete.state, 'unlocked');
  assert.equal(beforeComplete.session?.locked, false);
  assert.equal(beforeComplete.owner?.email, 'owner@example.com');
  assert.equal(beforeComplete.owner?.pinEnabled, true);
  assert.equal(beforeComplete.owner?.biometricEnabled, false);
  assert.equal(beforeComplete.owner?.recoveryAvailable, false);
  assert.equal(await settings.getAutoLockTimeout(), 1, 'default compatibility setting is stored');

  await expectAppError(
    auth.setupOwner({ ...OWNER_SETUP, email: 'other@example.com' }),
    'err_owner_exists'
  );

  // completeSetup stays idempotent and never unlocks a locked session.
  await auth.lock();
  const owner = await auth.completeSetup();
  assert.equal(owner.name, OWNER_SETUP.name);
  assert.equal((await auth.getAuthSnapshot()).state, 'locked');
  await auth.unlockWithPassword(OWNER_SETUP.password);
  const snapshot = await auth.getAuthSnapshot();
  assert.equal(snapshot.state, 'unlocked');
  assert.equal(snapshot.session?.locked, false);
  assert.ok((snapshot.session?.expiresAt ?? 0) - ctx.clock.now === 7 * 24 * 60 * MINUTE);

  // The placeholder recovery hash can never be used to reset the password.
  await expectAppError(
    auth.requestPasswordReset('owner@example.com', OWNER_SETUP.phone, 'AAAA-BBBB-CCCC-DDDD-EEEE'),
    'err_recovery_invalid'
  );
  assert.equal((await auth.getOwner())?.recoveryAvailable, false);

  // Sensitive values are never stored in plaintext.
  const row = await ctx.db.get<Record<string, unknown>>('SELECT * FROM owner_account WHERE id = 1');
  assert.ok(row);
  const serialized = JSON.stringify(row);
  assert.equal(row.password_hash === OWNER_SETUP.password, false);
  assert.equal(String(row.password_hash).length >= 32, true);
  assert.equal(row.pin_hash === OWNER_SETUP.pin, false);
  assert.equal(String(row.pin_hash).length >= 32, true);
  assert.equal(serialized.includes(OWNER_SETUP.password), false);
  // A 6-digit PIN may coincidentally appear inside hex hashes, so check that
  // the dedicated secret columns never contain the literal value instead.
  for (const [key, value] of Object.entries(row)) {
    if (/hash|salt|password|pin|recovery/.test(key) && value !== null) {
      assert.notEqual(String(value), OWNER_SETUP.pin, `${key} must not store the PIN in plaintext`);
      assert.notEqual(String(value), OWNER_SETUP.password, `${key} must not store the password in plaintext`);
    }
  }
  assert.equal(row.recovery_rotated_at, 0);
  const secretColumns = Object.keys(row).filter((key) => /hash|salt|password|pin|recovery/.test(key));
  assert.ok(secretColumns.length >= 7, 'auth secrets are stored only as salted hashes');
  await ctx.db.close();
});

test('login, logout, lock and unlock with password, PIN and biometrics', async () => {
  const ctx = await createTestContext();
  const { auth, settings } = ctx.services;
  await setupTestOwner(ctx);

  await expectAppError(auth.logout('wrong-password1'), 'err_current_password_invalid');
  await auth.logout(OWNER_SETUP.password);
  assert.equal((await auth.getAuthSnapshot()).state, 'login');
  await expectAppError(auth.unlockWithPassword(OWNER_SETUP.password), 'err_session_expired');

  await expectAppError(auth.login('owner@example.com', 'wrong-password1'), 'err_invalid_credentials');
  await expectAppError(auth.login('someone@example.com', OWNER_SETUP.password), 'err_invalid_credentials');
  // Biometric sign-in is unavailable while disabled, even before any session exists.
  await expectAppError(auth.loginWithBiometrics(), 'err_biometric_unavailable');
  const loggedIn = await auth.login('  OWNER@Example.com ', OWNER_SETUP.password);
  assert.equal(loggedIn.email, 'owner@example.com');
  assert.equal((await auth.getAuthSnapshot()).state, 'unlocked');

  await auth.lock();
  assert.equal((await auth.getAuthSnapshot()).state, 'locked');
  await expectAppError(auth.unlockWithPassword('wrong-password1'), 'err_current_password_invalid');
  await auth.unlockWithPassword(OWNER_SETUP.password);
  assert.equal((await auth.getAuthSnapshot()).state, 'unlocked');

  // Biometrics are disabled by default and can only be enabled with the password.
  await auth.lock();
  await expectAppError(auth.unlockWithBiometrics(), 'err_biometric_unavailable');
  await expectAppError(auth.setBiometricEnabled('wrong-password1', true), 'err_current_password_invalid');
  await auth.setBiometricEnabled(OWNER_SETUP.password, true);
  assert.equal((await auth.getOwner())?.biometricEnabled, true);
  await auth.unlockWithBiometrics();
  assert.equal((await auth.getAuthSnapshot()).state, 'unlocked');

  // Biometric sign-in from the login screen (no active session) also works once enabled.
  await auth.logout(OWNER_SETUP.password);
  assert.equal((await auth.getAuthSnapshot()).state, 'login');
  await auth.loginWithBiometrics();
  assert.equal((await auth.getAuthSnapshot()).state, 'unlocked');

  // PIN unlock works and reports remaining attempts before succeeding.
  await auth.lock();
  await expectAppError(auth.unlockWithPin('000000'), 'err_pin_invalid');
  try {
    await auth.unlockWithPin('111111');
    assert.fail('wrong PIN should fail');
  } catch (error) {
    assert.equal(errorKey(error), 'err_pin_invalid');
    assert.equal(errorParams(error)?.remaining, 3);
  }
  await auth.unlockWithPin('123456');
  assert.equal((await auth.getAuthSnapshot()).state, 'unlocked');

  // Auto-lock timeout is updated through a password check.
  await expectAppError(auth.updateAutoLockTimeout(OWNER_SETUP.password, 7 as never), 'err_invalid_input');
  await auth.updateAutoLockTimeout(OWNER_SETUP.password, 5);
  assert.equal(await settings.getAutoLockTimeout(), 5);
  await ctx.db.close();
});

test('five wrong PIN attempts disable PIN permanently until reset by password', async () => {
  const ctx = await createTestContext();
  const { auth } = ctx.services;
  await setupTestOwner(ctx);
  await auth.lock();

  for (let attempt = 1; attempt <= 4; attempt += 1) {
    try {
      await auth.unlockWithPin('999999');
      assert.fail('wrong PIN should fail');
    } catch (error) {
      assert.equal(errorKey(error), 'err_pin_invalid');
      assert.equal(errorParams(error)?.remaining, 5 - attempt);
    }
  }
  await expectAppError(auth.unlockWithPin('999999'), 'err_pin_disabled');
  const owner = await auth.getOwner();
  assert.equal(owner?.pinEnabled, false);
  await expectAppError(auth.unlockWithPin('123456'), 'err_pin_unavailable');

  // Password unlock still works; a new PIN can be set afterwards.
  await auth.unlockWithPassword(OWNER_SETUP.password);
  await auth.setPin(OWNER_SETUP.password, '654321');
  assert.equal((await auth.getOwner())?.pinEnabled, true);
  await auth.lock();
  await auth.unlockWithPin('654321');
  assert.equal((await auth.getAuthSnapshot()).state, 'unlocked');

  await auth.disablePin(OWNER_SETUP.password);
  assert.equal((await auth.getOwner())?.pinEnabled, false);
  await ctx.db.close();
});

test('password brute force is rate-limited for 15 minutes', async () => {
  const ctx = await createTestContext();
  const { auth } = ctx.services;
  await setupTestOwner(ctx);
  await auth.logout(OWNER_SETUP.password);

  for (let attempt = 1; attempt <= 9; attempt += 1) {
    await expectAppError(auth.login('owner@example.com', `WrongPass${attempt}`), 'err_invalid_credentials');
  }
  await expectAppError(auth.login('owner@example.com', 'WrongPass10'), 'err_too_many_attempts');
  await expectAppError(auth.login('owner@example.com', OWNER_SETUP.password), 'err_too_many_attempts');

  ctx.clock.advance(15 * MINUTE + 1);
  const owner = await auth.login('owner@example.com', OWNER_SETUP.password);
  assert.equal(owner.email, 'owner@example.com');
  await ctx.db.close();
});

test('recovery reset is single-use, rotates recovery code, invalidates sessions and enforces limits', async () => {
  const ctx = await createTestContext();
  const { auth } = ctx.services;
  await setupTestOwner(ctx);

  // A fresh account has no usable recovery code until one is generated explicitly.
  assert.equal((await auth.getOwner())?.recoveryAvailable, false);
  await expectAppError(
    auth.requestPasswordReset('owner@example.com', OWNER_SETUP.phone, 'AAAA-BBBB-CCCC-DDDD-EEEE'),
    'err_recovery_invalid'
  );

  const { recoveryCode } = await auth.regenerateRecoveryCode(OWNER_SETUP.password);
  assert.match(recoveryCode, /^[A-Z2-9]{4}(-[A-Z2-9]{4}){4}$/);
  assert.equal((await auth.getOwner())?.recoveryAvailable, true);
  // Generating a new code invalidates the previous one immediately.
  const secondCode = await auth.regenerateRecoveryCode(OWNER_SETUP.password);
  assert.notEqual(secondCode.recoveryCode, recoveryCode);
  await expectAppError(
    auth.requestPasswordReset('owner@example.com', OWNER_SETUP.phone, recoveryCode),
    'err_recovery_invalid'
  );
  const activeRecoveryCode = secondCode.recoveryCode;
  await auth.logout(OWNER_SETUP.password);
  await expectAppError(
    auth.requestPasswordReset('other@example.com', OWNER_SETUP.phone, activeRecoveryCode),
    'err_recovery_invalid'
  );
  await expectAppError(
    auth.requestPasswordReset('owner@example.com', '01000000000', activeRecoveryCode),
    'err_recovery_invalid'
  );

  // Phone may be used as identifier and Arabic-Indic digits are normalized.
  const arabicPhone = '٠١٠١٢٣٤٥٦٧٨';
  const { resetToken } = await auth.requestPasswordReset(
    'owner@example.com',
    arabicPhone,
    activeRecoveryCode.toLowerCase()
  );
  assert.match(resetToken, /^[0-9a-f]{64}$/);

  await expectAppError(auth.resetPassword(resetToken, 'weak'), 'err_password_policy');
  await expectAppError(auth.resetPassword(resetToken, 'NewPass1234', '12345'), 'err_pin_format');

  const reset = await auth.resetPassword(resetToken, 'NewPass1234', '654321');
  assert.notEqual(reset.recoveryCode, activeRecoveryCode);
  assert.match(reset.recoveryCode, /^[A-Z2-9]{4}(-[A-Z2-9]{4}){4}$/);

  // Token is single-use.
  await expectAppError(auth.resetPassword(resetToken, 'AnotherPass123'), 'err_reset_token_invalid');
  // Sessions were invalidated and old credentials no longer work.
  assert.equal((await auth.getAuthSnapshot()).state, 'login');
  await expectAppError(auth.login('owner@example.com', OWNER_SETUP.password), 'err_invalid_credentials');
  await auth.login('owner@example.com', 'NewPass1234');
  await auth.lock();
  await auth.unlockWithPin('654321');
  assert.equal((await auth.getAuthSnapshot()).state, 'unlocked');

  // Old recovery codes are dead; the new one works.
  await auth.logout('NewPass1234');
  await expectAppError(
    auth.requestPasswordReset('owner@example.com', OWNER_SETUP.phone, activeRecoveryCode),
    'err_recovery_invalid'
  );
  await expectAppError(
    auth.requestPasswordReset('owner@example.com', OWNER_SETUP.phone, recoveryCode),
    'err_recovery_invalid'
  );
  const second = await auth.requestPasswordReset('owner@example.com', OWNER_SETUP.phone, reset.recoveryCode);
  // Expired authorization token is rejected after 10 minutes.
  ctx.clock.advance(10 * MINUTE + 1);
  await expectAppError(auth.resetPassword(second.resetToken, 'ThirdPass123'), 'err_reset_token_invalid');

  // Requesting a new code invalidates any previous unused authorization.
  const a = await auth.requestPasswordReset('owner@example.com', OWNER_SETUP.phone, reset.recoveryCode);
  const b = await auth.requestPasswordReset('owner@example.com', OWNER_SETUP.phone, reset.recoveryCode);
  await expectAppError(auth.resetPassword(a.resetToken, 'FourthPass123'), 'err_reset_token_invalid');
  await auth.resetPassword(b.resetToken, 'FourthPass123');
  await ctx.db.close();
});

test('changing password, regenerating recovery code and session expiry', async () => {
  const ctx = await createTestContext();
  const { auth } = ctx.services;
  await setupTestOwner(ctx);
  const { recoveryCode } = await auth.regenerateRecoveryCode(OWNER_SETUP.password);

  await expectAppError(auth.changePassword('wrong-password1', 'Changed123'), 'err_current_password_invalid');
  await expectAppError(auth.changePassword(OWNER_SETUP.password, OWNER_SETUP.password), 'err_password_same');
  await expectAppError(auth.changePassword(OWNER_SETUP.password, 'weak'), 'err_password_policy');
  await auth.changePassword(OWNER_SETUP.password, 'Changed123');
  const rotated = await auth.regenerateRecoveryCode('Changed123');
  assert.notEqual(rotated.recoveryCode, recoveryCode);

  await auth.logout('Changed123');
  await expectAppError(auth.login('owner@example.com', OWNER_SETUP.password), 'err_invalid_credentials');
  await expectAppError(
    auth.requestPasswordReset('owner@example.com', OWNER_SETUP.phone, recoveryCode),
    'err_recovery_invalid'
  );
  const { resetToken } = await auth.requestPasswordReset(
    'owner@example.com',
    OWNER_SETUP.phone,
    rotated.recoveryCode
  );
  assert.ok(resetToken);

  await auth.login('owner@example.com', 'Changed123');
  ctx.clock.advance(7 * 24 * 60 * MINUTE + 1);
  assert.equal((await auth.getAuthSnapshot()).state, 'login');
  await ctx.db.close();
});
