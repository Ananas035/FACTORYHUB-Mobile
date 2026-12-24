# Phase 2 — Android Native Proof-of-Concept Gate Evidence

Date: 2026-12-24 (local build machine time)
Package: `com.factoryhub.mobile` — label `FACTORYHUB`
App version: `1.0.0` (versionCode 1)
Build type: release, R8/minify enabled, Hermes, New Architecture, SQLCipher build
Test target: Android 36 `google_apis` x86_64 emulator (`factoryhub-poc`), off-screen
Signed with: local FACTORYHUB release keystore (see Signing below)

## Automated native checks (11 / 11 passed, airplane mode ON)

The isolated PoC screen (`app/index.tsx`, `src/poc/pocRunner.ts`) runs against a
throwaway `poc-gate.db` only. It does not create, read, or seed any production
business table or production database file.

| # | Check | Result |
|---|-------|--------|
| 1 | Argon2id native password KDF (QuickCrypto Nitro/JSI; m=19 MiB, t=2, p=1, 32-byte tag; deterministic, wrong password differs) | PASSED — 51 ms native derive |
| 2 | SecureStore / Android Keystore random probe write/read/delete | PASSED |
| 3 | SQLCipher engine + keyed open (`cipher_version=4.17.0 community`, `cipher_integrity_check=ok`) | PASSED |
| 4 | Database encrypted at rest (file header not plaintext SQLite, secret marker absent from raw bytes, 8192 bytes) | PASSED |
| 5 | Wrong random 256-bit key rejected | PASSED |
| 6 | Correct key reopens encrypted database and recovers marker | PASSED |
| 7 | Encrypted backup export via `sqlcipher_export` (8192 bytes, SHA-256 recorded) | PASSED |
| 8 | Backup validation: wrong key rejected, correct key returns exact marker | PASSED |
| 9 | Restore with re-keying to device key into new encrypted DB; marker verified | PASSED |
| 10 | Biometric capability native module: `hasHardware=true`, supported `[fingerprint]`; emulator not enrolled | PASSED (capability) |
| 11 | Arabic RTL PDF generated locally with bundled Noto Sans Arabic + Plus Jakarta Sans fonts and vector logo | PASSED — 325,280-byte valid `%PDF-` file |

Verified on the signed, release-built APK with airplane mode enabled and **no
`android.permission.INTERNET` / `ACCESS_NETWORK_STATE` permission in the APK**.

## Interactive Android checks verified on emulator

| Flow | Evidence |
|------|----------|
| Android share/save sheet for encrypted backup | System chooser opened showing `factoryhub-poc-backup.factoryhub` (Quick Share / Drive / Gmail targets) |
| Document picker + backup validation | Picked `poc-backup.factoryhub` from `Downloads` through `com.google.android.documentsui`; app reported **Picked backup is valid**, 8192 bytes, SHA-256 `78318deb72d8dc4d…` matching the generated backup; marker decrypted |
| Share Arabic PDF | System chooser opened showing `factoryhub-poc-arabic.pdf` |
| Android print dialog for Arabic PDF | `com.android.printspooler/.ui.PrintActivity` opened with preview (“Select a printer”, 1/1) |
| Biometric / PIN prompt without enrollment | App handled the not-enrolled state cleanly: “No fingerprint or face is enrolled…” (interactive prompt on physical realme 12 Pro still pending) |

## Signed release artifacts

| Artifact | Size | SHA-256 |
|----------|------|---------|
| `dist/FACTORYHUB-1.0.0-poc-universal.apk` (arm64-v8a + x86_64) | 89,950,856 bytes | `675e2010a690a90c7867371b669200c984fa1cf1ef66f69e2e626cb564bfcd79` |
| `dist/FACTORYHUB-1.0.0-poc-arm64-v8a.apk` (realme 12 Pro sideload) | 48,019,449 bytes | `31cadb9d11c350d0ebb2dcb32082d396e1b06489e29f9a06d20ee6e83d4941a3` |

APK inspection (`aapt2 dump badging` / `apksigner verify`):

- `minSdkVersion 24`, `targetSdkVersion 36`
- Native code: `arm64-v8a` (and `x86_64` in the universal PoC APK)
- Permissions: `USE_BIOMETRIC`, `USE_FINGERPRINT`, `VIBRATE`, package-scoped
  `DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION` only — no INTERNET, no network
  state, no storage, no camera/microphone, no overlay permission
- Signature: APK Signature Scheme v2 verified; single signer
  `CN=FACTORYHUB Mobile, OU=Mobile, O=FACTORYHUB, L=Cairo, C=EG`
  certificate SHA-256 `cdd0928e0f8f57a35d0ba198b09a2bb5034443e4315257f290ff78198f44a77e`
- `android:allowBackup="false"`; expo-updates metadata disabled

## Signing / secrets

- Keystore: `C:\Users\0xAnanas\.factoryhub-signing\factoryhub-release.keystore`
- Credentials file: `C:\Users\0xAnanas\.factoryhub-signing\keystore.properties`
- Neither file is in the repository. Back them up securely: losing this keystore
  prevents installing updates signed for the same app identity; losing the
  password makes the keystore unusable.
- The local config plugin `plugins/withFactoryHubAndroid.js` wires release
  signing into `android/app/build.gradle` on every prebuild (reads
  `FACTORYHUB_KEYSTORE_PROPERTIES` or `~/.factoryhub-signing/keystore.properties`).

## Build notes

- Windows/Ninja workaround: Expo SDK 58 sets `CMAKE_OBJECT_PATH_MAX=1024` by
  default, which lets CMake generate object paths > 260 chars; AGP CMake
  3.22.1's bundled Ninja rejects them. The config plugin sets the Gradle
  property `expo.android.cmakeObjectPathMax=240` so CMake shortens long codegen
  object names. No directory relocation needed.
- `react-native.config.js` excludes the unused optional Expo Router peers
  (`react-native-gesture-handler`, `react-native-reanimated`,
  `react-native-worklets`) from Android autolinking; FACTORYHUB uses Expo
  Router's native stack only.
- Rebuild command: `powershell -ExecutionPolicy Bypass -File scripts\build-android.ps1 -Variant release -Architectures arm64-v8a`

## Still to verify on the physical realme 12 Pro (deferred, not blocking Phase 3)

- Enroll fingerprint and complete the interactive BiometricPrompt.
- Real file-picker transfer to/from a computer via USB/Downloads and opening a
  backup picked from physical storage.
- Offline airplane-mode run and update-in-place (same signature) on the device.
- Confirm arm64 release APK installs through the package installer.
