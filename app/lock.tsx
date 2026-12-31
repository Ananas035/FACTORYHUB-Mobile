import { useRouter } from 'expo-router';
import React, { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import {
  authErrorText,
  authenticateWithBiometrics as authenticateBiometric,
  getBiometricCapability,
} from '../src/core/authUi';
import { useApp } from '../src/core/AppProvider';
import { asHref } from '../src/core/nav';
import { AuthCard, AuthScaffold, Banner, BiometricButton, Button, TextField, Txt } from '../src/ui/primitives';
import { palette } from '../src/ui/theme';

export default function LockScreen() {
  const { services, t, auth, refreshAuth, lockNow, isRTL } = useApp();
  const router = useRouter();
  const owner = auth?.owner ?? null;

  const [mode, setMode] = useState<'pin' | 'password'>(owner?.pinEnabled ? 'pin' : 'password');
  const [pin, setPin] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [biometricBusy, setBiometricBusy] = useState(false);
  const autoPromptedRef = useRef(false);

  const finishUnlock = async () => {
    const snapshot = await refreshAuth();
    if (snapshot.state === 'unlocked') {
      router.replace(asHref('/(app)/dashboard'));
    } else {
      setError(t('err_session_expired'));
    }
  };

  const handlePasswordUnlock = async () => {
    setError(null);
    if (!password) {
      setError(t('login_password_required'));
      return;
    }
    setSubmitting(true);
    try {
      await services.auth.unlockWithPassword(password);
      setPassword('');
      await finishUnlock();
    } catch (err) {
      setError(authErrorText(err, t));
      setPassword('');
    } finally {
      setSubmitting(false);
    }
  };

  const handlePinUnlock = async () => {
    setError(null);
    if (!/^\d{6}$/.test(pin)) {
      setError(t('err_pin_format'));
      return;
    }
    setSubmitting(true);
    try {
      await services.auth.unlockWithPin(pin);
      setPin('');
      await finishUnlock();
    } catch (err) {
      setError(authErrorText(err, t));
      setPin('');
      // PIN may have been disabled by the service after too many failures.
      const snapshot = await services.auth.getAuthSnapshot();
      if (snapshot.owner && !snapshot.owner.pinEnabled) {
        setMode('password');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleBiometric = async () => {
    if (biometricBusy) return;
    setError(null);
    setBiometricBusy(true);
    try {
      const capability = await getBiometricCapability();
      if (!capability.available) {
        setError(t('lock_biometric_unavailable'));
        return;
      }
      const ok = await authenticateBiometric(t('lock_biometric_prompt'));
      if (!ok) {
        setError(t('lock_biometric_cancelled'));
        return;
      }
      await services.auth.unlockWithBiometrics();
      await finishUnlock();
    } catch (err) {
      setError(authErrorText(err, t));
    } finally {
      setBiometricBusy(false);
    }
  };

  // Request fingerprint verification as soon as the lock screen appears.
  useEffect(() => {
    if (!owner?.biometricEnabled || autoPromptedRef.current) return;
    autoPromptedRef.current = true;
    const timer = setTimeout(() => {
      void handleBiometric();
    }, 350);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [owner?.biometricEnabled]);

  const pinDigits = [1, 2, 3, 4, 5, 6, 7, 8, 9];

  return (
    <AuthScaffold
      title={t('lock_title')}
      subtitle={owner?.biometricEnabled ? t('lock_subtitle_biometric') : t('lock_subtitle')}
    >
      <AuthCard>
        {owner && owner.biometricEnabled ? (
          <>
            <View style={[styles.bioHero, { flexDirection: isRTL ? 'row-reverse' : 'row' }]}>
              <BiometricButton
                label={t('lock_use_biometric')}
                onPress={handleBiometric}
                loading={biometricBusy}
                disabled={submitting}
                variant="primary"
                style={styles.flex}
              />
            </View>
            <View style={[styles.orRow, { flexDirection: isRTL ? 'row-reverse' : 'row' }]}>
              <View style={styles.orLine} />
              <Txt size={12} color={palette.muted} weight="semibold">
                {t('login_or')}
              </Txt>
              <View style={styles.orLine} />
            </View>
          </>
        ) : null}

        {error ? (
          <View style={styles.errorBox} accessibilityLiveRegion="polite">
            <Txt size={12.5} color={palette.danger} weight="semibold" align="center">
              {error}
            </Txt>
          </View>
        ) : null}

        {mode === 'pin' && owner?.pinEnabled ? (
          <>
            <Txt size={13} weight="semibold" color={palette.body} align="center">
              {t('lock_pin_hint')}
            </Txt>
            <View style={[styles.dotsRow, { flexDirection: isRTL ? 'row-reverse' : 'row' }]}>
              {Array.from({ length: 6 }).map((_, index) => (
                <View key={index} style={[styles.dot, index < pin.length && styles.dotFilled]} />
              ))}
            </View>
            <View style={styles.keypad}>
              {pinDigits.map((digit) => (
                <Pressable
                  key={digit}
                  onPress={() => {
                    if (submitting) return;
                    setError(null);
                    setPin((value) => (value.length < 6 ? value + digit : value));
                  }}
                  style={({ pressed }) => [styles.key, pressed && styles.keyPressed]}
                  accessibilityRole="button"
                  accessibilityLabel={String(digit)}
                >
                  <Txt size={22} weight="bold" align="center">
                    {digit}
                  </Txt>
                </Pressable>
              ))}
              <Pressable
                onPress={() => !submitting && setPin('')}
                style={({ pressed }) => [styles.key, pressed && styles.keyPressed]}
                accessibilityRole="button"
                accessibilityLabel={t('lock_clear_pin')}
              >
                <Txt size={12} weight="bold" color={palette.muted} align="center">
                  {t('lock_clear_pin')}
                </Txt>
              </Pressable>
              <Pressable
                onPress={() => {
                  if (submitting) return;
                  setError(null);
                  setPin((value) => (value.length < 6 ? value + '0' : value));
                }}
                style={({ pressed }) => [styles.key, pressed && styles.keyPressed]}
                accessibilityRole="button"
                accessibilityLabel="0"
              >
                <Txt size={22} weight="bold" align="center">
                  0
                </Txt>
              </Pressable>
              <Pressable
                onPress={handlePinUnlock}
                disabled={submitting || pin.length !== 6}
                style={({ pressed }) => [
                  styles.key,
                  styles.keyPrimary,
                  (submitting || pin.length !== 6) && styles.keyDisabled,
                  pressed && styles.keyPressed,
                ]}
                accessibilityRole="button"
                accessibilityLabel={t('lock_unlock')}
              >
                <Txt size={16} weight="bold" color="#ffffff" align="center">
                  {submitting ? '…' : '✓'}
                </Txt>
              </Pressable>
            </View>
            <Pressable
              onPress={() => {
                setError(null);
                setMode('password');
              }}
              accessibilityRole="button"
              hitSlop={8}
              style={styles.linkCenter}
            >
              <Txt size={13} weight="semibold" color={palette.primary} align="center">
                {t('lock_use_password')}
              </Txt>
            </Pressable>
          </>
        ) : (
          <>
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
              onSubmitEditing={handlePasswordUnlock}
              editable={!submitting}
            />
            <Button
              label={submitting ? t('lock_unlocking') : t('lock_unlock')}
              onPress={handlePasswordUnlock}
              loading={submitting}
              disabled={biometricBusy}
              fullWidth
              size="lg"
            />
            {owner?.pinEnabled ? (
              <Pressable
                onPress={() => {
                  setError(null);
                  setMode('pin');
                }}
                accessibilityRole="button"
                hitSlop={8}
                style={styles.linkCenter}
              >
                <Txt size={13} weight="semibold" color={palette.primary} align="center">
                  {t('lock_use_pin')}
                </Txt>
              </Pressable>
            ) : null}
          </>
        )}
        <Pressable
          onPress={() => {
            void lockNow();
            router.replace(asHref('/forgot-password'));
          }}
          accessibilityRole="button"
          hitSlop={8}
          style={styles.linkCenter}
        >
          <Txt size={13} weight="semibold" color={palette.muted} align="center">
            {t('lock_forgot')}
          </Txt>
        </Pressable>
        <Banner tone="info" text={t('mob_offline_note')} />
      </AuthCard>
    </AuthScaffold>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  bioHero: { gap: 10 },
  dotsRow: { justifyContent: 'center', gap: 12, paddingVertical: 6 },
  dot: {
    width: 14,
    height: 14,
    borderRadius: 7,
    borderWidth: 1.5,
    borderColor: palette.primary,
    backgroundColor: 'transparent',
  },
  dotFilled: { backgroundColor: palette.primary },
  errorBox: {
    backgroundColor: palette.dangerBg,
    borderRadius: 11,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderWidth: 1,
    borderColor: '#fecaca',
  },
  orRow: { alignItems: 'center', gap: 10 },
  orLine: { flex: 1, height: 1, backgroundColor: palette.border },
  keypad: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    rowGap: 10,
    marginTop: 4,
  },
  key: {
    width: '31%',
    height: 56,
    borderRadius: 15,
    backgroundColor: '#f1f5f9',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: palette.border,
  },
  keyPrimary: { backgroundColor: palette.primary, borderColor: palette.primary },
  keyDisabled: { opacity: 0.45 },
  keyPressed: { opacity: 0.65 },
  linkCenter: { paddingVertical: 4 },
  pressed: { opacity: 0.7 },
});
