import { useLocalSearchParams } from 'expo-router';
import React, { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { useApp } from '../../../src/core/AppProvider';
import { useNav } from '../../../src/core/nav';
import { formatDateDisplay } from '../../../src/domain/dates';
import { errorKey, errorParams } from '../../../src/domain/errors';
import { formatMinor } from '../../../src/domain/money';
import type { ReturnDocument } from '../../../src/domain/types';
import { exportReturnPdf, printReturn, shareGeneratedFile } from '../../../src/print/service';
import { useAsyncData } from '../../../src/ui/hooks';
import {
  Badge,
  Banner,
  Button,
  Card,
  Divider,
  ErrorState,
  KeyValueRow,
  LoadingState,
  Screen,
  Txt,
} from '../../../src/ui/primitives';
import { palette } from '../../../src/ui/theme';

export default function ReturnDetailScreen() {
  const params = useLocalSearchParams<{ id?: string }>();
  const rawId = Array.isArray(params.id) ? params.id[0] : params.id;
  const returnId = Number(rawId);
  const validId = Number.isInteger(returnId) && returnId > 0;

  const { services, t, isRTL, language, getBranding, showMessage } = useApp();
  const nav = useNav();
  const [pdfBusy, setPdfBusy] = useState(false);
  const [printBusy, setPrintBusy] = useState(false);

  const { data, loading, error, reload } = useAsyncData<ReturnDocument>(() => services.returns.get(returnId), [
    services,
    returnId,
    validId,
  ]);

  const currency = t('currency');
  const money = (minor: number) => `${formatMinor(minor)} ${currency}`;

  if (loading && !data) {
    return (
      <Screen title={t('ret_details_title')} showBack onBack={() => nav.back()} scroll={false}>
        <LoadingState />
      </Screen>
    );
  }

  if ((error && !data) || !data) {
    return (
      <Screen title={t('ret_details_title')} showBack onBack={() => nav.back()} scroll={false}>
        <ErrorState
          message={error ? t(errorKey(error), errorParams(error)) : t('err_return_not_found')}
          onRetry={() => void reload()}
        />
      </Screen>
    );
  }

  const returnDoc = data;
  const totalPieces = returnDoc.items.reduce((sum, item) => sum + item.quantity, 0);

  const handleExportPdf = async () => {
    setPdfBusy(true);
    try {
      const branding = await getBranding();
      const file = await exportReturnPdf({ lang: language, returnDoc, branding });
      await shareGeneratedFile(file, 'application/pdf', `${t('print_return_title')} ${returnDoc.returnNumber}`);
    } catch (err) {
      if (err instanceof Error && err.message === 'sharing-unavailable') {
        showMessage(t('mob_share_unavailable'), 'error');
      } else {
        showMessage(t('mob_pdf_error'), 'error');
      }
    } finally {
      setPdfBusy(false);
    }
  };

  const handlePrint = async () => {
    setPrintBusy(true);
    try {
      const branding = await getBranding();
      await printReturn({ lang: language, returnDoc, branding });
    } catch {
      showMessage(t('mob_print_error'), 'error');
    } finally {
      setPrintBusy(false);
    }
  };

  return (
    <Screen
      title={`${t('ret_details_title')} ${returnDoc.returnNumber}`}
      subtitle={returnDoc.customerName}
      showBack
      onBack={() => nav.back()}
      onRefresh={() => void reload({ silent: true })}
      refreshing={loading}
    >
      <Card>
        <View style={[styles.headRow, { flexDirection: isRTL ? 'row-reverse' : 'row' }]}>
          <View style={styles.flex}>
            <Txt weight="extraBold" size={20} color={palette.navy900}>
              {returnDoc.returnNumber}
            </Txt>
            <Txt size={12.5} color={palette.muted} style={{ marginTop: 3 }}>
              {formatDateDisplay(returnDoc.businessDate)}
            </Txt>
          </View>
          <Badge label={t('ret_immutable_badge')} tone="warning" />
        </View>
        <Divider />
        <KeyValueRow label={t('inv_customer_label')} value={returnDoc.customerName} />
        <KeyValueRow label={t('acc_store_label')} value={returnDoc.customerShowroom} />
        <KeyValueRow label={t('print_code')} value={returnDoc.customerCode} last />
        <Banner tone="info" text={t('ret_basis_note')} style={{ marginTop: 10 }} />
      </Card>

      <Card padded={false}>
        <View style={[styles.itemsHeader, { flexDirection: isRTL ? 'row-reverse' : 'row' }]}>
          <Txt weight="bold" size={15} style={styles.flex}>
            {t('inv_scroll_items')}
          </Txt>
          <Txt size={11.5} color={palette.muted}>
            {returnDoc.items.length} • {totalPieces} {t('mob_pieces')}
          </Txt>
        </View>
        {returnDoc.items.map((item, index) => (
          <View
            key={item.id}
            style={[
              styles.itemRow,
              index < returnDoc.items.length - 1 && styles.rowBorder,
              { flexDirection: isRTL ? 'row-reverse' : 'row' },
            ]}
          >
            <View style={styles.indexBox}>
              <Txt size={11.5} weight="bold" color={palette.muted}>
                {index + 1}
              </Txt>
            </View>
            <View style={styles.flex}>
              <Txt weight="bold" size={13.5} numberOfLines={1}>
                {item.modelName}
              </Txt>
              <Txt size={11.5} color={palette.muted} style={{ marginTop: 2 }}>
                {t('print_code')}: {item.modelCode} • {t('ret_invoice_ref_short', { number: item.invoiceNumber })}
              </Txt>
            </View>
            <View style={{ alignItems: isRTL ? 'flex-start' : 'flex-end' }}>
              <Txt size={12.5} weight="bold" color={palette.body}>
                {item.quantity} × {money(item.unitPriceMinor)}
              </Txt>
              <Txt weight="extraBold" size={14} color={palette.warning} style={{ marginTop: 2 }}>
                {money(item.totalMinor)}
              </Txt>
            </View>
          </View>
        ))}
        <View style={styles.totalsBox}>
          <KeyValueRow label={t('print_total_pieces')} value={String(totalPieces)} />
          <KeyValueRow label={t('acc_return_value')} value={money(returnDoc.returnTotalMinor)} emphasis valueTone="danger" last />
        </View>
      </Card>

      {returnDoc.notes ? (
        <Card style={{ backgroundColor: palette.warningBg, borderColor: '#fde68a' }}>
          <Txt weight="bold" size={12.5} color={palette.warning}>
            {t('print_notes')}
          </Txt>
          <Txt size={13} color={palette.body} style={{ marginTop: 4, lineHeight: 21 }}>
            {returnDoc.notes}
          </Txt>
        </Card>
      ) : null}

      <View style={[styles.actionRow, { flexDirection: isRTL ? 'row-reverse' : 'row' }]}>
        <Button
          label={t('mob_print')}
          onPress={handlePrint}
          loading={printBusy}
          disabled={pdfBusy}
          variant="primary"
          icon="🖨"
          style={styles.flex}
        />
        <Button
          label={t('mob_export_pdf')}
          onPress={handleExportPdf}
          loading={pdfBusy}
          disabled={printBusy}
          variant="outline"
          icon="⬇"
          style={styles.flex}
        />
      </View>

      <Button
        label={t('ret_view_original')}
        onPress={() => {
          const first = returnDoc.items[0];
          if (first) nav.push(`/(app)/invoice/${first.invoiceId}`);
        }}
        variant="secondary"
        fullWidth
        disabled={returnDoc.items.length === 0}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  headRow: { alignItems: 'center', gap: 10 },
  itemsHeader: {
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#f1f5f9',
    gap: 8,
  },
  itemRow: { alignItems: 'center', gap: 10, paddingHorizontal: 14, paddingVertical: 11 },
  rowBorder: { borderBottomWidth: 1, borderBottomColor: '#f1f5f9' },
  indexBox: {
    width: 28,
    height: 28,
    borderRadius: 9,
    backgroundColor: '#f1f5f9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  totalsBox: { paddingHorizontal: 14, paddingVertical: 6, backgroundColor: '#f8fafc', borderTopWidth: 1, borderTopColor: palette.border },
  actionRow: { gap: 10 },
});
