import React, { useCallback, useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { useApp } from '../../../src/core/AppProvider';
import {
  formatBytes,
  pickBackupFile,
  saveFileToChosenFolder,
  type PickedBackup,
} from '../../../src/core/deviceIo';
import { useNav } from '../../../src/core/nav';
import { formatDateTime } from '../../../src/domain/dates';
import { errorKey, errorParams } from '../../../src/domain/errors';
import { createEncryptedBackup, restoreEncryptedBackup, type CreatedBackup } from '../../../src/platform/backup';
import { shareGeneratedFile } from '../../../src/print/service';
import {
  Banner,
  Button,
  Card,
  ConfirmDialog,
  Divider,
  Screen,
  TextField,
  Txt,
} from '../../../src/ui/primitives';
import { palette } from '../../../src/ui/theme';

export default function BackupSettingsScreen() {
  const {
    services,
    host,
    t,
    isRTL,
    backupStatus,
    refreshBackupStatus,
    afterRestore,
    showMessage,
    showError,
  } = useApp();
  const nav = useNav();

  // ----- Create backup -----
  const [passphrase, setPassphrase] = useState('');
  const [passphraseConfirm, setPassphraseConfirm] = useState('');
  const [createError, setCreateError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState<CreatedBackup | null>(null);
  const [folderBusy, setFolderBusy] = useState(false);
  const [shareBusy, setShareBusy] = useState(false);

  const handleCreate = async () => {
    setCreateError(null);
    if (passphrase.length < 8) {
      setCreateError(t('backup_passphrase_short'));
      return;
    }
    if (passphrase !== passphraseConfirm) {
      setCreateError(t('backup_passphrase_mismatch'));
      return;
    }
    setCreating(true);
    try {
      const result = await createEncryptedBackup(host, passphrase);
      setCreated(result);
      setPassphrase('');
      setPassphraseConfirm('');
      await refreshBackupStatus();
      showMessage(
        t('backup_created_msg', { size: formatBytes(result.sizeBytes), records: result.totalRecords }),
        'success'
      );
    } catch (err) {
      setCreateError(t(errorKey(err), errorParams(err)));
    } finally {
      setCreating(false);
    }
  };

  const handleSaveToFolder = async () => {
    if (!created) return;
    setFolderBusy(true);
    try {
      const outcome = await saveFileToChosenFolder(created.file, created.fileName, 'application/octet-stream');
      if (outcome === 'saved') {
        showMessage(t('backup_saved_folder'), 'success');
      } else {
        showMessage(t('backup_folder_cancelled'), 'info');
      }
    } catch {
      showMessage(t('backup_save_failed'), 'error');
    } finally {
      setFolderBusy(false);
    }
  };

  const handleShare = async () => {
    if (!created) return;
    setShareBusy(true);
    try {
      await shareGeneratedFile(created.file, 'application/octet-stream', created.fileName);
    } catch (err) {
      if (err instanceof Error && err.message === 'sharing-unavailable') {
        showMessage(t('mob_share_unavailable'), 'error');
      } else {
        showMessage(t('backup_save_failed'), 'error');
      }
    } finally {
      setShareBusy(false);
    }
  };

  // ----- Restore -----
  const [picked, setPicked] = useState<PickedBackup | null>(null);
  const [restorePassphrase, setRestorePassphrase] = useState('');
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const [restoreConfirm, setRestoreConfirm] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [picking, setPicking] = useState(false);

  const handlePick = async () => {
    setRestoreError(null);
    setPicking(true);
    try {
      const file = await pickBackupFile();
      if (file) {
        setPicked(file);
        setRestorePassphrase('');
      }
    } catch {
      setRestoreError(t('backup_picker_unavailable'));
    } finally {
      setPicking(false);
    }
  };

  const handleRestorePress = () => {
    setRestoreError(null);
    if (!picked) {
      setRestoreError(t('backup_error_file'));
      return;
    }
    if (!restorePassphrase) {
      setRestoreError(t('backup_error_passphrase'));
      return;
    }
    setRestoreConfirm(true);
  };

  const handleRestoreConfirmed = async () => {
    if (!picked) return;
    setRestoring(true);
    setRestoreError(null);
    try {
      await restoreEncryptedBackup(host, picked.bytes, restorePassphrase);
      await afterRestore();
      setRestoreConfirm(false);
      setPicked(null);
      setRestorePassphrase('');
      showMessage(t('backup_restore_success'), 'success');
    } catch (err) {
      setRestoreConfirm(false);
      const message = t(errorKey(err), errorParams(err));
      setRestoreError(message);
      showError(err);
    } finally {
      setRestoring(false);
    }
  };

  // ----- Reminder -----
  const [reminderDays, setReminderDays] = useState(String(backupStatus?.reminderDays ?? 7));
  const [reminderError, setReminderError] = useState<string | null>(null);
  const [reminderBusy, setReminderBusy] = useState(false);

  const loadReminder = useCallback(async () => {
    try {
      const days = await services.settings.getBackupReminderDays();
      setReminderDays(String(days));
    } catch {
      // Keep existing field value.
    }
  }, [services]);

  useEffect(() => {
    void loadReminder();
  }, [loadReminder]);

  useEffect(() => {
    if (backupStatus) setReminderDays(String(backupStatus.reminderDays));
  }, [backupStatus]);

  const handleSaveReminder = async () => {
    setReminderError(null);
    const raw = reminderDays.trim();
    if (!/^\d+$/.test(raw)) {
      setReminderError(t('backup_reminder_invalid'));
      return;
    }
    const value = Number(raw);
    if (!Number.isInteger(value) || value < 0 || value > 365) {
      setReminderError(t('backup_reminder_invalid'));
      return;
    }
    setReminderBusy(true);
    try {
      await services.settings.setBackupReminderDays(value);
      await refreshBackupStatus();
      showMessage(t('backup_reminder_saved'), 'success');
    } catch (err) {
      setReminderError(t(errorKey(err), errorParams(err)));
    } finally {
      setReminderBusy(false);
    }
  };

  const lastBackupAt = backupStatus?.lastBackupAt ?? null;

  return (
    <Screen title={t('settings_backup_title')} subtitle={t('settings_backup_sub')} showBack onBack={() => nav.back()}>
      {/* Status */}
      <Card>
        <View style={[styles.row, { flexDirection: isRTL ? 'row-reverse' : 'row' }]}>
          <View style={styles.flex}>
            <Txt size={11.5} color={palette.muted}>
              {t('backup_last')}
            </Txt>
            <Txt weight="bold" size={14.5} style={{ marginTop: 2 }}>
              {lastBackupAt ? formatDateTime(lastBackupAt) : t('backup_never')}
            </Txt>
          </View>
          <Banner
            tone={backupStatus?.due ? 'warning' : 'success'}
            text={backupStatus?.due ? t('backup_due_now') : t('backup_up_to_date')}
          />
        </View>
      </Card>

      {/* Create */}
      <Card>
        <Txt weight="bold" size={15}>
          {t('backup_create_title')}
        </Txt>
        <Txt size={12} color={palette.muted} style={styles.desc}>
          {t('backup_create_desc')}
        </Txt>
        <View style={styles.form}>
          <TextField
            label={t('backup_passphrase')}
            value={passphrase}
            onChangeText={setPassphrase}
            isPassword
            editable={!creating}
            autoCapitalize="none"
            autoCorrect={false}
            hint={t('backup_passphrase_hint')}
          />
          <TextField
            label={t('backup_passphrase_confirm')}
            value={passphraseConfirm}
            onChangeText={setPassphraseConfirm}
            isPassword
            editable={!creating}
            autoCapitalize="none"
            autoCorrect={false}
          />
          {createError ? (
            <Txt size={12.5} color={palette.danger} weight="semibold">
              {createError}
            </Txt>
          ) : null}
          <Button
            label={creating ? t('backup_creating') : t('backup_create_btn')}
            onPress={handleCreate}
            loading={creating}
            fullWidth
            size="lg"
            icon="🔐"
          />
        </View>
      </Card>

      {created ? (
        <Card style={styles.createdCard}>
          <View style={[styles.row, { flexDirection: isRTL ? 'row-reverse' : 'row' }]}>
            <View style={styles.flex}>
              <Txt weight="bold" size={15} color={palette.success}>
                {t('backup_created_title')}
              </Txt>
              <Txt size={12.5} color={palette.body} style={{ marginTop: 4 }} numberOfLines={1}>
                {created.fileName}
              </Txt>
              <Txt size={11.5} color={palette.muted} style={{ marginTop: 2 }}>
                {formatBytes(created.sizeBytes)} • {created.totalRecords}
              </Txt>
              <Txt size={11.5} color={palette.body} style={{ marginTop: 6, lineHeight: 17 }}>
                {t('backup_stats', {
                  customers: created.manifest.counts.customers ?? 0,
                  products: created.manifest.counts.products ?? 0,
                  invoices: created.manifest.counts.invoices ?? 0,
                  returns: created.manifest.counts.returns ?? 0,
                  payments: created.manifest.counts.payments ?? 0,
                  checks: created.manifest.counts.checks ?? 0,
                  attachments: created.manifest.counts.attachments ?? 0,
                })}
              </Txt>
            </View>
          </View>
          <Divider />
          <View style={styles.form}>
            <Button
              label={folderBusy ? t('mob_loading') : t('backup_save_to_folder')}
              onPress={handleSaveToFolder}
              loading={folderBusy}
              disabled={shareBusy}
              fullWidth
              icon="📁"
            />
            <Button
              label={shareBusy ? t('mob_loading') : t('backup_share')}
              onPress={handleShare}
              loading={shareBusy}
              disabled={folderBusy}
              variant="outline"
              fullWidth
              icon="↗"
            />
          </View>
          <Txt size={11.5} color={palette.muted} style={{ marginTop: 8, lineHeight: 17 }}>
            {t('backup_share_saved')}
          </Txt>
        </Card>
      ) : null}

      {/* Restore */}
      <Card>
        <Txt weight="bold" size={15}>
          {t('backup_restore_title')}
        </Txt>
        <Txt size={12} color={palette.muted} style={styles.desc}>
          {t('backup_restore_desc')}
        </Txt>
        <View style={styles.form}>
          <Button
            label={picking ? t('mob_loading') : t('backup_restore_pick')}
            onPress={handlePick}
            loading={picking}
            disabled={restoring}
            variant="outline"
            fullWidth
            icon="📂"
          />
          {picked ? (
            <View style={styles.pickedBox}>
              <Txt size={12.5} weight="bold" color={palette.body} numberOfLines={1}>
                {t('backup_restore_selected', { name: picked.name })}
              </Txt>
              <Txt size={11.5} color={palette.muted} style={{ marginTop: 2 }}>
                {formatBytes(picked.size)}
              </Txt>
            </View>
          ) : null}
          <TextField
            label={t('backup_restore_passphrase')}
            value={restorePassphrase}
            onChangeText={setRestorePassphrase}
            isPassword
            editable={!restoring}
            autoCapitalize="none"
            autoCorrect={false}
          />
          {restoreError ? (
            <Txt size={12.5} color={palette.danger} weight="semibold">
              {restoreError}
            </Txt>
          ) : null}
          <Button
            label={restoring ? t('backup_restoring') : t('backup_restore_btn')}
            onPress={handleRestorePress}
            loading={restoring}
            disabled={!picked || picking}
            variant="danger"
            fullWidth
            icon="♻"
          />
        </View>
      </Card>

      {/* Reminder */}
      <Card>
        <Txt weight="bold" size={15}>
          {t('backup_reminder_title')}
        </Txt>
        <Txt size={12} color={palette.muted} style={styles.desc}>
          {t('backup_reminder_desc')}
        </Txt>
        <View style={styles.form}>
          <TextField
            label={t('backup_reminder_days')}
            value={reminderDays}
            onChangeText={(v) => setReminderDays(v.replace(/[^0-9]/g, '').slice(0, 3))}
            keyboardType="number-pad"
            editable={!reminderBusy}
            error={reminderError}
          />
          <Button
            label={reminderBusy ? t('mob_saving') : t('backup_reminder_save')}
            onPress={handleSaveReminder}
            loading={reminderBusy}
            fullWidth
          />
        </View>
      </Card>

      <ConfirmDialog
        visible={restoreConfirm}
        title={t('backup_restore_confirm_title')}
        message={`${t('backup_restore_confirm_msg')}\n\n${picked ? picked.name : ''}`}
        confirmLabel={t('backup_restore_btn')}
        onConfirm={handleRestoreConfirmed}
        onCancel={() => setRestoreConfirm(false)}
        loading={restoring}
        danger
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  row: { alignItems: 'center', gap: 10, flexWrap: 'wrap' },
  desc: { lineHeight: 18, marginTop: 6 },
  form: { gap: 12, marginTop: 12 },
  createdCard: { backgroundColor: palette.successBg, borderColor: '#a7f3d0' },
  pickedBox: {
    backgroundColor: '#f8fafc',
    borderRadius: 11,
    borderWidth: 1,
    borderColor: palette.border,
    padding: 10,
  },
});
