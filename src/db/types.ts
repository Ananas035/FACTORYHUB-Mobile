export type SqlValue = string | number | null | Uint8Array;
export type SqlParams = SqlValue[];

export interface SqlRunResult {
  changes: number;
  lastInsertRowid: number;
}

/**
 * Minimal database port shared by the native SQLCipher adapter and the
 * Node-based automated test adapter.
 */
export interface SqlDb {
  exec(sql: string): Promise<void>;
  run(sql: string, params?: SqlParams): Promise<SqlRunResult>;
  get<T>(sql: string, params?: SqlParams): Promise<T | null>;
  all<T>(sql: string, params?: SqlParams): Promise<T[]>;
  transaction<T>(fn: (tx: SqlDb) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}
