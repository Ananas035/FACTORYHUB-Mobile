import { useRouter } from 'expo-router';
import React, { useEffect, useState } from 'react';
import { Linking, StyleSheet, Text, View } from 'react-native';

import {
  authErrorText,
  authenticateWithBiometrics,
  getBiometricCapability,
} from '../src/core/authUi';
import { routeForAuthState } from '../src/core/authRoutes';
import { useApp } from '../src/core/AppProvider';
import {
  AuthCard,
  AuthScaffold,
  Banner,
  Button,
  TextField,
  ToggleRow,
  Txt,
} from '../src/ui/primitives';
import { fonts, palette } from '../src/ui/theme';

interface BiometricState {
  available: boolean;
  enrolled: boolean;
  hardware: boolean;
}

export default function SetupScreen() {
  const { services, t, refreshAuth, showMessage, isRTL } = useApp();
  const router = useRouter();

  const [step, setStep] = useState<'details' | 'security'>('details');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  const [pinEnabled, setPinEnabled] = useState(false);
  const [pin, setPin] = useState('');
  const [pinConfirm, setPinConfirm] = useState('');
  const [biometricEnabled, setBiometricEnabled] = useState(false);
  const [biometric, setBiometric] = useState<BiometricState>({ available: false, enrolled: false, hardware: false });

  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    let mounted = true;
    getBiometricCapability()
      .then((cap) => {
        if (!mounted) return;
        setBiometric(cap);
        // Pre-select biometric unlock when the device can use it; the native
        // Android prompt is still required after the account is created.
        if (cap.available) setBiometricEnabled(true);
      })
      .catch(() => undefined);
    return () => {
      mounted = false;
    };
  }, []);

  const handleDetailsContinue = () => {
    setError(null);
    if (!name.trim() || !email.trim() || !phone.trim() || !password || !confirmPassword) {
      setError(t('setup_required_fields'));
      return;
    }
    if (password !== confirmPassword) {
      setError(t('setup_pw_mismatch'));
      return;
    }
    if (password.length < 8 || !/[A-Za-z]/.test(password) || !/\d/.test(password)) {
      setError(t('err_password_policy'));
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setError(t('err_email_invalid'));
      return;
    }
    if (phone.trim().length < 5) {
      setError(t('err_phone_invalid'));
      return;
    }
    setStep('security');
  };

  const handleCreate = async () => {
    setError(null);
    if (pinEnabled) {
      if (!/^\d{6}$/.test(pin)) {
        setError(t('err_pin_format'));
        return;
      }
      if (pin !== pinConfirm) {
        setError(t('setup_pin_mismatch'));
        return;
      }
    }
    setSubmitting(true);
    try {
      // Create the account unlocked; biometrics are only enabled after the
      // Android native biometric prompt succeeds below.
      await services.auth.setupOwner({
        name: name.trim(),
        email: email.trim(),
        phone: phone.trim(),
        password,
        pin: pinEnabled ? pin : null,
        biometricEnabled: false,
      });

      let biometricActivated = false;
      if (biometricEnabled && biometric.available) {
        const confirmed = await authenticateWithBiometrics(t('setup_biometric_prompt'));
        if (confirmed) {
          try {
            await services.auth.setBiometricEnabled(password, true);
            biometricActivated = true;
          } catch {
            biometricActivated = false;
          }
        }
      }

      const snapshot = await refreshAuth();
      if (biometricActivated) {
        showMessage(t('setup_biometric_activated'), 'success');
      } else if (biometricEnabled && biometric.available) {
        showMessage(t('setup_biometric_skipped'), 'info');
      }
      router.replace(routeForAuthState(snapshot.state));
    } catch (err) {
      setError(authErrorText(err, t));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AuthScaffold title={t('setup_title')} subtitle={t('setup_subtitle')} footer={t('mob_offline_note')}>
      <AuthCard>
        <View style={[styles.stepsRow, { flexDirection: isRTL ? 'row-reverse' : 'row' }]}>
          <StepDot index={1} label={t('setup_step_account')} active={step === 'details'} done={step !== 'details'} />
          <View style={styles.stepLine} />
          <StepDot index={2} label={t('setup_step_security')} active={step === 'security'} done={false} />
        </View>

        {step === 'details' ? (
          <>
            <TextField
              label={t('setup_name')}
              value={name}
              onChangeText={setName}
              placeholder={t('setup_name_placeholder')}
              required
              autoCapitalize="words"
              textContentType="name"
              returnKeyType="next"
            />
            <TextField
              label={t('setup_email')}
              value={email}
              onChangeText={setEmail}
              placeholder={t('setup_email_placeholder')}
              required
              keyboardType="email-address"
              autoCapitalize="none"
              autoCorrect={false}
              textContentType="emailAddress"
            />
            <TextField
              label={t('setup_phone')}
              value={phone}
              onChangeText={setPhone}
              placeholder={t('setup_phone_placeholder')}
              required
              keyboardType="phone-pad"
              textContentType="telephoneNumber"
            />
            <TextField
              label={t('setup_password')}
              value={password}
              onChangeText={setPassword}
              isPassword
              required
              hint={t('setup_pw_hint')}
              autoCapitalize="none"
              autoCorrect={false}
              textContentType="newPassword"
            />
            <TextField
              label={t('setup_confirm_password')}
              value={confirmPassword}
              onChangeText={setConfirmPassword}
              isPassword
              required
              autoCapitalize="none"
              autoCorrect={false}
              textContentType="newPassword"
            />
            {error ? (
              <Txt size={12.5} color={palette.danger}>
                {error}
              </Txt>
            ) : null}
            <Button label={t('setup_continue')} onPress={handleDetailsContinue} fullWidth size="lg" />
          </>
        ) : (
          <>
            <ToggleRow
              label={t('setup_pin_toggle')}
              value={pinEnabled}
              onValueChange={(value) => {
                setPinEnabled(value);
                if (!value) {
                  setPin('');
                  setPinConfirm('');
                }
              }}
            />
            {pinEnabled ? (
              <>
                <TextField
                  label={t('setup_pin')}
                  value={pin}
                  onChangeText={(value) => setPin(value.replace(/[^0-9]/g, '').slice(0, 6))}
                  keyboardType="number-pad"
                  maxLength={6}
                  isPassword
                  required
                  hint={t('lock_pin_hint')}
                />
                <TextField
                  label={t('setup_pin_confirm')}
                  value={pinConfirm}
                  onChangeText={(value) => setPinConfirm(value.replace(/[^0-9]/g, '').slice(0, 6))}
                  keyboardType="number-pad"
                  maxLength={6}
                  isPassword
                  required
                />
              </>
            ) : null}
            <ToggleRow
              label={t('setup_biometric_toggle')}
              description={
                biometric.available
                  ? t('setup_biometric_ready')
                  : biometric.hardware && !biometric.enrolled
                    ? t('setup_biometric_not_enrolled')
                    : t('setup_biometric_unavailable')
              }
              value={biometricEnabled && biometric.available}
              onValueChange={(value) => setBiometricEnabled(value && biometric.available)}
              disabled={!biometric.available}
            />
            {biometric.hardware && !biometric.enrolled ? (
              <Banner
                tone="info"
                text={t('setup_biometric_enroll_help')}
                actionLabel={t('sec_open_settings')}
                onAction={() => void Linking.openSettings()}
              />
            ) : null}
            {biometric.available ? <Banner tone="info" text={t('setup_biometric_auto_note')} /> : null}
            <Banner tone="info" text={t('setup_security_note')} />
            {error ? (
              <Txt size={12.5} color={palette.danger}>
                {error}
              </Txt>
            ) : null}
            <View style={[styles.actionRow, { flexDirection: isRTL ? 'row-reverse' : 'row' }]}>
              <Button
                label={t('setup_back')}
                onPress={() => {
                  setError(null);
                  setStep('details');
                }}
                variant="ghost"
                disabled={submitting}
                style={{ flex: 1 }}
              />
              <Button
                label={submitting ? t('setup_creating') : t('setup_continue')}
                onPress={handleCreate}
                loading={submitting}
                style={{ flex: 1.4 }}
              />
            </View>
          </>
        )}
      </AuthCard>
    </AuthScaffold>
  );
}

function StepDot({ index, label, active, done }: { index: number; label: string; active: boolean; done: boolean }) {
  return (
    <View style={styles.stepItem}>
      <View style={[styles.stepCircle, (active || done) && styles.stepCircleOn]}>
        <Text style={styles.stepNumber}>{done ? '✓' : index}</Text>
      </View>
      <Txt size={11} weight={active ? 'bold' : 'regular'} color={active ? palette.primary : palette.muted} align="center">
        {label}
      </Txt>
    </View>
  );
}

const styles = StyleSheet.create({
  stepsRow: { alignItems: 'center', justifyContent: 'center', gap: 8, marginBottom: 4 },
  stepItem: { alignItems: 'center', gap: 4, width: 104 },
  stepCircle: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: '#e2e8f0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepCircleOn: { backgroundColor: palette.primary },
  stepNumber: { color: '#ffffff', fontFamily: fonts.bold, fontSize: 12 },
  stepLine: { flex: 1, maxWidth: 44, height: 2, backgroundColor: '#e2e8f0', marginTop: -16 },
  actionRow: { gap: 10, alignItems: 'center' },
});
