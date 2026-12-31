/**
 * Shared test fixtures. Every test creates an isolated in-memory database;
 * nothing here is ever bundled into the production APK.
 */
import { applyMigrations } from '../../src/db/schema';
import { AccountService } from '../../src/services/accounts';
import { AttachmentService } from '../../src/services/attachments';
import { AuthService } from '../../src/services/auth';
import { CustomerService } from '../../src/services/customers';
import { FactoryProfileService } from '../../src/services/factoryProfile';
import { InventoryService } from '../../src/services/inventory';
import { InvoiceService } from '../../src/services/invoices';
import { ProductService } from '../../src/services/products';
import { ReportService } from '../../src/services/reports';
import { ReturnService } from '../../src/services/returns';
import { SequenceService, SettingsService } from '../../src/services/settings';
import { nodeCrypto } from './nodeCrypto';
import { NodeSqlDb } from './nodeSqlDb';

export interface TestClock {
  now: number;
  advance(ms: number): void;
}

export function createClock(initialIso = '2026-03-15T10:00:00.000Z'): TestClock {
  const clock: TestClock = {
    now: Date.parse(initialIso),
    advance(ms: number) {
      this.now += ms;
    },
  };
  return clock;
}

export function createServices(db: NodeSqlDb, clock: TestClock) {
  const now = () => clock.now;
  const settings = new SettingsService(db, now);
  const sequences = new SequenceService(db, now);
  const customers = new CustomerService(db, now);
  const products = new ProductService(db, nodeCrypto, now);
  const inventory = new InventoryService(db, products);
  const invoices = new InvoiceService(db, now);
  const returns = new ReturnService(db, now);
  const accounts = new AccountService(db, customers, now);
  const reports = new ReportService(db, invoices, returns, customers, now);
  const factory = new FactoryProfileService(db, nodeCrypto, now);
  const attachments = new AttachmentService(db, nodeCrypto);
  const auth = new AuthService(db, nodeCrypto, now);
  return {
    settings,
    sequences,
    customers,
    products,
    inventory,
    invoices,
    returns,
    accounts,
    reports,
    factory,
    attachments,
    auth,
  };
}

export type TestServices = ReturnType<typeof createServices>;

export interface TestContext {
  db: NodeSqlDb;
  clock: TestClock;
  services: TestServices;
}

export async function createTestContext(initialIso?: string): Promise<TestContext> {
  const db = new NodeSqlDb();
  await applyMigrations(db);
  const clock = createClock(initialIso);
  const services = createServices(db, clock);
  return { db, clock, services };
}

export const OWNER_SETUP = {
  name: 'Owner One',
  email: 'owner@example.com',
  phone: '01012345678',
  password: 'Factory123',
  pin: '123456',
  autoLockTimeout: 1 as const,
};

export async function setupTestOwner(ctx: TestContext, overrides: Partial<typeof OWNER_SETUP> = {}) {
  const input = { ...OWNER_SETUP, ...overrides };
  const result = await ctx.services.auth.setupOwner(input);
  const owner = await ctx.services.auth.completeSetup();
  return { owner, recoveryCode: result.recoveryCode };
}

/** Minimal valid PNG signature + padding bytes; accepted by image validation. */
export function fakePng(extraBytes = 16): Uint8Array {
  const bytes = new Uint8Array(8 + extraBytes);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  for (let i = 8; i < bytes.length; i += 1) bytes[i] = i;
  return bytes;
}

export async function expectAppError(promise: Promise<unknown>, key: string): Promise<void> {
  try {
    await promise;
  } catch (error) {
    const actual = (error as { key?: string; message?: string })?.key ?? (error as Error)?.message;
    if (actual !== key) {
      throw new Error(`Expected AppError key "${key}" but received "${String(actual)}"`);
    }
    return;
  }
  throw new Error(`Expected AppError "${key}" but the call succeeded`);
}
