import React from 'react';
import { StyleSheet, View } from 'react-native';

import { useApp } from '../../../src/core/AppProvider';
import { useNav } from '../../../src/core/nav';
import { Card, MenuRow, Screen, Txt } from '../../../src/ui/primitives';
import { palette } from '../../../src/ui/theme';

export default function SettingsHubScreen() {
  const { t, isRTL, backupStatus } = useApp();
  const nav = useNav();

  return (
    <Screen title={t('settings_title')} showBack onBack={() => nav.back()}>
      <Card padded={false}>
        <MenuRow
          glyph="🏭"
          title={t('nav_factory_settings')}
          subtitle={t('fac_subtitle')}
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
          last
          onPress={() => nav.push('/(app)/settings/audit')}
        />
      </Card>
      {backupStatus?.due ? (
        <Card style={{ backgroundColor: palette.warningBg, borderColor: '#fde68a' }}>
          <View style={[styles.row, { flexDirection: isRTL ? 'row-reverse' : 'row' }]}>
            <Txt size={13} color={palette.warning} weight="bold" style={styles.flex}>
              {backupStatus.neverBackedUp ? t('dash_backup_never') : t('dash_backup_due')}
            </Txt>
          </View>
        </Card>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  row: { alignItems: 'center', gap: 10 },
});
