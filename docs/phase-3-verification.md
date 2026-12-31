# Phase 3 — Full Application Verification Report

Date: 2026-12-25 (local build machine time)
App: FACTORYHUB Mobile (`com.factoryhub.mobile`, label `FACTORYHUB`, version `1.0.0`, versionCode `1`)
Stack: Expo SDK 58 / React Native 0.88.2 / TypeScript strict, Hermes, New Architecture, offline-only
Release keystore certificate SHA-256: `cdd0928e0f8f57a35d0ba198b09a2bb5034443e4315257f290ff78198f44a77e`

## Final production artifact

| Field | Value |
|-------|-------|
| File | `dist/FACTORYHUB-1.0.0-release-arm64-v8a.apk` |
| Size | 48,608,745 bytes (~46.4 MiB) |
| SHA-256 | `44fed8e5380ebb18787431e95515969b4a9ee4660c522d1a3a26e59e60582504` |
| Native ABI | `arm64-v8a` only (24 `.so` files, all under `lib/arm64-v8a/`) |
| minSdk / targetSdk | 24 / 36 |
| Signature | APK Signature Scheme v2 verified (`apksigner verify`), 1 signer, RSA |
| Permissions | `USE_BIOMETRIC`, `USE_FINGERPRINT`, `VIBRATE`, `com.factoryhub.mobile.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION` — no `INTERNET`, no network/storage/camera/mic/overlay permissions |
| Bundle | `assets/index.android.bundle` (Hermes bytecode) + 6 bundled font files + `assets/app.config`; no `.db`, `.sqlite`, `.factoryhub`, CSV or fixture assets |
| Suspicious entries | None matching `test`, `fixture`, `seed`, `demo`, `mock`, `sample`, `poc` inside the APK |

The temporary x86_64 emulator APK used for E2E was removed from `dist/`; only the arm64 production APK remains.

## Code quality gates

- `npx tsc --noEmit` — passed (0 errors).
- `node scripts/run-tests.mjs` — **38 passed, 0 failed** (Node 24 `node:test`, `node:sqlite` in-memory/temporary DBs, native `argon2Sync`; tests are compiled to git-ignored `.test-build/` and are never bundled into the APK).
  - `tests/schema.test.ts` — schema, constraints, immutability triggers, empty-by-default database.
  - `tests/domain.test.ts` — money/date/validation helpers.
  - `tests/auth.test.ts` — setup, login, lock/unlock, password/PIN rotation, recovery reset + rotation, rate limits, logout.
  - `tests/business.test.ts` — customers/products/inventory/invoices/returns/payments/checks/archiving rules, snapshots, caps, statements.
  - `tests/backup.test.ts` — `.factoryhub` container, encryption, manifest/checksum, excludes auth, restore validation + atomic swap + rollback.
  - `tests/settings.test.ts` — numbering sequences (configurable starting values), factory profile, backup reminder, audit log.
  - `tests/print.test.ts` — HTML/PDF layout and escaping, Arabic RTL/branding.
  - `tests/i18n.test.ts` — EN/AR key parity and interpolation.
- No seed/demo/mock/fake/sample/fixture/POC code, no debug logging (`console.log`/`console.error`) in `app/` or `src/`; no `[FH_DEBUG_*]` markers remain.

## Emulator end-to-end verification (Android 36 x86_64, airplane mode ON)

Release-built APKs, real UI flows via adb/uiautomator, airplane mode confirmed ON throughout.

### Fresh setup, empty states, offline
- First launch after install showed **empty** dashboard (0 customers, 0 invoices, 0 stock, 0 returns) with no seeded/demo data.
- Owner setup (single local owner, no roles/staff): validation errors, info step, optional 6-digit PIN, biometrics-unavailable message on non-enrolled emulator, default auto-lock 1 minute, one-time recovery code with copy button and mandatory acknowledgement checkbox, finish setup.
- Empty states verified on Accounts, Products/Inventory, Invoices, Returns, Dashboard.
- Language switch Arabic RTL ↔ English LTR verified across empty and populated screens; direction-aware layouts, bottom-tab mirroring, numbers with `ج.م`/`EGP`.
- Offline note shown on auth/lock/more screens; no network permission in APK.

### Numbering, factory profile, products, customers
- Numbering screen showed defaults (`customer=100`, others `1`); changed customer prefix `CUST-`, next `250`, padding `4`; newly created customer received `CUST-0250`.
- Factory profile saved with logo upload (image stored in SQLite attachment, validated size/type).
- Customer create/edit/hard-delete (unreferenced) verified; delete confirmation now distinguishes archive vs permanent delete.
- Product create with initial stock (`ADD` from 0), price, colors; product update price/stock produced `ADJUSTMENT` movement and audit entries; delete on referenced model archived it; archived model excluded from invoice picker and stock editing, while remaining invoice items stayed returnable.

### Invoices, returns, payments, checks, statements
- Invoice creation with duplicate line aggregation, price snapshot, confirmation dialog, immutable issued invoice `INV-0001` (1,451.50 EGP), PDF export (`Invoice-INV-0001.pdf` share sheet), Android Print dialog.
- Return flow: original invoice price, cumulative returned-quantity cap; error message uses correct `available` value (`Return quantity for Summer Floral Blouse exceeds the returnable amount (1)`); archived-product return verified (`RET-0002`, archived `Classic Linen Shirt`, 200.00 EGP); return detail label `Code: 1006 • Invoice INV-0001` (no trailing bullet); return PDF `Return-RET-0001.pdf` export/share.
- Customer detail totals reconciled: Invoice Value 2,152.50; Return Value 1,101.00; Total Paid 500.50; Amount Due 551.00; pieces/statement rows/totals correct. Statement PDF export `Statement-CUST-0250-all.pdf`.
- Cash payment: over-balance validation message; partial payment `PAY-0001` 300.00; later `PAY-0003` 100.00; confirmation dialogs; remaining balance updates.
- Check registration + collection: over-balance validation; `CHK-0001` collected as `PAY-0002` with `جهة الإصدار:` notes and issuer/bank/date; double collection prevented (Collect disappears/changes state).
- Second invoice `INV-0002` (2 × Summer Floral Blouse = 701.00) after restored archive scenario.
- Archived customer: banner shown; excluded from new-invoice customer list ("No customers are available to create an invoice"); payment on archived customer succeeded (Total Paid 500.50, balance reduced), confirming settlement is allowed while new invoicing is blocked.
- Activity log records real audit entries (`OWNER_SETUP`, `SETUP_COMPLETE`, `CUSTOMER_*`, `PRODUCT_*`, `INVOICE_*`, `RETURN_*`, `PAYMENT_*`, `CHECK_REGISTERED`, `CHECK_COLLECTED`, `BACKUP_CREATED`, `BACKUP_RESTORED`, `APP_LOCKED`, `UNLOCK_PIN_FAILED`, `UNLOCK_PIN`).

### Authentication & security
- Password change via Security & lock (wrong current password shows error; correct update applies; login with new password verified).
- Sign out requires current password (wrong password → `Current password is incorrect`); successful sign-out returns to login screen.
- Login: wrong password shows generic `The email or password is incorrect`; correct credentials enter app.
- Lock screen: wrong PIN shows `Incorrect PIN. Attempts remaining: 4`; correct PIN unlocks; auto-lock triggered after leaving app for 1 minute / external picker return; lock screen in Arabic and English.
- Forgot password: identifier + linked phone + recovery code; wrong phone/code → generic `Recovery details are incorrect`; correct details → new password + optional PIN screen → reset complete shows **new rotated recovery code**; login with new password succeeded; PIN was disabled after reset and was re-enabled later with a new PIN.
- Recovery code regeneration from Security & lock (requires current password) shows new code in modal; must acknowledge (now whole row toggles the switch) before dismissing.
- SQLCipher DB verified encrypted at rest; wrong passphrase restore rejected; missing DB key cannot decrypt.

### Backup & restore (passphrase-encrypted `.factoryhub`)
- Create backup: Argon2id + SQLCipher encrypted container; summary 42 records (1 customer, 2 models, 2 invoices, 2 returns, 3 payments, 1 check, 1 attachment) at 256.7 KB; `Last successful backup` label + timestamp displayed correctly; backup status changes to up to date.
- Share / Save as: Android share sheet opens with `FACTORYHUB-backup-20261225-120456.factoryhub`.
- Save to folder: StorageAccessFramework folder picker → selected `Download/FACTORYHUB` → file written (`262,855` bytes visible via adb).
- Restore:
  - Invalid file `bad.factoryhub` → `The selected file is not a valid FACTORYHUB backup`, data untouched.
  - Wrong passphrase → `Incorrect passphrase or corrupted backup`, data untouched.
  - Correct passphrase (twice, on two builds) → confirmation dialog → success; live data replaced (factory phone marker `99` reverted to `01023456789`; restored customer/products/invoices/returns/payments/checks/statement totals); device owner credentials/PIN/session preserved (auth merged); after force-stop/restart data persisted and only `factoryhub.db` remained in the SQLite directory.
- **Bugs found and fixed during E2E:**
  1. Restore crashed because `expo-file-system` `File` requires `file://` URIs while expo-sqlite `databasePath` is a plain path (added `toFileUri()`).
  2. Successful restore deleted the live database because `File.move()` mutated the staged file URI to the live path and cleanup then deleted it; cleanup now targets the original staging path and rollback/no-delete ordering verified.
  3. Stale temp SQLCipher files left by interrupted backup/restore were never cleaned; startup now removes `fh-export-*`, `fh-export-out-*`, `fh-restore-src-*`, `fh-restore-stage-*`, `fh-restore-rollback-*` after the live DB opens, and recovers from a rollback snapshot if the live DB file is missing after a crash during swap.
  4. Backup i18n copy fixes: `Selected file: {name}` interpolation, `Last successful backup` literal `{date}`, delete confirmation now shows only the applicable archive or delete text (`isReferenced` checks).
  5. Earlier UI fixes carried into final build: SQLCipher transaction second-connection crash, sheet auto-height clipping, duplicate required asterisks, numeric field select-on-focus, product delete title, return reference trailing bullet, statement quantity unit, logout error mapping, recovery toggle row pressability.

### Arabic RTL populated screens
- Populated Dashboard, Accounts list, Archived customer detail, statement rows, and More menu verified in Arabic; mirrored tab bar and icons, right-aligned text, translated labels, EGP→`ج.م`, correct `Archived`/`مؤرشف` filters.

## Deferred to physical device (realme 12 Pro, arm64)

The physical device was not connected during verification; the following remain to be confirmed on-device using the final arm64 APK:
- Install via package installer from USB / Downloads with airplane mode ON, and update-in-place preserving encrypted data.
- Enrolled fingerprint `BiometricPrompt` unlock and disable flow (emulator had no enrolled biometrics; native capability check passed in Phase 2).
- Share/Save-to-folder and DocumentsUI picker behavior on realme/ColorOS (Android 14/15) storage UI.
- Local PDF print service and real thermal/A4 printing output.
- Performance/responsiveness of Argon2id, backup and restore on the device's arm64 CPU.

## Usage notes

- Save to folder uses Android's folder picker, which does not allow granting the root of `Download` on Android 11+; select or create a subfolder (for example `Download/FACTORYHUB`) as verified.
- Backup metadata records only business tables + sequences + attachments + business settings (language, backup reminder); owner credentials, PIN/biometrics/recovery and sessions are excluded, and a device's own auth is preserved on restore.
- Losing password, PIN and recovery code makes the data unrecoverable unless an encrypted backup plus its passphrase exist; this is stated on setup, recovery and security screens.
