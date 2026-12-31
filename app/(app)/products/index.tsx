import React, { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { productPath, useNav } from '../../../src/core/nav';
import { useApp } from '../../../src/core/AppProvider';
import { errorKey, errorParams } from '../../../src/domain/errors';
import { formatMinor } from '../../../src/domain/money';
import { LOW_STOCK_THRESHOLD } from '../../../src/services/inventory';
import { useAsyncData, useDebouncedValue, useReloadOnReturn } from '../../../src/ui/hooks';
import { AttachmentImage } from '../../../src/ui/ProductImage';
import {
  Badge,
  Button,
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

type Filter = 'ALL' | 'ACTIVE' | 'ARCHIVED';

export default function ProductsScreen() {
  const { services, t, isRTL } = useApp();
  const nav = useNav();
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<Filter>('ALL');
  const debounced = useDebouncedValue(search, 200);

  const { data, loading, error, reload } = useAsyncData(
    () => services.products.list(debounced, true),
    [services, debounced]
  );
  useReloadOnReturn(reload);

  const counts = useMemo(() => {
    const list = data ?? [];
    const active = list.filter((p) => !p.isArchived).length;
    return { all: list.length, active, archived: list.length - active };
  }, [data]);

  const filtered = useMemo(() => {
    const list = data ?? [];
    if (filter === 'ACTIVE') return list.filter((p) => !p.isArchived);
    if (filter === 'ARCHIVED') return list.filter((p) => p.isArchived);
    return list;
  }, [data, filter]);

  const currency = t('currency');

  return (
    <Screen title={t('nav_products')} subtitle={t('prd_title')} scroll={false} noPadding>
      <View style={styles.topArea}>
        <View style={[styles.topRow, { flexDirection: isRTL ? 'row-reverse' : 'row' }]}>
          <View style={styles.flex}>
            <SearchBar value={search} onChangeText={setSearch} placeholder={t('prd_search_placeholder')} />
          </View>
          <Button label={`+ ${t('mob_add')}`} onPress={() => nav.push(productPath('new'))} />
        </View>
        <SegmentedChips
          options={[
            { key: 'ALL', label: t('mob_all'), count: counts.all },
            { key: 'ACTIVE', label: t('mob_active'), count: counts.active },
            { key: 'ARCHIVED', label: t('mob_archived'), count: counts.archived },
          ]}
          value={filter}
          onChange={setFilter}
        />
      </View>

      {loading && !data ? (
        <LoadingState />
      ) : error && !data ? (
        <ErrorState message={t(errorKey(error), errorParams(error))} onRetry={() => void reload()} />
      ) : (
        <Screen scroll onRefresh={() => void reload({ silent: true })} refreshing={loading} contentStyle={styles.listContent}>
          {filtered.length === 0 ? (
            !data || data.length === 0 ? (
              <EmptyState
                glyph="👕"
                title={debounced ? t('prd_no_matching') : t('prd_products_empty')}
                actionLabel={debounced ? undefined : t('prd_add')}
                onAction={debounced ? undefined : () => nav.push(productPath('new'))}
              />
            ) : (
              <EmptyState glyph="🔍" title={t('prd_no_matching')} />
            )
          ) : (
            filtered.map((product) => {
              const status =
                product.stockPieces <= 0 ? 'out' : product.stockPieces <= LOW_STOCK_THRESHOLD ? 'low' : 'ok';
              return (
                <Card key={product.id} onPress={() => nav.push(productPath(product.id))} style={product.isArchived ? styles.archived : undefined}>
                  <View style={[styles.cardRow, { flexDirection: isRTL ? 'row-reverse' : 'row' }]}>
                    <AttachmentImage attachmentId={product.imageAttachmentId} size={62} radius={16} />
                    <View style={styles.flex}>
                      <View style={[styles.nameRow, { flexDirection: isRTL ? 'row-reverse' : 'row' }]}>
                        <Txt weight="bold" size={15} numberOfLines={1} style={styles.flex}>
                          {product.modelName}
                        </Txt>
                        {product.isArchived ? <Badge label={t('mob_archived')} tone="warning" /> : null}
                      </View>
                      <Txt size={12} color={palette.muted} style={{ marginTop: 3 }}>
                        {t('prd_code')}: {product.modelCode} • {t('prd_colors_label_short')}: {product.colors.length}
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
                        <Txt size={12.5} weight="bold" color={palette.body}>
                          {product.stockPieces} {t('mob_pieces')}
                        </Txt>
                      </View>
                    </View>
                    <View style={{ alignItems: isRTL ? 'flex-start' : 'flex-end' }}>
                      <Txt weight="extraBold" size={15.5} color={palette.primary}>
                        {formatMinor(product.priceMinor)}
                      </Txt>
                      <Txt size={10.5} color={palette.muted}>
                        {currency}
                      </Txt>
                    </View>
                  </View>
                </Card>
              );
            })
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
  archived: { backgroundColor: '#fafafa', borderStyle: 'dashed' },
  cardRow: { alignItems: 'center', gap: 12 },
  nameRow: { alignItems: 'center', gap: 8 },
  metaRow: { alignItems: 'center', gap: 8, marginTop: 6 },
});
