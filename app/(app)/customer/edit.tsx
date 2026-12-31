import { useLocalSearchParams } from 'expo-router';
import React from 'react';

import { useApp } from '../../../src/core/AppProvider';
import { useNav } from '../../../src/core/nav';
import { CustomerForm } from '../../../src/screens/CustomerForm';
import { Card, EmptyState, Screen } from '../../../src/ui/primitives';

export default function EditCustomerScreen() {
  const params = useLocalSearchParams<{ id?: string }>();
  const rawId = Array.isArray(params.id) ? params.id[0] : params.id;
  const id = Number(rawId);
  const { t } = useApp();
  const nav = useNav();

  if (!rawId || !Number.isInteger(id) || id <= 0) {
    return (
      <Screen title={t('cust_edit_title')} showBack onBack={() => nav.back()}>
        <EmptyState glyph="👤" title={t('cust_not_found')} />
      </Screen>
    );
  }

  return (
    <Screen title={t('cust_edit_title')} showBack onBack={() => nav.back()}>
      <Card>
        <CustomerForm customerId={id} />
      </Card>
    </Screen>
  );
}
