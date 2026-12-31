import React, { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { inventoryPath, useNav } from '../../../src/core/nav';
import { useApp } from '../../../src/core/AppProvider';
import { errorKey, errorParams } from '../../../src/domain/errors';
import { formatMinor } from '../../../src/domain/money';
import type { InventoryFilter } from '../../../src/services/inventory';
import { useAsyncData, useDebouncedValue, useReloadOnReturn } from '../../../src/ui/hooks';
import { AttachmentImage } from '../../../src/ui/ProductImage';
import {
  Badge,
  Card,
  EmptyState,
  ErrorState,
  LoadingState,
  Screen,
  SearchBar,
  SegmentedChips,
  Txt,
} from '../../../src/ui/primitives';
import { palette } from '../../../src/ui/theme';

export default function InventoryScreen() {
  const { services, t, isRTL } = useApp();
  const nav = useNav();
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<InventoryFilter>('ALL');
  const debounced = useDebouncedValue(search, 200);

  const { data, loading, error, reload } = useAsyncData(
    () => services.inventory.getOverview(debounced, filter),
    [services, debounced, filter]
  );
  useReloadOnReturn(reload);

  const currency = t('currency');

  return (
    <Screen
      title={t('nav_inventory')}
      subtitle={t('inventory_title')}
      showBack
      onBack={() => nav.back()}
      onRefresh={() => void reload({ silent: true })}
      refreshing={loading}
    >
      {loading && !data ? (
        <LoadingState text={t('inventory_loading')} />
      ) : error && !data ? (
        <ErrorState message={t(errorKey(error), errorParams(error))} onRetry={() => void reload()} />
      ) : data ? (
        <>
          <View style={[styles.statsRow, { flexDirection: isRTL ? 'row-reverse' : 'row' }]}>
            <MiniStat label={t('inventory_total_models')} value={String(data.totalModels)} color={palette.primary} />
            <MiniStat label={t('inventory_total_available')} value={String(data.totalAvailablePieces)} color={palette.success} />
          </View>
          <View style={[styles.statsRow, { flexDirection: isRTL ? 'row-reverse' : 'row' }]}>
            <MiniStat label={t('inventory_total_sold')} value={String(data.totalSoldPieces)} color={palette.navy900} />
            <MiniStat label={t('inventory_total_returned')} value={String(data.totalReturnedPieces)} color={palette.warning} />
          </View>
          <View style={[styles.statsRow, { flexDirection: isRTL ? 'row-reverse' : 'row' }]}>
            <MiniStat label={t('inventory_low_stock_stat')} value={String(data.lowStockCount)} color={palette.warning} />
            <MiniStat label={t('inventory_out_of_stock')} value={String(data.outOfStockCount)} color={palette.danger} />
          </View>

          <SearchBar value={search} onChangeText={setSearch} placeholder={t('inventory_search_placeholder')} />
          <SegmentedChips
            options={[
              { key: 'ALL', label: t('inventory_filter_all') },
              { key: 'IN_STOCK', label: t('inventory_filter_in_stock') },
              { key: 'LOW_STOCK', label: t('inventory_filter_low_stock') },
              { key: 'OUT_OF_STOCK', label: t('inventory_filter_out_of_stock') },
            ]}
            value={filter}
            onChange={setFilter}
          />

          {data.items.length === 0 ? (
            <EmptyState
              glyph="📦"
              title={debounced || filter !== 'ALL' ? t('inventory_no_matching') : t('inventory_empty')}
            />
          ) : (
            data.items.map((item) => {
              const status =
                item.stockPieces <= 0 ? 'out' : item.stockPieces <= 50 ? 'low' : 'ok';
              return (
                <Card key={item.id} onPress={() => nav.push(inventoryPath(item.id))}>
                  <View style={[styles.cardRow, { flexDirection: isRTL ? 'row-reverse' : 'row' }]}>
                    <AttachmentImage attachmentId={item.imageAttachmentId} size={54} radius={14} />
                    <View style={styles.flex}>
                      <Txt weight="bold" size={14.5} numberOfLines={1}>
                        {item.modelName}
                      </Txt>
                      <Txt size={11.5} color={palette.muted} style={{ marginTop: 2 }}>
                        {t('inventory_code_label')}: {item.modelCode} • {formatMinor(item.priceMinor)} {currency}
                      </Txt>
                      <View style={[styles.metaRow, { flexDirection: isRTL ? 'row-reverse' : 'row' }]}>
                        <Badge
                          label={
                            status === 'out'
                              ? t('inventory_status_out_of_stock')
                              : status === 'low'
                                ? t('inventory_status_low_stock')
                                : t('inventory_status_in_stock')
                          }
                          tone={status === 'out' ? 'danger' : status === 'low' ? 'warning' : 'success'}
                        />
                        <Txt size={11.5} color={palette.muted}>
                          {t('inventory_col_total_added')}: {item.totalAddedPieces} • {t('inventory_col_sold')}: {item.totalSoldPieces} •{' '}
                          {t('inventory_col_returned')}: {item.totalReturnedPieces}
                        </Txt>
                      </View>
                    </View>
                    <View style={{ alignItems: isRTL ? 'flex-start' : 'flex-end' }}>
                      <Txt weight="extraBold" size={18} color={palette.navy900}>
                        {item.stockPieces}
                      </Txt>
                      <Txt size={10.5} color={palette.muted}>
                        {t('inventory_col_current')}
                      </Txt>
                    </View>
                  </View>
                </Card>
              );
            })
          )}
        </>
      ) : null}
    </Screen>
  );
}

function MiniStat({ label, value, color }: { label: string; value: string; color: string }) {
  return (
    <View style={styles.statBox}>
      <View style={[styles.statBar, { backgroundColor: color }]} />
      <Txt size={10.5} color={palette.muted} weight="semibold" numberOfLines={1}>
        {label}
      </Txt>
      <Txt size={18} weight="extraBold" style={{ marginTop: 2 }}>
        {value}
      </Txt>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  statsRow: { gap: 8 },
  statBox: {
    flex: 1,
    minWidth: 0,
    backgroundColor: palette.card,
    borderRadius: 13,
    borderWidth: 1,
    borderColor: palette.border,
    padding: 11,
    paddingTop: 13,
    overflow: 'hidden',
  },
  statBar: { position: 'absolute', top: 0, start: 0, end: 0, height: 3 },
  cardRow: { alignItems: 'center', gap: 11 },
  metaRow: { alignItems: 'center', flexWrap: 'wrap', gap: 6, marginTop: 6 },
});
