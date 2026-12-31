import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { customerPath, invoicePath, productPath, returnPath, useNav } from '../../src/core/nav';
import { useApp } from '../../src/core/AppProvider';
import { formatDateDisplay } from '../../src/domain/dates';
import { formatMinor } from '../../src/domain/money';
import { errorKey, errorParams } from '../../src/domain/errors';
import { weekdayShort } from '../../src/i18n';
import { useAsyncData, useReloadOnReturn } from '../../src/ui/hooks';
import {
  Banner,
  Card,
  EmptyState,
  ErrorState,
  LanguageSwitch,
  LoadingState,
  Screen,
  Txt,
} from '../../src/ui/primitives';
import { palette } from '../../src/ui/theme';

export default function DashboardScreen() {
  const { services, t, isRTL, language, auth, backupStatus } = useApp();
  const nav = useNav();
  const { data, loading, error, reload } = useAsyncData(() => services.reports.getDashboard(), [services]);
  useReloadOnReturn(reload);

  const headerRight = <LanguageSwitch dark />;

  if (loading && !data) {
    return (
      <Screen title={t('nav_dashboard')} right={headerRight} scroll={false}>
        <LoadingState text={t('dashboard_loading')} />
      </Screen>
    );
  }

  if (error && !data) {
    return (
      <Screen title={t('nav_dashboard')} right={headerRight} scroll={false}>
        <ErrorState message={t(errorKey(error), errorParams(error))} onRetry={() => void reload()} />
      </Screen>
    );
  }

  if (!data) return null;

  const currency = t('currency');
  const money = (minor: number) => `${formatMinor(minor)} ${currency}`;
  const maxWeek = Math.max(1, ...data.weekDays.map((day) => day.amountMinor));

  return (
    <Screen
      title={t('nav_dashboard')}
      subtitle={auth?.owner?.name}
      right={headerRight}
      onRefresh={() => void reload({ silent: true })}
      refreshing={loading}
    >
      {backupStatus?.due ? (
        <Banner
          tone="warning"
          text={backupStatus.neverBackedUp ? t('dash_backup_never') : t('dash_backup_due')}
          actionLabel={t('dash_backup_action')}
          onAction={() => nav.push('/(app)/settings/backup')}
        />
      ) : null}

      <Card style={styles.hero}>
        <Txt size={12} color="#bfdbfe" weight="semibold">
          {t('dash_welcome')}
        </Txt>
        <Txt size={11.5} color="#93c5fd" weight="semibold" style={{ marginTop: 8 }}>
          {t('dash_net_sales')} • {t('this_month')}
        </Txt>
        <Txt size={25} color="#ffffff" weight="extraBold" style={{ marginTop: 2 }}>
          {money(data.netSalesThisMonthMinor)}
        </Txt>
        <Txt size={11.5} color="#cbd5e1" style={{ marginTop: 4 }}>
          {t('dash_net_formula', {
            invoices: money(data.invoicesThisMonthTotalMinor),
            returns: money(data.returnsThisMonthTotalMinor),
          })}
        </Txt>
        <View style={[styles.heroFooter, { flexDirection: isRTL ? 'row-reverse' : 'row' }]}>
          <Txt size={11.5} color="#e2e8f0">
            {t('inventory_total_current')}: {data.inventoryPieces} {t('mob_pieces')}
          </Txt>
          <Txt size={11.5} color="#e2e8f0">
            {t('dash_this_month')}: +{data.customersThisMonth} {t('acc_customer')}
          </Txt>
        </View>
      </Card>

      <View style={[styles.statsGrid, { flexDirection: isRTL ? 'row-reverse' : 'row' }]}>
        <StatBox
          label={t('stat_customers')}
          value={String(data.customersCount)}
          sub={`+${data.customersThisMonth} ${t('this_month')}`}
          accent="#2563eb"
          onPress={() => nav.push('/(app)/accounts')}
        />
        <StatBox
          label={t('stat_invoices')}
          value={String(data.invoicesCount)}
          sub={`${data.invoicesThisMonthCount} ${t('this_month')}`}
          accent="#0d9488"
          onPress={() => nav.push('/(app)/invoices')}
        />
      </View>
      <View style={[styles.statsGrid, { flexDirection: isRTL ? 'row-reverse' : 'row' }]}>
        <StatBox
          label={t('stat_inventory')}
          value={String(data.inventoryPieces)}
          sub={`${data.inventoryModels} ${t('mob_pieces')} • ${data.lowStockCount + data.outOfStockCount} ${t('inventory_low_stock_stat')}`}
          accent="#7c3aed"
          onPress={() => nav.push('/(app)/inventory')}
        />
        <StatBox
          label={t('stat_returns')}
          value={String(data.returnsCount)}
          sub={`${data.returnsThisMonthCount} ${t('this_month')}`}
          accent="#d97706"
          onPress={() => nav.push('/(app)/returns')}
        />
      </View>

      {(data.lowStockCount > 0 || data.outOfStockCount > 0) && (
        <View style={styles.alertRow}>
          {data.outOfStockCount > 0 ? (
            <Banner
              tone="danger"
              text={t('dash_out_of_stock_note', { count: data.outOfStockCount })}
              style={{ flex: 1 }}
            />
          ) : null}
          {data.lowStockCount > 0 ? (
            <Banner
              tone="warning"
              text={t('dash_low_stock_note', { count: data.lowStockCount })}
              style={{ flex: 1 }}
            />
          ) : null}
        </View>
      )}

      <Card>
        <Txt weight="bold" size={15}>
          {t('quick_actions')}
        </Txt>
        <View style={styles.actionsGrid}>
          <QuickAction
            glyph="🧾"
            label={t('action_new_invoice')}
            tone="#2563eb"
            onPress={() => nav.push(invoicePath('new'))}
          />
          <QuickAction
            glyph="👤"
            label={t('action_new_customer')}
            tone="#0d9488"
            onPress={() => nav.push(customerPath('new'))}
          />
          <QuickAction
            glyph="👕"
            label={t('action_new_product')}
            tone="#7c3aed"
            onPress={() => nav.push(productPath('new'))}
          />
          <QuickAction
            glyph="↩"
            label={t('action_new_return')}
            tone="#d97706"
            onPress={() => nav.push(returnPath('new'))}
          />
        </View>
      </Card>

      <Card>
        <View style={[styles.cardHeading, { flexDirection: isRTL ? 'row-reverse' : 'row' }]}>
          <View style={styles.flex}>
            <Txt weight="bold" size={15}>
              {t('chart_title')}
            </Txt>
            <Txt size={11.5} color={palette.muted} style={{ marginTop: 2 }}>
              {t('dash_week_range', {
                from: formatDateDisplay(data.weekStartDate),
                to: formatDateDisplay(data.weekEndDate),
              })}
            </Txt>
          </View>
          <View style={{ alignItems: isRTL ? 'flex-start' : 'flex-end' }}>
            <Txt weight="extraBold" size={17} color={palette.primary}>
              {money(data.weekTotalMinor)}
            </Txt>
            <Txt size={10.5} color={palette.muted}>
              {t('dash_week_total')}
            </Txt>
          </View>
        </View>
        <View style={[styles.chart, { flexDirection: isRTL ? 'row-reverse' : 'row' }]}>
          {data.weekDays.map((day) => {
            const height = day.amountMinor > 0 ? 10 + Math.round((day.amountMinor / maxWeek) * 92) : 5;
            return (
              <View key={day.date} style={styles.barColumn}>
                <Text style={styles.barAmount} numberOfLines={1}>
                  {day.amountMinor > 0 ? formatMinor(day.amountMinor).replace(/\.00$/, '') : ''}
                </Text>
                <View style={styles.barTrack}>
                  <View
                    style={[
                      styles.bar,
                      { height, backgroundColor: day.amountMinor > 0 ? palette.primary : '#e2e8f0' },
                    ]}
                  />
                </View>
                <Txt size={10.5} weight="semibold" color={palette.body} align="center" numberOfLines={1}>
                  {weekdayShort(language, day.weekdayIndex)}
                </Txt>
                <Txt size={9.5} color={palette.faint} align="center">
                  {day.date.slice(8, 10)}
                </Txt>
              </View>
            );
          })}
        </View>
        {data.weekTotalMinor === 0 ? (
          <Txt size={12} color={palette.muted} align="center" style={{ marginTop: 6 }}>
            {t('dash_chart_empty')}
          </Txt>
        ) : null}
      </Card>

      <Card padded={false} style={styles.listCard}>
        <View style={[styles.listHeader, { flexDirection: isRTL ? 'row-reverse' : 'row' }]}>
          <Txt weight="bold" size={15} style={styles.flex}>
            {t('recent_invoices')}
          </Txt>
          <Pressable onPress={() => nav.push('/(app)/invoices')} hitSlop={8} accessibilityRole="button">
            <Txt weight="bold" size={12.5} color={palette.primary}>
              {t('view_all')}
            </Txt>
          </Pressable>
        </View>
        {data.recentInvoices.length === 0 ? (
          <EmptyState
            glyph="🧾"
            title={t('dash_no_invoices')}
            actionLabel={t('inv_new_from_customer')}
            onAction={() => nav.push(invoicePath('new'))}
          />
        ) : (
          data.recentInvoices.map((invoice, index) => (
            <Pressable
              key={invoice.id}
              onPress={() => nav.push(invoicePath(invoice.id))}
              style={({ pressed }) => [
                styles.listRow,
                { flexDirection: isRTL ? 'row-reverse' : 'row' },
                index < data.recentInvoices.length - 1 && styles.listRowBorder,
                pressed && styles.pressed,
              ]}
              accessibilityRole="button"
            >
              <View style={styles.rowIconBox}>
                <Text style={styles.rowIcon}>🧾</Text>
              </View>
              <View style={styles.flex}>
                <Txt weight="bold" size={13.5} numberOfLines={1}>
                  {invoice.invoiceNumber} • {invoice.customerName}
                </Txt>
                <Txt size={11.5} color={palette.muted} numberOfLines={1} style={{ marginTop: 2 }}>
                  {formatDateDisplay(invoice.businessDate)} • {invoice.totalPieces} {t('mob_pieces')}
                </Txt>
              </View>
              <Txt weight="bold" size={13.5} color={palette.primary}>
                {money(invoice.invoiceTotalMinor)}
              </Txt>
            </Pressable>
          ))
        )}
      </Card>

      <Card padded={false} style={styles.listCard}>
        <View style={[styles.listHeader, { flexDirection: isRTL ? 'row-reverse' : 'row' }]}>
          <Txt weight="bold" size={15} style={styles.flex}>
            {t('recent_customers')}
          </Txt>
          <Pressable onPress={() => nav.push('/(app)/accounts')} hitSlop={8} accessibilityRole="button">
            <Txt weight="bold" size={12.5} color={palette.primary}>
              {t('view_all')}
            </Txt>
          </Pressable>
        </View>
        {data.recentCustomers.length === 0 ? (
          <EmptyState
            glyph="👥"
            title={t('dash_no_customers')}
            actionLabel={t('acc_add_customer')}
            onAction={() => nav.push(customerPath('new'))}
          />
        ) : (
          data.recentCustomers.map((customer, index) => (
            <Pressable
              key={customer.id}
              onPress={() => nav.push(customerPath(customer.id))}
              style={({ pressed }) => [
                styles.listRow,
                { flexDirection: isRTL ? 'row-reverse' : 'row' },
                index < data.recentCustomers.length - 1 && styles.listRowBorder,
                pressed && styles.pressed,
              ]}
              accessibilityRole="button"
            >
              <View style={[styles.rowIconBox, { backgroundColor: palette.successBg }]}>
                <Text style={[styles.rowIcon, { color: palette.success }]}>👤</Text>
              </View>
              <View style={styles.flex}>
                <Txt weight="bold" size={13.5} numberOfLines={1}>
                  {customer.name}
                </Txt>
                <Txt size={11.5} color={palette.muted} numberOfLines={1} style={{ marginTop: 2 }}>
                  {customer.showroomName} • {customer.code}
                </Txt>
              </View>
              <View style={{ alignItems: isRTL ? 'flex-start' : 'flex-end' }}>
                <Txt weight="bold" size={13} color={customer.balanceMinor > 0 ? palette.danger : palette.success}>
                  {money(customer.balanceMinor)}
                </Txt>
                <Txt size={10.5} color={palette.muted}>
                  {t('acc_amount_to_pay')}
                </Txt>
              </View>
            </Pressable>
          ))
        )}
      </Card>
    </Screen>
  );
}

function StatBox({
  label,
  value,
  sub,
  accent,
  onPress,
}: {
  label: string;
  value: string;
  sub: string;
  accent: string;
  onPress?: () => void;
}) {
  const { isRTL } = useApp();
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [styles.statBox, pressed && styles.pressed]}
      accessibilityRole="button"
    >
      <View style={[styles.statBar, { backgroundColor: accent, [isRTL ? 'right' : 'left']: 0 }]} />
      <Txt size={11.5} color={palette.muted} weight="semibold" numberOfLines={1}>
        {label}
      </Txt>
      <Txt size={22} weight="extraBold" style={{ marginTop: 3 }}>
        {value}
      </Txt>
      <Txt size={10.5} color={palette.muted} numberOfLines={1} style={{ marginTop: 1 }}>
        {sub}
      </Txt>
    </Pressable>
  );
}

function QuickAction({ glyph, label, tone, onPress }: { glyph: string; label: string; tone: string; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [styles.quickAction, pressed && styles.pressed]}
      accessibilityRole="button"
    >
      <View style={[styles.quickIconBox, { backgroundColor: `${tone}18` }]}>
        <Text style={[styles.quickIcon, { color: tone }]}>{glyph}</Text>
      </View>
      <Txt weight="bold" size={12} align="center" numberOfLines={2} style={{ marginTop: 6 }}>
        {label.replace(/^\+\s*/, '')}
      </Txt>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  pressed: { opacity: 0.65 },
  hero: {
    backgroundColor: palette.navy900,
    borderColor: palette.navy800,
    padding: 18,
  },
  heroFooter: { justifyContent: 'space-between', marginTop: 14, gap: 10, flexWrap: 'wrap' },
  statsGrid: { gap: 10 },
  statBox: {
    flex: 1,
    minWidth: 0,
    backgroundColor: palette.card,
    borderRadius: 15,
    borderWidth: 1,
    borderColor: palette.border,
    padding: 13,
    overflow: 'hidden',
  },
  statBar: { position: 'absolute', top: 0, width: '100%', height: 3 },
  alertRow: { flexDirection: 'row', gap: 10, flexWrap: 'wrap' },
  actionsGrid: { flexDirection: 'row', flexWrap: 'wrap', marginTop: 10, gap: 8 },
  quickAction: {
    width: '48%',
    flexGrow: 1,
    alignItems: 'center',
    paddingVertical: 13,
    paddingHorizontal: 8,
    borderRadius: 13,
    backgroundColor: '#f8fafc',
    borderWidth: 1,
    borderColor: palette.border,
  },
  quickIconBox: { width: 42, height: 42, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
  quickIcon: { fontSize: 19, fontWeight: '700' },
  cardHeading: { alignItems: 'flex-start', gap: 10 },
  chart: { alignItems: 'flex-end', marginTop: 14, gap: 4 },
  barColumn: { flex: 1, alignItems: 'center', minWidth: 0 },
  barAmount: { fontSize: 9, color: palette.muted, marginBottom: 3, textAlign: 'center' },
  barTrack: { height: 104, width: '72%', justifyContent: 'flex-end', alignItems: 'center' },
  bar: { width: '100%', borderTopLeftRadius: 6, borderTopRightRadius: 6 },
  listCard: { overflow: 'hidden' },
  listHeader: {
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#f1f5f9',
    gap: 10,
  },
  listRow: { alignItems: 'center', paddingHorizontal: 14, paddingVertical: 11, gap: 10 },
  listRowBorder: { borderBottomWidth: 1, borderBottomColor: '#f1f5f9' },
  rowIconBox: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: palette.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowIcon: { fontSize: 16, fontWeight: '700' },
});
