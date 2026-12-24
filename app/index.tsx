import Constants from 'expo-constants';
import { useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  pickAndValidateBackup,
  printLatestPdf,
  runNativeProofOfConcept,
  shareLatestBackup,
  shareLatestPdf,
  testInteractiveBiometric,
  type PickedBackupResult,
  type PocRunResult,
  type PocStep,
} from '../src/poc/pocRunner';
import { fonts, palette } from '../src/ui/theme';

const CHECKLIST: { id: string; title: string }[] = [
  { id: 'argon2id', title: 'Argon2id native password KDF' },
  { id: 'secure_store', title: 'SecureStore / Android Keystore' },
  { id: 'sqlcipher_engine', title: 'SQLCipher engine and keyed open' },
  { id: 'encrypted_at_rest', title: 'Database encrypted at rest' },
  { id: 'wrong_key', title: 'Wrong database key rejected' },
  { id: 'keyed_reopen', title: 'Correct key reopens encrypted data' },
  { id: 'backup_export', title: 'Encrypted backup export (sqlcipher_export)' },
  { id: 'backup_validate', title: 'Backup validation with right and wrong keys' },
  { id: 'restore_rekey', title: 'Restore with re-keying to device key' },
  { id: 'biometrics', title: 'Biometric capability (native module)' },
  { id: 'arabic_pdf', title: 'Arabic RTL PDF with embedded fonts and logo' },
];

type ActionName = 'biometric' | 'shareBackup' | 'pickBackup' | 'sharePdf' | 'printPdf';

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function actionTitle(action: ActionName): string {
  switch (action) {
    case 'biometric':
      return 'Testing biometric / device credential prompt…';
    case 'shareBackup':
      return 'Opening Android save / share sheet…';
    case 'pickBackup':
      return 'Opening Android file picker…';
    case 'sharePdf':
      return 'Opening Android share sheet for the PDF…';
    case 'printPdf':
      return 'Opening Android print dialog…';
  }
}

export default function NativePocScreen() {
  const insets = useSafeAreaInsets();
  const [running, setRunning] = useState(false);
  const [hasRun, setHasRun] = useState(false);
  const [steps, setSteps] = useState<PocStep[]>([]);
  const [result, setResult] = useState<PocRunResult | null>(null);
  const [busyAction, setBusyAction] = useState<ActionName | null>(null);
  const [biometricDetail, setBiometricDetail] = useState<{ ok: boolean; text: string } | null>(null);
  const [picked, setPicked] = useState<PickedBackupResult | null>(null);
  const [notice, setNotice] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);

  const passedCount = steps.filter((step) => step.status === 'passed').length;
  const failedCount = steps.filter((step) => step.status === 'failed').length;
  const completedCount = passedCount + failedCount;
  const backupReady = Boolean(result?.backupChecksum);
  const pdfReady = Boolean(result?.pdfUri);

  const runChecks = async () => {
    if (running) {
      return;
    }
    setRunning(true);
    setHasRun(true);
    setSteps([]);
    setResult(null);
    setBiometricDetail(null);
    setPicked(null);
    setNotice(null);
    try {
      const runResult = await runNativeProofOfConcept((nextSteps) => setSteps(nextSteps));
      setResult(runResult);
      setSteps(runResult.steps);
      if (runResult.allPassed) {
        setNotice({
          tone: 'success',
          text: 'All automated native checks passed. Complete the interactive Android checks below.',
        });
      } else {
        setNotice({
          tone: 'danger',
          text: 'One or more native checks failed. Review the failed steps before moving on.',
        });
      }
    } catch (error) {
      setNotice({ tone: 'danger', text: `The native check run could not complete: ${messageOf(error)}` });
    } finally {
      setRunning(false);
    }
  };

  const runAction = async (action: ActionName) => {
    if (busyAction) {
      return;
    }
    setBusyAction(action);
    setNotice(null);
    try {
      switch (action) {
        case 'biometric': {
          const biometric = await testInteractiveBiometric();
          setBiometricDetail({ ok: biometric.success, text: biometric.detail });
          break;
        }
        case 'shareBackup': {
          await shareLatestBackup();
          setNotice({
            tone: 'success',
            text: 'Android save / share sheet opened for the encrypted backup. Choose a local destination such as Files to keep a copy.',
          });
          break;
        }
        case 'pickBackup': {
          const pickedResult = await pickAndValidateBackup();
          setPicked(pickedResult);
          break;
        }
        case 'sharePdf': {
          await shareLatestPdf();
          setNotice({ tone: 'success', text: 'Android share sheet opened for the Arabic PDF.' });
          break;
        }
        case 'printPdf': {
          await printLatestPdf();
          setNotice({ tone: 'success', text: 'Android print dialog completed for the Arabic PDF.' });
          break;
        }
      }
    } catch (error) {
      if (action === 'biometric') {
        setBiometricDetail({ ok: false, text: messageOf(error) });
      } else {
        setNotice({ tone: 'danger', text: messageOf(error) });
      }
    } finally {
      setBusyAction(null);
    }
  };

  const rows: PocStep[] =
    steps.length > 0
      ? steps
      : CHECKLIST.map((item) => ({
          id: item.id,
          title: item.title,
          status: 'pending' as const,
          detail: 'Not run yet.',
        }));

  return (
    <View style={styles.screen}>
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 40 }]}
        showsVerticalScrollIndicator={false}
      >
        <View style={[styles.hero, { paddingTop: insets.top + 18 }]}>
          <View style={styles.heroOrbLarge} />
          <View style={styles.heroOrbSmall} />

          <View style={styles.brandRow}>
            <View style={styles.brandMark}>
              <View style={styles.brandMarkInner}>
                <View style={styles.brandLineLong} />
                <View style={styles.brandLineShort} />
              </View>
            </View>
            <View style={styles.brandText}>
              <Text style={styles.brandName}>FACTORYHUB</Text>
              <Text style={styles.brandSub}>Phase 2 · Android native proof of concept</Text>
            </View>
          </View>

          <View style={styles.heroBadges}>
            <View style={styles.heroBadge}>
              <View style={styles.badgeDot} />
              <Text style={styles.heroBadgeText}>LOCAL ONLY</Text>
            </View>
            <View style={styles.heroBadge}>
              <Text style={styles.heroBadgeText}>SQLCIPHER</Text>
            </View>
            <View style={styles.heroBadge}>
              <Text style={styles.heroBadgeText}>TEMPORARY GATE</Text>
            </View>
          </View>

          <Text style={styles.heroTitle}>Native security gate</Text>
          <Text style={styles.heroBody}>
            Validates encryption, key derivation, secure key storage, encrypted export/import, biometrics and
            Arabic PDF output on this Android device before any business feature is built.
          </Text>
        </View>

        <View style={styles.body}>
          <View style={styles.card}>
            <View style={styles.cardHeaderRow}>
              <View style={styles.cardHeaderText}>
                <Text style={styles.eyebrow}>ISOLATED PROOF OF CONCEPT</Text>
                <Text style={styles.cardTitle}>Run the native checks</Text>
              </View>
              {hasRun ? (
                <View
                  style={[
                    styles.overallBadge,
                    running
                      ? styles.overallRunning
                      : result?.allPassed
                        ? styles.overallPassed
                        : styles.overallFailed,
                  ]}
                >
                  <Text
                    style={[
                      styles.overallBadgeText,
                      running
                        ? styles.overallRunningText
                        : result?.allPassed
                          ? styles.overallPassedText
                          : styles.overallFailedText,
                    ]}
                  >
                    {running ? 'RUNNING' : result?.allPassed ? 'ALL PASSED' : 'ACTION NEEDED'}
                  </Text>
                </View>
              ) : null}
            </View>

            <Text style={styles.cardBody}>
              Uses a throwaway <Text style={styles.mono}>poc-gate.db</Text> file and temporary cache artifacts.
              It never creates, reads or seeds production business tables. This screen and its test data will be
              removed before the production release.
            </Text>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Run native proof of concept checks"
              disabled={running}
              onPress={runChecks}
              style={({ pressed }) => [
                styles.primaryButton,
                pressed && !running ? styles.primaryButtonPressed : null,
                running ? styles.primaryButtonDisabled : null,
              ]}
            >
              {running ? (
                <ActivityIndicator size="small" color="#ffffff" />
              ) : (
                <View style={styles.playIcon}>
                  <View style={styles.playTriangle} />
                </View>
              )}
              <Text style={styles.primaryButtonText}>
                {running ? 'Running native checks…' : hasRun ? 'Run native checks again' : 'Run native checks'}
              </Text>
            </Pressable>

            {hasRun ? (
              <View style={styles.progressBlock}>
                <View style={styles.progressLabels}>
                  <Text style={styles.progressLabel}>
                    {completedCount} of {CHECKLIST.length} checks complete
                  </Text>
                  <Text style={styles.progressLabel}>
                    {passedCount} passed · {failedCount} failed
                  </Text>
                </View>
                <View style={styles.progressTrack}>
                  <View
                    style={[
                      styles.progressFill,
                      failedCount > 0 ? styles.progressFillDanger : null,
                      { width: `${(completedCount / CHECKLIST.length) * 100}%` },
                    ]}
                  />
                </View>
              </View>
            ) : null}

            {notice ? (
              <View
                style={[
                  styles.notice,
                  notice.tone === 'success' ? styles.noticeSuccess : styles.noticeDanger,
                ]}
              >
                <View
                  style={[
                    styles.noticeDot,
                    notice.tone === 'success' ? styles.noticeDotSuccess : styles.noticeDotDanger,
                  ]}
                />
                <Text
                  style={[
                    styles.noticeText,
                    notice.tone === 'success' ? styles.noticeTextSuccess : styles.noticeTextDanger,
                  ]}
                >
                  {notice.text}
                </Text>
              </View>
            ) : null}
          </View>

          <View style={styles.sectionHeader}>
            <Text style={styles.sectionTitle}>Automated checks</Text>
            <Text style={styles.sectionCaption}>Each check reports its own real result and duration.</Text>
          </View>

          <View style={styles.checkList}>
            {rows.map((step, index) => {
              const isPassed = step.status === 'passed';
              const isFailed = step.status === 'failed';
              const isRunning = step.status === 'running';
              return (
                <View
                  key={step.id}
                  style={[
                    styles.checkCard,
                    isFailed ? styles.checkCardFailed : null,
                    isPassed ? styles.checkCardPassed : null,
                  ]}
                >
                  <View style={styles.checkTopRow}>
                    <View
                      style={[
                        styles.checkIcon,
                        isPassed ? styles.checkIconPassed : null,
                        isFailed ? styles.checkIconFailed : null,
                        isRunning ? styles.checkIconRunning : null,
                      ]}
                    >
                      {isRunning ? (
                        <ActivityIndicator size="small" color={palette.primary} />
                      ) : (
                        <Text
                          style={[
                            styles.checkIconText,
                            isPassed ? styles.checkIconTextPassed : null,
                            isFailed ? styles.checkIconTextFailed : null,
                          ]}
                        >
                          {isPassed ? '✓' : isFailed ? '✕' : String(index + 1).padStart(2, '0')}
                        </Text>
                      )}
                    </View>
                    <View style={styles.checkTitleWrap}>
                      <Text style={styles.checkTitle}>{step.title}</Text>
                      <Text
                        style={[
                          styles.checkStatus,
                          isPassed ? styles.checkStatusPassed : null,
                          isFailed ? styles.checkStatusFailed : null,
                          isRunning ? styles.checkStatusRunning : null,
                        ]}
                      >
                        {isPassed
                          ? 'PASSED'
                          : isFailed
                            ? 'FAILED'
                            : isRunning
                              ? 'RUNNING'
                              : 'PENDING'}
                        {step.durationMs !== undefined ? ` · ${step.durationMs} ms` : ''}
                      </Text>
                    </View>
                  </View>
                  <Text
                    style={[
                      styles.checkDetail,
                      isFailed ? styles.checkDetailFailed : null,
                      step.status === 'pending' ? styles.checkDetailPending : null,
                    ]}
                  >
                    {step.detail}
                  </Text>
                </View>
              );
            })}
          </View>

          <View style={styles.sectionHeader}>
            <Text style={styles.sectionTitle}>Interactive Android checks</Text>
            <Text style={styles.sectionCaption}>
              System UI that cannot be proven by an automated assertion alone.
            </Text>
          </View>

          <View style={styles.card}>
            <View style={styles.actionRow}>
              <Pressable
                accessibilityRole="button"
                disabled={busyAction !== null}
                onPress={() => runAction('biometric')}
                style={({ pressed }) => [
                  styles.actionTile,
                  pressed && busyAction === null ? styles.actionTilePressed : null,
                  busyAction !== null && busyAction !== 'biometric' ? styles.actionTileDisabled : null,
                ]}
              >
                <View style={styles.actionTileIcon}>
                  <Text style={styles.actionTileGlyph}>◎</Text>
                </View>
                <View style={styles.actionTileText}>
                  <Text style={styles.actionTileTitle}>Biometric / PIN prompt</Text>
                  <Text style={styles.actionTileSub}>Open Android authentication</Text>
                </View>
              </Pressable>

              <Pressable
                accessibilityRole="button"
                disabled={busyAction !== null}
                onPress={() => runAction('pickBackup')}
                style={({ pressed }) => [
                  styles.actionTile,
                  pressed && busyAction === null ? styles.actionTilePressed : null,
                  busyAction !== null && busyAction !== 'pickBackup' ? styles.actionTileDisabled : null,
                ]}
              >
                <View style={styles.actionTileIcon}>
                  <Text style={styles.actionTileGlyph}>⇩</Text>
                </View>
                <View style={styles.actionTileText}>
                  <Text style={styles.actionTileTitle}>Pick backup file</Text>
                  <Text style={styles.actionTileSub}>Document picker + decrypt check</Text>
                </View>
              </Pressable>
            </View>

            <View style={styles.actionRow}>
              <Pressable
                accessibilityRole="button"
                disabled={busyAction !== null || !backupReady}
                onPress={() => runAction('shareBackup')}
                style={({ pressed }) => [
                  styles.actionTile,
                  pressed && busyAction === null ? styles.actionTilePressed : null,
                  busyAction !== null || !backupReady ? styles.actionTileDisabled : null,
                ]}
              >
                <View style={styles.actionTileIcon}>
                  <Text style={styles.actionTileGlyph}>⇧</Text>
                </View>
                <View style={styles.actionTileText}>
                  <Text style={styles.actionTileTitle}>Save / share backup</Text>
                  <Text style={styles.actionTileSub}>
                    {backupReady ? 'Android save sheet' : 'Run checks first'}
                  </Text>
                </View>
              </Pressable>

              <Pressable
                accessibilityRole="button"
                disabled={busyAction !== null || !pdfReady}
                onPress={() => runAction('sharePdf')}
                style={({ pressed }) => [
                  styles.actionTile,
                  pressed && busyAction === null ? styles.actionTilePressed : null,
                  busyAction !== null || !pdfReady ? styles.actionTileDisabled : null,
                ]}
              >
                <View style={styles.actionTileIcon}>
                  <Text style={styles.actionTileGlyph}>▤</Text>
                </View>
                <View style={styles.actionTileText}>
                  <Text style={styles.actionTileTitle}>Share PDF</Text>
                  <Text style={styles.actionTileSub}>{pdfReady ? 'Android share sheet' : 'Run checks first'}</Text>
                </View>
              </Pressable>
            </View>

            <Pressable
              accessibilityRole="button"
              disabled={busyAction !== null || !pdfReady}
              onPress={() => runAction('printPdf')}
              style={({ pressed }) => [
                styles.wideAction,
                pressed && busyAction === null ? styles.actionTilePressed : null,
                busyAction !== null || !pdfReady ? styles.actionTileDisabled : null,
              ]}
            >
              {busyAction === 'printPdf' ? (
                <ActivityIndicator size="small" color={palette.primary} />
              ) : (
                <Text style={styles.wideActionGlyph}>⎙</Text>
              )}
              <View style={styles.actionTileText}>
                <Text style={styles.wideActionTitle}>Open Android print dialog</Text>
                <Text style={styles.actionTileSub}>
                  {pdfReady ? 'Print or save the generated Arabic PDF' : 'Run checks first to generate the PDF'}
                </Text>
              </View>
            </Pressable>

            {busyAction ? (
              <View style={styles.busyLine}>
                <ActivityIndicator size="small" color={palette.primary} />
                <Text style={styles.busyLineText}>{actionTitle(busyAction)}</Text>
              </View>
            ) : null}

            {biometricDetail ? (
              <View
                style={[
                  styles.resultBox,
                  biometricDetail.ok ? styles.resultBoxSuccess : styles.resultBoxDanger,
                ]}
              >
                <Text
                  style={[
                    styles.resultBoxTitle,
                    biometricDetail.ok ? styles.resultBoxTitleSuccess : styles.resultBoxTitleDanger,
                  ]}
                >
                  {biometricDetail.ok ? 'Authentication prompt passed' : 'Authentication prompt not completed'}
                </Text>
                <Text style={styles.resultBoxText}>{biometricDetail.text}</Text>
              </View>
            ) : null}

            {picked ? (
              <View
                style={[
                  styles.resultBox,
                  picked.canceled
                    ? styles.resultBoxNeutral
                    : picked.valid
                      ? styles.resultBoxSuccess
                      : styles.resultBoxDanger,
                ]}
              >
                <Text
                  style={[
                    styles.resultBoxTitle,
                    picked.canceled
                      ? styles.resultBoxTitleNeutral
                      : picked.valid
                        ? styles.resultBoxTitleSuccess
                        : styles.resultBoxTitleDanger,
                  ]}
                >
                  {picked.canceled
                    ? 'File picker canceled'
                    : picked.valid
                      ? 'Picked backup is valid'
                      : 'Picked file rejected'}
                </Text>
                {picked.fileName ? (
                  <Text style={styles.resultBoxMeta}>
                    {picked.fileName}
                    {picked.size !== null ? ` · ${picked.size} bytes` : ''}
                    {picked.checksum ? ` · SHA-256 ${picked.checksum.slice(0, 20)}…` : ''}
                  </Text>
                ) : null}
                <Text style={styles.resultBoxText}>{picked.detail}</Text>
              </View>
            ) : null}
          </View>

          <View style={styles.footerCard}>
            <Text style={styles.footerTitle}>What this gate does not prove yet</Text>
            <Text style={styles.footerText}>
              Final release pass will also verify the realme 12 Pro fingerprint sensor, Android file picker transfer
              to and from a computer, airplane-mode operation and signed release APK installation. A failed or
              skipped interactive check must be repeated on the physical device.
            </Text>
            <Text style={styles.footerMeta}>
              PoC build {Constants.expoConfig?.version ?? '1.0.0'} · package{' '}
              {Constants.expoConfig?.android?.package ?? 'com.factoryhub.mobile'} · temp DB: poc-gate.db
            </Text>
          </View>
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: palette.background },
  scroll: { flex: 1 },
  content: { paddingBottom: 40 },
  hero: {
    backgroundColor: palette.navy950,
    paddingHorizontal: 22,
    paddingBottom: 30,
    overflow: 'hidden',
    borderBottomLeftRadius: 28,
    borderBottomRightRadius: 28,
  },
  heroOrbLarge: {
    position: 'absolute',
    width: 300,
    height: 300,
    borderRadius: 150,
    backgroundColor: 'rgba(37, 99, 235, 0.18)',
    right: -120,
    top: -90,
  },
  heroOrbSmall: {
    position: 'absolute',
    width: 150,
    height: 150,
    borderRadius: 75,
    backgroundColor: 'rgba(96, 165, 250, 0.10)',
    left: -60,
    bottom: -70,
  },
  brandRow: { flexDirection: 'row', alignItems: 'center' },
  brandMark: {
    width: 46,
    height: 46,
    borderRadius: 15,
    backgroundColor: '#1f3a68',
    borderWidth: 1,
    borderColor: 'rgba(147, 197, 253, 0.35)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  brandMarkInner: { alignItems: 'flex-start' },
  brandLineLong: { width: 22, height: 4, borderRadius: 2, backgroundColor: '#fff' },
  brandLineShort: { width: 14, height: 4, borderRadius: 2, backgroundColor: '#93c5fd', marginTop: 5 },
  brandText: { marginLeft: 12 },
  brandName: {
    color: '#ffffff',
    fontFamily: fonts.extraBold,
    fontSize: 21,
    letterSpacing: -0.4,
  },
  brandSub: {
    color: '#94a3b8',
    fontFamily: fonts.regular,
    fontSize: 11,
    marginTop: 2,
  },
  heroBadges: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 24 },
  heroBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.07)',
    borderWidth: 1,
    borderColor: 'rgba(148,163,184,0.22)',
  },
  badgeDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#34d399',
    marginRight: 6,
  },
  heroBadgeText: {
    color: '#cbd5e1',
    fontFamily: fonts.bold,
    fontSize: 9,
    letterSpacing: 0.8,
  },
  heroTitle: {
    color: '#ffffff',
    fontFamily: fonts.extraBold,
    fontSize: 30,
    lineHeight: 36,
    letterSpacing: -0.9,
    marginTop: 20,
  },
  heroBody: {
    color: '#94a3b8',
    fontFamily: fonts.regular,
    fontSize: 13,
    lineHeight: 21,
    marginTop: 10,
    maxWidth: 560,
  },
  body: { paddingHorizontal: 16, paddingTop: 18 },
  card: {
    backgroundColor: palette.card,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: palette.border,
    padding: 18,
    shadowColor: '#0f172a',
    shadowOpacity: 0.04,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 6 },
    elevation: 2,
  },
  cardHeaderRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 12,
  },
  cardHeaderText: { flex: 1 },
  eyebrow: {
    color: palette.primary,
    fontFamily: fonts.bold,
    fontSize: 10,
    letterSpacing: 1,
    marginBottom: 5,
  },
  cardTitle: {
    color: palette.text,
    fontFamily: fonts.extraBold,
    fontSize: 20,
    letterSpacing: -0.4,
  },
  cardBody: {
    color: palette.body,
    fontFamily: fonts.regular,
    fontSize: 13,
    lineHeight: 20,
    marginTop: 10,
  },
  mono: { fontFamily: 'monospace', color: palette.purple, fontSize: 12 },
  overallBadge: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 5 },
  overallRunning: { backgroundColor: palette.primarySoft },
  overallPassed: { backgroundColor: palette.successBg },
  overallFailed: { backgroundColor: palette.dangerBg },
  overallBadgeText: { fontFamily: fonts.bold, fontSize: 9, letterSpacing: 0.7 },
  overallRunningText: { color: palette.primary },
  overallPassedText: { color: palette.success },
  overallFailedText: { color: palette.danger },
  primaryButton: {
    marginTop: 16,
    minHeight: 52,
    borderRadius: 15,
    backgroundColor: palette.primary,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    paddingHorizontal: 18,
    shadowColor: palette.primary,
    shadowOpacity: 0.22,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 5 },
    elevation: 3,
  },
  primaryButtonPressed: { backgroundColor: palette.primaryHover },
  primaryButtonDisabled: { opacity: 0.8 },
  primaryButtonText: {
    color: '#ffffff',
    fontFamily: fonts.bold,
    fontSize: 14,
    marginLeft: 10,
  },
  playIcon: {
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: 'rgba(255,255,255,0.2)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  playTriangle: {
    width: 0,
    height: 0,
    borderTopWidth: 4,
    borderBottomWidth: 4,
    borderLeftWidth: 6,
    borderTopColor: 'transparent',
    borderBottomColor: 'transparent',
    borderLeftColor: '#ffffff',
    marginLeft: 2,
  },
  progressBlock: { marginTop: 16 },
  progressLabels: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 7 },
  progressLabel: { color: palette.muted, fontFamily: fonts.semibold, fontSize: 11 },
  progressTrack: {
    height: 7,
    borderRadius: 4,
    backgroundColor: '#e2e8f0',
    overflow: 'hidden',
  },
  progressFill: { height: 7, borderRadius: 4, backgroundColor: palette.primary },
  progressFillDanger: { backgroundColor: palette.danger },
  notice: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    marginTop: 14,
    padding: 12,
    borderRadius: 13,
    borderWidth: 1,
  },
  noticeSuccess: { backgroundColor: palette.successBg, borderColor: '#a7f3d0' },
  noticeDanger: { backgroundColor: palette.dangerBg, borderColor: '#fecaca' },
  noticeDot: { width: 7, height: 7, borderRadius: 4, marginTop: 6, marginRight: 9 },
  noticeDotSuccess: { backgroundColor: palette.success },
  noticeDotDanger: { backgroundColor: palette.danger },
  noticeText: { flex: 1, fontFamily: fonts.semibold, fontSize: 12, lineHeight: 18 },
  noticeTextSuccess: { color: palette.success },
  noticeTextDanger: { color: palette.danger },
  sectionHeader: { marginTop: 24, marginBottom: 10, paddingHorizontal: 2 },
  sectionTitle: {
    color: palette.text,
    fontFamily: fonts.extraBold,
    fontSize: 18,
    letterSpacing: -0.35,
  },
  sectionCaption: {
    color: palette.muted,
    fontFamily: fonts.regular,
    fontSize: 12,
    lineHeight: 18,
    marginTop: 3,
  },
  checkList: { gap: 10 },
  checkCard: {
    backgroundColor: palette.card,
    borderWidth: 1,
    borderColor: palette.border,
    borderRadius: 16,
    padding: 14,
  },
  checkCardPassed: { borderColor: '#bbf7d0', backgroundColor: '#f8fffb' },
  checkCardFailed: { borderColor: '#fecaca', backgroundColor: '#fffafa' },
  checkTopRow: { flexDirection: 'row', alignItems: 'center' },
  checkIcon: {
    width: 34,
    height: 34,
    borderRadius: 11,
    backgroundColor: '#f1f5f9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkIconPassed: { backgroundColor: palette.successBg },
  checkIconFailed: { backgroundColor: palette.dangerBg },
  checkIconRunning: { backgroundColor: palette.primarySoft },
  checkIconText: { color: palette.muted, fontFamily: fonts.bold, fontSize: 11 },
  checkIconTextPassed: { color: palette.success, fontSize: 16 },
  checkIconTextFailed: { color: palette.danger, fontSize: 15 },
  checkTitleWrap: { flex: 1, marginLeft: 11 },
  checkTitle: { color: palette.text, fontFamily: fonts.bold, fontSize: 13, lineHeight: 18 },
  checkStatus: {
    color: palette.muted,
    fontFamily: fonts.bold,
    fontSize: 9,
    letterSpacing: 0.65,
    marginTop: 3,
  },
  checkStatusPassed: { color: palette.success },
  checkStatusFailed: { color: palette.danger },
  checkStatusRunning: { color: palette.primary },
  checkDetail: {
    color: palette.body,
    fontFamily: fonts.regular,
    fontSize: 11.5,
    lineHeight: 18,
    marginTop: 10,
  },
  checkDetailFailed: { color: palette.danger },
  checkDetailPending: { color: palette.faint },
  actionRow: { flexDirection: 'row', gap: 10, marginBottom: 10 },
  actionTile: {
    flex: 1,
    borderWidth: 1,
    borderColor: palette.border,
    borderRadius: 14,
    padding: 11,
    backgroundColor: '#ffffff',
    flexDirection: 'row',
    alignItems: 'center',
  },
  actionTilePressed: { backgroundColor: '#f8fafc', borderColor: palette.primaryBorder },
  actionTileDisabled: { opacity: 0.45 },
  actionTileIcon: {
    width: 34,
    height: 34,
    borderRadius: 11,
    backgroundColor: palette.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionTileGlyph: { color: palette.primary, fontSize: 18, fontFamily: fonts.bold },
  actionTileText: { flex: 1, marginLeft: 9 },
  actionTileTitle: { color: palette.text, fontFamily: fonts.bold, fontSize: 11.5, lineHeight: 15 },
  actionTileSub: { color: palette.muted, fontFamily: fonts.regular, fontSize: 9.5, lineHeight: 14, marginTop: 2 },
  wideAction: {
    borderWidth: 1,
    borderColor: palette.border,
    borderRadius: 14,
    padding: 12,
    backgroundColor: '#ffffff',
    flexDirection: 'row',
    alignItems: 'center',
  },
  wideActionGlyph: { color: palette.primary, fontSize: 20, width: 34, textAlign: 'center' },
  wideActionTitle: { color: palette.text, fontFamily: fonts.bold, fontSize: 12.5 },
  busyLine: { flexDirection: 'row', alignItems: 'center', marginTop: 12 },
  busyLineText: { color: palette.muted, fontFamily: fonts.semibold, fontSize: 11.5, marginLeft: 8, flex: 1 },
  resultBox: { marginTop: 12, borderWidth: 1, borderRadius: 13, padding: 12 },
  resultBoxSuccess: { backgroundColor: palette.successBg, borderColor: '#a7f3d0' },
  resultBoxDanger: { backgroundColor: palette.dangerBg, borderColor: '#fecaca' },
  resultBoxNeutral: { backgroundColor: '#f8fafc', borderColor: palette.border },
  resultBoxTitle: { fontFamily: fonts.bold, fontSize: 12.5, marginBottom: 4 },
  resultBoxTitleSuccess: { color: palette.success },
  resultBoxTitleDanger: { color: palette.danger },
  resultBoxTitleNeutral: { color: palette.body },
  resultBoxMeta: {
    color: palette.body,
    fontFamily: fonts.semibold,
    fontSize: 10.5,
    lineHeight: 16,
    marginBottom: 4,
  },
  resultBoxText: { color: palette.body, fontFamily: fonts.regular, fontSize: 11.5, lineHeight: 17 },
  footerCard: {
    marginTop: 18,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#fde68a',
    backgroundColor: palette.warningBg,
    padding: 15,
  },
  footerTitle: { color: palette.warning, fontFamily: fonts.bold, fontSize: 12.5 },
  footerText: { color: '#92400e', fontFamily: fonts.regular, fontSize: 11.5, lineHeight: 18, marginTop: 5 },
  footerMeta: { color: palette.muted, fontFamily: fonts.regular, fontSize: 10, lineHeight: 15, marginTop: 10 },
});
