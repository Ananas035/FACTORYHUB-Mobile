import { useLocalSearchParams } from 'expo-router';
import React, { useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { returnPath, useNav } from '../../../src/core/nav';
import { useApp } from '../../../src/core/AppProvider';
import { formatDateDisplay, todayLocalDate } from '../../../src/domain/dates';
import { errorKey, errorParams } from '../../../src/domain/errors';
import { formatMinor, lineTotalMinor } from '../../../src/domain/money';
import type { CustomerListItem, ReturnableInvoiceItem } from '../../../src/domain/types';
import { useAsyncData } from '../../../src/ui/hooks';
import {
  Badge,
  Banner,
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  LoadingState,
  ModalSheet,
  Screen,
  SearchBar,
  TextField,
  Txt,
} from '../../../src/ui/primitives';
import { palette } from '../../../src/ui/theme';

interface DraftLine {
  invoiceItemId: number;
  quantityText: string;
}

export default function NewReturnScreen() {
  const params = useLocalSearchParams<{ customerId?: string }>();
  const prefill = params.customerId ? Number(params.customerId) : null;

  const { services, t, isRTL, showMessage } = useApp();
  const nav = useNav();

  const { data: customersData, loading: customersLoading, error: customersError, reload: reloadCustomers } = useAsyncData(
    () => services.customers.list('', false),
    [services]
  );
  const customers = customersData ?? [];

  const [customerId, setCustomerId] = useState<number | null>(
    prefill && Number.isInteger(prefill) && prefill > 0 ? prefill : null
  );
  const [customerPickerOpen, setCustomerPickerOpen] = useState(false);
  const [customerSearch, setCustomerSearch] = useState('');

  // Load returnable items whenever the selected customer changes.
  const [items, setItems] = useState<ReturnableInvoiceItem[] | null>(null);
  const [itemsLoading, setItemsLoading] = useState(false);
  const [itemsError, setItemsError] = useState<unknown>(null);
  const [itemsTick, setItemsTick] = useState(0);

  React.useEffect(() => {
    let mounted = true;
    if (!customerId) {
      setItems(null);
      setItemsError(null);
      return undefined;
    }
    setItemsLoading(true);
    setItemsError(null);
    services.returns
      .getReturnableItems(customerId)
      .then((rows) => {
        if (mounted) setItems(rows);
      })
      .catch((err) => {
        if (mounted) setItemsError(err);
      })
      .finally(() => {
        if (mounted) setItemsLoading(false);
      });
    return () => {
      mounted = false;
    };
  }, [customerId, services, itemsTick]);

  const [quantities, setQuantities] = useState<Record<number, string>>({});
  const [notes, setNotes] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);

  const selectedCustomer = useMemo(() => customers.find((c) => c.id === customerId) ?? null, [customers, customerId]);

  const filteredCustomers = useMemo(() => {
    const term = customerSearch.trim().toLowerCase();
    if (!term) return customers;
    return customers.filter(
      (c) =>
        c.name.toLowerCase().includes(term) ||
        c.showroomName.toLowerCase().includes(term) ||
        c.mobile.includes(term) ||
        c.code.toLowerCase().includes(term)
    );
  }, [customers, customerSearch]);

  const currency = t('currency');
  const money = (minor: number) => `${formatMinor(minor)} ${currency}`;

  // Reset draft when customer changes.
  const chooseCustomer = (customer: CustomerListItem) => {
    setCustomerId(customer.id);
    setQuantities({});
    setItems(null);
    setFormError(null);
    setCustomerPickerOpen(false);
  };

  const parsedLines = useMemo(() => {
    if (!items) return [];
    return items
      .map((item) => {
        const raw = quantities[item.invoiceItemId] ?? '';
        const qty = /^\d+$/.test(raw.trim()) ? Number(raw.trim()) : 0;
        return { item, qty };
      })
      .filter((line) => line.qty > 0);
  }, [items, quantities]);

  const totalMinor = parsedLines.reduce((sum, line) => sum + lineTotalMinor(line.qty, line.item.unitPriceMinor), 0);
  const totalPieces = parsedLines.reduce((sum, line) => sum + line.qty, 0);

  // Group returnable lines under their original invoice. The service already
  // aggregates duplicate same-product lines per invoice and never combines
  // quantities across different invoices.
  const groups = useMemo(() => {
    if (!items) return [];
    const map = new Map<
      number,
      { invoiceId: number; invoiceNumber: string; invoiceDate: string; items: ReturnableInvoiceItem[] }
    >();
    for (const item of items) {
      const existing = map.get(item.invoiceId);
      if (existing) {
        existing.items.push(item);
      } else {
        map.set(item.invoiceId, {
          invoiceId: item.invoiceId,
          invoiceNumber: item.invoiceNumber,
          invoiceDate: item.invoiceDate,
          items: [item],
        });
      }
    }
    return Array.from(map.values());
  }, [items]);

  const setQuantity = (invoiceItemId: number, value: string) => {
    const digits = value.replace(/[^0-9]/g, '').slice(0, 9);
    setFormError(null);
    setQuantities((prev) => ({ ...prev, [invoiceItemId]: digits }));
  };

  const validate = (): string | null => {
    if (!selectedCustomer) return t('err_return_customer_required');
    if (!items) return t('ret_select_customer_first');
    if (parsedLines.length === 0) return t('err_return_items_required');
    for (const line of parsedLines) {
      if (!Number.isInteger(line.qty) || line.qty <= 0) return t('err_quantity_invalid');
      if (line.qty > line.item.returnableQty) {
        return t('err_return_exceeds', {
          name: line.item.modelName,
          available: line.item.returnableQty,
        });
      }
    }
    if (notes.trim().length > 500) return t('err_note_too_long', { max: 500 });
    return null;
  };

  const handleReview = () => {
    const validation = validate();
    setFormError(validation);
    if (validation) return;
    setConfirmOpen(true);
  };

  const handleSubmit = async () => {
    if (!selectedCustomer) return;
    setSubmitting(true);
    try {
      const result = await services.returns.create({
        customerId: selectedCustomer.id,
        items: parsedLines.map((line) => ({ invoiceItemId: line.item.invoiceItemId, quantity: line.qty })),
        notes: notes.trim() || undefined,
      });
      setConfirmOpen(false);
      showMessage(t('ret_saved_ok', { number: result.returnNumber }), 'success');
      nav.replace(returnPath(result.id));
    } catch (err) {
      setConfirmOpen(false);
      setFormError(t(errorKey(err), errorParams(err)));
    } finally {
      setSubmitting(false);
    }
  };

  if (customersLoading && !customersData) {
    return (
      <Screen title={t('ret_new_title')} showBack onBack={() => nav.back()} scroll={false}>
        <LoadingState />
      </Screen>
    );
  }

  if (customersError && !customersData) {
    return (
      <Screen title={t('ret_new_title')} showBack onBack={() => nav.back()} scroll={false}>
        <ErrorState message={t(errorKey(customersError), errorParams(customersError))} onRetry={() => void reloadCustomers()} />
      </Screen>
    );
  }

  return (
    <Screen title={t('ret_new_title')} showBack onBack={() => nav.back()}>
      <Banner tone="info" text={t('inv_date_today', { date: formatDateDisplay(todayLocalDate(Date.now())) })} />

      {customers.length === 0 ? <Banner tone="warning" text={t('inv_error_no_customers')} /> : null}

      {/* Customer */}
      <Card>
        <Txt weight="bold" size={15}>
          {t('ret_customer_section')}
        </Txt>
        {selectedCustomer ? (
          <View style={[styles.selectedBox, { flexDirection: isRTL ? 'row-reverse' : 'row' }]}>
            <View style={styles.flex}>
              <Txt weight="bold" size={14.5} numberOfLines={1}>
                {selectedCustomer.name}
              </Txt>
              <Txt size={12} color={palette.muted} style={{ marginTop: 2 }}>
                {selectedCustomer.showroomName} • {selectedCustomer.code} • {selectedCustomer.mobile}
              </Txt>
              <Txt size={12} color={selectedCustomer.balanceMinor > 0 ? palette.danger : palette.success} style={{ marginTop: 3 }}>
                {t('acc_amount_to_pay')}: {money(selectedCustomer.balanceMinor)}
              </Txt>
            </View>
            <Button
              label={t('ret_customer_section')}
              onPress={() => {
                setCustomerSearch('');
                setCustomerPickerOpen(true);
              }}
              variant="outline"
              size="sm"
            />
          </View>
        ) : (
          <Button
            label={t('ret_customer_section')}
            onPress={() => {
              setCustomerSearch('');
              setCustomerPickerOpen(true);
            }}
            variant="outline"
            icon="👤"
            fullWidth
            style={{ marginTop: 10 }}
            disabled={customers.length === 0}
          />
        )}
      </Card>

      {/* Returnable items */}
      {!customerId ? (
        <Card>
          <EmptyState glyph="↩" title={t('ret_select_customer_first')} />
        </Card>
      ) : itemsLoading && !items ? (
        <Card>
          <LoadingState text={t('mob_loading')} />
        </Card>
      ) : itemsError && !items ? (
        <Card>
          <ErrorState
            message={t(errorKey(itemsError), errorParams(itemsError))}
            onRetry={() => setItemsTick((v) => v + 1)}
          />
        </Card>
      ) : items ? (
        <Card>
          <Txt weight="bold" size={15}>
            {t('ret_items_section')}
          </Txt>
          <Txt size={11.5} color={palette.muted} style={{ marginTop: 6, lineHeight: 17 }}>
            {t('ret_basis_note')}
          </Txt>
          {items.length === 0 ? (
            <EmptyState glyph="📄" title={t('ret_no_returnable')} />
          ) : (
            <>
              <Txt size={12} weight="bold" color={palette.body} style={{ marginTop: 12 }}>
                {t('ret_invoices_group_title')}
              </Txt>
              <View style={{ marginTop: 8, gap: 12 }}>
                {groups.map((group) => {
                  const groupSelected = parsedLines.filter((line) => line.item.invoiceId === group.invoiceId);
                  const groupPieces = groupSelected.reduce((sum, line) => sum + line.qty, 0);
                  const groupTotal = groupSelected.reduce(
                    (sum, line) => sum + lineTotalMinor(line.qty, line.item.unitPriceMinor),
                    0
                  );
                  return (
                    <View key={group.invoiceId} style={styles.invoiceGroup}>
                      <View style={[styles.invoiceGroupHeader, { flexDirection: isRTL ? 'row-reverse' : 'row' }]}>
                        <View style={styles.invoiceGroupTitle}>
                          <Txt weight="extraBold" size={14.5} color={palette.navy900} numberOfLines={1}>
                            {group.invoiceNumber}
                          </Txt>
                          <Txt size={11.5} color={palette.muted} style={{ marginTop: 2 }}>
                            {formatDateDisplay(group.invoiceDate)} •{' '}
                            {t('ret_invoice_group_meta', { count: group.items.length })}
                          </Txt>
                        </View>
                        <Pressable
                          onPress={() => nav.push(`/(app)/invoice/${group.invoiceId}`)}
                          hitSlop={8}
                          accessibilityRole="button"
                        >
                          <Txt size={11.5} weight="bold" color={palette.primary}>
                            {t('ret_view_original')}
                          </Txt>
                        </Pressable>
                      </View>
                      <View style={{ gap: 10 }}>
                        {group.items.map((item) => {
                          const raw = quantities[item.invoiceItemId] ?? '';
                          const qty = /^\d+$/.test(raw) ? Number(raw) : 0;
                          const exceeds = qty > item.returnableQty;
                          const lineTotal =
                            qty > 0 ? lineTotalMinor(Math.min(qty, item.returnableQty), item.unitPriceMinor) : 0;
                          return (
                            <View
                              key={item.invoiceItemId}
                              style={[styles.itemCard, exceeds && { borderColor: palette.danger }]}
                            >
                              <View style={[styles.itemTop, { flexDirection: isRTL ? 'row-reverse' : 'row' }]}>
                                <View style={styles.flex}>
                                  <Txt weight="bold" size={14} numberOfLines={1}>
                                    {item.modelName}
                                  </Txt>
                                  <Txt size={11.5} color={palette.muted} style={{ marginTop: 2 }}>
                                    {t('inv_model_code')}: {item.modelCode}
                                  </Txt>
                                  <Txt size={11.5} color={palette.primary} weight="semibold" style={{ marginTop: 2 }}>
                                    {t('ret_invoice_ref', {
                                      number: item.invoiceNumber,
                                      date: formatDateDisplay(item.invoiceDate),
                                    })}
                                  </Txt>
                                </View>
                              </View>
                              <View style={[styles.metaWrap, { flexDirection: isRTL ? 'row-reverse' : 'row' }]}>
                                <Badge label={t('ret_purchased_qty', { count: item.purchasedQty })} tone="info" />
                                <Badge label={t('ret_returned_qty', { count: item.returnedQty })} tone="warning" />
                                <Badge label={t('ret_returnable_qty', { count: item.returnableQty })} tone="success" />
                              </View>
                              <Txt size={12} color={palette.body} weight="semibold" style={{ marginTop: 6 }}>
                                {t('ret_invoice_price', { price: money(item.unitPriceMinor) })}
                              </Txt>
                              <View style={[styles.qtyRow, { flexDirection: isRTL ? 'row-reverse' : 'row' }]}>
                                <View style={styles.flex}>
                                  <TextField
                                    label={t('ret_return_qty')}
                                    value={raw}
                                    onChangeText={(value) => setQuantity(item.invoiceItemId, value)}
                                    keyboardType="number-pad"
                                    maxLength={9}
                                    placeholder={`0 - ${item.returnableQty}`}
                                    error={
                                      exceeds
                                        ? t('err_return_exceeds', {
                                            name: item.modelName,
                                            available: item.returnableQty,
                                          })
                                        : null
                                    }
                                  />
                                </View>
                                <View style={{ alignItems: isRTL ? 'flex-start' : 'flex-end', paddingBottom: 6 }}>
                                  <Txt size={10.5} color={palette.muted}>
                                    {t('inv_line_total')}
                                  </Txt>
                                  <Txt weight="extraBold" size={14.5} color={palette.primary}>
                                    {money(lineTotal)}
                                  </Txt>
                                </View>
                              </View>
                            </View>
                          );
                        })}
                      </View>
                      {groupPieces > 0 ? (
                        <View style={styles.invoiceGroupSelected}>
                          <Txt size={11.5} weight="semibold" color={palette.primary} align="center">
                            {t('ret_invoice_group_selected', {
                              pieces: groupPieces,
                              total: money(groupTotal),
                            })}
                          </Txt>
                        </View>
                      ) : null}
                    </View>
                  );
                })}
              </View>
            </>
          )}
        </Card>
      ) : null}

      {selectedCustomer ? (
        <Card>
          <TextField
            label={t('ret_notes_label')}
            value={notes}
            onChangeText={setNotes}
            multiline
            maxLength={500}
            editable={!submitting}
            placeholder={t('mob_notes')}
          />
        </Card>
      ) : null}

      {formError ? <Banner tone="danger" text={formError} /> : null}

      {selectedCustomer ? (
        <Card style={styles.totalCard}>
          <View style={[styles.totalRow, { flexDirection: isRTL ? 'row-reverse' : 'row' }]}>
            <View>
              <Txt size={12} color={palette.muted}>
                {t('ret_selected_items')}
              </Txt>
              <Txt size={11.5} color={palette.muted} style={{ marginTop: 2 }}>
                {totalPieces} {t('mob_pieces')}
              </Txt>
            </View>
            <Txt weight="extraBold" size={22} color={palette.warning}>
              {money(totalMinor)}
            </Txt>
          </View>
          <Button
            label={t('ret_save')}
            onPress={handleReview}
            fullWidth
            size="lg"
            icon="✓"
            style={{ marginTop: 12 }}
            disabled={!items || items.length === 0}
          />
        </Card>
      ) : null}

      <ModalSheet
        visible={customerPickerOpen}
        title={t('ret_customer_section')}
        onClose={() => setCustomerPickerOpen(false)}
        fullHeight
      >
        <SearchBar value={customerSearch} onChangeText={setCustomerSearch} placeholder={t('ret_search_customers')} />
        {filteredCustomers.length === 0 ? (
          <EmptyState glyph="👤" title={t('mob_no_results')} />
        ) : (
          filteredCustomers.map((customer) => {
            const selected = customer.id === customerId;
            const hasDebt = customer.balanceMinor > 0;
            return (
              <Pressable
                key={customer.id}
                onPress={() => chooseCustomer(customer)}
                style={({ pressed }) => [
                  styles.pickerRow,
                  { flexDirection: isRTL ? 'row-reverse' : 'row' },
                  selected && styles.pickerRowSelected,
                  pressed && { opacity: 0.7 },
                ]}
                accessibilityRole="button"
              >
                <View style={styles.flex}>
                  <Txt weight="bold" size={14} numberOfLines={1}>
                    {customer.name}
                  </Txt>
                  <Txt size={12} color={palette.muted} style={{ marginTop: 2 }}>
                    {customer.showroomName} • {customer.code} • {customer.mobile}
                  </Txt>
                </View>
                <View style={{ alignItems: isRTL ? 'flex-start' : 'flex-end' }}>
                  <Txt weight="bold" size={13} color={hasDebt ? palette.danger : palette.success}>
                    {money(customer.balanceMinor)}
                  </Txt>
                  {selected ? <Badge label="✓" tone="info" /> : null}
                </View>
              </Pressable>
            );
          })
        )}
      </ModalSheet>

      <ConfirmDialog
        visible={confirmOpen}
        title={t('ret_confirm_title')}
        message={t('ret_confirm_msg', {
          total: money(totalMinor),
          name: selectedCustomer?.name ?? '',
        })}
        confirmLabel={t('ret_save')}
        onConfirm={handleSubmit}
        onCancel={() => setConfirmOpen(false)}
        loading={submitting}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  selectedBox: {
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#f8fafc',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: palette.border,
    padding: 11,
    marginTop: 10,
  },
  invoiceGroup: {
    borderWidth: 1.5,
    borderColor: palette.primaryBorder,
    borderRadius: 15,
    padding: 11,
    backgroundColor: palette.card,
    gap: 10,
  },
  invoiceGroupHeader: { alignItems: 'center', gap: 8 },
  invoiceGroupTitle: { flex: 1 },
  invoiceGroupSelected: {
    backgroundColor: palette.primarySoft,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  itemCard: {
    borderWidth: 1,
    borderColor: palette.border,
    borderRadius: 13,
    padding: 11,
    backgroundColor: '#f8fafc',
    gap: 6,
  },
  itemTop: { alignItems: 'flex-start', gap: 8 },
  metaWrap: { flexWrap: 'wrap', gap: 6, marginTop: 4 },
  qtyRow: { alignItems: 'flex-end', gap: 10, marginTop: 4 },
  totalCard: { backgroundColor: palette.warningBg, borderColor: '#fde68a' },
  totalRow: { alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  pickerRow: {
    alignItems: 'center',
    gap: 10,
    paddingVertical: 11,
    paddingHorizontal: 10,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: palette.border,
    backgroundColor: palette.card,
  },
  pickerRowSelected: { borderColor: palette.primary, backgroundColor: palette.primarySoft },
});
