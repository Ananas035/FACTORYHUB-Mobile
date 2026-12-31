import React, { useCallback, useEffect, useState } from 'react';
import { Image, StyleSheet, View } from 'react-native';

import { useApp } from '../../../src/core/AppProvider';
import {
  IMAGE_PICK_BAD_TYPE,
  IMAGE_PICK_EXCEEDED,
  LOGO_IMAGE_MAX_BYTES,
  pickImage,
} from '../../../src/core/deviceIo';
import { useNav } from '../../../src/core/nav';
import { errorKey, errorParams } from '../../../src/domain/errors';
import type { ImageInput } from '../../../src/domain/images';
import type { FactoryProfile } from '../../../src/domain/types';
import {
  AttachmentImage,
} from '../../../src/ui/ProductImage';
import {
  Banner,
  Button,
  Card,
  Divider,
  ErrorState,
  LoadingState,
  Screen,
  TextField,
  Txt,
} from '../../../src/ui/primitives';
import { palette } from '../../../src/ui/theme';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default function FactorySettingsScreen() {
  const { services, t, isRTL, showMessage } = useApp();
  const nav = useNav();

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [profile, setProfile] = useState<FactoryProfile | null>(null);

  const [factoryName, setFactoryName] = useState('');
  const [managerName, setManagerName] = useState('');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [email, setEmail] = useState('');

  const [picked, setPicked] = useState<{ image: ImageInput; previewUri: string } | null>(null);
  const [removeLogo, setRemoveLogo] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const found = await services.factory.getProfile();
      setProfile(found);
      if (found) {
        setFactoryName(found.factoryName);
        setManagerName(found.managerName);
        setPhone(found.phone);
        setAddress(found.address);
        setEmail(found.email);
      } else {
        setFactoryName('');
        setManagerName('');
        setPhone('');
        setAddress('');
        setEmail('');
      }
      setPicked(null);
      setRemoveLogo(false);
    } catch (err) {
      setLoadError(err);
    } finally {
      setLoading(false);
    }
  }, [services]);

  useEffect(() => {
    void load();
  }, [load]);

  const handlePick = async () => {
    setFormError(null);
    const result = await pickImage(LOGO_IMAGE_MAX_BYTES);
    if (result.status === 'cancelled') return;
    if (result.status === 'error') {
      if (result.reason === IMAGE_PICK_EXCEEDED) setFormError(t('fac_error_logo_size'));
      else if (result.reason === IMAGE_PICK_BAD_TYPE) setFormError(t('fac_error_invalid_format'));
      else setFormError(t('err_image_missing'));
      return;
    }
    setPicked({ image: result.image, previewUri: result.previewUri });
    setRemoveLogo(false);
  };

  const validate = (): string | null => {
    if (!factoryName.trim()) return t('fac_error_required');
    if (factoryName.trim().length > 150) return t('fac_error_too_long');
    if (managerName.trim().length > 150) return t('fac_error_too_long');
    if (!phone.trim()) return t('fac_error_required');
    if (phone.trim().length > 11) return t('fac_error_phone_long');
    if (address.trim().length > 200) return t('fac_error_too_long');
    const cleanEmail = email.trim().toLowerCase();
    if (cleanEmail) {
      if (cleanEmail.length > 150) return t('fac_error_too_long');
      if (!EMAIL_PATTERN.test(cleanEmail)) return t('fac_error_invalid_email');
    }
    return null;
  };

  const handleSave = async () => {
    const validation = validate();
    setFormError(validation);
    if (validation) return;
    setSaving(true);
    try {
      const saved = await services.factory.saveProfile({
        factoryName: factoryName.trim(),
        managerName: managerName.trim(),
        phone: phone.trim(),
        address: address.trim(),
        email: email.trim().toLowerCase(),
        logo: picked?.image ?? null,
        removeLogo: !picked && removeLogo,
      });
      setProfile(saved);
      setPicked(null);
      setRemoveLogo(false);
      showMessage(t('fac_success_saved'), 'success');
    } catch (err) {
      setFormError(t(errorKey(err), errorParams(err)));
    } finally {
      setSaving(false);
    }
  };

  if (loading && !profile && !loadError) {
    return (
      <Screen title={t('nav_factory_settings')} showBack onBack={() => nav.back()} scroll={false}>
        <LoadingState text={t('fac_loading')} />
      </Screen>
    );
  }

  if (loadError && !profile) {
    return (
      <Screen title={t('nav_factory_settings')} showBack onBack={() => nav.back()} scroll={false}>
        <ErrorState message={t('fac_error_load')} onRetry={() => void load()} />
      </Screen>
    );
  }

  const existingLogoId = profile?.logoAttachmentId ?? null;
  const showExistingLogo = existingLogoId !== null && !removeLogo;

  return (
    <Screen title={t('nav_factory_settings')} subtitle={t('fac_subtitle')} showBack onBack={() => nav.back()}>
      {!profile ? <Banner tone="warning" text={t('fac_not_configured_banner')} /> : null}

      <Card>
        <Txt weight="bold" size={15}>
          {t('fac_logo')}
        </Txt>
        <View style={[styles.logoRow, { flexDirection: isRTL ? 'row-reverse' : 'row' }]}>
          <View style={styles.logoBox}>
            {picked ? (
              <Image source={{ uri: picked.previewUri }} style={styles.logoImage} resizeMode="contain" />
            ) : showExistingLogo ? (
              <AttachmentImage attachmentId={existingLogoId} size={104} radius={16} glyph="🏭" />
            ) : (
              <View style={styles.logoPlaceholder}>
                <Txt size={26}>🏭</Txt>
                <Txt size={11} color={palette.muted} align="center" style={{ marginTop: 4 }}>
                  {t('fac_no_logo')}
                </Txt>
              </View>
            )}
          </View>
          <View style={styles.flex}>
            <Button
              label={picked || showExistingLogo ? t('fac_replace_logo') : t('fac_upload_logo')}
              onPress={handlePick}
              variant="outline"
              size="sm"
              icon="🖼"
            />
            {picked || showExistingLogo ? (
              <Button
                label={t('prd_remove_image')}
                onPress={() => {
                  setPicked(null);
                  setRemoveLogo(true);
                }}
                variant="ghost"
                size="sm"
                style={{ marginTop: 6 }}
              />
            ) : null}
            <Txt size={11} color={palette.muted} style={{ marginTop: 6, lineHeight: 17 }}>
              {t('fac_logo_hint')}
            </Txt>
            {picked ? (
              <Txt size={11} color={palette.primary} weight="semibold" style={{ marginTop: 4 }}>
                {t('fac_logo_new_note')}
              </Txt>
            ) : removeLogo && existingLogoId !== null ? (
              <Txt size={11} color={palette.warning} weight="semibold" style={{ marginTop: 4 }}>
                {t('fac_logo_removed_note')}
              </Txt>
            ) : null}
          </View>
        </View>
      </Card>

      <Card>
        <Txt weight="bold" size={15} style={{ marginBottom: 10 }}>
          {t('fac_details')}
        </Txt>
        <View style={styles.form}>
          <TextField
            label={t('fac_factory_name')}
            value={factoryName}
            onChangeText={setFactoryName}
            required
            editable={!saving}
            maxLength={150}
          />
          <TextField
            label={t('fac_manager_name')}
            value={managerName}
            onChangeText={setManagerName}
            editable={!saving}
            maxLength={150}
          />
          <TextField
            label={t('fac_phone')}
            value={phone}
            onChangeText={(value) => setPhone(value.replace(/[^0-9+\-\s]/g, '').slice(0, 11))}
            required
            keyboardType="phone-pad"
            editable={!saving}
            maxLength={11}
          />
          <TextField
            label={t('fac_address')}
            value={address}
            onChangeText={setAddress}
            multiline
            editable={!saving}
            maxLength={200}
          />
          <TextField
            label={t('fac_email')}
            value={email}
            onChangeText={setEmail}
            keyboardType="email-address"
            autoCapitalize="none"
            autoCorrect={false}
            editable={!saving}
            maxLength={150}
          />
          <Divider />
          {formError ? (
            <Txt size={12.5} color={palette.danger} weight="semibold">
              {formError}
            </Txt>
          ) : null}
          <Button
            label={saving ? t('fac_saving') : t('fac_save_changes')}
            onPress={handleSave}
            loading={saving}
            fullWidth
            size="lg"
          />
        </View>
      </Card>
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  logoRow: { alignItems: 'center', gap: 14, marginTop: 10 },
  logoBox: {
    width: 104,
    height: 104,
    borderRadius: 16,
    backgroundColor: '#f8fafc',
    borderWidth: 1,
    borderColor: palette.border,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  logoImage: { width: '100%', height: '100%' },
  logoPlaceholder: { alignItems: 'center', justifyContent: 'center' },
  form: { gap: 12 },
});
