import React, { useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { customerPath, useNav } from '../../../src/core/nav';
import { useApp } from '../../../src/core/AppProvider';
import { errorKey, errorParams } from '../../../src/domain/errors';
import { formatMinor } from '../../../src/domain/money';
import type { CustomerListItem } from '../../../src/domain/types';
import { useAsyncData, useDebouncedValue, useReloadOnReturn } from '../../../src/ui/hooks';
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

export default function AccountsScreen() {
  const { services, t, isRTL } = useApp();
  const nav = useNav();
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<Filter>('ALL');
  const debounced = useDebouncedValue(search, 200);

  const { data, loading, error, reload } = useAsyncData(
    () => services.customers.list(debounced, true),
    [services, debounced]
  );
  useReloadOnReturn(reload);

  const stats = useMemo(() => {
    const list = data ?? [];
    const active = list.filter((c) => !c.isArchived).length;
    const archived = list.length - active;
    return { total: list.length, active, archived };
  }, [data]);

  const filtered = useMemo(() => {
    const list = data ?? [];
    if (filter === 'ACTIVE') return list.filter((c) => !c.isArchived);
    if (filter === 'ARCHIVED') return list.filter((c) => c.isArchived);
    return list;
  }, [data, filter]);

  const currency = t('currency');
  const money = (minor: number) => `${formatMinor(minor)} ${currency}`;
  const totalDue = filtered.reduce((sum, c) => sum + Math.max(0, c.balanceMinor), 0);

  return (
    <Screen
      title={t('nav_accounts')}
      subtitle={t('acc_title')}
      scroll={false}
      noPadding
    >
      <View style={styles.topArea}>
        <View style={[styles.topRow, { flexDirection: isRTL ? 'row-reverse' : 'row' }]}>
          <View style={styles.flex}>
            <SearchBar value={search} onChangeText={setSearch} placeholder={t('acc_search_placeholder')} />
          </View>
          <Button label={`+ ${t('mob_add')}`} onPress={() => nav.push(customerPath('new'))} />
        </View>
        <SegmentedChips
          options={[
            { key: 'ALL', label: t('mob_all'), count: stats.total },
            { key: 'ACTIVE', label: t('mob_active'), count: stats.active },
            { key: 'ARCHIVED', label: t('mob_archived'), count: stats.archived },
          ]}
          value={filter}
          onChange={setFilter}
        />
        <View style={[styles.summaryRow, { flexDirection: isRTL ? 'row-reverse' : 'row' }]}>
          <Txt size={12} color={palette.muted}>
            {filtered.length} {t('acc_customer')}
          </Txt>
          <Txt size={12.5} weight="bold" color={totalDue > 0 ? palette.danger : palette.success}>
            {t('acc_amount_due')}: {money(totalDue)}
          </Txt>
        </View>
      </View>

      {loading && !data ? (
        <LoadingState text={t('acc_loading')} />
      ) : error && !data ? (
        <ErrorState message={t(errorKey(error), errorParams(error))} onRetry={() => void reload()} />
      ) : (
        <Screen scroll onRefresh={() => void reload({ silent: true })} refreshing={loading} contentStyle={styles.listContent}>
          {!data || data.length === 0 ? (
            !debounced ? (
              <EmptyState
                glyph="👥"
                title={t('accounts_empty')}
                actionLabel={t('acc_add_customer')}
                onAction={() => nav.push(customerPath('new'))}
              />
            ) : (
              <EmptyState glyph="🔍" title={t('acc_no_matching_customers')} />
            )
          ) : filtered.length === 0 ? (
            <EmptyState glyph="🔍" title={t('acc_no_matching_customers')} />
          ) : (
            filtered.map((customer) => (
              <CustomerCard
                key={customer.id}
                customer={customer}
                money={money}
                dueLabel={t('acc_amount_due')}
                piecesLabel={t('acc_piece')}
                invoiceCountLabel={t('acc_invoice_count')}
                archivedLabel={t('mob_archived')}
                onPress={() => nav.push(customerPath(customer.id))}
              />
            ))
          )}
        </Screen>
      )}
    </Screen>
  );
}

function CustomerCard({
  customer,
  money,
  dueLabel,
  piecesLabel,
  invoiceCountLabel,
  archivedLabel,
  onPress,
}: {
  customer: CustomerListItem;
  money: (minor: number) => string;
  dueLabel: string;
  piecesLabel: string;
  invoiceCountLabel: string;
  archivedLabel: string;
  onPress: () => void;
}) {
  const { isRTL } = useApp();
  const hasDebt = customer.balanceMinor > 0;
  return (
    <Card onPress={onPress} style={customer.isArchived ? styles.archivedCard : undefined}>
      <View style={[styles.cardTop, { flexDirection: isRTL ? 'row-reverse' : 'row' }]}>
        <View style={styles.avatar}>
          <Txt color="#ffffff" weight="extraBold" size={15}>
            {customer.name.trim().charAt(0) || '?'}
          </Txt>
        </View>
        <View style={styles.flex}>
          <Txt weight="bold" size={15} numberOfLines={1}>
            {customer.name}
          </Txt>
          <Txt size={12} color={palette.muted} numberOfLines={1} style={{ marginTop: 2 }}>
            {customer.showroomName} • {customer.code}
          </Txt>
        </View>
        <View style={{ alignItems: isRTL ? 'flex-start' : 'flex-end' }}>
          <Txt weight="extraBold" size={15} color={hasDebt ? palette.danger : palette.success}>
            {money(customer.balanceMinor)}
          </Txt>
          <Txt size={10.5} color={palette.muted}>
            {dueLabel}
          </Txt>
        </View>
      </View>
      <View style={[styles.cardMeta, { flexDirection: isRTL ? 'row-reverse' : 'row' }]}>
        <View style={styles.metaChip}>
          <Txt size={11} color={palette.body}>
            {invoiceCountLabel}: <Txt size={11} weight="bold">{customer.invoiceCount}</Txt>
          </Txt>
        </View>
        <View style={styles.metaChip}>
          <Txt size={11} color={palette.body}>
            {piecesLabel}: <Txt size={11} weight="bold">{customer.netPieces}</Txt>
          </Txt>
        </View>
        <View style={styles.metaChip}>
          <Txt size={11} color={palette.body} numberOfLines={1}>
            {customer.mobile}
          </Txt>
        </View>
        {customer.isArchived ? <Badge label={archivedLabel} tone="warning" /> : null}
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  topArea: { paddingHorizontal: 16, paddingTop: 14, gap: 10 },
  topRow: { alignItems: 'center', gap: 8 },
  summaryRow: { justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  listContent: { padding: 16, paddingTop: 8, gap: 10 },
  archivedCard: { backgroundColor: '#fafafa', borderStyle: 'dashed' },
  cardTop: { alignItems: 'center', gap: 10 },
  avatar: {
    width: 42,
    height: 42,
    borderRadius: 14,
    backgroundColor: palette.navy900,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardMeta: { alignItems: 'center', flexWrap: 'wrap', gap: 6, marginTop: 11 },
  metaChip: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 8,
    backgroundColor: '#f8fafc',
    borderWidth: 1,
    borderColor: '#f1f5f9',
  },
});
