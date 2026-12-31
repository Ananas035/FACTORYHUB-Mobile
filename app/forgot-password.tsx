import { useRouter } from 'expo-router';
import React, { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { authErrorText } from '../src/core/authUi';
import { useApp } from '../src/core/AppProvider';
import { asHref } from '../src/core/nav';
import {
  AuthCard,
  AuthScaffold,
  Banner,
  Button,
  TextField,
  ToggleRow,
  Txt,
} from '../src/ui/primitives';
import { palette } from '../src/ui/theme';

export default function ForgotPasswordScreen() {
  const { services, t, refreshAuth, auth } = useApp();
  const router = useRouter();
  const recoveryUnavailable = Boolean(auth?.owner && !auth.owner.recoveryAvailable);

  const [step, setStep] = useState<'verify' | 'reset' | 'done'>('verify');
  const [identifier, setIdentifier] = useState('');
  const [phone, setPhone] = useState('');
  const [recoveryCode, setRecoveryCode] = useState('');
  const [resetToken, setResetToken] = useState<string | null>(null);

  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [pinEnabled, setPinEnabled] = useState(false);
  const [newPin, setNewPin] = useState('');
  const [newPinConfirm, setNewPinConfirm] = useState('');
  const [issuedRecoveryCode, setIssuedRecoveryCode] = useState<string | null>(null);
  const [acknowledged, setAcknowledged] = useState(false);

  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const handleVerify = async () => {
    setError(null);
    if (!identifier.trim() || !phone.trim() || !recoveryCode.trim()) {
      setError(t('forgot_error_required'));
      return;
    }
    setBusy(true);
    try {
      const result = await services.auth.requestPasswordReset(identifier.trim(), phone.trim(), recoveryCode.trim());
      setResetToken(result.resetToken);
      setStep('reset');
    } catch (err) {
      setError(authErrorText(err, t));
    } finally {
      setBusy(false);
    }
  };

  const handleReset = async () => {
    setError(null);
    if (!resetToken) {
      setError(t('forgot_token_missing'));
      return;
    }
    if (!newPassword || !confirmPassword) {
      setError(t('reset_pw_error_required'));
      return;
    }
    if (newPassword !== confirmPassword) {
      setError(t('setup_pw_mismatch'));
      return;
    }
    if (newPassword.length < 8 || !/[A-Za-z]/.test(newPassword) || !/\d/.test(newPassword)) {
      setError(t('err_password_policy'));
      return;
    }
    if (pinEnabled) {
      if (!/^\d{6}$/.test(newPin)) {
        setError(t('err_pin_format'));
        return;
      }
      if (newPin !== newPinConfirm) {
        setError(t('setup_pin_mismatch'));
        return;
      }
    }
    setBusy(true);
    try {
      const result = await services.auth.resetPassword(resetToken, newPassword, pinEnabled ? newPin : null);
      setIssuedRecoveryCode(result.recoveryCode);
      setResetToken(null);
      setNewPassword('');
      setConfirmPassword('');
      setNewPin('');
      setNewPinConfirm('');
      setStep('done');
    } catch (err) {
      setError(authErrorText(err, t));
    } finally {
      setBusy(false);
    }
  };

  const goLogin = async () => {
    try {
      await refreshAuth();
    } catch {
      // Even if refresh fails, navigate to login where the state is re-evaluated.
    }
    router.replace(asHref('/login'));
  };

  if (step === 'done' && issuedRecoveryCode) {
    return (
      <AuthScaffold title={t('reset_success_title')} subtitle={t('reset_success_msg')}>
        <AuthCard>
          <Txt weight="bold" size={14} align="center">
            {t('reset_new_recovery_title')}
          </Txt>
          <View style={styles.codeBox}>
            <Txt weight="extraBold" size={22} color={palette.navy900} align="center" selectable style={styles.codeText}>
              {issuedRecoveryCode}
            </Txt>
          </View>
          <Banner tone="danger" text={t('recovery_loss_warning')} />
          <Pressable
            onPress={() => setAcknowledged((v) => !v)}
            style={styles.checkRow}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: acknowledged }}
          >
            <View style={[styles.checkbox, acknowledged && styles.checkboxOn]}>
              <Txt color="#ffffff" weight="bold" size={12}>
                {acknowledged ? '✓' : ''}
              </Txt>
            </View>
            <Txt size={13} weight="semibold" style={{ flex: 1 }}>
              {t('recovery_confirm_check')}
            </Txt>
          </Pressable>
          <Button
            label={t('reset_go_login')}
            onPress={goLogin}
            disabled={!acknowledged}
            fullWidth
            size="lg"
          />
        </AuthCard>
      </AuthScaffold>
    );
  }

  if (step === 'reset') {
    return (
      <AuthScaffold title={t('reset_pw_title')} subtitle={t('reset_pw_subtitle')}>
        <AuthCard>
          <Banner tone="info" text={t('forgot_ttl_note')} />
          <TextField
            label={t('reset_new_password')}
            value={newPassword}
            onChangeText={setNewPassword}
            isPassword
            hint={t('setup_pw_hint')}
            autoCapitalize="none"
            autoCorrect={false}
            textContentType="newPassword"
            editable={!busy}
            required
          />
          <TextField
            label={t('reset_confirm_password')}
            value={confirmPassword}
            onChangeText={setConfirmPassword}
            isPassword
            autoCapitalize="none"
            autoCorrect={false}
            textContentType="newPassword"
            editable={!busy}
            required
          />
          <ToggleRow
            label={t('reset_new_pin_toggle')}
            value={pinEnabled}
            onValueChange={(value) => {
              setPinEnabled(value);
              if (!value) {
                setNewPin('');
                setNewPinConfirm('');
              }
            }}
          />
          {pinEnabled ? (
            <>
              <TextField
                label={t('sec_new_pin')}
                value={newPin}
                onChangeText={(value) => setNewPin(value.replace(/[^0-9]/g, '').slice(0, 6))}
                keyboardType="number-pad"
                maxLength={6}
                isPassword
                editable={!busy}
                required
              />
              <TextField
                label={t('sec_pin_confirm')}
                value={newPinConfirm}
                onChangeText={(value) => setNewPinConfirm(value.replace(/[^0-9]/g, '').slice(0, 6))}
                keyboardType="number-pad"
                maxLength={6}
                isPassword
                editable={!busy}
                required
              />
            </>
          ) : null}
          {error ? (
            <View style={styles.errorBox}>
              <Txt size={12.5} color={palette.danger} weight="semibold">
                {error}
              </Txt>
            </View>
          ) : null}
          <Button
            label={busy ? t('reset_saving') : t('reset_submit')}
            onPress={handleReset}
            loading={busy}
            fullWidth
            size="lg"
          />
          <Pressable
            onPress={() => {
              setError(null);
              setStep('verify');
            }}
            hitSlop={8}
            accessibilityRole="button"
            style={styles.linkCenter}
          >
            <Txt size={13} weight="semibold" color={palette.primary} align="center">
              {t('forgot_back_login')}
            </Txt>
          </Pressable>
        </AuthCard>
      </AuthScaffold>
    );
  }

  return (
    <AuthScaffold
      title={t('forgot_mob_title')}
      subtitle={t('forgot_mob_subtitle')}
      footer={t('mob_offline_note')}
    >
      <AuthCard>
        {recoveryUnavailable ? (
          <Banner
            tone="warning"
            text={t('forgot_no_recovery_note')}
            actionLabel={t('forgot_back_login')}
            onAction={() => router.replace(asHref('/login'))}
          />
        ) : null}
        <TextField
          label={t('forgot_identifier')}
          value={identifier}
          onChangeText={setIdentifier}
          autoCapitalize="none"
          autoCorrect={false}
          editable={!busy}
          required
        />
        <TextField
          label={t('forgot_phone_label')}
          value={phone}
          onChangeText={setPhone}
          keyboardType="phone-pad"
          editable={!busy}
          required
        />
        <TextField
          label={t('forgot_recovery_code')}
          value={recoveryCode}
          onChangeText={setRecoveryCode}
          autoCapitalize="characters"
          autoCorrect={false}
          editable={!busy}
          required
        />
        <Banner tone="info" text={t('forgot_ttl_note')} />
        {error ? (
          <View style={styles.errorBox}>
            <Txt size={12.5} color={palette.danger} weight="semibold">
              {error}
            </Txt>
          </View>
        ) : null}
        <Button
          label={busy ? t('forgot_verifying') : t('forgot_verify')}
          onPress={handleVerify}
          loading={busy}
          fullWidth
          size="lg"
        />
        <Pressable onPress={() => router.replace(asHref('/login'))} hitSlop={8} style={styles.linkCenter} accessibilityRole="button">
          <Txt size={13} weight="semibold" color={palette.primary} align="center">
            {t('forgot_back_login')}
          </Txt>
        </Pressable>
      </AuthCard>
    </AuthScaffold>
  );
}

const styles = StyleSheet.create({
  errorBox: { backgroundColor: palette.dangerBg, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 9 },
  linkCenter: { paddingVertical: 4 },
  codeBox: {
    backgroundColor: '#f8fafc',
    borderWidth: 1.5,
    borderColor: palette.primaryBorder,
    borderRadius: 14,
    paddingVertical: 18,
    paddingHorizontal: 12,
  },
  codeText: { letterSpacing: 1.2, lineHeight: 32 },
  checkRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 4 },
  checkbox: {
    width: 24,
    height: 24,
    borderRadius: 7,
    borderWidth: 2,
    borderColor: palette.border,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#ffffff',
  },
  checkboxOn: { backgroundColor: palette.primary, borderColor: palette.primary },
});
