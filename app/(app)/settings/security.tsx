import React, { useCallback, useEffect, useState } from 'react';
import { Linking, StyleSheet, Text, View } from 'react-native';

import { useApp } from '../../../src/core/AppProvider';
import { authErrorText, getBiometricCapability, authenticateWithBiometrics } from '../../../src/core/authUi';
import { useNav } from '../../../src/core/nav';
import {
  Badge,
  Banner,
  Button,
  Card,
  Divider,
  ModalSheet,
  Screen,
  TextField,
  ToggleRow,
  Txt,
} from '../../../src/ui/primitives';
import { palette } from '../../../src/ui/theme';

function normalizePin(value: string): string {
  return value.replace(/[^0-9]/g, '').slice(0, 6);
}

export default function SecuritySettingsScreen() {
  const { services, t, auth, refreshAuth, showMessage, isRTL } = useApp();
  const nav = useNav();
  const owner = auth?.owner ?? null;

  // Change password
  const [pwCurrent, setPwCurrent] = useState('');
  const [pwNew, setPwNew] = useState('');
  const [pwConfirm, setPwConfirm] = useState('');
  const [pwError, setPwError] = useState<string | null>(null);
  const [pwBusy, setPwBusy] = useState(false);

  const changePassword = async () => {
    setPwError(null);
    if (!pwCurrent || !pwNew) {
      setPwError(t('setup_required_fields'));
      return;
    }
    if (pwNew !== pwConfirm) {
      setPwError(t('setup_pw_mismatch'));
      return;
    }
    setPwBusy(true);
    try {
      await services.auth.changePassword(pwCurrent, pwNew);
      setPwCurrent('');
      setPwNew('');
      setPwConfirm('');
      await refreshAuth();
      showMessage(t('sec_password_changed'), 'success');
    } catch (err) {
      setPwError(authErrorText(err, t));
    } finally {
      setPwBusy(false);
    }
  };

  // PIN
  const [pinPassword, setPinPassword] = useState('');
  const [pinNew, setPinNew] = useState('');
  const [pinConfirm, setPinConfirm] = useState('');
  const [pinError, setPinError] = useState<string | null>(null);
  const [pinBusy, setPinBusy] = useState(false);

  const setPin = async () => {
    setPinError(null);
    if (!pinPassword) {
      setPinError(t('sec_current_pw_prompt'));
      return;
    }
    if (!/^\d{6}$/.test(pinNew)) {
      setPinError(t('err_pin_format'));
      return;
    }
    if (pinNew !== pinConfirm) {
      setPinError(t('setup_pin_mismatch'));
      return;
    }
    setPinBusy(true);
    try {
      await services.auth.setPin(pinPassword, pinNew);
      setPinPassword('');
      setPinNew('');
      setPinConfirm('');
      await refreshAuth();
      showMessage(t('sec_pin_updated'), 'success');
    } catch (err) {
      setPinError(authErrorText(err, t));
    } finally {
      setPinBusy(false);
    }
  };

  const disablePin = async () => {
    setPinError(null);
    if (!pinPassword) {
      setPinError(t('sec_current_pw_prompt'));
      return;
    }
    setPinBusy(true);
    try {
      await services.auth.disablePin(pinPassword);
      setPinPassword('');
      await refreshAuth();
      showMessage(t('sec_pin_disabled_ok'), 'success');
    } catch (err) {
      setPinError(authErrorText(err, t));
    } finally {
      setPinBusy(false);
    }
  };

  // Biometrics
  const [bioCapability, setBioCapability] = useState<{ available: boolean; enrolled: boolean; hardware: boolean } | null>(null);
  const [bioPassword, setBioPassword] = useState('');
  const [bioError, setBioError] = useState<string | null>(null);
  const [bioBusy, setBioBusy] = useState(false);

  const loadBio = useCallback(async () => {
    const capability = await getBiometricCapability();
    setBioCapability(capability);
  }, []);

  useEffect(() => {
    void loadBio();
  }, [loadBio]);

  const toggleBiometric = async () => {
    setBioError(null);
    if (!owner) return;
    const enable = !owner.biometricEnabled;
    if (!bioCapability?.available) {
      setBioError(t('sec_biometric_unavailable_note'));
      return;
    }
    if (!bioPassword) {
      setBioError(t('sec_current_pw_prompt'));
      return;
    }
    setBioBusy(true);
    try {
      if (enable) {
        // Confirm the device biometric is usable before enabling it.
        const ok = await authenticateWithBiometrics(t('lock_biometric_prompt'));
        if (!ok) {
          setBioError(t('lock_biometric_cancelled'));
          return;
        }
      }
      await services.auth.setBiometricEnabled(bioPassword, enable);
      setBioPassword('');
      await refreshAuth();
      showMessage(enable ? t('sec_biometric_on') : t('sec_biometric_off'), 'success');
    } catch (err) {
      setBioError(authErrorText(err, t));
    } finally {
      setBioBusy(false);
    }
  };

  // Recovery
  const [recoveryPassword, setRecoveryPassword] = useState('');
  const [recoveryError, setRecoveryError] = useState<string | null>(null);
  const [recoveryBusy, setRecoveryBusy] = useState(false);
  const [recoveryCode, setRecoveryCode] = useState<string | null>(null);
  const [recoveryAck, setRecoveryAck] = useState(false);

  const generateRecovery = async () => {
    setRecoveryError(null);
    if (!recoveryPassword) {
      setRecoveryError(t('sec_current_pw_prompt'));
      return;
    }
    setRecoveryBusy(true);
    try {
      const result = await services.auth.regenerateRecoveryCode(recoveryPassword);
      setRecoveryPassword('');
      setRecoveryAck(false);
      setRecoveryCode(result.recoveryCode);
      await refreshAuth();
    } catch (err) {
      setRecoveryError(authErrorText(err, t));
    } finally {
      setRecoveryBusy(false);
    }
  };

  const closeRecovery = () => {
    if (!recoveryAck) return;
    setRecoveryCode(null);
    setRecoveryAck(false);
  };

  return (
    <Screen title={t('settings_security_title')} subtitle={t('settings_security_sub')} showBack onBack={() => nav.back()}>
      {/* Biometrics — primary unlock method */}
      <Card>
        <View style={[styles.titleRow, { flexDirection: isRTL ? 'row-reverse' : 'row' }]}>
          <Txt weight="bold" size={15} style={styles.flex}>
            {t('sec_biometric_title')}
          </Txt>
          <Badge
            label={owner?.biometricEnabled ? t('sec_biometric_on_short') : t('sec_not_enabled')}
            tone={owner?.biometricEnabled ? 'success' : 'neutral'}
          />
        </View>
        <Txt size={12} color={palette.muted} style={{ lineHeight: 18, marginTop: 4 }}>
          {!bioCapability?.available
            ? bioCapability?.hardware && !bioCapability.enrolled
              ? t('sec_biometric_not_enrolled_note')
              : t('sec_biometric_unavailable_note')
            : owner?.biometricEnabled
              ? t('sec_biometric_enabled_note')
              : t('sec_biometric_disabled_note')}
        </Txt>
        {bioCapability?.hardware && !bioCapability.enrolled ? (
          <Banner
            tone="info"
            text={t('setup_biometric_enroll_help')}
            actionLabel={t('sec_open_settings')}
            onAction={() => void Linking.openSettings()}
            style={{ marginTop: 10 }}
          />
        ) : null}
        <Banner tone="info" text={t('sec_always_lock_note')} style={{ marginTop: 10 }} />
        <View style={styles.form}>
          <TextField
            label={t('sec_current_password')}
            value={bioPassword}
            onChangeText={setBioPassword}
            isPassword
            editable={!bioBusy}
            autoCapitalize="none"
            autoCorrect={false}
          />
          {bioError ? (
            <Txt size={12.5} color={palette.danger} weight="semibold">
              {bioError}
            </Txt>
          ) : null}
          <Button
            label={
              bioBusy
                ? t('mob_saving')
                : owner?.biometricEnabled
                  ? t('sec_biometric_disable')
                  : t('sec_biometric_enable')
            }
            onPress={toggleBiometric}
            loading={bioBusy}
            variant={owner?.biometricEnabled ? 'outline' : 'primary'}
            fullWidth
          />
        </View>
      </Card>

      {/* Change password */}
      <Card>
        <Txt weight="bold" size={15}>
          {t('sec_change_password_title')}
        </Txt>
        <View style={styles.form}>
          <TextField
            label={t('sec_current_password')}
            value={pwCurrent}
            onChangeText={setPwCurrent}
            isPassword
            editable={!pwBusy}
            autoCapitalize="none"
            autoCorrect={false}
          />
          <TextField
            label={t('sec_new_password')}
            value={pwNew}
            onChangeText={setPwNew}
            isPassword
            editable={!pwBusy}
            autoCapitalize="none"
            autoCorrect={false}
            hint={t('setup_pw_hint')}
          />
          <TextField
            label={t('sec_confirm_password')}
            value={pwConfirm}
            onChangeText={setPwConfirm}
            isPassword
            editable={!pwBusy}
            autoCapitalize="none"
            autoCorrect={false}
          />
          {pwError ? (
            <Txt size={12.5} color={palette.danger} weight="semibold">
              {pwError}
            </Txt>
          ) : null}
          <Button
            label={pwBusy ? t('mob_saving') : t('sec_change_password_btn')}
            onPress={changePassword}
            loading={pwBusy}
            fullWidth
          />
        </View>
      </Card>

      {/* PIN */}
      <Card>
        <View style={[styles.titleRow, { flexDirection: isRTL ? 'row-reverse' : 'row' }]}>
          <Txt weight="bold" size={15} style={styles.flex}>
            {t('sec_pin_title')}
          </Txt>
          <Badge label={owner?.pinEnabled ? t('mob_active') : t('sec_not_enabled')} tone={owner?.pinEnabled ? 'success' : 'neutral'} />
        </View>
        <Txt size={12} color={palette.muted} style={{ lineHeight: 18, marginTop: 4 }}>
          {owner?.pinEnabled ? t('sec_pin_enabled_note') : t('sec_pin_disabled_note')}
        </Txt>
        <View style={styles.form}>
          {!owner?.pinEnabled ? (
            <>
              <TextField
                label={t('sec_new_pin')}
                value={pinNew}
                onChangeText={(v) => setPinNew(normalizePin(v))}
                keyboardType="number-pad"
                maxLength={6}
                editable={!pinBusy}
                hint={t('setup_pin')}
              />
              <TextField
                label={t('sec_pin_confirm')}
                value={pinConfirm}
                onChangeText={(v) => setPinConfirm(normalizePin(v))}
                keyboardType="number-pad"
                maxLength={6}
                editable={!pinBusy}
              />
            </>
          ) : null}
          <TextField
            label={t('sec_current_password')}
            value={pinPassword}
            onChangeText={setPinPassword}
            isPassword
            editable={!pinBusy}
            autoCapitalize="none"
            autoCorrect={false}
          />
          {pinError ? (
            <Txt size={12.5} color={palette.danger} weight="semibold">
              {pinError}
            </Txt>
          ) : null}
          {owner?.pinEnabled ? (
            <Button
              label={pinBusy ? t('mob_saving') : t('sec_pin_disable_btn')}
              onPress={disablePin}
              loading={pinBusy}
              variant="outline"
              fullWidth
            />
          ) : (
            <Button
              label={pinBusy ? t('mob_saving') : t('sec_pin_set_btn')}
              onPress={setPin}
              loading={pinBusy}
              fullWidth
            />
          )}
        </View>
      </Card>

      {/* Recovery */}
      <Card>
        <View style={[styles.titleRow, { flexDirection: isRTL ? 'row-reverse' : 'row' }]}>
          <Txt weight="bold" size={15} style={styles.flex}>
            {t('sec_recovery_title')}
          </Txt>
          <Badge
            label={owner?.recoveryAvailable ? t('sec_recovery_ready') : t('sec_recovery_not_set')}
            tone={owner?.recoveryAvailable ? 'success' : 'warning'}
          />
        </View>
        <Txt size={12} color={palette.muted} style={{ lineHeight: 18, marginTop: 4 }}>
          {t('sec_recovery_hint')}
        </Txt>
        {owner && !owner.recoveryAvailable ? (
          <Banner tone="warning" text={t('sec_recovery_none_note')} style={{ marginTop: 10 }} />
        ) : null}
        <Banner tone="warning" text={t('recovery_loss_warning')} style={{ marginTop: 10 }} />
        <View style={styles.form}>
          <TextField
            label={t('sec_current_password')}
            value={recoveryPassword}
            onChangeText={setRecoveryPassword}
            isPassword
            editable={!recoveryBusy}
            autoCapitalize="none"
            autoCorrect={false}
          />
          {recoveryError ? (
            <Txt size={12.5} color={palette.danger} weight="semibold">
              {recoveryError}
            </Txt>
          ) : null}
          <Button
            label={recoveryBusy ? t('mob_saving') : t('sec_recovery_btn')}
            onPress={generateRecovery}
            loading={recoveryBusy}
            variant="outline"
            fullWidth
          />
        </View>
      </Card>

      <Txt size={11.5} color={palette.muted} align="center" style={{ lineHeight: 18 }}>
        {t('sec_actions_note')}
      </Txt>

      <ModalSheet
        visible={recoveryCode !== null}
        title={t('sec_recovery_new_title')}
        onClose={closeRecovery}
        footer={
          <Button
            label={t('recovery_confirm_check')}
            onPress={closeRecovery}
            disabled={!recoveryAck}
            fullWidth
            size="lg"
          />
        }
      >
        <Banner tone="warning" text={t('recovery_warning')} />
        <View style={styles.codeBox}>
          <Text selectable style={styles.codeText}>
            {recoveryCode ?? ''}
          </Text>
        </View>
        <Txt size={12} color={palette.muted} style={{ lineHeight: 18 }}>
          {t('recovery_loss_warning')}
        </Txt>
        <Divider />
        <ToggleRow
          label={t('recovery_confirm_check')}
          value={recoveryAck}
          onValueChange={setRecoveryAck}
        />
      </ModalSheet>
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  form: { gap: 12, marginTop: 10 },
  titleRow: { alignItems: 'center', gap: 8 },
  codeBox: {
    backgroundColor: '#0f172a',
    borderRadius: 14,
    paddingVertical: 16,
    paddingHorizontal: 14,
    alignItems: 'center',
    marginVertical: 4,
  },
  codeText: {
    color: '#f8fafc',
    fontSize: 20,
    fontWeight: '800',
    letterSpacing: 2,
    textAlign: 'center',
  },
});
