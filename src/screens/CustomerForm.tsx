import React, { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { useApp } from '../core/AppProvider';
import { useNav } from '../core/nav';
import { errorKey, errorParams } from '../domain/errors';
import { Button, ConfirmDialog, TextField, Txt } from '../ui/primitives';
import { palette } from '../ui/theme';

export function CustomerForm({ customerId, onSaved }: { customerId?: number; onSaved?: (id: number) => void }) {
  const { services, t, showMessage, showError } = useApp();
  const nav = useNav();

  const [loading, setLoading] = useState(Boolean(customerId));
  const [name, setName] = useState('');
  const [showroomName, setShowroomName] = useState('');
  const [mobile, setMobile] = useState('');
  const [address, setAddress] = useState('');
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmDeleteMessage, setConfirmDeleteMessage] = useState('');

  useEffect(() => {
    let mounted = true;
    if (!customerId) return undefined;
    (async () => {
      try {
        const customer = await services.customers.get(customerId);
        if (!mounted) return;
        setName(customer.name);
        setShowroomName(customer.showroomName);
        setMobile(customer.mobile);
        setAddress(customer.address);
      } catch (error) {
        if (mounted) showError(error);
      } finally {
        if (mounted) setLoading(false);
      }
    })();
    return () => {
      mounted = false;
    };
  }, [customerId, services, showError]);

  const validate = (): string | null => {
    if (!name.trim()) return t('err_customer_name_required');
    if (!showroomName.trim()) return t('err_customer_store_required');
    if (!mobile.trim()) return t('err_customer_mobile_required');
    if (mobile.trim().length > 11) return t('err_mobile_too_long');
    if (!address.trim()) return t('err_customer_address_required');
    if (name.trim().length > 120) return t('err_text_too_long', { max: 120 });
    if (showroomName.trim().length > 120) return t('err_text_too_long', { max: 120 });
    if (address.trim().length > 250) return t('err_text_too_long', { max: 250 });
    return null;
  };

  const handleSave = async () => {
    const validation = validate();
    setFieldError(validation);
    if (validation) return;
    setSaving(true);
    try {
      const input = {
        name: name.trim(),
        showroomName: showroomName.trim(),
        mobile: mobile.trim(),
        address: address.trim(),
      };
      const saved = customerId
        ? await services.customers.update(customerId, input)
        : await services.customers.create(input);
      showMessage(t('cust_saved'), 'success');
      if (onSaved) onSaved(saved.id);
      else nav.back();
    } catch (error) {
      setFieldError(t(errorKey(error), errorParams(error)));
    } finally {
      setSaving(false);
    }
  };

  const openDelete = async () => {
    if (!customerId) return;
    try {
      const referenced = await services.customers.isReferenced(customerId);
      setConfirmDeleteMessage(referenced ? t('cust_archive_confirm_text') : t('cust_delete_confirm_text'));
      setConfirmDelete(true);
    } catch (error) {
      showError(error);
    }
  };

  const handleDelete = async () => {
    if (!customerId) return;
    setDeleting(true);
    try {
      const result = await services.customers.deleteOrArchive(customerId);
      setConfirmDelete(false);
      showMessage(result === 'archived' ? t('cust_archived_ok') : t('cust_deleted'), 'success');
      nav.replace('/(app)/accounts');
    } catch (error) {
      setConfirmDelete(false);
      showError(error);
    } finally {
      setDeleting(false);
    }
  };

  if (loading) {
    return null;
  }

  return (
    <View style={styles.form}>
      <TextField
        label={t('acc_customer_name')}
        value={name}
        onChangeText={setName}
        placeholder={t('acc_customer_name_placeholder')}
        required
        editable={!saving}
        maxLength={120}
      />
      <TextField
        label={t('acc_store_label')}
        value={showroomName}
        onChangeText={setShowroomName}
        placeholder={t('acc_store_placeholder')}
        required
        editable={!saving}
        maxLength={120}
      />
      <TextField
        label={t('acc_mobile_label')}
        value={mobile}
        onChangeText={setMobile}
        placeholder={t('acc_mobile_placeholder')}
        required
        keyboardType="phone-pad"
        maxLength={11}
        editable={!saving}
      />
      <TextField
        label={t('acc_address_label')}
        value={address}
        onChangeText={setAddress}
        placeholder={t('acc_address_placeholder')}
        required
        multiline
        editable={!saving}
        maxLength={250}
      />
      {fieldError ? (
        <Txt size={12.5} color={palette.danger} weight="semibold">
          {fieldError}
        </Txt>
      ) : null}
      <Button
        label={saving ? t('mob_saving') : t('acc_save_customer')}
        onPress={handleSave}
        loading={saving}
        fullWidth
        size="lg"
      />
      {customerId ? (
        <Button
          label={t('acc_delete')}
          onPress={() => void openDelete()}
          variant="outline"
          fullWidth
          icon="🗑"
          style={{ borderColor: palette.danger }}
        />
      ) : null}
      <ConfirmDialog
        visible={confirmDelete}
        title={t('cust_delete_title')}
        message={confirmDeleteMessage}
        confirmLabel={t('acc_delete')}
        onConfirm={handleDelete}
        onCancel={() => setConfirmDelete(false)}
        loading={deleting}
        danger
      />
    </View>
  );
}

const styles = StyleSheet.create({
  form: { gap: 14 },
});
