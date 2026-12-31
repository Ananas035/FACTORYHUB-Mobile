import { useLocalSearchParams } from 'expo-router';
import React, { useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { useApp } from '../../../src/core/AppProvider';
import { useNav } from '../../../src/core/nav';
import { formatDateDisplay, isValidDateString, todayLocalDate } from '../../../src/domain/dates';
import { errorKey, errorParams } from '../../../src/domain/errors';
import { formatMinor, minorToInput, parseAmountToMinor } from '../../../src/domain/money';
import type { CheckRecord, CustomerListItem, StatementReport, StatementTransaction } from '../../../src/domain/types';
import { exportStatementPdf, printStatement, shareGeneratedFile } from '../../../src/print/service';
import { useAsyncData, useReloadOnReturn } from '../../../src/ui/hooks';
import {
  Badge,
  Banner,
  Button,
  Card,
  ConfirmDialog,
  Divider,
  EmptyState,
  ErrorState,
  KeyValueRow,
  LoadingState,
  ModalSheet,
  Screen,
  SegmentedChips,
  TextField,
  Txt,
} from '../../../src/ui/primitives';
import { palette } from '../../../src/ui/theme';
import { CustomerForm } from '../../../src/screens/CustomerForm';

export default function CustomerRoute() {
  const params = useLocalSearchParams<{ id?: string }>();
  const rawId = Array.isArray(params.id) ? params.id[0] : params.id;
  if (!rawId || rawId === 'new') {
    return <CustomerCreateScreen />;
  }
  const id = Number(rawId);
  if (!Number.isInteger(id) || id <= 0) {
    return <CustomerCreateScreen />;
  }
  return <CustomerDetailScreen customerId={id} />;
}

export function CustomerCreateScreen() {
  const { t } = useApp();
  const nav = useNav();
  return (
    <Screen title={t('cust_add_title')} showBack onBack={() => nav.back()}>
      <Card>
        <CustomerForm />
      </Card>
    </Screen>
  );
}

type Period = '1' | '3' | '6' | 'all';

interface CustomerBundle {
  customer: CustomerListItem;
  report: StatementReport;
  checks: CheckRecord[];
}

function CustomerDetailScreen({ customerId }: { customerId: number }) {
  const { services, t, isRTL, language, getBranding, showMessage, showError } = useApp();
  const nav = useNav();

  const [period, setPeriod] = useState<Period>('all');
  const [showAllTx, setShowAllTx] = useState(false);
  const [showAllChecks, setShowAllChecks] = useState(false);
  const [pdfBusy, setPdfBusy] = useState(false);
  const [printBusy, setPrintBusy] = useState(false);

  const months = period === 'all' ? null : Number(period);

  const { data, loading, error, reload } = useAsyncData<CustomerBundle>(async () => {
    const [customer, report, checks] = await Promise.all([
      services.customers.get(customerId),
      services.accounts.getStatement(customerId, months),
      services.accounts.listChecks(customerId),
    ]);
    return { customer, report, checks };
  }, [customerId, months, services]);
  useReloadOnReturn(reload);

  // Modals
  const [cashOpen, setCashOpen] = useState(false);
  const [cashAmount, setCashAmount] = useState('');
  const [cashNotes, setCashNotes] = useState('');
  const [cashError, setCashError] = useState<string | null>(null);
  const [cashConfirm, setCashConfirm] = useState(false);
  const [cashSaving, setCashSaving] = useState(false);

  const [checkOpen, setCheckOpen] = useState(false);
  const [checkAmount, setCheckAmount] = useState('');
  const [checkIssuer, setCheckIssuer] = useState('');
  const [checkBank, setCheckBank] = useState('');
  const [checkDate, setCheckDate] = useState(todayLocalDate(Date.now()));
  const [checkNotes, setCheckNotes] = useState('');
  const [checkError, setCheckError] = useState<string | null>(null);
  const [checkConfirm, setCheckConfirm] = useState(false);
  const [checkSaving, setCheckSaving] = useState(false);

  const [collectTarget, setCollectTarget] = useState<CheckRecord | null>(null);
  const [collecting, setCollecting] = useState(false);

  useEffect(() => {
    setShowAllTx(false);
  }, [period, customerId]);

  const currency = t('currency');
  const money = (minor: number) => `${formatMinor(minor)} ${currency}`;
  const today = todayLocalDate(Date.now());

  const reference = useMemo(() => {
    const report = data?.report;
    const customer = data?.customer;
    if (!report || !customer) return null;
    return { report, customer };
  }, [data]);

  if (loading && !data) {
    return (
      <Screen title={t('acc_title')} showBack onBack={() => nav.back()} scroll={false}>
        <LoadingState text={t('acc_statement_loading')} />
      </Screen>
    );
  }

  if (error && !data) {
    return (
      <Screen title={t('acc_title')} showBack onBack={() => nav.back()} scroll={false}>
        <ErrorState message={t(errorKey(error), errorParams(error))} onRetry={() => void reload()} />
      </Screen>
    );
  }

  if (!data || !reference) return null;
  const { customer, checks } = data;
  const { report } = reference;

  const visibleTransactions = showAllTx ? report.transactions : report.transactions.slice(-5);
  const visibleChecks = showAllChecks ? checks : checks.slice(0, 5);
  const pendingBalance = Math.max(0, customer.balanceMinor);

  // ---------- Statement PDF / print ----------
  const handleExportPdf = async () => {
    setPdfBusy(true);
    try {
      const branding = await getBranding();
      const file = await exportStatementPdf({ lang: language, report, branding });
      await shareGeneratedFile(file, 'application/pdf', t('print_statement_title'));
      showMessage(t('statement_export_success'), 'success');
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
      await printStatement({ lang: language, report, branding });
    } catch {
      showMessage(t('mob_print_error'), 'error');
    } finally {
      setPrintBusy(false);
    }
  };

  // ---------- Cash payment ----------
  const openCash = () => {
    setCashAmount('');
    setCashNotes('');
    setCashError(null);
    setCashOpen(true);
  };

  const submitCash = () => {
    setCashError(null);
    try {
      const amountMinor = parseAmountToMinor(cashAmount);
      if (amountMinor <= 0) throw new Error('err_payment_amount_invalid');
      if (amountMinor > pendingBalance) {
        setCashError(t('err_overpayment', { max: money(pendingBalance) }));
        return;
      }
      setCashConfirm(true);
    } catch (err) {
      setCashError(t(errorKey(err), errorParams(err)));
    }
  };

  const saveCash = async () => {
    setCashSaving(true);
    try {
      const amountMinor = parseAmountToMinor(cashAmount);
      await services.accounts.createCashPayment({
        customerId,
        amountMinor,
        notes: cashNotes.trim() || undefined,
      });
      setCashConfirm(false);
      setCashOpen(false);
      showMessage(t('payment_saved'), 'success');
      await reload({ silent: true });
    } catch (err) {
      setCashConfirm(false);
      setCashError(t(errorKey(err), errorParams(err)));
    } finally {
      setCashSaving(false);
    }
  };

  // ---------- Check ----------
  const openCheck = () => {
    setCheckAmount('');
    setCheckIssuer('');
    setCheckBank('');
    setCheckDate(todayLocalDate(Date.now()));
    setCheckNotes('');
    setCheckError(null);
    setCheckOpen(true);
  };

  const submitCheck = () => {
    setCheckError(null);
    try {
      const amountMinor = parseAmountToMinor(checkAmount);
      if (amountMinor <= 0) throw new Error('err_payment_amount_invalid');
      if (!checkIssuer.trim()) throw new Error('err_check_issuer_required');
      if (!checkBank.trim()) throw new Error('err_check_bank_required');
      if (!isValidDateString(checkDate.trim())) throw new Error('err_check_date_invalid');
      if (amountMinor > pendingBalance) {
        setCheckError(t('err_overpayment', { max: money(pendingBalance) }));
        return;
      }
      setCheckConfirm(true);
    } catch (err) {
      setCheckError(t(errorKey(err), errorParams(err)));
    }
  };

  const saveCheck = async () => {
    setCheckSaving(true);
    try {
      await services.accounts.createCheck({
        customerId,
        amountMinor: parseAmountToMinor(checkAmount),
        issuerName: checkIssuer.trim(),
        bankName: checkBank.trim(),
        collectionDate: checkDate.trim(),
        notes: checkNotes.trim() || undefined,
      });
      setCheckConfirm(false);
      setCheckOpen(false);
      showMessage(t('check_saved'), 'success');
      await reload({ silent: true });
    } catch (err) {
      setCheckConfirm(false);
      setCheckError(t(errorKey(err), errorParams(err)));
    } finally {
      setCheckSaving(false);
    }
  };

  const confirmCollect = async () => {
    if (!collectTarget) return;
    setCollecting(true);
    try {
      await services.accounts.collectCheck(collectTarget.id);
      setCollectTarget(null);
      showMessage(t('check_collected_ok'), 'success');
      await reload({ silent: true });
    } catch (err) {
      setCollectTarget(null);
      showError(err);
    } finally {
      setCollecting(false);
    }
  };

  return (
    <Screen
      title={customer.name}
      subtitle={`${customer.showroomName} • ${customer.code}`}
      showBack
      onBack={() => nav.back()}
      onRefresh={() => void reload({ silent: true })}
      refreshing={loading}
    >
      {customer.isArchived ? <Banner tone="warning" text={t('cust_archived_note')} /> : null}

      {/* Customer identity */}
      <Card>
        <View style={[styles.identityRow, { flexDirection: isRTL ? 'row-reverse' : 'row' }]}>
          <View style={styles.avatarLg}>
            <Txt color="#ffffff" weight="extraBold" size={22}>
              {customer.name.trim().charAt(0) || '?'}
            </Txt>
          </View>
          <View style={styles.flex}>
            <Txt weight="extraBold" size={17} numberOfLines={1}>
              {customer.name}
            </Txt>
            <Txt size={12.5} color={palette.muted} style={{ marginTop: 2 }}>
              {t('acc_store_label')}: {customer.showroomName}
            </Txt>
            <Txt size={12.5} color={palette.muted} style={{ marginTop: 2 }}>
              {t('acc_mobile_label')}: {customer.mobile}
            </Txt>
          </View>
          <Button
            label={t('mob_edit')}
            size="sm"
            variant="outline"
            icon="✎"
            onPress={() => nav.push(`/(app)/customer/edit?id=${customerId}`)}
          />
        </View>
        <Divider />
        <Txt size={12.5} color={palette.body}>
          {t('acc_address_label')}: {customer.address}
        </Txt>
        <View style={[styles.statsRow, { flexDirection: isRTL ? 'row-reverse' : 'row' }]}>
          <Metric label={t('acc_invoice_value')} value={money(customer.invoicedMinor)} color={palette.navy900} />
          <Metric label={t('acc_return_value')} value={money(customer.returnedMinor)} color={palette.warning} />
        </View>
        <View style={[styles.statsRow, { flexDirection: isRTL ? 'row-reverse' : 'row' }]}>
          <Metric label={t('acc_total_paid')} value={money(customer.paidMinor)} color={palette.success} />
          <Metric
            label={t('acc_amount_to_pay')}
            value={money(customer.balanceMinor)}
            color={pendingBalance > 0 ? palette.danger : palette.success}
          />
        </View>
        <Txt size={11.5} color={palette.muted} style={{ marginTop: 8 }}>
          {t('acc_net_pieces')}: {customer.netPieces} {t('acc_piece')} • {t('acc_invoice_count')}: {customer.invoiceCount} •{' '}
          {t('acc_received_total')}: {customer.soldPieces} • {t('acc_returned_total')}: {customer.returnedPieces}
        </Txt>
      </Card>

      {/* Payments & checks actions */}
      <Card>
        <Txt weight="bold" size={15} style={{ marginBottom: 10 }}>
          {t('acc_transactions_title')}
        </Txt>
        <View style={[styles.actionRow, { flexDirection: isRTL ? 'row-reverse' : 'row' }]}>
          <Button
            label={t('acc_add_payment')}
            onPress={openCash}
            variant="success"
            style={styles.flex}
            disabled={pendingBalance <= 0}
            size="sm"
          />
          <Button
            label={t('acc_add_check')}
            onPress={openCheck}
            variant="primary"
            style={styles.flex}
            disabled={pendingBalance <= 0}
            size="sm"
          />
        </View>
        {pendingBalance <= 0 ? (
          <Txt size={11.5} color={palette.muted} style={{ marginTop: 8 }}>
            {t('err_no_outstanding_balance')}
          </Txt>
        ) : null}
      </Card>

      {/* Statement */}
      <Card>
        <View style={[styles.cardHead, { flexDirection: isRTL ? 'row-reverse' : 'row' }]}>
          <View style={styles.flex}>
            <Txt weight="bold" size={15}>
              {t('acc_statement')}
            </Txt>
            <Txt size={11.5} color={palette.muted} style={{ marginTop: 2 }}>
              {report.months === null
                ? t('print_statement_all_time')
                : `${formatDateDisplay(report.fromDate)} ${t('acc_statement_to')} ${formatDateDisplay(report.toDate)}`}
            </Txt>
          </View>
        </View>
        <SegmentedChips
          options={[
            { key: '1', label: t('acc_period_1m') },
            { key: '3', label: t('acc_period_3m') },
            { key: '6', label: t('acc_period_6m') },
            { key: 'all', label: t('statement_period_all') },
          ]}
          value={period}
          onChange={(key) => setPeriod(key as Period)}
          style={{ marginTop: 8 }}
        />
        <View style={styles.statementSummary}>
          <KeyValueRow label={t('acc_statement_opening_balance')} value={money(report.openingBalanceMinor)} />
          <KeyValueRow label={t('acc_statement_sales_total')} value={money(report.salesTotalMinor)} />
          <KeyValueRow label={t('acc_statement_returns_total')} value={money(report.returnsTotalMinor)} />
          <KeyValueRow label={t('acc_statement_payments_total')} value={money(report.paymentsTotalMinor)} />
          <KeyValueRow
            label={t('acc_statement_closing_balance')}
            value={money(report.closingBalanceMinor)}
            emphasis
            valueTone={report.closingBalanceMinor > 0 ? 'danger' : 'success'}
            last
          />
        </View>
        <View style={[styles.actionRow, { flexDirection: isRTL ? 'row-reverse' : 'row', marginTop: 10 }]}>
          <Button
            label={t('mob_export_pdf')}
            onPress={handleExportPdf}
            loading={pdfBusy}
            disabled={printBusy}
            variant="primary"
            size="sm"
            icon="⬇"
            style={styles.flex}
          />
          <Button
            label={t('mob_print')}
            onPress={handlePrint}
            loading={printBusy}
            disabled={pdfBusy}
            variant="outline"
            size="sm"
            icon="🖨"
            style={styles.flex}
          />
        </View>
        <Divider />
        {report.transactions.length === 0 ? (
          <EmptyState glyph="📄" title={t('acc_no_transactions')} />
        ) : (
          <>
            {visibleTransactions.map((tx, index) => (
              <TransactionRow
                key={tx.id}
                tx={tx}
                isLast={index === visibleTransactions.length - 1}
                money={money}
                typeLabel={t(tx.typeLabelKey)}
                description={tx.description}
                dateLabel={t('acc_date')}
                referenceLabel={t('acc_reference')}
                balanceLabel={t('acc_remaining_balance')}
                onPress={() => {
                  if (tx.type === 'INVOICE') nav.push(`/(app)/invoice/${tx.referenceId}`);
                  else if (tx.type === 'RETURN' || tx.type === 'CHECK_PAYMENT') nav.push(`/(app)/return/${tx.referenceId}`);
                }}
              />
            ))}
            {report.transactions.length > 5 ? (
              <Pressable onPress={() => setShowAllTx((v) => !v)} style={styles.toggleRowBtn} accessibilityRole="button">
                <Txt size={12.5} weight="bold" color={palette.primary} align="center">
                  {showAllTx
                    ? t('statement_show_last_5')
                    : `${t('statement_show_all')} (${report.transactions.length})`}
                </Txt>
              </Pressable>
            ) : null}
          </>
        )}
      </Card>

      {/* Checks */}
      <Card>
        <Txt weight="bold" size={15}>
          {t('acc_checks_title')}
        </Txt>
        <View style={{ marginTop: 8 }}>
          {checks.length === 0 ? (
            <EmptyState glyph="🏦" title={t('acc_no_checks')} />
          ) : (
            visibleChecks.map((check) => {
              const due = today >= check.collectionDate;
              const isPending = check.status === 'UNDER_COLLECTION';
              return (
                <View key={check.id} style={[styles.checkCard, { borderColor: isPending ? '#fde68a' : '#a7f3d0' }]}>
                  <View style={[styles.checkTop, { flexDirection: isRTL ? 'row-reverse' : 'row' }]}>
                    <View style={styles.flex}>
                      <Txt weight="bold" size={14}>
                        {t('acc_check_number_label')}: {check.checkNumber}
                      </Txt>
                      <Txt size={12} color={palette.muted} style={{ marginTop: 2 }}>
                        {t('acc_check_owner')}: {check.issuerName}
                      </Txt>
                      <Txt size={12} color={palette.muted} style={{ marginTop: 2 }}>
                        {t('acc_drawn_bank')}: {check.bankName}
                      </Txt>
                      <Txt size={12} color={palette.muted} style={{ marginTop: 2 }}>
                        {t('acc_due_date')}: {formatDateDisplay(check.collectionDate)}
                      </Txt>
                    </View>
                    <View style={{ alignItems: isRTL ? 'flex-start' : 'flex-end', gap: 6 }}>
                      <Txt weight="extraBold" size={16} color={palette.navy900}>
                        {money(check.amountMinor)}
                      </Txt>
                      <Badge
                        label={isPending ? t('check_status_pending') : t('check_status_collected')}
                        tone={isPending ? 'warning' : 'success'}
                      />
                    </View>
                  </View>
                  {isPending ? (
                    <>
                      {!due ? (
                        <Txt size={11.5} color={palette.warning} style={{ marginTop: 8 }}>
                          {t('err_check_not_due', { date: formatDateDisplay(check.collectionDate) })}
                        </Txt>
                      ) : null}
                      <Button
                        label={t('check_collect_btn')}
                        onPress={() => setCollectTarget(check)}
                        disabled={!due}
                        size="sm"
                        variant={due ? 'primary' : 'outline'}
                        style={{ marginTop: 10 }}
                      />
                    </>
                  ) : (
                    <Txt size={11.5} color={palette.success} style={{ marginTop: 8 }}>
                      {t('check_status_collected')}
                      {check.paymentNumber ? ` • ${t('acc_reference')}: ${check.paymentNumber}` : ''}
                    </Txt>
                  )}
                </View>
              );
            })
          )}
          {checks.length > 5 ? (
            <Pressable onPress={() => setShowAllChecks((v) => !v)} style={styles.toggleRowBtn} accessibilityRole="button">
              <Txt size={12.5} weight="bold" color={palette.primary} align="center">
                {showAllChecks ? `${t('acc_last_5_checks')}` : `${t('acc_view_all_checks')} (${checks.length})`}
              </Txt>
            </Pressable>
          ) : null}
        </View>
      </Card>

      {/* Cash payment modal */}
      <ModalSheet
        visible={cashOpen}
        title={t('acc_payment_title')}
        onClose={() => {
          if (!cashSaving) setCashOpen(false);
        }}
        footer={
          <Button
            label={cashSaving ? t('mob_saving') : t('acc_save_payment')}
            onPress={submitCash}
            loading={cashSaving}
            disabled={cashConfirm}
            fullWidth
            size="lg"
          />
        }
      >
        <Banner tone="info" text={`${t('acc_amount_to_pay')}: ${money(pendingBalance)}`} />
        <TextField
          label={t('acc_payment_amount')}
          value={cashAmount}
          onChangeText={setCashAmount}
          placeholder={t('acc_payment_amount_placeholder')}
          keyboardType="decimal-pad"
          editable={!cashSaving}
        />
        <TextField
          label={t('acc_payment_notes')}
          value={cashNotes}
          onChangeText={setCashNotes}
          placeholder={t('acc_payment_notes_placeholder')}
          multiline
          editable={!cashSaving}
          maxLength={500}
        />
        {cashError ? (
          <Txt size={12.5} color={palette.danger} weight="semibold">
            {cashError}
          </Txt>
        ) : null}
      </ModalSheet>

      {/* Check modal */}
      <ModalSheet
        visible={checkOpen}
        title={t('acc_check_title')}
        onClose={() => {
          if (!checkSaving) setCheckOpen(false);
        }}
        footer={
          <Button
            label={checkSaving ? t('mob_saving') : t('acc_save_check')}
            onPress={submitCheck}
            loading={checkSaving}
            disabled={checkConfirm}
            fullWidth
            size="lg"
          />
        }
      >
        <Banner tone="info" text={`${t('acc_amount_to_pay')}: ${money(pendingBalance)}`} />
        <TextField
          label={t('acc_check_issuer')}
          value={checkIssuer}
          onChangeText={setCheckIssuer}
          placeholder={t('acc_check_issuer_placeholder')}
          editable={!checkSaving}
          maxLength={150}
        />
        <TextField
          label={t('acc_check_bank')}
          value={checkBank}
          onChangeText={setCheckBank}
          placeholder={t('acc_check_bank_placeholder')}
          editable={!checkSaving}
          maxLength={150}
        />
        <TextField
          label={t('acc_check_date')}
          value={checkDate}
          onChangeText={setCheckDate}
          placeholder="YYYY-MM-DD"
          hint={`${t('mob_today')}: ${today}`}
          editable={!checkSaving}
          keyboardType="numbers-and-punctuation"
        />
        <TextField
          label={t('acc_check_amount')}
          value={checkAmount}
          onChangeText={setCheckAmount}
          placeholder={t('acc_check_amount_placeholder')}
          keyboardType="decimal-pad"
          editable={!checkSaving}
        />
        <TextField
          label={t('mob_notes')}
          value={checkNotes}
          onChangeText={setCheckNotes}
          multiline
          editable={!checkSaving}
          maxLength={500}
        />
        {checkError ? (
          <Txt size={12.5} color={palette.danger} weight="semibold">
            {checkError}
          </Txt>
        ) : null}
      </ModalSheet>

      <ConfirmDialog
        visible={cashConfirm}
        title={t('payment_confirm_title')}
        message={t('payment_confirm_msg', {
          amount: money(parseAmountSafe(cashAmount)),
          name: customer.name,
        })}
        confirmLabel={t('mob_confirm')}
        onConfirm={saveCash}
        onCancel={() => setCashConfirm(false)}
        loading={cashSaving}
      />
      <ConfirmDialog
        visible={checkConfirm}
        title={t('check_confirm_title')}
        message={t('check_confirm_msg', {
          amount: money(parseAmountSafe(checkAmount)),
          name: customer.name,
          issuer: checkIssuer.trim(),
          date: formatDateDisplay(checkDate.trim()),
        })}
        confirmLabel={t('mob_confirm')}
        onConfirm={saveCheck}
        onCancel={() => setCheckConfirm(false)}
        loading={checkSaving}
      />
      <ConfirmDialog
        visible={collectTarget !== null}
        title={t('check_collect_title')}
        message={
          collectTarget
            ? t('check_collect_confirm', {
                amount: money(collectTarget.amountMinor),
                name: customer.name,
                number: collectTarget.checkNumber,
              })
            : ''
        }
        confirmLabel={t('check_collect_btn')}
        onConfirm={confirmCollect}
        onCancel={() => setCollectTarget(null)}
        loading={collecting}
      />
    </Screen>
  );
}

function parseAmountSafe(input: string): number {
  try {
    return parseAmountToMinor(input);
  } catch {
    return 0;
  }
}

function Metric({ label, value, color }: { label: string; value: string; color: string }) {
  return (
    <View style={styles.metric}>
      <Txt size={11} color={palette.muted}>
        {label}
      </Txt>
      <Txt size={15} weight="extraBold" color={color} numberOfLines={1} adjustsFontSizeToFit style={{ marginTop: 2 }}>
        {value}
      </Txt>
    </View>
  );
}

function TransactionRow({
  tx,
  isLast,
  money,
  typeLabel,
  description,
  dateLabel,
  referenceLabel,
  balanceLabel,
  onPress,
}: {
  tx: StatementTransaction;
  isLast: boolean;
  money: (minor: number) => string;
  typeLabel: string;
  description: string;
  dateLabel: string;
  referenceLabel: string;
  balanceLabel: string;
  onPress: () => void;
}) {
  const { isRTL, t } = useApp();
  const canOpen = tx.type === 'INVOICE' || tx.type === 'RETURN';
  const amountText = tx.debitMinor > 0 ? `+ ${money(tx.debitMinor)}` : `- ${money(tx.creditMinor)}`;
  const amountColor = tx.debitMinor > 0 ? palette.danger : palette.success;
  return (
    <Pressable
      onPress={canOpen ? onPress : undefined}
      disabled={!canOpen}
      style={({ pressed }) => [
        styles.txRow,
        !isLast && styles.txBorder,
        { flexDirection: isRTL ? 'row-reverse' : 'row' },
        pressed && canOpen && { opacity: 0.65 },
      ]}
    >
      <View style={styles.flex}>
        <View style={[styles.txTop, { flexDirection: isRTL ? 'row-reverse' : 'row' }]}>
          <Txt weight="bold" size={13} color={palette.text} numberOfLines={1} style={styles.flex}>
            {typeLabel} • {tx.referenceNumber}
          </Txt>
          <Txt weight="bold" size={13} color={amountColor}>
            {amountText}
          </Txt>
        </View>
        <Txt size={11.5} color={palette.muted} style={{ marginTop: 3 }}>
          {formatDateDisplay(tx.businessDate)}
          {tx.quantity !== null ? ` • ${tx.quantity} ${t('mob_pieces')}` : ''}
        </Txt>
        {description ? (
          <Txt size={11.5} color={palette.body} style={{ marginTop: 2 }} numberOfLines={2}>
            {description}
          </Txt>
        ) : null}
        <Txt size={11.5} color={palette.muted} style={{ marginTop: 3 }}>
          {balanceLabel}: <Txt size={11.5} weight="bold" color={palette.body}>{money(tx.balanceMinor)}</Txt>
        </Txt>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  identityRow: { alignItems: 'center', gap: 12 },
  avatarLg: {
    width: 54,
    height: 54,
    borderRadius: 18,
    backgroundColor: palette.navy900,
    alignItems: 'center',
    justifyContent: 'center',
  },
  statsRow: { gap: 8, marginTop: 10 },
  metric: {
    flex: 1,
    minWidth: 0,
    backgroundColor: '#f8fafc',
    borderRadius: 11,
    borderWidth: 1,
    borderColor: palette.border,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  actionRow: { alignItems: 'center', gap: 8 },
  cardHead: { alignItems: 'flex-start', gap: 8 },
  statementSummary: { marginTop: 8 },
  toggleRowBtn: { paddingVertical: 10 },
  checkCard: {
    borderWidth: 1,
    borderRadius: 13,
    padding: 12,
    marginBottom: 10,
    backgroundColor: '#fffdf7',
  },
  checkTop: { alignItems: 'flex-start', gap: 8 },
  txRow: { paddingVertical: 10, gap: 8 },
  txBorder: { borderBottomWidth: 1, borderBottomColor: '#f1f5f9' },
  txTop: { alignItems: 'center', gap: 8 },
});
