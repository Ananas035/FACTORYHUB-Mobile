import React, { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { useApp } from '../../../src/core/AppProvider';
import { useNav } from '../../../src/core/nav';
import { errorKey, errorParams } from '../../../src/domain/errors';
import type { SequenceConfig, SequenceName } from '../../../src/domain/types';
import { formatSequenceCode } from '../../../src/services/settings';
import { useAsyncData } from '../../../src/ui/hooks';
import {
  Banner,
  Button,
  Card,
  ErrorState,
  LoadingState,
  Screen,
  TextField,
  Txt,
} from '../../../src/ui/primitives';
import { palette } from '../../../src/ui/theme';

const NAME_KEYS: Record<SequenceName, string> = {
  customer: 'seq_customer',
  invoice: 'seq_invoice',
  return: 'seq_return',
  payment: 'seq_payment',
  check: 'seq_check',
};

export default function NumberingSettingsScreen() {
  const { services, t, isRTL, showMessage } = useApp();
  const nav = useNav();

  const { data, loading, error, reload } = useAsyncData<SequenceConfig[]>(() => services.sequences.list(), [services]);

  if (loading && !data) {
    return (
      <Screen title={t('settings_numbering_title')} showBack onBack={() => nav.back()} scroll={false}>
        <LoadingState />
      </Screen>
    );
  }

  if (error && !data) {
    return (
      <Screen title={t('settings_numbering_title')} showBack onBack={() => nav.back()} scroll={false}>
        <ErrorState message={t(errorKey(error), errorParams(error))} onRetry={() => void reload()} />
      </Screen>
    );
  }

  const sequences = data ?? [];

  return (
    <Screen
      title={t('settings_numbering_title')}
      subtitle={t('settings_numbering_sub')}
      showBack
      onBack={() => nav.back()}
      onRefresh={() => void reload({ silent: true })}
      refreshing={loading}
    >
      <Banner tone="info" text={t('num_desc')} />
      {sequences.map((sequence) => (
        <SequenceCard
          key={sequence.name}
          sequence={sequence}
          isLast={false}
          onSaved={async () => {
            showMessage(t('num_saved'), 'success');
            await reload({ silent: true });
          }}
          onError={(err) => showMessage(t(errorKey(err), errorParams(err)), 'error')}
        />
      ))}
    </Screen>
  );
}

function SequenceCard({
  sequence,
  onSaved,
  onError,
}: {
  sequence: SequenceConfig;
  isLast?: boolean;
  onSaved: () => Promise<void> | void;
  onError: (err: unknown) => void;
}) {
  const { services, t, isRTL } = useApp();
  const [prefix, setPrefix] = useState(sequence.prefix);
  const [nextValue, setNextValue] = useState(String(sequence.nextValue));
  const [padding, setPadding] = useState(String(sequence.padding));
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setPrefix(sequence.prefix);
    setNextValue(String(sequence.nextValue));
    setPadding(String(sequence.padding));
  }, [sequence.prefix, sequence.nextValue, sequence.padding]);

  const nextNumber = /^\d+$/.test(nextValue.trim()) ? Number(nextValue.trim()) : 0;
  const paddingNumber = /^\d+$/.test(padding.trim()) ? Number(padding.trim()) : 0;
  const preview = formatSequenceCode(prefix, Math.max(1, nextNumber), Math.min(12, paddingNumber));

  const handleSave = async () => {
    setError(null);
    if (prefix.length > 12 || /[\r\n\u0000-\u001f]/.test(prefix)) {
      setError(t('err_sequence_prefix_invalid'));
      return;
    }
    if (!/^\d+$/.test(nextValue.trim())) {
      setError(t('err_sequence_next_invalid'));
      return;
    }
    const next = Number(nextValue.trim());
    if (!Number.isSafeInteger(next) || next < 1 || next > 9_999_999_999) {
      setError(t('err_sequence_next_invalid'));
      return;
    }
    if (!/^\d+$/.test(padding.trim())) {
      setError(t('err_sequence_padding_invalid'));
      return;
    }
    const pad = Number(padding.trim());
    if (!Number.isInteger(pad) || pad < 0 || pad > 12) {
      setError(t('err_sequence_padding_invalid'));
      return;
    }
    setSaving(true);
    try {
      await services.sequences.update(sequence.name, { prefix, nextValue: next, padding: pad });
      await onSaved();
    } catch (err) {
      setError(t(errorKey(err), errorParams(err)));
      onError(err);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card>
      <View style={[styles.headRow, { flexDirection: isRTL ? 'row-reverse' : 'row' }]}>
        <Txt weight="bold" size={15} style={styles.flex}>
          {t(NAME_KEYS[sequence.name])}
        </Txt>
        <View style={styles.previewBox}>
          <Txt size={12} weight="bold" color={palette.primary}>
            {preview}
          </Txt>
        </View>
      </View>
      <View style={[styles.row, { flexDirection: isRTL ? 'row-reverse' : 'row' }]}>
        <TextField
          label={t('seq_prefix')}
          value={prefix}
          onChangeText={setPrefix}
          editable={!saving}
          maxLength={12}
          autoCapitalize="characters"
          containerStyle={styles.flex}
        />
        <TextField
          label={t('seq_next')}
          value={nextValue}
          onChangeText={(v) => setNextValue(v.replace(/[^0-9]/g, '').slice(0, 10))}
          keyboardType="number-pad"
          editable={!saving}
          containerStyle={styles.flex}
        />
        <TextField
          label={t('seq_padding')}
          value={padding}
          onChangeText={(v) => setPadding(v.replace(/[^0-9]/g, '').slice(0, 2))}
          keyboardType="number-pad"
          editable={!saving}
          containerStyle={styles.flex}
        />
      </View>
      <Txt size={12} color={palette.body} style={{ marginTop: 8 }}>
        {t('num_preview', { code: preview })}
      </Txt>
      {error ? (
        <Txt size={12.5} color={palette.danger} weight="semibold" style={{ marginTop: 8 }}>
          {error}
        </Txt>
      ) : null}
      <Button
        label={saving ? t('mob_saving') : t('num_save')}
        onPress={handleSave}
        loading={saving}
        fullWidth
        style={{ marginTop: 10 }}
      />
    </Card>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  headRow: { alignItems: 'center', gap: 10 },
  previewBox: {
    backgroundColor: palette.primarySoft,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  row: { gap: 8, marginTop: 10, alignItems: 'flex-start' },
});
