import type { SqlDb } from '../db/types';
import { AUTO_LOCK_OPTIONS, type AutoLockTimeout, type Language, type SequenceConfig, type SequenceName } from '../domain/types';
import { AppError } from '../domain/errors';
import { SEQUENCE_NAMES } from '../domain/types';

export async function logAudit(
  tx: SqlDb,
  action: string,
  entityType: string | null,
  entityId: string | number | null,
  details?: Record<string, unknown>,
  nowMs: number = Date.now()
): Promise<void> {
  await tx.run(
    'INSERT INTO audit_log (action, entity_type, entity_id, details, created_at) VALUES (?, ?, ?, ?, ?)',
    [
      action,
      entityType,
      entityId === null || entityId === undefined ? null : String(entityId),
      details ? JSON.stringify(details) : null,
      nowMs,
    ]
  );
}

export async function setSettingRaw(tx: SqlDb, key: string, value: string, nowMs: number): Promise<void> {
  await tx.run(
    `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    [key, value, nowMs]
  );
}

export class SettingsService {
  constructor(private readonly db: SqlDb, private readonly now: () => number = Date.now) {}

  async get(key: string): Promise<string | null> {
    const row = await this.db.get<{ value: string }>('SELECT value FROM app_settings WHERE key = ?', [key]);
    return row?.value ?? null;
  }

  async set(key: string, value: string): Promise<void> {
    await this.db.run(
      `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      [key, value, this.now()]
    );
  }

  async getLanguage(): Promise<Language> {
    return (await this.get('language')) === 'en' ? 'en' : 'ar';
  }

  async setLanguage(language: Language): Promise<void> {
    await this.set('language', language === 'en' ? 'en' : 'ar');
  }

  async getAutoLockTimeout(): Promise<AutoLockTimeout> {
    const row = await this.db.get<{ value: string }>("SELECT value FROM app_settings WHERE key = 'auto_lock_timeout'");
    const parsed = Number(row?.value);
    return (AUTO_LOCK_OPTIONS as number[]).includes(parsed) ? (parsed as AutoLockTimeout) : 1;
  }

  async setAutoLockTimeout(value: AutoLockTimeout): Promise<void> {
    if (!(AUTO_LOCK_OPTIONS as number[]).includes(value)) {
      throw new AppError('err_invalid_input');
    }
    await this.set('auto_lock_timeout', String(value));
  }

  /** 0 disables reminders, otherwise number of days between backup reminders. */
  async getBackupReminderDays(): Promise<number> {
    const row = await this.db.get<{ value: string }>("SELECT value FROM app_settings WHERE key = 'backup_reminder_days'");
    const parsed = Number(row?.value);
    if (Number.isInteger(parsed) && parsed >= 0 && parsed <= 365) return parsed;
    return 7;
  }

  async setBackupReminderDays(days: number): Promise<void> {
    if (!Number.isInteger(days) || days < 0 || days > 365) {
      throw new AppError('err_invalid_input');
    }
    await this.set('backup_reminder_days', String(days));
  }

  async getLastBackupAt(): Promise<number | null> {
    const row = await this.db.get<{ value: string }>("SELECT value FROM app_settings WHERE key = 'last_backup_at'");
    const parsed = Number(row?.value);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  }

  async markBackupCompleted(nowMs: number): Promise<void> {
    await this.set('last_backup_at', String(nowMs));
  }

  async isBackupDue(): Promise<{ due: boolean; neverBackedUp: boolean; lastBackupAt: number | null; reminderDays: number }> {
    const reminderDays = await this.getBackupReminderDays();
    const lastBackupAt = await this.getLastBackupAt();
    if (reminderDays === 0) {
      return { due: false, neverBackedUp: lastBackupAt === null, lastBackupAt, reminderDays };
    }
    if (lastBackupAt === null) {
      return { due: true, neverBackedUp: true, lastBackupAt, reminderDays };
    }
    return {
      due: this.now() - lastBackupAt >= reminderDays * 24 * 60 * 60 * 1000,
      neverBackedUp: false,
      lastBackupAt,
      reminderDays,
    };
  }

  async listAudit(limit = 50): Promise<import('../domain/types').AuditEntry[]> {
    const safeLimit = Math.max(1, Math.min(500, Math.trunc(limit)));
    const rows = await this.db.all<{
      id: number;
      action: string;
      entity_type: string | null;
      entity_id: string | null;
      details: string | null;
      created_at: number;
    }>('SELECT id, action, entity_type, entity_id, details, created_at FROM audit_log ORDER BY id DESC LIMIT ?', [safeLimit]);
    return rows.map((row) => ({
      id: row.id,
      action: row.action,
      entityType: row.entity_type,
      entityId: row.entity_id,
      details: row.details,
      createdAt: row.created_at,
    }));
  }
}

export function formatSequenceCode(prefix: string, value: number, padding: number): string {
  const numeric = String(value);
  return `${prefix}${padding > 0 ? numeric.padStart(padding, '0') : numeric}`;
}

const SEQUENCE_TARGET: Record<SequenceName, { table: string; column: string; entityType: string }> = {
  customer: { table: 'customers', column: 'customer_code', entityType: 'CUSTOMER' },
  invoice: { table: 'invoices', column: 'invoice_number', entityType: 'INVOICE' },
  return: { table: 'returns', column: 'return_number', entityType: 'RETURN' },
  payment: { table: 'payments', column: 'payment_number', entityType: 'PAYMENT' },
  check: { table: 'checks', column: 'check_number', entityType: 'CHECK' },
};

export class SequenceService {
  constructor(private readonly db: SqlDb, private readonly now: () => number = Date.now) {}

  async list(): Promise<SequenceConfig[]> {
    const rows = await this.db.all<{ name: SequenceName; prefix: string; next_value: number; padding: number }>(
      'SELECT name, prefix, next_value, padding FROM sequences'
    );
    const byName = new Map(rows.map((row) => [row.name, row]));
    return SEQUENCE_NAMES.map((name) => {
      const row = byName.get(name);
      const prefix = row?.prefix ?? '';
      const nextValue = row?.next_value ?? 1;
      const padding = row?.padding ?? 4;
      return { name, prefix, nextValue, padding, nextCode: formatSequenceCode(prefix, nextValue, padding) };
    });
  }

  async peekNextCode(name: SequenceName): Promise<string> {
    const row = await this.db.get<{ prefix: string; next_value: number; padding: number }>(
      'SELECT prefix, next_value, padding FROM sequences WHERE name = ?',
      [name]
    );
    if (!row) throw new AppError('err_sequence_missing');
    return formatSequenceCode(row.prefix, row.next_value, row.padding);
  }

  async update(name: SequenceName, input: { prefix: string; nextValue: number; padding: number }): Promise<SequenceConfig> {
    if (!SEQUENCE_NAMES.includes(name)) throw new AppError('err_invalid_input');
    const prefix = String(input.prefix ?? '');
    const nextValue = Number(input.nextValue);
    const padding = Number(input.padding);
    if (prefix.length > 12 || /[\r\n\u0000-\u001f]/.test(prefix)) {
      throw new AppError('err_sequence_prefix_invalid');
    }
    if (!Number.isInteger(nextValue) || nextValue < 1 || nextValue > 9_999_999_999) {
      throw new AppError('err_sequence_next_invalid');
    }
    if (!Number.isInteger(padding) || padding < 0 || padding > 12) {
      throw new AppError('err_sequence_padding_invalid');
    }
    const code = formatSequenceCode(prefix, nextValue, padding);
    const target = SEQUENCE_TARGET[name];
    const nowMs = this.now();
    return this.db.transaction(async (tx) => {
      const collision = await tx.get<{ one: number }>(
        `SELECT 1 AS one FROM ${target.table} WHERE ${target.column} = ? LIMIT 1`,
        [code]
      );
      if (collision) throw new AppError('err_sequence_code_exists', { code });
      await tx.run('UPDATE sequences SET prefix = ?, next_value = ?, padding = ?, updated_at = ? WHERE name = ?', [
        prefix,
        nextValue,
        padding,
        nowMs,
        name,
      ]);
      await logAudit(tx, 'SEQUENCE_UPDATED', 'SEQUENCE', name, { prefix, nextValue, padding }, nowMs);
      return { name, prefix, nextValue, padding, nextCode: code };
    });
  }
}

/**
 * Generates and consumes the next document/customer number inside the caller's
 * transaction. Document numbers are unique snapshots once issued.
 */
export async function nextSequenceCode(tx: SqlDb, name: SequenceName, nowMs: number): Promise<string> {
  const row = await tx.get<{ prefix: string; next_value: number; padding: number }>(
    'SELECT prefix, next_value, padding FROM sequences WHERE name = ?',
    [name]
  );
  if (!row) throw new AppError('err_sequence_missing');
  const code = formatSequenceCode(row.prefix, row.next_value, row.padding);
  const result = await tx.run('UPDATE sequences SET next_value = next_value + 1, updated_at = ? WHERE name = ? AND next_value = ?', [
    nowMs,
    name,
    row.next_value,
  ]);
  if (result.changes !== 1) {
    throw new AppError('err_sequence_conflict');
  }
  return code;
}
