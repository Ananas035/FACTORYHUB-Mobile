import { useLocalSearchParams } from 'expo-router';
import React, { useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { invoicePath, useNav } from '../../../src/core/nav';
import { useApp } from '../../../src/core/AppProvider';
import { formatDateDisplay, todayLocalDate } from '../../../src/domain/dates';
import { errorKey, errorParams } from '../../../src/domain/errors';
import { formatMinor, lineTotalMinor } from '../../../src/domain/money';
import type { CustomerListItem, ProductInventorySummary } from '../../../src/domain/types';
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
  productId: number;
  quantityText: string;
}

export default function NewInvoiceScreen() {
  const params = useLocalSearchParams<{ customerId?: string }>();
  const prefillCustomerId = params.customerId ? Number(params.customerId) : null;

  const { services, t, isRTL, showMessage } = useApp();
  const nav = useNav();

  const { data, loading, error, reload } = useAsyncData<{ customers: CustomerListItem[]; products: ProductInventorySummary[] }>(
    async () => {
      const [customers, products] = await Promise.all([
        services.customers.list('', false),
        services.products.list('', false),
      ]);
      return { customers, products };
    },
    [services]
  );

  const [customerId, setCustomerId] = useState<number | null>(
    prefillCustomerId && Number.isInteger(prefillCustomerId) && prefillCustomerId > 0 ? prefillCustomerId : null
  );
  const [lines, setLines] = useState<DraftLine[]>([]);
  const [notes, setNotes] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);

  const [customerPickerOpen, setCustomerPickerOpen] = useState(false);
  const [customerSearch, setCustomerSearch] = useState('');
  const [productPickerOpen, setProductPickerOpen] = useState(false);
  const [productSearch, setProductSearch] = useState('');

  const customers = data?.customers ?? [];
  const products = data?.products ?? [];
  const selectedCustomer = useMemo(
    () => customers.find((c) => c.id === customerId) ?? null,
    [customers, customerId]
  );
  const productById = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);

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

  const filteredProducts = useMemo(() => {
    const term = productSearch.trim().toLowerCase();
    if (!term) return products;
    return products.filter(
      (p) => p.modelName.toLowerCase().includes(term) || String(p.modelCode).includes(term)
    );
  }, [products, productSearch]);

  const currency = t('currency');
  const money = (minor: number) => `${formatMinor(minor)} ${currency}`;

  const parsedLines = lines.map((line) => {
    const qty = /^\d+$/.test(line.quantityText.trim()) ? Number(line.quantityText.trim()) : 0;
    const product = productById.get(line.productId) ?? null;
    return { ...line, qty, product };
  });
  const totalMinor = parsedLines.reduce((sum, line) => {
    if (!line.product || line.qty <= 0) return sum;
    return sum + lineTotalMinor(line.qty, line.product.priceMinor);
  }, 0);
  const totalPieces = parsedLines.reduce((sum, line) => sum + (line.qty > 0 ? line.qty : 0), 0);

  const openProductPicker = () => {
    setProductSearch('');
    setProductPickerOpen(true);
  };

  const addProduct = (product: ProductInventorySummary) => {
    setFormError(null);
    if (product.stockPieces <= 0) {
      setFormError(t('err_insufficient_stock', { name: product.modelName, available: 0 }));
      return;
    }
    const existing = lines.find((line) => line.productId === product.id);
    const current = existing && /^\d+$/.test(existing.quantityText) ? Number(existing.quantityText) : 0;
    if (current + 1 > product.stockPieces) {
      setFormError(t('err_insufficient_stock', { name: product.modelName, available: product.stockPieces }));
      return;
    }
    if (existing) {
      setLines((previous) =>
        previous.map((line) =>
          line.productId === product.id ? { ...line, quantityText: String(current + 1) } : line
        )
      );
    } else {
      setLines((previous) => [...previous, { productId: product.id, quantityText: '1' }]);
    }
    setProductPickerOpen(false);
  };

  const updateQuantity = (productId: number, value: string) => {
    const digits = value.replace(/[^0-9]/g, '').slice(0, 9);
    setLines((previous) =>
      previous.map((line) => (line.productId === productId ? { ...line, quantityText: digits } : line))
    );
  };

  const bumpQuantity = (productId: number, delta: number) => {
    setLines((previous) =>
      previous.map((line) => {
        if (line.productId !== productId) return line;
        const current = /^\d+$/.test(line.quantityText) ? Number(line.quantityText) : 0;
        const next = Math.max(0, current + delta);
        const product = productById.get(productId);
        const capped = product ? Math.min(next, product.stockPieces) : next;
        return { ...line, quantityText: String(capped) };
      })
    );
  };

  const removeLine = (productId: number) => {
    setLines((previous) => previous.filter((line) => line.productId !== productId));
  };

  const validate = (): string | null => {
    if (!selectedCustomer) return t('err_invoice_customer_required');
    if (parsedLines.length === 0) return t('err_invoice_items_required');
    for (const line of parsedLines) {
      if (!line.product) return t('err_invoice_item_invalid');
      if (!Number.isInteger(line.qty) || line.qty <= 0) return t('err_quantity_invalid');
      if (line.qty > line.product.stockPieces) {
        return t('err_insufficient_stock', { name: line.product.modelName, available: line.product.stockPieces });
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

  const handleIssue = async () => {
    if (!selectedCustomer) return;
    setSubmitting(true);
    try {
      const invoice = await services.invoices.create({
        customerId: selectedCustomer.id,
        items: parsedLines.map((line) => ({ productId: line.productId, quantity: line.qty })),
        notes: notes.trim() || undefined,
      });
      setConfirmOpen(false);
      showMessage(t('inv_saved_ok', { number: invoice.invoiceNumber }), 'success');
      nav.replace(invoicePath(invoice.id));
    } catch (err) {
      setConfirmOpen(false);
      setFormError(t(errorKey(err), errorParams(err)));
    } finally {
      setSubmitting(false);
    }
  };

  if (loading && !data) {
    return (
      <Screen title={t('inv_new_title')} showBack onBack={() => nav.back()} scroll={false}>
        <LoadingState />
      </Screen>
    );
  }

  if (error && !data) {
    return (
      <Screen title={t('inv_new_title')} showBack onBack={() => nav.back()} scroll={false}>
        <ErrorState message={t(errorKey(error), errorParams(error))} onRetry={() => void reload()} />
      </Screen>
    );
  }

  return (
    <Screen title={t('inv_new_title')} showBack onBack={() => nav.back()}>
      <Banner tone="info" text={t('inv_date_today', { date: formatDateDisplay(todayLocalDate(Date.now())) })} />

      {customers.length === 0 ? <Banner tone="warning" text={t('inv_error_no_customers')} /> : null}
      {products.length === 0 ? <Banner tone="warning" text={t('inv_error_no_products')} /> : null}

      {/* Customer */}
      <Card>
        <Txt weight="bold" size={15}>
          {t('inv_customer_section')}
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
              label={t('inv_customer_picker_title')}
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
            label={t('inv_customer_picker_title')}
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

      {/* Items */}
      <Card>
        <View style={[styles.cardHead, { flexDirection: isRTL ? 'row-reverse' : 'row' }]}>
          <Txt weight="bold" size={15} style={styles.flex}>
            {t('inv_items_section')}
          </Txt>
          <Button
            label={t('inv_add_line')}
            onPress={openProductPicker}
            size="sm"
            icon="+"
            disabled={products.length === 0}
          />
        </View>
        <Txt size={11.5} color={palette.muted} style={{ marginTop: 6, lineHeight: 17 }}>
          {t('inv_price_note')}
        </Txt>
        <Txt size={11.5} color={palette.muted} style={{ marginTop: 4, lineHeight: 17 }}>
          {t('inv_aggregate_note')}
        </Txt>

        {parsedLines.length === 0 ? (
          <EmptyState glyph="🛒" title={t('inv_no_items_yet')} />
        ) : (
          <View style={{ marginTop: 10, gap: 10 }}>
            {parsedLines.map((line) => {
              if (!line.product) return null;
              const product = line.product;
              const overStock = line.qty > product.stockPieces;
              const lineTotal = line.qty > 0 ? lineTotalMinor(Math.min(line.qty, product.stockPieces), product.priceMinor) : 0;
              return (
                <View key={line.productId} style={[styles.lineCard, overStock && { borderColor: palette.danger }]}>
                  <View style={[styles.lineTop, { flexDirection: isRTL ? 'row-reverse' : 'row' }]}>
                    <View style={styles.flex}>
                      <Txt weight="bold" size={14} numberOfLines={1}>
                        {product.modelName}
                      </Txt>
                      <Txt size={11.5} color={palette.muted} style={{ marginTop: 2 }}>
                        {t('inv_model_code')}: {product.modelCode} • {money(product.priceMinor)} • {t('inv_available_count', { count: product.stockPieces })}
                      </Txt>
                    </View>
                    <Pressable onPress={() => removeLine(line.productId)} hitSlop={8} accessibilityRole="button" accessibilityLabel={t('inv_delete_item')}>
                      <Txt size={12} weight="bold" color={palette.danger}>
                        {t('inv_delete_item')}
                      </Txt>
                    </Pressable>
                  </View>
                  <View style={[styles.qtyRow, { flexDirection: isRTL ? 'row-reverse' : 'row' }]}>
                    <Pressable
                      onPress={() => bumpQuantity(line.productId, -1)}
                      style={styles.stepBtn}
                      accessibilityRole="button"
                      accessibilityLabel="-"
                    >
                      <Txt size={20} weight="bold" align="center">
                        −
                      </Txt>
                    </Pressable>
                    <TextField
                      value={line.quantityText}
                      onChangeText={(value) => updateQuantity(line.productId, value)}
                      keyboardType="number-pad"
                      maxLength={9}
                      containerStyle={styles.qtyInputWrap}
                      style={styles.qtyInput}
                      error={overStock ? t('err_insufficient_stock', { name: product.modelName, available: product.stockPieces }) : null}
                      accessibilityLabel={t('inv_quantity')}
                    />
                    <Pressable
                      onPress={() => bumpQuantity(line.productId, 1)}
                      style={styles.stepBtn}
                      accessibilityRole="button"
                      accessibilityLabel="+"
                    >
                      <Txt size={20} weight="bold" align="center">
                        +
                      </Txt>
                    </Pressable>
                    <View style={{ alignItems: isRTL ? 'flex-start' : 'flex-end', marginStart: 'auto' }}>
                      <Txt size={10.5} color={palette.muted}>
                        {t('inv_total')}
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
        )}
      </Card>

      <Card>
        <TextField
          label={t('inv_notes_label')}
          value={notes}
          onChangeText={setNotes}
          multiline
          maxLength={500}
          editable={!submitting}
          placeholder={t('mob_notes')}
        />
      </Card>

      {formError ? (
        <Banner tone="danger" text={formError} />
      ) : null}

      <Card style={styles.totalCard}>
        <View style={[styles.totalRow, { flexDirection: isRTL ? 'row-reverse' : 'row' }]}>
          <View>
            <Txt size={12} color={palette.muted}>
              {t('inv_required_total')}
            </Txt>
            <Txt size={11.5} color={palette.muted} style={{ marginTop: 2 }}>
              {t('print_total_pieces')}: {totalPieces}
            </Txt>
          </View>
          <Txt weight="extraBold" size={22} color={palette.success}>
            {money(totalMinor)}
          </Txt>
        </View>
        <Button
          label={t('inv_save')}
          onPress={handleReview}
          fullWidth
          size="lg"
          icon="✓"
          style={{ marginTop: 12 }}
        />
      </Card>

      {/* Customer picker */}
      <ModalSheet
        visible={customerPickerOpen}
        title={t('inv_customer_picker_title')}
        onClose={() => setCustomerPickerOpen(false)}
        fullHeight
      >
        <SearchBar value={customerSearch} onChangeText={setCustomerSearch} placeholder={t('inv_search_customers')} />
        {filteredCustomers.length === 0 ? (
          <EmptyState glyph="👤" title={t('mob_no_results')} />
        ) : (
          filteredCustomers.map((customer) => {
            const selected = customer.id === customerId;
            const hasDebt = customer.balanceMinor > 0;
            return (
              <Pressable
                key={customer.id}
                onPress={() => {
                  setCustomerId(customer.id);
                  setCustomerPickerOpen(false);
                }}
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

      {/* Product picker */}
      <ModalSheet
        visible={productPickerOpen}
        title={t('inv_product_picker_title')}
        onClose={() => setProductPickerOpen(false)}
        fullHeight
      >
        <SearchBar value={productSearch} onChangeText={setProductSearch} placeholder={t('inv_search_products')} />
        {filteredProducts.length === 0 ? (
          <EmptyState glyph="👕" title={t('mob_no_results')} />
        ) : (
          filteredProducts.map((product) => {
            const inDraft = parsedLines.find((line) => line.productId === product.id);
            const draftQty = inDraft && /^\d+$/.test(inDraft.quantityText) ? Number(inDraft.quantityText) : 0;
            const remaining = product.stockPieces - draftQty;
            const disabled = remaining <= 0;
            return (
              <Pressable
                key={product.id}
                onPress={() => !disabled && addProduct(product)}
                disabled={disabled}
                style={({ pressed }) => [
                  styles.pickerRow,
                  { flexDirection: isRTL ? 'row-reverse' : 'row' },
                  disabled && { opacity: 0.5 },
                  pressed && { opacity: 0.7 },
                ]}
                accessibilityRole="button"
              >
                <View style={styles.flex}>
                  <Txt weight="bold" size={14} numberOfLines={1}>
                    {product.modelName}
                  </Txt>
                  <Txt size={12} color={palette.muted} style={{ marginTop: 2 }}>
                    {t('inv_model_code')}: {product.modelCode} • {money(product.priceMinor)}
                  </Txt>
                  <Txt size={11.5} color={disabled ? palette.danger : palette.success} weight="semibold" style={{ marginTop: 2 }}>
                    {disabled
                      ? t('inv_out_of_stock')
                      : `${t('inv_available_count', { count: remaining })}${inDraft ? ` • ${t('inv_quantity_short')}: ${draftQty}` : ''}`}
                  </Txt>
                </View>
                <Badge label={t('inv_add_line')} tone={disabled ? 'danger' : 'info'} />
              </Pressable>
            );
          })
        )}
      </ModalSheet>

      <ConfirmDialog
        visible={confirmOpen}
        title={t('inv_save_confirm_title')}
        message={t('inv_save_confirm_msg', {
          total: money(totalMinor),
          name: selectedCustomer?.name ?? '',
        })}
        confirmLabel={t('inv_save')}
        onConfirm={handleIssue}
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
  cardHead: { alignItems: 'center', gap: 10 },
  lineCard: {
    borderWidth: 1,
    borderColor: palette.border,
    borderRadius: 13,
    padding: 11,
    backgroundColor: '#f8fafc',
    gap: 9,
  },
  lineTop: { alignItems: 'flex-start', gap: 8 },
  qtyRow: { alignItems: 'center', gap: 8 },
  stepBtn: {
    width: 42,
    height: 42,
    borderRadius: 12,
    backgroundColor: palette.card,
    borderWidth: 1,
    borderColor: palette.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  qtyInputWrap: { width: 78 },
  qtyInput: { textAlign: 'center', paddingHorizontal: 4 },
  totalCard: { backgroundColor: palette.successBg, borderColor: '#a7f3d0' },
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
