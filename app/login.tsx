import { useRouter } from 'expo-router';
import React, { useEffect, useState } from 'react';
import { Linking, Pressable, StyleSheet, View } from 'react-native';

import { authErrorText, authenticateWithBiometrics, getBiometricCapability } from '../src/core/authUi';
import { routeForAuthState } from '../src/core/authRoutes';
import { asHref } from '../src/core/nav';
import { useApp } from '../src/core/AppProvider';
import { AuthCard, AuthScaffold, Banner, BiometricButton, Button, TextField, Txt } from '../src/ui/primitives';
import { palette } from '../src/ui/theme';

export default function LoginScreen() {
  const { services, t, refreshAuth, auth, isRTL } = useApp();
  const router = useRouter();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [bioBusy, setBioBusy] = useState(false);
  const [bioCapability, setBioCapability] = useState<{ available: boolean; enrolled: boolean; hardware: boolean } | null>(null);

  const ownerExists = auth?.owner !== null && auth?.owner !== undefined;
  const biometricEnabled = Boolean(ownerExists && auth?.owner?.biometricEnabled);

  useEffect(() => {
    let mounted = true;
    getBiometricCapability()
      .then((cap) => {
        if (mounted) setBioCapability(cap);
      })
      .catch(() => {
        if (mounted) setBioCapability({ available: false, enrolled: false, hardware: false });
      });
    return () => {
      mounted = false;
    };
  }, []);

  const handleLogin = async () => {
    setError(null);
    if (!email.trim()) {
      setError(t('login_email_required'));
      return;
    }
    if (!password) {
      setError(t('login_password_required'));
      return;
    }
    setSubmitting(true);
    try {
      await services.auth.login(email.trim(), password);
      const snapshot = await refreshAuth();
      router.replace(routeForAuthState(snapshot.state));
    } catch (err) {
      setError(authErrorText(err, t));
      setPassword('');
    } finally {
      setSubmitting(false);
    }
  };

  const handleBiometricLogin = async () => {
    setError(null);
    if (submitting || bioBusy) return;
    setBioBusy(true);
    try {
      const capability = bioCapability ?? (await getBiometricCapability());
      if (!capability.available) {
        setError(t('login_biometric_unavailable_hint'));
        return;
      }
      const ok = await authenticateWithBiometrics(t('login_biometric_prompt'));
      if (!ok) {
        setError(t('lock_biometric_cancelled'));
        return;
      }
      await services.auth.loginWithBiometrics();
      const snapshot = await refreshAuth();
      router.replace(routeForAuthState(snapshot.state));
    } catch (err) {
      setError(authErrorText(err, t));
    } finally {
      setBioBusy(false);
    }
  };

  return (
    <AuthScaffold title={t('login_welcome_back')} subtitle={t('login_local_note')} footer={t('mob_offline_note')}>
      <AuthCard>
        <Banner tone="info" text={t('login_remember_7')} />
        <TextField
          label={t('login_email')}
          value={email}
          onChangeText={setEmail}
          placeholder={t('login_email_placeholder')}
          keyboardType="email-address"
          autoCapitalize="none"
          autoCorrect={false}
          textContentType="emailAddress"
          returnKeyType="next"
          editable={!submitting && !bioBusy}
        />
        <TextField
          label={t('login_password')}
          value={password}
          onChangeText={setPassword}
          placeholder={t('login_password_placeholder')}
          isPassword
          autoCapitalize="none"
          autoCorrect={false}
          textContentType="password"
          returnKeyType="done"
          onSubmitEditing={handleLogin}
          editable={!submitting && !bioBusy}
        />
        <View style={[styles.forgotRow, { alignItems: isRTL ? 'flex-start' : 'flex-end' }]}>
          <Pressable
            onPress={() => router.push(asHref('/forgot-password'))}
            accessibilityRole="button"
            hitSlop={8}
            style={styles.linkCenter}
          >
            <Txt size={13} weight="semibold" color={palette.primary} align={isRTL ? 'start' : 'end'}>
              {t('login_forgot_password')}
            </Txt>
          </Pressable>
        </View>
        {error ? (
          <View style={styles.errorBox} accessibilityLiveRegion="polite">
            <Txt size={12.5} color={palette.danger} weight="semibold">
              {error}
            </Txt>
          </View>
        ) : null}
        <Button
          label={submitting ? t('login_loading') : t('login_submit')}
          onPress={handleLogin}
          loading={submitting}
          disabled={!ownerExists || bioBusy}
          fullWidth
          size="lg"
        />
        {biometricEnabled ? (
          <>
            <View style={[styles.orRow, { flexDirection: isRTL ? 'row-reverse' : 'row' }]}>
              <View style={styles.orLine} />
              <Txt size={12} color={palette.muted} weight="semibold">
                {t('login_or')}
              </Txt>
              <View style={styles.orLine} />
            </View>
            {bioCapability && !bioCapability.available ? (
              <Banner
                tone="warning"
                text={t('login_biometric_unavailable_hint')}
                actionLabel={bioCapability.hardware ? t('sec_open_settings') : undefined}
                onAction={bioCapability.hardware ? () => void Linking.openSettings() : undefined}
              />
            ) : (
              <BiometricButton
                label={t('login_biometric_btn')}
                onPress={handleBiometricLogin}
                loading={bioBusy}
                disabled={submitting || !ownerExists}
              />
            )}
          </>
        ) : null}
        {!ownerExists ? (
          <Button
            label={t('login_go_setup')}
            onPress={() => router.replace(asHref('/setup'))}
            variant="outline"
            fullWidth
          />
        ) : null}
      </AuthCard>
    </AuthScaffold>
  );
}

const styles = StyleSheet.create({
  errorBox: {
    backgroundColor: palette.dangerBg,
    borderRadius: 11,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: '#fecaca',
  },
  forgotRow: { marginTop: -4 },
  linkCenter: { paddingVertical: 4 },
  orRow: { alignItems: 'center', gap: 10, marginVertical: 1 },
  orLine: { flex: 1, height: 1, backgroundColor: palette.border },
});
