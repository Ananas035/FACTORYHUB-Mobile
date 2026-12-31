import { useLocalSearchParams } from 'expo-router';
import React, { useCallback, useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { useApp } from '../../../src/core/AppProvider';
import { productPath, useNav } from '../../../src/core/nav';
import { formatDateDisplay } from '../../../src/domain/dates';
import { errorKey, errorParams } from '../../../src/domain/errors';
import { formatMinor } from '../../../src/domain/money';
import type { InventoryMovement, ProductInventorySummary } from '../../../src/domain/types';
import { AttachmentImage } from '../../../src/ui/ProductImage';
import {
  Badge,
  Button,
  Card,
  Divider,
  EmptyState,
  ErrorState,
  KeyValueRow,
  LoadingState,
  Screen,
  Txt,
} from '../../../src/ui/primitives';
import { palette } from '../../../src/ui/theme';

interface InventoryDetail {
  product: ProductInventorySummary;
  history: InventoryMovement[];
}

export default function InventoryHistoryScreen() {
  const params = useLocalSearchParams<{ id?: string }>();
  const rawId = Array.isArray(params.id) ? params.id[0] : params.id;
  const productId = Number(rawId);
  const { services, t, isRTL } = useApp();
  const nav = useNav();
  const [data, setData] = useState<InventoryDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);

  const valid = Number.isInteger(productId) && productId > 0;

  const load = useCallback(async () => {
    if (!valid) {
      setLoading(false);
      setError(new Error('bad-id'));
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const [product, history] = await Promise.all([
        services.products.get(productId),
        services.inventory.getHistory(productId),
      ]);
      setData({ product, history });
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }, [productId, services, valid]);

  useEffect(() => {
    void load();
  }, [load]);

  const currency = t('currency');

  if (loading && !data) {
    return (
      <Screen title={t('inventory_history_title')} showBack onBack={() => nav.back()} scroll={false}>
        <LoadingState text={t('inventory_history_loading')} />
      </Screen>
    );
  }

  if ((error && !data) || !data) {
    return (
      <Screen title={t('inventory_history_title')} showBack onBack={() => nav.back()} scroll={false}>
        <ErrorState
          message={error ? t(errorKey(error), errorParams(error)) : t('err_generic')}
          onRetry={() => void load()}
        />
      </Screen>
    );
  }

  const { product, history } = data;

  return (
    <Screen
      title={t('inventory_history_title')}
      subtitle={product.modelName}
      showBack
      onBack={() => nav.back()}
      onRefresh={() => void load()}
      refreshing={loading}
    >
      <Card>
        <View style={[styles.productRow, { flexDirection: isRTL ? 'row-reverse' : 'row' }]}>
          <AttachmentImage attachmentId={product.imageAttachmentId} size={66} radius={16} />
          <View style={styles.flex}>
            <Txt weight="bold" size={16} numberOfLines={1}>
              {product.modelName}
            </Txt>
            <Txt size={12} color={palette.muted} style={{ marginTop: 2 }}>
              {t('inventory_code_label')}: {product.modelCode} • {formatMinor(product.priceMinor)} {currency}
            </Txt>
            {product.isArchived ? (
              <Badge label={t('mob_archived')} tone="warning" />
            ) : null}
          </View>
          <Button
            label={t('mob_edit')}
            size="sm"
            variant="outline"
            icon="✎"
            onPress={() => nav.push(productPath(product.id))}
          />
        </View>
        <Divider />
        <KeyValueRow label={t('inventory_total_added')} value={String(product.totalAddedPieces)} />
        <KeyValueRow label={t('inventory_total_adjusted')} value={String(product.totalAdjustedOutPieces)} />
        <KeyValueRow label={t('inventory_col_sold')} value={String(product.totalSoldPieces)} />
        <KeyValueRow label={t('inventory_col_returned')} value={String(product.totalReturnedPieces)} />
        <KeyValueRow
          label={t('inventory_total_current')}
          value={String(product.stockPieces)}
          emphasis
          valueTone={product.stockPieces > 0 ? 'success' : 'danger'}
          last
        />
      </Card>

      <Card padded={false}>
        <View style={styles.listHeader}>
          <Txt weight="bold" size={15}>
            {t('inventory_history_title')}
          </Txt>
        </View>
        {history.length === 0 ? (
          <EmptyState glyph="📦" title={t('inventory_no_history')} />
        ) : (
          history.map((movement, index) => {
            const typeKey =
              movement.transactionType === 'ADD'
                ? 'inv_tx_add'
                : movement.transactionType === 'ADJUSTMENT'
                  ? 'inv_tx_adjustment'
                  : movement.transactionType === 'SALE'
                    ? 'inv_tx_sale'
                    : 'inv_tx_return';
            const tone =
              movement.transactionType === 'ADD'
                ? 'success'
                : movement.transactionType === 'SALE'
                  ? 'danger'
                  : movement.transactionType === 'RETURN'
                    ? 'info'
                    : 'warning';
            return (
              <View
                key={movement.id}
                style={[
                  styles.movementRow,
                  index < history.length - 1 && styles.rowBorder,
                  { flexDirection: isRTL ? 'row-reverse' : 'row' },
                ]}
              >
                <View style={styles.flex}>
                  <View style={[styles.movementTop, { flexDirection: isRTL ? 'row-reverse' : 'row' }]}>
                    <Badge label={t(typeKey)} tone={tone} />
                    <Txt size={11.5} color={palette.muted}>
                      {formatDateDisplay(movement.businessDate)}
                    </Txt>
                  </View>
                  <Txt size={12.5} color={palette.body} style={{ marginTop: 6 }}>
                    {t('inventory_history_before')}: {movement.previousStock} ← {t('inventory_history_after')}:{' '}
                    {movement.currentStock}
                  </Txt>
                  {movement.referenceNumber ? (
                    <Txt size={11.5} color={palette.muted} style={{ marginTop: 2 }}>
                      {t('inventory_history_reference')}: {movement.referenceNumber}
                    </Txt>
                  ) : null}
                  {movement.notes ? (
                    <Txt size={11.5} color={palette.muted} style={{ marginTop: 2 }} numberOfLines={2}>
                      {movement.notes}
                    </Txt>
                  ) : null}
                </View>
                <Txt
                  weight="extraBold"
                  size={18}
                  color={movement.direction > 0 ? palette.success : palette.danger}
                >
                  {movement.direction > 0 ? '+' : '−'}
                  {movement.quantity}
                </Txt>
              </View>
            );
          })
        )}
      </Card>
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  productRow: { alignItems: 'center', gap: 12 },
  listHeader: { paddingHorizontal: 14, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: '#f1f5f9' },
  movementRow: { alignItems: 'center', gap: 12, paddingHorizontal: 14, paddingVertical: 12 },
  rowBorder: { borderBottomWidth: 1, borderBottomColor: '#f1f5f9' },
  movementTop: { alignItems: 'center', justifyContent: 'space-between', gap: 8 },
});
