import React from 'react';
import { StyleSheet, View } from 'react-native';

import { useApp } from '../../../src/core/AppProvider';
import { useNav } from '../../../src/core/nav';
import { formatDateTime } from '../../../src/domain/dates';
import { errorKey, errorParams } from '../../../src/domain/errors';
import type { AuditEntry } from '../../../src/domain/types';
import { useAsyncData } from '../../../src/ui/hooks';
import {
  Card,
  EmptyState,
  ErrorState,
  LoadingState,
  Screen,
  Txt,
} from '../../../src/ui/primitives';
import { palette } from '../../../src/ui/theme';

export default function AuditLogScreen() {
  const { services, t, isRTL } = useApp();
  const nav = useNav();

  const { data, loading, error, reload } = useAsyncData<AuditEntry[]>(
    () => services.settings.listAudit(200),
    [services]
  );

  if (loading && !data) {
    return (
      <Screen title={t('settings_audit_title')} showBack onBack={() => nav.back()} scroll={false}>
        <LoadingState />
      </Screen>
    );
  }

  if (error && !data) {
    return (
      <Screen title={t('settings_audit_title')} showBack onBack={() => nav.back()} scroll={false}>
        <ErrorState message={t(errorKey(error), errorParams(error))} onRetry={() => void reload()} />
      </Screen>
    );
  }

  const entries = data ?? [];

  return (
    <Screen
      title={t('settings_audit_title')}
      subtitle={t('settings_audit_sub')}
      showBack
      onBack={() => nav.back()}
      onRefresh={() => void reload({ silent: true })}
      refreshing={loading}
    >
      {entries.length === 0 ? (
        <EmptyState glyph="📜" title={t('sec_audit_empty')} />
      ) : (
        entries.map((entry) => (
          <Card key={entry.id}>
            <View style={[styles.topRow, { flexDirection: isRTL ? 'row-reverse' : 'row' }]}>
              <View style={styles.flex}>
                <Txt weight="bold" size={13.5} color={palette.navy900} numberOfLines={1}>
                  {entry.action}
                </Txt>
                <Txt size={11.5} color={palette.muted} style={{ marginTop: 2 }}>
                  {formatDateTime(entry.createdAt)}
                </Txt>
              </View>
              {entry.entityType ? (
                <View style={styles.entityBox}>
                  <Txt size={10.5} weight="bold" color={palette.body}>
                    {entry.entityType}
                    {entry.entityId ? ` #${entry.entityId}` : ''}
                  </Txt>
                </View>
              ) : null}
            </View>
            {entry.details ? (
              <Txt size={11.5} color={palette.body} style={{ marginTop: 8, lineHeight: 17 }} numberOfLines={6}>
                {entry.details}
              </Txt>
            ) : null}
          </Card>
        ))
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  topRow: { alignItems: 'center', gap: 8 },
  entityBox: {
    backgroundColor: '#f1f5f9',
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
});
