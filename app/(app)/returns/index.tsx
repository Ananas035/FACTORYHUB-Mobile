import React, { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { returnPath, useNav } from '../../../src/core/nav';
import { useApp } from '../../../src/core/AppProvider';
import { formatDateDisplay } from '../../../src/domain/dates';
import { errorKey, errorParams } from '../../../src/domain/errors';
import { formatMinor } from '../../../src/domain/money';
import { useAsyncData, useDebouncedValue, useReloadOnReturn } from '../../../src/ui/hooks';
import {
  Button,
  Card,
  EmptyState,
  ErrorState,
  LoadingState,
  Screen,
  SearchBar,
  Txt,
} from '../../../src/ui/primitives';
import { palette } from '../../../src/ui/theme';

export default function ReturnsScreen() {
  const { services, t, isRTL } = useApp();
  const nav = useNav();
  const [search, setSearch] = useState('');
  const debounced = useDebouncedValue(search, 200);

  const { data, loading, error, reload } = useAsyncData(() => services.returns.list(debounced), [services, debounced]);
  useReloadOnReturn(reload);

  const currency = t('currency');
  const money = (minor: number) => `${formatMinor(minor)} ${currency}`;

  return (
    <Screen title={t('nav_returns')} subtitle={t('ret_title')} showBack onBack={() => nav.back()} scroll={false} noPadding>
      <View style={styles.topArea}>
        <View style={[styles.topRow, { flexDirection: isRTL ? 'row-reverse' : 'row' }]}>
          <View style={styles.flex}>
            <SearchBar value={search} onChangeText={setSearch} placeholder={t('ret_search_placeholder')} />
          </View>
          <Button label={`+ ${t('mob_add')}`} onPress={() => nav.push(returnPath('new'))} />
        </View>
      </View>

      {loading && !data ? (
        <LoadingState />
      ) : error && !data ? (
        <ErrorState message={t(errorKey(error), errorParams(error))} onRetry={() => void reload()} />
      ) : (
        <Screen scroll onRefresh={() => void reload({ silent: true })} refreshing={loading} contentStyle={styles.listContent}>
          {!data || data.length === 0 ? (
            !debounced ? (
              <EmptyState
                glyph="↩"
                title={t('ret_empty')}
                actionLabel={t('ret_add')}
                onAction={() => nav.push(returnPath('new'))}
              />
            ) : (
              <EmptyState glyph="🔍" title={t('ret_no_matching')} />
            )
          ) : (
            data.map((item) => (
              <Card key={item.id} onPress={() => nav.push(returnPath(item.id))}>
                <View style={[styles.cardRow, { flexDirection: isRTL ? 'row-reverse' : 'row' }]}>
                  <View style={styles.iconBox}>
                    <Txt color={palette.warning} weight="extraBold" size={16}>
                      ↩
                    </Txt>
                  </View>
                  <View style={styles.flex}>
                    <Txt weight="bold" size={14.5} numberOfLines={1}>
                      {item.returnNumber}
                    </Txt>
                    <Txt size={12.5} color={palette.body} numberOfLines={1} style={{ marginTop: 2 }}>
                      {item.customerName}
                    </Txt>
                    <Txt size={11.5} color={palette.muted} numberOfLines={1} style={{ marginTop: 2 }}>
                      {item.customerShowroom} • {formatDateDisplay(item.businessDate)} • {item.totalPieces} {t('mob_pieces')}
                    </Txt>
                  </View>
                  <View style={{ alignItems: isRTL ? 'flex-start' : 'flex-end' }}>
                    <Txt weight="extraBold" size={15} color={palette.warning}>
                      {money(item.returnTotalMinor)}
                    </Txt>
                    <Txt size={10.5} color={palette.muted} style={{ marginTop: 2 }}>
                      {t('acc_return_value')}
                    </Txt>
                  </View>
                </View>
              </Card>
            ))
          )}
        </Screen>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  topArea: { paddingHorizontal: 16, paddingTop: 14, gap: 10 },
  topRow: { alignItems: 'center', gap: 8 },
  listContent: { padding: 16, paddingTop: 8, gap: 10 },
  cardRow: { alignItems: 'center', gap: 11 },
  iconBox: {
    width: 42,
    height: 42,
    borderRadius: 13,
    backgroundColor: palette.warningBg,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
