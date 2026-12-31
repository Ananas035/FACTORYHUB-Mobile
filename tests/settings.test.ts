import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createTestContext, expectAppError, fakePng } from './helpers/fixtures';

const DAY = 24 * 60 * 60 * 1000;

test('app settings defaults, validation and backup reminders', async () => {
  const ctx = await createTestContext();
  const { settings } = ctx.services;

  assert.equal(await settings.getLanguage(), 'ar');
  await settings.setLanguage('en');
  assert.equal(await settings.getLanguage(), 'en');
  await settings.setLanguage('fr' as never);
  assert.equal(await settings.getLanguage(), 'ar');

  assert.equal(await settings.getAutoLockTimeout(), 1);
  await settings.setAutoLockTimeout(30);
  assert.equal(await settings.getAutoLockTimeout(), 30);
  await expectAppError(settings.setAutoLockTimeout(2 as never), 'err_invalid_input');

  assert.equal(await settings.getBackupReminderDays(), 7);
  const overdue = await settings.isBackupDue();
  assert.deepEqual(overdue, { due: true, neverBackedUp: true, lastBackupAt: null, reminderDays: 7 });

  await settings.setBackupReminderDays(0);
  assert.equal((await settings.isBackupDue()).due, false);
  await expectAppError(settings.setBackupReminderDays(-1), 'err_invalid_input');

  await settings.setBackupReminderDays(7);
  await settings.markBackupCompleted(ctx.clock.now);
  const fresh = await settings.isBackupDue();
  assert.equal(fresh.due, false);
  assert.equal(fresh.neverBackedUp, false);
  assert.equal(fresh.lastBackupAt, ctx.clock.now);

  ctx.clock.advance(7 * DAY - 1);
  assert.equal((await settings.isBackupDue()).due, false);
  ctx.clock.advance(2);
  assert.equal((await settings.isBackupDue()).due, true);
  await ctx.db.close();
});

test('configurable numbering updates prefixes, next values and padding', async () => {
  const ctx = await createTestContext();
  const { sequences, customers, settings } = ctx.services;

  const initial = await sequences.list();
  assert.equal(initial.length, 5);
  const byName = new Map(initial.map((row) => [row.name, row]));
  assert.equal(byName.get('customer')?.nextCode, '100');
  assert.equal(byName.get('invoice')?.nextCode, 'INV-0001');
  assert.equal(byName.get('return')?.nextCode, 'RET-0001');
  assert.equal(byName.get('payment')?.nextCode, 'PAY-0001');
  assert.equal(byName.get('check')?.nextCode, 'CHK-0001');
  assert.equal(await sequences.peekNextCode('invoice'), 'INV-0001');

  const updated = await sequences.update('customer', { prefix: 'C-', nextValue: 500, padding: 5 });
  assert.equal(updated.nextCode, 'C-00500');
  assert.equal(await sequences.peekNextCode('customer'), 'C-00500');

  const created = await customers.create({
    name: 'First',
    showroomName: 'Main',
    mobile: '01000000001',
    address: 'Cairo',
  });
  assert.equal(created.code, 'C-00500');
  assert.equal(await sequences.peekNextCode('customer'), 'C-00501');

  // Cannot move numbering onto an already issued code.
  await expectAppError(
    sequences.update('customer', { prefix: 'C-', nextValue: 500, padding: 5 }),
    'err_sequence_code_exists'
  );
  await expectAppError(
    sequences.update('invoice', { prefix: 'BAD\n', nextValue: 1, padding: 4 }),
    'err_sequence_prefix_invalid'
  );
  await expectAppError(
    sequences.update('invoice', { prefix: 'INV-', nextValue: 0, padding: 4 }),
    'err_sequence_next_invalid'
  );
  await expectAppError(
    sequences.update('invoice', { prefix: 'INV-', nextValue: 1, padding: 13 }),
    'err_sequence_padding_invalid'
  );
  await expectAppError(sequences.update('unknown' as never, { prefix: '', nextValue: 1, padding: 0 }), 'err_invalid_input');

  const audit = await settings.listAudit(10);
  assert.ok(audit.some((entry) => entry.action === 'SEQUENCE_UPDATED' && entry.entityId === 'customer'));
  await ctx.db.close();
});

test('factory profile validation, logo lifecycle and attachment encryption payload', async () => {
  const ctx = await createTestContext();
  const { factory, attachments, settings } = ctx.services;

  assert.equal(await factory.getProfile(), null);
  await expectAppError(
    factory.saveProfile({ factoryName: '', managerName: '', phone: '01000000000', address: '', email: '' }),
    'fac_error_required'
  );
  await expectAppError(
    factory.saveProfile({ factoryName: 'Factory', managerName: '', phone: '010000000000', address: '', email: '' }),
    'fac_error_phone_long'
  );
  await expectAppError(
    factory.saveProfile({ factoryName: 'Factory', managerName: '', phone: '0100', address: '', email: 'bad-email' }),
    'fac_error_invalid_email'
  );
  await expectAppError(
    factory.saveProfile({
      factoryName: 'Factory',
      managerName: '',
      phone: '0100',
      address: '',
      email: '',
      logo: { bytes: new Uint8Array([1, 2, 3, 4]), mimeType: 'image/png', fileName: 'x.png' },
    }),
    'err_image_type'
  );

  const png = fakePng(24);
  const saved = await factory.saveProfile({
    factoryName: '  Delta Factory ',
    managerName: 'Manager',
    phone: '01012345678',
    address: 'Industrial Zone',
    email: 'INFO@FACTORY.EXAMPLE',
    logo: { bytes: png, mimeType: 'image/png', fileName: 'logo.png' },
  });
  assert.equal(saved.factoryName, 'Delta Factory');
  assert.equal(saved.email, 'info@factory.example');
  assert.ok(saved.logoAttachmentId !== null);

  const logoId = saved.logoAttachmentId as number;
  const dataUri = await attachments.getDataUri(logoId);
  assert.ok(dataUri?.startsWith('data:image/png;base64,'));
  assert.equal(dataUri, `data:image/png;base64,${Buffer.from(png).toString('base64')}`);

  // Updating without a logo keeps the existing one.
  const withoutLogo = await factory.saveProfile({
    factoryName: 'Delta Factory 2',
    managerName: 'Manager 2',
    phone: '01012345678',
    address: 'Industrial Zone',
    email: '',
  });
  assert.equal(withoutLogo.logoAttachmentId, logoId);
  assert.equal(withoutLogo.email, '');

  // Explicit removal clears both profile reference and attachment row.
  const removed = await factory.saveProfile({
    factoryName: 'Delta Factory 2',
    managerName: 'Manager 2',
    phone: '01012345678',
    address: 'Industrial Zone',
    email: '',
    removeLogo: true,
  });
  assert.equal(removed.logoAttachmentId, null);
  assert.equal(await attachments.getDataUri(logoId), null);
  const attachmentCount = await ctx.db.get<{ count: number }>('SELECT COUNT(*) AS count FROM attachments');
  assert.equal(attachmentCount?.count, 0);

  const oversized = new Uint8Array(3 * 1024 * 1024 + 1);
  oversized.set(fakePng(0), 0);
  await expectAppError(
    factory.saveProfile({
      factoryName: 'Delta Factory 2',
      managerName: '',
      phone: '01012345678',
      address: '',
      email: '',
      logo: { bytes: oversized, mimeType: 'image/png', fileName: 'big.png' },
    }),
    'fac_error_logo_size'
  );

  const audit = await settings.listAudit(20);
  assert.ok(audit.some((entry) => entry.action === 'FACTORY_PROFILE_CREATED'));
  assert.ok(audit.some((entry) => entry.action === 'FACTORY_PROFILE_UPDATED'));
  await ctx.db.close();
});
