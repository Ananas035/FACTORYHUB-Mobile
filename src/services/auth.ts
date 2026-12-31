import type { SqlDb } from '../db/types';
import { AppError } from '../domain/errors';
import type {
  AuthSnapshot,
  AutoLockTimeout,
  OwnerAccount,
  SetupInput,
  AuthState,
} from '../domain/types';
import { AUTO_LOCK_OPTIONS } from '../domain/types';
import {
  ARGON2_PARAMS,
  constantTimeEqualHex,
  fromHex,
  toHex,
  utf8Encode,
  type CryptoPort,
} from './ports';
import { logAudit, setSettingRaw } from './settings';

const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const PASSWORD_MAX_FAILURES = 10;
const PASSWORD_WINDOW_MS = 15 * 60 * 1000;
const PASSWORD_LOCK_MS = 15 * 60 * 1000;
const PIN_MAX_FAILURES = 5;
const RECOVERY_MAX_FAILURES = 5;
const RECOVERY_WINDOW_MS = 60 * 60 * 1000;
const RECOVERY_LOCK_MS = 60 * 60 * 1000;
const RESET_MAX_FAILURES = 20;
const RESET_WINDOW_MS = 15 * 60 * 1000;
const RESET_LOCK_MS = 15 * 60 * 1000;
const RESET_TOKEN_TTL_MS = 10 * 60 * 1000;
const RECOVERY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const RECOVERY_LENGTH = 20;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

interface OwnerRow {
  id: number;
  name: string;
  email: string;
  phone: string;
  password_hash: string;
  password_salt: string;
  pin_hash: string | null;
  pin_salt: string | null;
  pin_enabled: number;
  biometric_enabled: number;
  recovery_hash: string;
  recovery_salt: string;
  recovery_rotated_at: number;
  created_at: number;
  updated_at: number;
}

interface SessionRow {
  token_hash: string;
  created_at: number;
  expires_at: number;
  last_active_at: number;
  locked: number;
}

interface ThrottleRow {
  scope: string;
  failure_count: number;
  first_failure_at: number | null;
  locked_until: number | null;
  updated_at: number;
}

interface Failure {
  ok: false;
  errorKey: string;
  params?: Record<string, string | number>;
}

type ConfirmResult = { ok: true; owner: OwnerRow } | Failure;

function ownerFromRow(row: OwnerRow): OwnerAccount {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    phone: row.phone,
    pinEnabled: row.pin_enabled === 1,
    biometricEnabled: row.biometric_enabled === 1,
    recoveryRotatedAt: row.recovery_rotated_at,
    // recovery_rotated_at = 0 marks an unusable placeholder issued when the
    // owner was created without a recovery code. A real code can be generated
    // later from Security & lock (or via password reset).
    recoveryAvailable: row.recovery_rotated_at > 0,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function minutesUntil(targetMs: number, nowMs: number): number {
  return Math.max(1, Math.ceil((targetMs - nowMs) / 60000));
}

export function normalizePhoneForMatch(value: string): string {
  const normalized = String(value ?? '').replace(/[٠-٩۰-۹]/g, (ch) => {
    const code = ch.charCodeAt(0);
    if (code >= 0x0660 && code <= 0x0669) return String(code - 0x0660);
    return String(code - 0x06f0);
  });
  return normalized.replace(/\D+/g, '');
}

export function normalizeRecoveryCode(value: string): string {
  return String(value ?? '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

export function formatRecoveryCode(normalized: string): string {
  const groups: string[] = [];
  for (let i = 0; i < normalized.length; i += 4) {
    groups.push(normalized.slice(i, i + 4));
  }
  return groups.join('-');
}

export function validatePasswordStrength(password: string): void {
  if (typeof password !== 'string' || password.length < 8) {
    throw new AppError('err_password_policy');
  }
  if (!/[A-Za-z\u0600-\u06FF]/.test(password) || !/\d/.test(password)) {
    throw new AppError('err_password_policy');
  }
  if (password.length > 200) {
    throw new AppError('err_password_policy');
  }
}

export function validatePinFormat(pin: string): void {
  if (!/^\d{6}$/.test(pin)) {
    throw new AppError('err_pin_format');
  }
}

export class AuthService {
  constructor(
    private readonly db: SqlDb,
    private readonly crypto: CryptoPort,
    private readonly now: () => number = Date.now
  ) {}

  private async readOwner(tx: SqlDb = this.db): Promise<OwnerRow | null> {
    return tx.get<OwnerRow>('SELECT * FROM owner_account WHERE id = 1');
  }

  private async readSession(tx: SqlDb = this.db): Promise<SessionRow | null> {
    return tx.get<SessionRow>('SELECT token_hash, created_at, expires_at, last_active_at, locked FROM app_session WHERE id = 1');
  }

  private verifySync(secret: string, expectedHex: string, saltHex: string): boolean {
    const actualHex = this.crypto.argon2idHex(secret, fromHex(saltHex));
    return constantTimeEqualHex(actualHex, expectedHex);
  }

  private hashSecretSync(secret: string, saltHex: string): string {
    return this.crypto.argon2idHex(secret, fromHex(saltHex));
  }

  private async hashNewSecret(secret: string): Promise<{ hash: string; saltHex: string }> {
    const saltHex = toHex(await this.crypto.randomBytes(ARGON2_PARAMS.saltLength));
    return { hash: this.hashSecretSync(secret, saltHex), saltHex };
  }

  private async generateRecoveryCode(): Promise<{ formatted: string; normalized: string }> {
    const random = await this.crypto.randomBytes(RECOVERY_LENGTH);
    let normalized = '';
    for (let i = 0; i < RECOVERY_LENGTH; i += 1) {
      normalized += RECOVERY_ALPHABET[random[i] & 31];
    }
    return { formatted: formatRecoveryCode(normalized), normalized };
  }

  private async readThrottle(tx: SqlDb, scope: string): Promise<ThrottleRow | null> {
    return tx.get<ThrottleRow>('SELECT * FROM auth_throttle WHERE scope = ?', [scope]);
  }

  private async activeLock(tx: SqlDb, scope: string, nowMs: number): Promise<number | null> {
    const row = await this.readThrottle(tx, scope);
    if (row?.locked_until && row.locked_until > nowMs) return row.locked_until;
    return null;
  }

  private async recordFailure(
    tx: SqlDb,
    scope: string,
    nowMs: number,
    maxFailures: number,
    windowMs: number,
    lockMs: number
  ): Promise<{ count: number; lockedUntil: number | null }> {
    const row = await this.readThrottle(tx, scope);
    let count = 1;
    let firstFailureAt = nowMs;
    const lockStillActive = row?.locked_until && row.locked_until > nowMs;
    const withinWindow = row?.first_failure_at != null && nowMs - row.first_failure_at <= windowMs;
    if (row && withinWindow && !lockStillActive) {
      count = row.failure_count + 1;
      firstFailureAt = row.first_failure_at as number;
    }
    const lockedUntil = count >= maxFailures && lockMs > 0 ? nowMs + lockMs : null;
    await tx.run(
      `INSERT INTO auth_throttle (scope, failure_count, first_failure_at, locked_until, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(scope) DO UPDATE SET
         failure_count = excluded.failure_count,
         first_failure_at = excluded.first_failure_at,
         locked_until = excluded.locked_until,
         updated_at = excluded.updated_at`,
      [scope, count, firstFailureAt, lockedUntil, nowMs]
    );
    return { count, lockedUntil };
  }

  private async clearThrottle(tx: SqlDb, scope: string): Promise<void> {
    await tx.run('DELETE FROM auth_throttle WHERE scope = ?', [scope]);
  }

  private async createSession(tx: SqlDb, nowMs: number, locked: boolean): Promise<void> {
    const tokenHex = toHex(await this.crypto.randomBytes(32));
    const tokenHash = await this.crypto.sha256Hex(utf8Encode(tokenHex));
    await tx.run(
      `INSERT OR REPLACE INTO app_session (id, token_hash, created_at, expires_at, last_active_at, locked)
       VALUES (1, ?, ?, ?, ?, ?)`,
      [tokenHash, nowMs, nowMs + SESSION_TTL_MS, nowMs, locked ? 1 : 0]
    );
  }

  private async verifySensitivePassword(tx: SqlDb, currentPassword: string, nowMs: number): Promise<ConfirmResult> {
    const lockUntil = await this.activeLock(tx, 'PASSWORD', nowMs);
    if (lockUntil) {
      return {
        ok: false,
        errorKey: 'err_too_many_attempts',
        params: { minutes: minutesUntil(lockUntil, nowMs) },
      };
    }
    const owner = await this.readOwner(tx);
    if (!owner || !this.verifySync(String(currentPassword ?? ''), owner.password_hash, owner.password_salt)) {
      const rec = await this.recordFailure(
        tx,
        'PASSWORD',
        nowMs,
        PASSWORD_MAX_FAILURES,
        PASSWORD_WINDOW_MS,
        PASSWORD_LOCK_MS
      );
      if (rec.lockedUntil) {
        return {
          ok: false,
          errorKey: 'err_too_many_attempts',
          params: { minutes: minutesUntil(rec.lockedUntil, nowMs) },
        };
      }
      return { ok: false, errorKey: 'err_current_password_invalid' };
    }
    await this.clearThrottle(tx, 'PASSWORD');
    return { ok: true, owner };
  }

  private throwIfFailure(result: Failure): never {
    throw new AppError(result.errorKey, result.params);
  }

  private async validateSetupInput(input: SetupInput): Promise<void> {
    const name = String(input.name ?? '').trim();
    const email = String(input.email ?? '').trim().toLowerCase();
    const phone = String(input.phone ?? '').trim();
    if (name.length < 1 || name.length > 100) throw new AppError('err_name_required');
    if (!EMAIL_PATTERN.test(email) || email.length > 150) throw new AppError('err_email_invalid');
    if (!/^[0-9+\-\s()]{6,20}$/.test(phone)) throw new AppError('err_phone_invalid');
    validatePasswordStrength(input.password);
    if (input.pin !== undefined && input.pin !== null && input.pin !== '') {
      validatePinFormat(input.pin);
    }
    // autoLockTimeout is deprecated (the app always locks on leave). It is
    // still accepted and persisted as a compatibility setting when provided.
    if (input.autoLockTimeout !== undefined && !(AUTO_LOCK_OPTIONS as number[]).includes(input.autoLockTimeout)) {
      throw new AppError('err_invalid_input');
    }
  }

  async hasOwner(): Promise<boolean> {
    const row = await this.db.get<{ one: number }>('SELECT 1 AS one FROM owner_account WHERE id = 1');
    return Boolean(row);
  }

  async getOwner(): Promise<OwnerAccount | null> {
    const row = await this.readOwner();
    return row ? ownerFromRow(row) : null;
  }

  /**
   * Creates the single local owner account and immediately starts an unlocked
   * session so first-run setup does not require a recovery-code screen.
   *
   * The NOT NULL recovery columns are filled with an Argon2id hash of random
   * unguessable bytes and `recovery_rotated_at = 0`, which marks recovery as
   * unavailable until the owner explicitly generates a real code from
   * Security & lock (or completes a password reset). No recovery code is
   * generated, displayed or returned here.
   */
  async setupOwner(input: SetupInput): Promise<{ recoveryCode: null }> {
    await this.validateSetupInput(input);
    const nowMs = this.now();
    const name = input.name.trim();
    const email = input.email.trim().toLowerCase();
    const phone = input.phone.trim();
    const password = await this.hashNewSecret(input.password);
    const pin = input.pin ? await this.hashNewSecret(input.pin) : null;
    // Placeholder secret: random bytes that are discarded immediately, so no
    // one can ever present a matching recovery code.
    const placeholderSecret = toHex(await this.crypto.randomBytes(32));
    const recoveryHash = await this.hashNewSecret(placeholderSecret);
    const autoLockTimeout = input.autoLockTimeout ?? 1;

    await this.db.transaction(async (tx) => {
      const existing = await tx.get<{ one: number }>('SELECT 1 AS one FROM owner_account WHERE id = 1');
      if (existing) throw new AppError('err_owner_exists');
      await tx.run(
        `INSERT INTO owner_account
          (id, name, email, phone, password_hash, password_salt, pin_hash, pin_salt, pin_enabled,
           biometric_enabled, recovery_hash, recovery_salt, recovery_rotated_at, created_at, updated_at)
         VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
        [
          name,
          email,
          phone,
          password.hash,
          password.saltHex,
          pin?.hash ?? null,
          pin?.saltHex ?? null,
          pin ? 1 : 0,
          input.biometricEnabled ? 1 : 0,
          recoveryHash.hash,
          recoveryHash.saltHex,
          nowMs,
          nowMs,
        ]
      );
      await setSettingRaw(tx, 'auto_lock_timeout', String(autoLockTimeout), nowMs);
      await this.createSession(tx, nowMs, false);
      await logAudit(
        tx,
        'OWNER_SETUP',
        'OWNER',
        1,
        { autoLockTimeout, pinEnabled: Boolean(pin), biometricEnabled: Boolean(input.biometricEnabled), recoveryDeferred: true },
        nowMs
      );
    });
    return { recoveryCode: null };
  }

  /**
   * Kept for compatibility with older callers. Setup already creates an
   * unlocked session, so this is idempotent and only recreates a missing or
   * expired session.
   */
  async completeSetup(): Promise<OwnerAccount> {
    const nowMs = this.now();
    return this.db.transaction(async (tx) => {
      const owner = await this.readOwner(tx);
      if (!owner) throw new AppError('err_owner_missing');
      const existing = await this.readSession(tx);
      if (!existing || existing.expires_at <= nowMs) {
        await this.createSession(tx, nowMs, false);
      }
      await logAudit(tx, 'SETUP_COMPLETE', 'OWNER', 1, undefined, nowMs);
      return ownerFromRow(owner);
    });
  }

  async getAuthSnapshot(): Promise<AuthSnapshot> {
    const nowMs = this.now();
    const owner = await this.readOwner();
    if (!owner) {
      return { state: 'setup', owner: null, session: null };
    }
    const session = await this.readSession();
    if (!session || session.expires_at <= nowMs) {
      if (session) {
        await this.db.run('DELETE FROM app_session WHERE id = 1');
        await logAudit(this.db, 'SESSION_EXPIRED', 'SESSION', 1, undefined, nowMs);
      }
      return { state: 'login', owner: ownerFromRow(owner), session: null };
    }
    const state: AuthState = session.locked === 1 ? 'locked' : 'unlocked';
    return {
      state,
      owner: ownerFromRow(owner),
      session: {
        createdAt: session.created_at,
        expiresAt: session.expires_at,
        lastActiveAt: session.last_active_at,
        locked: session.locked === 1,
      },
    };
  }

  async login(email: string, password: string): Promise<OwnerAccount> {
    const nowMs = this.now();
    const emailNorm = String(email ?? '').trim().toLowerCase();
    const passwordValue = String(password ?? '');
    const result = await this.db.transaction(async (tx) => {
      const lockUntil = await this.activeLock(tx, 'PASSWORD', nowMs);
      if (lockUntil) {
        return {
          ok: false as const,
          errorKey: 'err_too_many_attempts',
          params: { minutes: minutesUntil(lockUntil, nowMs) },
        };
      }
      const owner = await this.readOwner(tx);
      const emailMatches = Boolean(owner && owner.email.toLowerCase() === emailNorm);
      const passwordOk = owner ? this.verifySync(passwordValue, owner.password_hash, owner.password_salt) : false;
      if (!owner || !emailMatches || !passwordOk) {
        const rec = await this.recordFailure(
          tx,
          'PASSWORD',
          nowMs,
          PASSWORD_MAX_FAILURES,
          PASSWORD_WINDOW_MS,
          PASSWORD_LOCK_MS
        );
        await logAudit(tx, 'LOGIN_FAILED', 'OWNER', 1, undefined, nowMs);
        if (rec.lockedUntil) {
          return {
            ok: false as const,
            errorKey: 'err_too_many_attempts',
            params: { minutes: minutesUntil(rec.lockedUntil, nowMs) },
          };
        }
        return { ok: false as const, errorKey: 'err_invalid_credentials' };
      }
      await this.clearThrottle(tx, 'PASSWORD');
      await this.createSession(tx, nowMs, false);
      await logAudit(tx, 'LOGIN_SUCCESS', 'OWNER', 1, undefined, nowMs);
      return { ok: true as const, owner: ownerFromRow(owner) };
    });
    if (!result.ok) this.throwIfFailure(result);
    return result.owner;
  }

  /**
   * Signs in from the login screen with device biometrics. The caller must
   * have completed the native Android biometric prompt successfully first.
   * Does not weaken password auth: biometric sign-in is only possible when the
   * owner explicitly enabled it with their password.
   */
  async loginWithBiometrics(): Promise<OwnerAccount> {
    const nowMs = this.now();
    const result = await this.db.transaction(async (tx) => {
      const owner = await this.readOwner(tx);
      if (!owner || owner.biometric_enabled !== 1) {
        return { ok: false as const, errorKey: 'err_biometric_unavailable' };
      }
      await this.createSession(tx, nowMs, false);
      await logAudit(tx, 'LOGIN_BIOMETRIC', 'OWNER', 1, undefined, nowMs);
      return { ok: true as const, owner: ownerFromRow(owner) };
    });
    if (!result.ok) this.throwIfFailure(result);
    return result.owner;
  }

  async unlockWithPassword(password: string): Promise<OwnerAccount> {
    const nowMs = this.now();
    const result = await this.db.transaction(async (tx) => {
      const session = await this.readSession(tx);
      if (!session || session.expires_at <= nowMs) {
        return { ok: false as const, errorKey: 'err_session_expired' };
      }
      const check = await this.verifySensitivePassword(tx, password, nowMs);
      if (!check.ok) return check;
      await tx.run('UPDATE app_session SET locked = 0, last_active_at = ? WHERE id = 1', [nowMs]);
      await logAudit(tx, 'UNLOCK_PASSWORD', 'SESSION', 1, undefined, nowMs);
      return { ok: true as const, owner: ownerFromRow(check.owner) };
    });
    if (!result.ok) this.throwIfFailure(result);
    return result.owner;
  }

  async unlockWithPin(pin: string): Promise<OwnerAccount> {
    const nowMs = this.now();
    const result = await this.db.transaction(async (tx) => {
      const session = await this.readSession(tx);
      if (!session || session.expires_at <= nowMs) {
        return { ok: false as const, errorKey: 'err_session_expired' };
      }
      const owner = await this.readOwner(tx);
      if (!owner || owner.pin_enabled !== 1 || !owner.pin_hash || !owner.pin_salt) {
        return { ok: false as const, errorKey: 'err_pin_unavailable' };
      }
      if (!/^\d{6}$/.test(String(pin ?? '')) || !this.verifySync(pin, owner.pin_hash, owner.pin_salt)) {
        const rec = await this.recordFailure(tx, 'PIN', nowMs, PIN_MAX_FAILURES, 24 * 60 * 60 * 1000, 0);
        if (rec.count >= PIN_MAX_FAILURES) {
          await tx.run('UPDATE owner_account SET pin_hash = NULL, pin_salt = NULL, pin_enabled = 0, updated_at = ? WHERE id = 1', [
            nowMs,
          ]);
          await this.clearThrottle(tx, 'PIN');
          await logAudit(tx, 'PIN_DISABLED_AFTER_FAILURES', 'OWNER', 1, { failures: rec.count }, nowMs);
          return { ok: false as const, errorKey: 'err_pin_disabled' };
        }
        await logAudit(tx, 'UNLOCK_PIN_FAILED', 'OWNER', 1, { failures: rec.count }, nowMs);
        return {
          ok: false as const,
          errorKey: 'err_pin_invalid',
          params: { remaining: PIN_MAX_FAILURES - rec.count },
        };
      }
      await this.clearThrottle(tx, 'PIN');
      await tx.run('UPDATE app_session SET locked = 0, last_active_at = ? WHERE id = 1', [nowMs]);
      await logAudit(tx, 'UNLOCK_PIN', 'SESSION', 1, undefined, nowMs);
      return { ok: true as const, owner: ownerFromRow(owner) };
    });
    if (!result.ok) this.throwIfFailure(result);
    return result.owner;
  }

  /** Native biometric prompt must have succeeded before calling this method. */
  async unlockWithBiometrics(): Promise<OwnerAccount> {
    const nowMs = this.now();
    const result = await this.db.transaction(async (tx) => {
      const session = await this.readSession(tx);
      if (!session || session.expires_at <= nowMs) {
        return { ok: false as const, errorKey: 'err_session_expired' };
      }
      const owner = await this.readOwner(tx);
      if (!owner || owner.biometric_enabled !== 1) {
        return { ok: false as const, errorKey: 'err_biometric_unavailable' };
      }
      await tx.run('UPDATE app_session SET locked = 0, last_active_at = ? WHERE id = 1', [nowMs]);
      await logAudit(tx, 'UNLOCK_BIOMETRIC', 'SESSION', 1, undefined, nowMs);
      return { ok: true as const, owner: ownerFromRow(owner) };
    });
    if (!result.ok) this.throwIfFailure(result);
    return result.owner;
  }

  async lock(): Promise<void> {
    const nowMs = this.now();
    await this.db.transaction(async (tx) => {
      const res = await tx.run('UPDATE app_session SET locked = 1 WHERE id = 1');
      if (res.changes > 0) {
        await logAudit(tx, 'APP_LOCKED', 'SESSION', 1, undefined, nowMs);
      }
    });
  }

  async logout(password: string): Promise<void> {
    const nowMs = this.now();
    const result = await this.db.transaction(async (tx) => {
      const check = await this.verifySensitivePassword(tx, password, nowMs);
      if (!check.ok) return check;
      await tx.run('DELETE FROM app_session WHERE id = 1');
      await logAudit(tx, 'LOGOUT', 'OWNER', 1, undefined, nowMs);
      return { ok: true as const };
    });
    if (!result.ok) this.throwIfFailure(result);
  }

  async changePassword(currentPassword: string, newPassword: string): Promise<void> {
    validatePasswordStrength(newPassword);
    if (currentPassword === newPassword) throw new AppError('err_password_same');
    const nowMs = this.now();
    const hashed = await this.hashNewSecret(newPassword);
    const newTokenHash = await this.crypto.sha256Hex(utf8Encode(toHex(await this.crypto.randomBytes(32))));
    const result = await this.db.transaction(async (tx) => {
      const check = await this.verifySensitivePassword(tx, currentPassword, nowMs);
      if (!check.ok) return check;
      await tx.run('UPDATE owner_account SET password_hash = ?, password_salt = ?, updated_at = ? WHERE id = 1', [
        hashed.hash,
        hashed.saltHex,
        nowMs,
      ]);
      await tx.run('UPDATE app_session SET token_hash = ? WHERE id = 1', [newTokenHash]);
      await logAudit(tx, 'PASSWORD_CHANGED', 'OWNER', 1, undefined, nowMs);
      return { ok: true as const };
    });
    if (!result.ok) this.throwIfFailure(result);
  }

  async setPin(currentPassword: string, newPin: string): Promise<void> {
    validatePinFormat(newPin);
    const nowMs = this.now();
    const hashed = await this.hashNewSecret(newPin);
    const result = await this.db.transaction(async (tx) => {
      const check = await this.verifySensitivePassword(tx, currentPassword, nowMs);
      if (!check.ok) return check;
      await tx.run('UPDATE owner_account SET pin_hash = ?, pin_salt = ?, pin_enabled = 1, updated_at = ? WHERE id = 1', [
        hashed.hash,
        hashed.saltHex,
        nowMs,
      ]);
      await this.clearThrottle(tx, 'PIN');
      await logAudit(tx, 'PIN_SET', 'OWNER', 1, undefined, nowMs);
      return { ok: true as const };
    });
    if (!result.ok) this.throwIfFailure(result);
  }

  async disablePin(currentPassword: string): Promise<void> {
    const nowMs = this.now();
    const result = await this.db.transaction(async (tx) => {
      const check = await this.verifySensitivePassword(tx, currentPassword, nowMs);
      if (!check.ok) return check;
      await tx.run('UPDATE owner_account SET pin_hash = NULL, pin_salt = NULL, pin_enabled = 0, updated_at = ? WHERE id = 1', [
        nowMs,
      ]);
      await this.clearThrottle(tx, 'PIN');
      await logAudit(tx, 'PIN_DISABLED', 'OWNER', 1, undefined, nowMs);
      return { ok: true as const };
    });
    if (!result.ok) this.throwIfFailure(result);
  }

  async setBiometricEnabled(currentPassword: string, enabled: boolean): Promise<void> {
    const nowMs = this.now();
    const result = await this.db.transaction(async (tx) => {
      const check = await this.verifySensitivePassword(tx, currentPassword, nowMs);
      if (!check.ok) return check;
      await tx.run('UPDATE owner_account SET biometric_enabled = ?, updated_at = ? WHERE id = 1', [enabled ? 1 : 0, nowMs]);
      await logAudit(tx, enabled ? 'BIOMETRIC_ENABLED' : 'BIOMETRIC_DISABLED', 'OWNER', 1, undefined, nowMs);
      return { ok: true as const };
    });
    if (!result.ok) this.throwIfFailure(result);
  }

  async updateAutoLockTimeout(currentPassword: string, timeout: AutoLockTimeout): Promise<void> {
    if (!(AUTO_LOCK_OPTIONS as number[]).includes(timeout)) throw new AppError('err_invalid_input');
    const nowMs = this.now();
    const result = await this.db.transaction(async (tx) => {
      const check = await this.verifySensitivePassword(tx, currentPassword, nowMs);
      if (!check.ok) return check;
      await setSettingRaw(tx, 'auto_lock_timeout', String(timeout), nowMs);
      await logAudit(tx, 'AUTO_LOCK_CHANGED', 'SETTING', 'auto_lock_timeout', { timeout }, nowMs);
      return { ok: true as const };
    });
    if (!result.ok) this.throwIfFailure(result);
  }

  async regenerateRecoveryCode(currentPassword: string): Promise<{ recoveryCode: string }> {
    const nowMs = this.now();
    const recovery = await this.generateRecoveryCode();
    const hashed = await this.hashNewSecret(recovery.normalized);
    const result = await this.db.transaction(async (tx) => {
      const check = await this.verifySensitivePassword(tx, currentPassword, nowMs);
      if (!check.ok) return check;
      await tx.run(
        'UPDATE owner_account SET recovery_hash = ?, recovery_salt = ?, recovery_rotated_at = ?, updated_at = ? WHERE id = 1',
        [hashed.hash, hashed.saltHex, nowMs, nowMs]
      );
      await logAudit(tx, 'RECOVERY_CODE_ROTATED', 'OWNER', 1, undefined, nowMs);
      return { ok: true as const, recoveryCode: recovery.formatted };
    });
    if (!result.ok) this.throwIfFailure(result);
    return { recoveryCode: result.recoveryCode };
  }

  /**
   * Step 1 of local account recovery. Returns a single-use 10-minute reset
   * authorization only when identifier, phone and recovery code all match.
   * Mismatches share one generic error to avoid disclosing which field failed.
   */
  async requestPasswordReset(identifier: string, phone: string, recoveryCode: string): Promise<{ resetToken: string }> {
    const nowMs = this.now();
    const idText = String(identifier ?? '').trim().toLowerCase();
    const idPhone = normalizePhoneForMatch(identifier);
    const phoneDigits = normalizePhoneForMatch(phone);
    const codeNorm = normalizeRecoveryCode(recoveryCode);
    const dummySalt = '00'.repeat(16);

    const result = await this.db.transaction(async (tx) => {
      const lockUntil = await this.activeLock(tx, 'RECOVERY', nowMs);
      if (lockUntil) {
        return {
          ok: false as const,
          errorKey: 'err_too_many_attempts',
          params: { minutes: minutesUntil(lockUntil, nowMs) },
        };
      }
      const owner = await this.readOwner(tx);
      let matches = false;
      if (owner) {
        const emailMatches = idText === owner.email.toLowerCase();
        const ownerPhone = normalizePhoneForMatch(owner.phone);
        const identifierIsPhone = idPhone.length >= 5 && idPhone === ownerPhone;
        const phoneMatches = phoneDigits.length >= 5 && phoneDigits === ownerPhone;
        const submittedCodeValid = codeNorm.length === RECOVERY_LENGTH;
        // Always run the hash for a full-length code so an account without a
        // recovery code behaves like any other failed attempt.
        const codeHashMatches = submittedCodeValid
          ? this.verifySync(codeNorm, owner.recovery_hash, owner.recovery_salt)
          : false;
        // recovery_rotated_at = 0 marks the random unusable placeholder issued
        // during setup without a recovery code; it must never authorize reset.
        const recoveryUsable = owner.recovery_rotated_at > 0;
        const codeMatches = recoveryUsable && submittedCodeValid && codeHashMatches;
        matches = (emailMatches || identifierIsPhone) && phoneMatches && codeMatches;
      } else {
        // Equalize work when no owner exists; never reveals account existence.
        this.crypto.argon2idHex(codeNorm || 'X', fromHex(dummySalt));
      }
      if (!matches) {
        const rec = await this.recordFailure(
          tx,
          'RECOVERY',
          nowMs,
          RECOVERY_MAX_FAILURES,
          RECOVERY_WINDOW_MS,
          RECOVERY_LOCK_MS
        );
        await logAudit(tx, 'RECOVERY_FAILED', 'OWNER', 1, undefined, nowMs);
        if (rec.lockedUntil) {
          return {
            ok: false as const,
            errorKey: 'err_too_many_attempts',
            params: { minutes: minutesUntil(rec.lockedUntil, nowMs) },
          };
        }
        return { ok: false as const, errorKey: 'err_recovery_invalid' };
      }
      await this.clearThrottle(tx, 'RECOVERY');
      const rawToken = toHex(await this.crypto.randomBytes(32));
      const tokenHash = await this.crypto.sha256Hex(utf8Encode(rawToken));
      await tx.run('UPDATE password_resets SET used_at = ? WHERE used_at IS NULL', [nowMs]);
      await tx.run('INSERT INTO password_resets (token_hash, created_at, expires_at, used_at) VALUES (?, ?, ?, NULL)', [
        tokenHash,
        nowMs,
        nowMs + RESET_TOKEN_TTL_MS,
      ]);
      await logAudit(tx, 'PASSWORD_RESET_AUTHORIZED', 'OWNER', 1, undefined, nowMs);
      return { ok: true as const, resetToken: rawToken };
    });
    if (!result.ok) this.throwIfFailure(result);
    return { resetToken: result.resetToken };
  }

  /**
   * Step 2 of recovery. Consumes the single-use reset authorization, changes
   * password (and optionally sets a new PIN), invalidates every session and
   * rotates the recovery code. Returns the new one-time recovery code.
   */
  async resetPassword(
    resetToken: string,
    newPassword: string,
    newPin?: string | null
  ): Promise<{ recoveryCode: string }> {
    validatePasswordStrength(newPassword);
    const pinValue = newPin && newPin.length > 0 ? newPin : null;
    if (pinValue) validatePinFormat(pinValue);
    const nowMs = this.now();
    const tokenHash = await this.crypto.sha256Hex(utf8Encode(String(resetToken ?? '')));
    const password = await this.hashNewSecret(newPassword);
    const pin = pinValue ? await this.hashNewSecret(pinValue) : null;
    const recovery = await this.generateRecoveryCode();
    const recoveryHashed = await this.hashNewSecret(recovery.normalized);

    const result = await this.db.transaction(async (tx) => {
      const lockUntil = await this.activeLock(tx, 'RESET_COMPLETE', nowMs);
      if (lockUntil) {
        return {
          ok: false as const,
          errorKey: 'err_too_many_attempts',
          params: { minutes: minutesUntil(lockUntil, nowMs) },
        };
      }
      const owner = await this.readOwner(tx);
      const resetRow = owner
        ? await tx.get<{ id: number }>(
            'SELECT id FROM password_resets WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?',
            [tokenHash, nowMs]
          )
        : null;
      if (!resetRow) {
        const rec = await this.recordFailure(
          tx,
          'RESET_COMPLETE',
          nowMs,
          RESET_MAX_FAILURES,
          RESET_WINDOW_MS,
          RESET_LOCK_MS
        );
        await logAudit(tx, 'PASSWORD_RESET_REJECTED', 'OWNER', 1, undefined, nowMs);
        if (rec.lockedUntil) {
          return {
            ok: false as const,
            errorKey: 'err_too_many_attempts',
            params: { minutes: minutesUntil(rec.lockedUntil, nowMs) },
          };
        }
        return { ok: false as const, errorKey: 'err_reset_token_invalid' };
      }
      await tx.run(
        `UPDATE owner_account SET
           password_hash = ?, password_salt = ?,
           pin_hash = ?, pin_salt = ?, pin_enabled = ?,
           recovery_hash = ?, recovery_salt = ?, recovery_rotated_at = ?,
           updated_at = ?
         WHERE id = 1`,
        [
          password.hash,
          password.saltHex,
          pin?.hash ?? null,
          pin?.saltHex ?? null,
          pin ? 1 : 0,
          recoveryHashed.hash,
          recoveryHashed.saltHex,
          nowMs,
          nowMs,
        ]
      );
      await tx.run('UPDATE password_resets SET used_at = ? WHERE used_at IS NULL', [nowMs]);
      await tx.run('DELETE FROM app_session WHERE id = 1');
      await tx.run('DELETE FROM auth_throttle');
      await logAudit(tx, 'PASSWORD_RESET_COMPLETED', 'OWNER', 1, { pinEnabled: Boolean(pin) }, nowMs);
      return { ok: true as const, recoveryCode: recovery.formatted };
    });
    if (!result.ok) this.throwIfFailure(result);
    return { recoveryCode: result.recoveryCode };
  }

  /** Updates last activity timestamp at most as often as the caller invokes it. */
  async touchSession(): Promise<void> {
    await this.db.run('UPDATE app_session SET last_active_at = ? WHERE id = 1 AND locked = 0', [this.now()]);
  }
}
