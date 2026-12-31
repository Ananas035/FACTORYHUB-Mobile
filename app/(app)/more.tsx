import React, { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { useApp } from '../../src/core/AppProvider';
import { routeForAuthState } from '../../src/core/authRoutes';
import { useNav } from '../../src/core/nav';
import { formatDateTime } from '../../src/domain/dates';
import { errorKey, errorParams } from '../../src/domain/errors';
import {
  Badge,
  Button,
  Card,
  ConfirmDialog,
  Divider,
  LanguageSwitch,
  MenuRow,
  ModalSheet,
  Screen,
  TextField,
  Txt,
} from '../../src/ui/primitives';
import { palette } from '../../src/ui/theme';

export default function MoreScreen() {
  const { t, isRTL, auth, services, refreshAuth, showMessage, backupStatus, language } = useApp();
  const nav = useNav();
  const owner = auth?.owner ?? null;

  const [logoutOpen, setLogoutOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const openLogout = () => {
    setPassword('');
    setError(null);
    setLogoutOpen(true);
  };

  const doLogout = async () => {
    setError(null);
    if (!password) {
      setError(t('sec_current_pw_prompt'));
      return;
    }
    setBusy(true);
    try {
      await services.auth.logout(password);
      setLogoutOpen(false);
      setPassword('');
      const snapshot = await refreshAuth();
      showMessage(t('settings_logged_out'), 'success');
      nav.replace(String(routeForAuthState(snapshot.state)));
    } catch (err) {
      setError(t(errorKey(err), errorParams(err)));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen title={t('mob_more_tab')} subtitle={t('mob_app_tagline')}>
      <Card>
        <View style={[styles.profileRow, { flexDirection: isRTL ? 'row-reverse' : 'row' }]}>
          <View style={styles.avatar}>
            <Txt color="#ffffff" weight="extraBold" size={20}>
              {(owner?.name ?? '?').trim().charAt(0) || '?'}
            </Txt>
          </View>
          <View style={styles.flex}>
            <View style={[styles.nameRow, { flexDirection: isRTL ? 'row-reverse' : 'row' }]}>
              <Txt weight="extraBold" size={17} numberOfLines={1} style={styles.flex}>
                {owner?.name ?? ''}
              </Txt>
              <Badge label={t('mob_owner')} tone="info" />
            </View>
            <Txt size={12} color={palette.muted} numberOfLines={1} style={{ marginTop: 3 }}>
              {owner?.email ?? ''}
            </Txt>
            <Txt size={12} color={palette.muted} numberOfLines={1} style={{ marginTop: 1 }}>
              {owner?.phone ?? ''}
            </Txt>
          </View>
        </View>
        <Divider />
        <View style={[styles.langRow, { flexDirection: isRTL ? 'row-reverse' : 'row' }]}>
          <View style={styles.flex}>
            <Txt weight="semibold" size={13.5}>
              {t('mob_language')}
            </Txt>
            <Txt size={11.5} color={palette.muted} style={{ marginTop: 2 }}>
              {language === 'ar' ? t('lang_switch_label') : t('lang_switch_label')}
            </Txt>
          </View>
          <LanguageSwitch />
        </View>
      </Card>

      <Card padded={false}>
        <MenuRow
          glyph="↩"
          title={t('nav_returns')}
          subtitle={t('ret_title')}
          tone="warning"
          onPress={() => nav.push('/(app)/returns')}
        />
        <MenuRow
          glyph="📦"
          title={t('nav_inventory')}
          subtitle={t('inventory_title')}
          tone="purple"
          onPress={() => nav.push('/(app)/inventory')}
        />
        <MenuRow
          glyph="🏭"
          title={t('nav_factory_settings')}
          subtitle={t('fac_title')}
          onPress={() => nav.push('/(app)/settings/factory')}
        />
        <MenuRow
          glyph="🛡"
          title={t('settings_security_title')}
          subtitle={t('settings_security_sub')}
          tone="neutral"
          onPress={() => nav.push('/(app)/settings/security')}
        />
        <MenuRow
          glyph="☁"
          title={t('settings_backup_title')}
          subtitle={t('settings_backup_sub')}
          tone="success"
          rightText={
            backupStatus?.due
              ? t('backup_due_now')
              : backupStatus
                ? t('backup_up_to_date')
                : undefined
          }
          onPress={() => nav.push('/(app)/settings/backup')}
        />
        <MenuRow
          glyph="🔢"
          title={t('settings_numbering_title')}
          subtitle={t('settings_numbering_sub')}
          tone="neutral"
          onPress={() => nav.push('/(app)/settings/numbering')}
        />
        <MenuRow
          glyph="📜"
          title={t('settings_audit_title')}
          subtitle={t('settings_audit_sub')}
          tone="neutral"
          onPress={() => nav.push('/(app)/settings/audit')}
        />
        <MenuRow
          glyph="🚪"
          title={t('settings_logout_title')}
          subtitle={t('settings_logout_sub')}
          tone="danger"
          danger
          last
          onPress={openLogout}
        />
      </Card>

      <Txt size={11.5} color={palette.muted} align="center" style={{ marginTop: 6 }}>
        {t('mob_offline_note')}
      </Txt>

      <ModalSheet
        visible={logoutOpen}
        title={t('settings_logout_confirm_title')}
        onClose={() => {
          if (!busy) setLogoutOpen(false);
        }}
        footer={
          <Button
            label={busy ? t('mob_saving') : t('settings_logout_btn')}
            onPress={doLogout}
            loading={busy}
            fullWidth
            size="lg"
            variant="danger"
          />
        }
      >
        <Txt size={13} color={palette.body} style={{ lineHeight: 21 }}>
          {t('settings_logout_confirm_msg')}
        </Txt>
        <TextField
          label={t('sec_current_password')}
          value={password}
          onChangeText={setPassword}
          isPassword
          required
          editable={!busy}
          error={error}
          autoCapitalize="none"
          autoCorrect={false}
        />
      </ModalSheet>
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  profileRow: { alignItems: 'center', gap: 12 },
  avatar: {
    width: 54,
    height: 54,
    borderRadius: 18,
    backgroundColor: palette.navy900,
    alignItems: 'center',
    justifyContent: 'center',
  },
  nameRow: { alignItems: 'center', gap: 8 },
  langRow: { alignItems: 'center', gap: 10 },
});
