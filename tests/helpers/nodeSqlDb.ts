/**
 * Node-based SqlDb adapter for automated tests. Backed by node:sqlite
 * (DatabaseSync) on an in-memory/temporary database only. Implements nested
 * transactions with SAVEPOINTs so service code can use transactions exactly as
 * it does on device.
 */
import { DatabaseSync } from 'node:sqlite';

import type { SqlDb, SqlParams, SqlRunResult, SqlValue } from '../../src/db/types';

interface RawStatement {
  run(...params: unknown[]): { changes: number | bigint; lastInsertRowid: number | bigint };
  get(...params: unknown[]): unknown;
  all(...params: unknown[]): unknown[];
}

function bindParams(params?: SqlParams): unknown[] {
  return (params ?? []).map((value: SqlValue) => {
    if (value instanceof Uint8Array) {
      return Buffer.from(value.buffer, value.byteOffset, value.byteLength);
    }
    return value;
  });
}

function cloneRow<T>(row: unknown): T {
  if (row && typeof row === 'object') {
    return { ...(row as Record<string, unknown>) } as T;
  }
  return row as T;
}

export class NodeSqlDb implements SqlDb {
  readonly raw: DatabaseSync;
  private savepointSeq = 0;
  private txDepth = 0;
  private queue: Promise<void> = Promise.resolve();

  constructor(raw?: DatabaseSync) {
    this.raw = raw ?? new DatabaseSync(':memory:');
    this.raw.exec('PRAGMA foreign_keys = ON;');
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queue.then(task, task);
    this.queue = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  }

  private statement(sql: string): RawStatement {
    return this.raw.prepare(sql) as unknown as RawStatement;
  }

  async exec(sql: string): Promise<void> {
    this.raw.exec(sql);
  }

  async run(sql: string, params?: SqlParams): Promise<SqlRunResult> {
    const result = this.statement(sql).run(...bindParams(params));
    return {
      changes: Number(result.changes),
      lastInsertRowid: Number(result.lastInsertRowid),
    };
  }

  async get<T>(sql: string, params?: SqlParams): Promise<T | null> {
    const row = this.statement(sql).get(...bindParams(params));
    return row === undefined || row === null ? null : cloneRow<T>(row);
  }

  async all<T>(sql: string, params?: SqlParams): Promise<T[]> {
    const rows = this.statement(sql).all(...bindParams(params));
    return rows.map((row) => cloneRow<T>(row));
  }

  async transaction<T>(fn: (tx: SqlDb) => Promise<T>): Promise<T> {
    // Top-level transactions are serialized like the production ExpoSqlDb
    // adapter (BEGIN IMMEDIATE queue); nested calls inside an active
    // transaction reuse the same connection through a SAVEPOINT.
    if (this.txDepth === 0) {
      return this.enqueue(() => this.runSavepoint(fn));
    }
    return this.runSavepoint(fn);
  }

  private async runSavepoint<T>(fn: (tx: SqlDb) => Promise<T>): Promise<T> {
    const name = `fh_sp_${++this.savepointSeq}`;
    this.raw.exec(`SAVEPOINT ${name}`);
    this.txDepth += 1;
    try {
      const result = await fn(this);
      this.raw.exec(`RELEASE ${name}`);
      return result;
    } catch (error) {
      try {
        this.raw.exec(`ROLLBACK TO ${name}`);
        this.raw.exec(`RELEASE ${name}`);
      } catch {
        // Preserve the original failure.
      }
      throw error;
    } finally {
      this.txDepth -= 1;
    }
  }

  async close(): Promise<void> {
    this.raw.close();
  }
}
