# Phase 4 — UI Redesign & Business Logic Enhancements

Date: 2026-12-27 (local build machine time)
App: FACTORYHUB Mobile (`com.factoryhub.mobile`, label `FACTORYHUB`, version `1.0.0`, versionCode `1`)
Stack: Expo SDK 58 / React Native 0.88.2 / TypeScript strict, Hermes, New Architecture, offline-only
Release keystore certificate SHA-256: `cdd0928e0f8f57a35d0ba198b09a2bb5034443e4315257f290ff78198f44a77e` (unchanged)

## Final production artifact

| Field | Value |
|-------|-------|
| File | `dist/FACTORYHUB-1.0.0-release-arm64-v8a.apk` |
| Size | 48,607,769 bytes (~46.36 MiB) |
| SHA-256 | `57a2d5794c8719ba3049bda594bbc6ffb210eb3e2380b5ce03af1374468ede6f` |
| Package / version | `com.factoryhub.mobile` / versionCode 1, versionName 1.0.0 |
| Native ABI | `arm64-v8a` only (26 `.so` files, all under `lib/arm64-v8a/`) |
| minSdk / targetSdk / compileSdk | 24 / 36 / 37 |
| Signature | APK Signature Scheme v2 verified (`apksigner verify --verbose`), 1 signer, certificate SHA-256 identical to the pre-enhancement baseline |
| Permissions | `USE_BIOMETRIC`, `USE_FINGERPRINT`, `VIBRATE`, `com.factoryhub.mobile.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION` — no `INTERNET`, no network/storage/camera/mic/overlay permissions |
| Bundle | `assets/index.android.bundle` (Hermes bytecode) + 6 bundled font files + `assets/app.config`; no `.db`, `.sqlite`, `.factoryhub`, `.map`, test/fixture/seed/demo/mock/poc assets |

Superseded APK builds (same package ID and signing certificate):
- Phase-4 lock-on-leave candidate — 48,601,009 bytes, SHA-256
  `33342e506978f8517924aafcd157346a2b6a1f334e60cb33bb642f400001d356` (replaced by the genuine-exit lock policy below).
- Pre-enhancement baseline — 48,608,745 bytes, SHA-256
  `44fed8e5380ebb18787431e95515969b4a9ee4660c522d1a3a26e59e60582504`.

## Implemented changes

### 1. Brand / logo
- `logo.jpeg` transformed into a clean, simplified sewing-machine mark: background removed, silhouette preserved, readable at small sizes and on light/dark surfaces.
- Generated assets: `assets/logo-mark.png` (white-on-transparent), `assets/logo-mark-ink.png` (ink-on-transparent), `assets/logo-mark-primary.png`, `assets/icon.png`, `assets/android-icon-foreground/background/monochrome.png`, `assets/splash-icon.png`, `assets/favicon.png`; Android mipmaps (`ic_launcher*`, `ic_launcher_foreground`, `ic_launcher_monochrome`) and `drawable-*/splashscreen_logo.png` replaced in place; adaptive icon respects the 66% safe zone.
- `src/ui/BrandMark.tsx`: `LogoMark` + `BrandWordmark`; used on boot/loading/error screens, splash, login/setup/lock/forgot screens and in-app auth chrome.

### 2. Login redesign (`app/login.tsx`)
- Follows the reference layout direction with FACTORYHUB branding only (no Banque Misr name/colors/text).
- Navy hero background with subtle glows, brand mark, Arabic/English welcome heading, email + password with show/hide, forgot-password link, primary login button with loading/error states, native fingerprint login button, biometric-unavailable guidance with open-settings action, and a clean setup alternative when no owner exists.

### 3. Shared keyboard-covering fix (`src/ui/primitives.tsx`)
- Root cause: `Screen`, `AuthScaffold` and `ModalSheet` had no Android keyboard avoidance and no focused-input scrolling.
- Added `KeyboardScrollContext` + `useScrollInputIntoView()`: all three containers use `KeyboardAvoidingView` (`padding` on iOS, `height` on Android) and provide their `ScrollView` ref to `TextField`/`SearchBar`, which call `scrollResponderScrollNativeHandleToKeyboard(node, 104, true)` shortly after focus. Dismiss-on-drag enabled.
- Covers every form built on these primitives (login, setup, customer/product forms, invoice/return forms, payment/check sheets, settings). Native config keeps `adjustResize`, `softwareKeyboardLayoutMode: resize`, edge-to-edge and portrait orientation.

### 4. Security settings & genuine-exit lock policy
- `app/(app)/settings/security.tsx`: biometrics moved to the top as the primary option with status badge, capability/enrollment guidance, native biometric prompt + current-password confirmation; password change, PIN and recovery remain. The configurable 1/5/15/30 auto-lock section is removed.
- **Genuine-exit detection (`plugins/android-session-guard/`, mirrored into `android/app/src/main/java/com/factoryhub/mobile/`):**
  - `SessionGuard.kt` persists a private SharedPreferences marker (`factoryhub_session_guard` / `pending_lock`) only for signals that prove a real exit or a brand-new task: `MainActivity.onCreate(savedInstanceState == null)` (fresh task launch), `MainActivity.onDestroy()` with `isFinishing == true`, and `SessionExitService.onTaskRemoved()` (Recents task removal). Plain backgrounding, Home, app switching, system pickers, share sheet, biometric prompts, configuration changes and OS process reclaim with saved instance state never set the marker.
  - `SessionExitService.kt` is a minimal non-foreground service (`exported=false`, `stopWithTask=false`, started from `MainActivity.onStart`, stopped on finishing destroy) whose only purpose is receiving `onTaskRemoved()`.
  - `SessionGuardModule.kt` / `SessionGuardPackage.kt` expose `FactoryHubSessionGuard` (`peekPendingLock`, `clearPendingLock`) to React Native via `NativeModules` legacy interop; registered in `MainApplication.kt`.
  - `MainActivity.kt` records `savedInstanceState` before the existing `super.onCreate(null)` call and overrides root Back with `finishAndRemoveTask()` so root Back is an intentional exit across API 24–36 (a plain Android 12+ back would only background the task).
- **JS lock application (`src/core/sessionLock.ts`, `src/core/sessionLockNative.ts`, `src/core/AppProvider.tsx`):**
  - The previous `AppState` `background`/`inactive` lock listener and `backgroundedRef` were removed. There is no lock on backgrounding, Home, app switch, system picker/share sheet, or in-app navigation.
  - Bootstrap runs `reconcilePendingExit` before the app becomes ready: if the marker is present and the DB session is `unlocked`, it calls `AuthService.lock()`, verifies the snapshot is no longer unlocked, and only then clears the marker. If locking fails, the marker stays pending and the app still fails closed to the lock screen (never shows unlocked UI).
  - For already-unlocked/logged-out/setup states a stale marker is cleared without unlocking. On `AppState → active` and as a throttled activity safety net, the pending marker is re-checked (handles a fresh task attaching to a live JS runtime) and an expired 7-day session is enforced. `AuthService.lock()` persists the DB flag and writes `APP_LOCKED` audit as before.
  - `app/lock.tsx` remains biometric-first with one automatic native prompt on entering the lock route and PIN/password fallback; auth throttles and TTL are unchanged.
- Password/PIN/biometric/recovery fallbacks are preserved; no authentication path, DB encryption, Keystore/SecureStore storage or audit rule was weakened. `auto_lock_timeout` rows remain in the DB only for backup compatibility and are unused.
- `plugins/withFactoryHubAndroid.js` re-applies the session-guard Kotlin files, MainActivity hooks, package registration and manifest service if `expo prebuild` is ever run; the existing branded `android/` directory was not regenerated.

### 5. Setup without mandatory recovery code
- `app/setup.tsx`: two steps (account details → optional PIN + biometrics), no recovery-code screen, no auto-lock chips.
- After account creation, if biometrics are available and opted in, the Android native biometric prompt is requested; success enables biometric unlock, cancel/failure continues with password login and no lockout. Enrollment help + open-settings action shown when hardware exists but no fingerprint is enrolled.
- `src/services/auth.ts`: `setupOwner` stores an unusable random placeholder in the NOT NULL recovery columns (`recovery_rotated_at = 0`), creates an unlocked session, and returns `{ recoveryCode: null }`; `completeSetup` is idempotent and never unlocks a locked session. `OwnerAccount.recoveryAvailable` reflects real-code availability; `requestPasswordReset` rejects the placeholder. Existing accounts keep their hashes and recovery codes untouched. Real codes are generated from Security & lock or via password reset.

### 6. Navigation (`app/(app)/_layout.tsx`, `src/core/authRoutes.ts`, `src/ui/icons.tsx`)
- Six bottom tabs: Home (`dashboard`), Accounts, Invoices, Products (label `الموديلات` in Arabic), Warehouse (`inventory`, wired to the existing inventory screen), More. No destinations removed.
- SVG icon set replaces glyphs: house-shaped Home icon, distinct warehouse icon, plus accounts/invoices/products/more/tab-independent icons; RTL/LTR row mirroring retained.

### 7. Returns workflow (`app/(app)/return/new.tsx`, `src/services/returns.ts`, `src/db/schema.ts`, `src/domain/returns.ts`)
- Returnable items are grouped per original invoice card with invoice number/date, model count and link to the original invoice. Each product line shows model name/code, invoice reference, purchased / previously returned / remaining returnable badges, original invoice price, qty-to-return input with inline validation, and line total; each group shows its selected pieces and value.
- Backend: `v_returnable_invoice_items` (schema v2) returns one row per `(invoice, product)` with summed purchased qty, returned qty from the same invoice+product and returnable qty clamped at zero. `ReturnService.create` aggregates duplicate input lines, validates every line inside one atomic `BEGIN IMMEDIATE` transaction against total purchased on that invoice+product minus all previous returns on that same pair, snapshots the original invoice price, never combines invoices, and allows archived products/customers to be returned. Rejected attempts consume no return number and change no stock.
- Schema migration v1 → v2 only drops/recreates the view and bumps `PRAGMA user_version`; no business, auth or settings row is rewritten. v1 backups are accepted and restored into the upgraded schema.

### 8. Dashboard monthly net sales (`src/domain/sales.ts`, `src/services/reports.ts`, `app/(app)/dashboard.tsx`)
- Shared `computeMonthlyNetSales(invoicesTotalMinor, returnsTotalMinor)` and `ReportService.getMonthlySalesSummary(referenceDate?)` sum stored invoice totals and stored return totals (`return_total_minor`, based on historical invoice prices) for the same calendar month; payments and checks are never included.
- Dashboard hero shows net sales for the current month with the invoice/return breakdown line; `getDashboard` returns `invoicesThisMonthTotalMinor`, `returnsThisMonthTotalMinor` and `netSalesThisMonthMinor` and refreshes immediately after a return. Empty months and months where returns exceed invoices are handled correctly (negative net sales allowed).

## Compatibility notes
- Local SQLCipher database, Keystore/SecureStore, auth throttles, session TTL, Argon2id hashing, package ID and release signing identity are unchanged.
- Migration is non-destructive: existing owner accounts, recovery codes, business records, attachments and settings are kept.
- New setups no longer generate a recovery code; for those accounts recovery is shown as "not set" in Security & lock until the owner generates one. Forgot-password shows a clear notice when no recovery code exists.

## Verification
- `npx tsc --noEmit` — passed (0 errors).
- `node scripts/run-tests.mjs` — **48 passed, 0 failed** (`node:test`, `node:sqlite` in-memory DBs, no network):
  - `tests/session-lock.test.ts` (new, 4 tests): pending exit marker locks an unlocked DB session before content; password and biometric unlock still work afterwards; no marker (Home/app switch/picker/share/in-app navigation) leaves the session unlocked and does not lock; stale markers are cleared harmlessly for setup/locked/logged-out states; expired 7-day sessions end in login state; lock failure keeps the marker pending for retry and never clears it early.
  - `tests/returns-sales.test.ts` (new): returns capped per invoice+product; duplicate same-product lines aggregated within one invoice; same product on multiple invoices kept independent; partial/full/multiple returns; over-return rejected without side effects; archived customer & product returns; repeated and concurrent return requests cannot over-return; monthly net sales for invoices-only, invoices+returns, returns exceeding month invoices, empty month, cross-month return against an older invoice, full return = zero, payments excluded, shared helper consistency.
  - `tests/schema.test.ts`: v1→v2 migration preserves row counts/data and upgrades the view; idempotent migrations; newer schema rejected.
  - `tests/backup.test.ts`: v1 backup payload accepted and restored into v2; header/payload schema version validation; restore/rollback/auth-preservation checks.
  - `tests/auth.test.ts`: setup creates unlocked session with no recovery code and unusable placeholder; `completeSetup` idempotent without unlocking; recovery only after explicit generation; reset rotation/limits; biometric login/unlock requiring explicit enablement; PIN/password throttles.
  - Existing domain/business/settings/print/i18n suites all pass; every referenced translation key exists in both Arabic and English.
- APK verification (`aapt2 dump badging`, `apksigner verify --verbose`, zip inspection):
  - Package `com.factoryhub.mobile`, versionCode 1, versionName 1.0.0, minSdk 24, targetSdk 36, `native-code: 'arm64-v8a'`.
  - Permissions limited to the four listed above; no INTERNET/network/storage/camera/audio/overlay.
  - Signer certificate DN `CN=FACTORYHUB Mobile, OU=Mobile, O=FACTORYHUB, L=Cairo, C=EG`, SHA-256 `cdd0928e0f8f57a35d0ba198b09a2bb5034443e4315257f290ff78198f44a77e` (identical to baseline).
  - Branded resources present in APK: `drawable/splashscreen_logo`, `mipmap/ic_launcher`, `ic_launcher_foreground`, `ic_launcher_monochrome`, `ic_launcher_round`.
  - Native genuine-exit guard compiled into `classes.dex`: `SessionExitService` declared in the merged manifest as `com.factoryhub.mobile.SessionExitService` with `exported=false`, `stopWithTask=false`; dex strings confirm `FactoryHubSessionGuard`, `peekPendingLock`, `clearPendingLock`, `finishAndRemoveTask`, `onTaskRemoved`, `factoryhub_session_guard`, `pending_lock`, `fresh_task_launch`, `activity_finished`, `task_removed`. (`SessionGuard`/`SessionGuardPackage` may be inlined/renamed by R8; the bridge name and persisted keys are preserved.)
  - Hermes bundle contains the updated lock/security copy in English and Arabic (no stale "auto-lock when leaving / immediately when leaving" strings) and the `FactoryHubSessionGuard` bridge; new screens/strings (`login_welcome_back`, `ret_invoices_group_title`, `dash_net_formula`) remain present.
- No `console.log`, `debugger`, `TODO`/`FIXME` markers in `app/`, `src/` or `plugins/`; no seed/demo/mock data or network code introduced.

## Known limitations (genuine-exit lock)
- Android cannot always distinguish "OS reclaimed the process while the app was in the background and later restored the saved task" from a genuine exit. If `MainActivity` is recreated with non-null `savedInstanceState`, it is treated as task restoration and stays unlocked; Recents swipe-away, root Back, force-stop and fresh launcher launches normally produce a fresh task (`savedInstanceState == null`) and lock. This is the documented Android ambiguity, chosen deliberately so temporary backgrounding/OS memory pressure never falsely locks the user.
- `SessionExitService` is a regular (non-foreground) started service. On Android 8+ the OS may stop it after the app has been backgrounded for a while; in that case `onTaskRemoved()` may not fire on a later Recents swipe. The fresh-task `onCreate(null)` check and finishing-activity check remain the fallback and still lock on the next launch in the normal case. OEM Recents implementations vary (Samsung/Xiaomi/realme etc.) and should be checked on the target device.
- The runtime marker is applied through React Native's legacy native-module interop (`NativeModules.FactoryHubSessionGuard`). The release APK was verified to contain the module class/name and bridge methods, but runtime behaviour must be confirmed on a physical Android device. On non-Android platforms the guard is a no-op (the app is Android-only).
- If `AuthService.lock()` fails during boot (e.g., transient DB error), the app fails closed to the lock screen while the native marker remains pending for retry; the user can retry authentication once the database is available. This may re-trigger a lock if the marker could not be cleared.
- On-device visual/interaction smoke testing (keyboard behavior on each form, native biometric prompt on first setup, RTL/LTR layouts) was not executed in this build environment; the shared fix and screens are type-checked, compiled into the release bundle and verified at the Android package level.
- `auto_lock_timeout` remains in the database for compatibility with older backups/settings but is ignored by the lock policy.
- Accounts created before this update keep their existing recovery codes; new accounts must generate one from Security & lock if password recovery is desired.

## Physical-device test scenarios still required (separate tests on target Android phone)
1. Unlocked dashboard → press Home → reopen from launcher/Recents: **must stay unlocked, no fingerprint prompt**.
2. Unlocked app → switch to another app via Recents/Gesture → return: **must stay unlocked, no fingerprint prompt**.
3. Unlocked app → open photo picker, gallery/document picker (SAF), share sheet, or keyboard/system permission activity → cancel/return: **must stay unlocked, no fingerprint prompt**.
4. Unlocked app → navigate across all six tabs, nested detail/edit screens, modals/sheets, open/close keyboard: **must never lock**.
5. Unlocked app → trigger native biometric prompt from Security settings (cancel and success) and return: **must not lock afterwards**.
6. Unlocked app → swipe FACTORYHUB away from Recents → relaunch from launcher/Recents: **must show lock screen with automatic fingerprint prompt (if enabled) and PIN/password fallback; dashboard/content must not appear before auth**.
7. Unlocked app → press system Back on a root tab to exit (finishAndRemoveTask) → relaunch: **must request verification**.
8. Unlocked app → Force stop from Android Settings → relaunch: **must request verification**.
9. Unlocked app → enable Developer options "Don't keep activities" → press Home → return: activity is recreated from saved state; **must stay unlocked** (temporary system interaction/OS recreation is not an exit).
10. Locked-by-exit state → fingerprint success enters app; fingerprint cancel leaves app locked; PIN and password fallback work; 5 wrong PIN / password throttle / session TTL behavior unchanged; `APP_LOCKED` audit entry recorded once per exit lock.
11. Fresh install / setup / login / logged-out state with a pending marker (e.g., exit during setup): **marker must clear without locking, breaking login, or skipping setup**.
12. Repeat scenario 6 on the target realme 12 Pro (and any other OEM device supported) to confirm `onTaskRemoved` / `onDestroy(isFinishing)` delivery and verify no lock occurs during normal temporary backgrounding.
