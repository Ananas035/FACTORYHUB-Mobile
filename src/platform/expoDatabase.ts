import * as SQLite from 'expo-sqlite';

import type { SqlDb, SqlParams, SqlRunResult } from '../db/types';

/**
 * SQLCipher note: expo-sqlite's `withExclusiveTransactionAsync` opens a brand
 * new connection to the same file, which would be unkeyed and therefore see an
 * encrypted database as "file is not a database" (SQLITE_NOTADB). All
 * transactions therefore run on the existing keyed connection with
 * BEGIN IMMEDIATE / COMMIT / ROLLBACK, serialized through one queue so two
 * transactions can never interleave on the shared connection.
 */
function bindParams(params: SqlParams): SQLite.SQLiteBindParams {
  return params.map((value) => {
    if (value instanceof Uint8Array) {
      // expo-sqlite accepts typed arrays; keeping the same view avoids copies.
      return value as unknown as SQLite.SQLiteBindValue;
    }
    return value as SQLite.SQLiteBindValue;
  });
}

class TxSqlDb implements SqlDb {
  private savepoint = 0;

  constructor(private readonly raw: SQLite.SQLiteDatabase) {}

  async exec(sql: string): Promise<void> {
    await this.raw.execAsync(sql);
  }

  async run(sql: string, params: SqlParams = []): Promise<SqlRunResult> {
    const result = await this.raw.runAsync(sql, bindParams(params));
    return {
      changes: Number(result.changes),
      lastInsertRowid: Number(result.lastInsertRowId),
    };
  }

  async get<T>(sql: string, params: SqlParams = []): Promise<T | null> {
    return (await this.raw.getFirstAsync<T>(sql, bindParams(params))) ?? null;
  }

  async all<T>(sql: string, params: SqlParams = []): Promise<T[]> {
    return this.raw.getAllAsync<T>(sql, bindParams(params));
  }

  async transaction<T>(fn: (tx: SqlDb) => Promise<T>): Promise<T> {
    const name = `fh_sp_${++this.savepoint}`;
    await this.raw.execAsync(`SAVEPOINT ${name};`);
    try {
      const result = await fn(this);
      await this.raw.execAsync(`RELEASE ${name};`);
      return result;
    } catch (error) {
      try {
        await this.raw.execAsync(`ROLLBACK TO ${name};`);
        await this.raw.execAsync(`RELEASE ${name};`);
      } catch {
        // Preserve the original failure.
      }
      throw error;
    }
  }

  async close(): Promise<void> {
    // Nested transaction never owns the underlying connection.
  }
}

/**
 * Adapts expo-sqlite's SQLiteDatabase surface to the minimal SqlDb port used
 * by all services, keeping every statement on the keyed SQLCipher connection.
 */
export class ExpoSqlDb implements SqlDb {
  private queue: Promise<void> = Promise.resolve();

  constructor(
    private readonly raw: SQLite.SQLiteDatabase,
    private readonly ownsConnection = true
  ) {}

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queue.then(task, task);
    this.queue = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  }

  async exec(sql: string): Promise<void> {
    await this.enqueue(() => this.raw.execAsync(sql));
  }

  async run(sql: string, params: SqlParams = []): Promise<SqlRunResult> {
    return this.enqueue(async () => {
      const result = await this.raw.runAsync(sql, bindParams(params));
      return {
        changes: Number(result.changes),
        lastInsertRowid: Number(result.lastInsertRowId),
      };
    });
  }

  async get<T>(sql: string, params: SqlParams = []): Promise<T | null> {
    return this.enqueue(
      async () => (await this.raw.getFirstAsync<T>(sql, bindParams(params))) ?? null
    );
  }

  async all<T>(sql: string, params: SqlParams = []): Promise<T[]> {
    return this.enqueue(() => this.raw.getAllAsync<T>(sql, bindParams(params)));
  }

  async transaction<T>(fn: (tx: SqlDb) => Promise<T>): Promise<T> {
    return this.enqueue(async () => {
      await this.raw.execAsync('BEGIN IMMEDIATE;');
      const tx = new TxSqlDb(this.raw);
      try {
        const result = await fn(tx);
        await this.raw.execAsync('COMMIT;');
        return result;
      } catch (error) {
        try {
          await this.raw.execAsync('ROLLBACK;');
        } catch {
          // Preserve the original failure.
        }
        throw error;
      }
    });
  }

  async close(): Promise<void> {
    if (!this.ownsConnection) return;
    await this.enqueue(async () => {
      try {
        await this.raw.closeAsync();
      } catch {
        // Closing an already closed connection is safe to ignore.
      }
    });
  }
}
