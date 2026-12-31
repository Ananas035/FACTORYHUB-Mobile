import type { Href } from 'expo-router';

import type { AuthState } from '../domain/types';

export function routeForAuthState(state: AuthState): Href {
  switch (state) {
    case 'setup':
      return '/setup' as Href;
    case 'login':
      return '/login' as Href;
    case 'locked':
      return '/lock' as Href;
    case 'unlocked':
    default:
      return '/(app)/dashboard' as Href;
  }
}

export type TabIconKey = 'home' | 'accounts' | 'invoices' | 'products' | 'warehouse' | 'more';

export const TAB_ROUTES: {
  key: 'dashboard' | 'accounts' | 'invoices' | 'products' | 'inventory' | 'more';
  href: Href;
  labelKey: string;
  icon: TabIconKey;
}[] = [
  { key: 'dashboard', href: '/(app)/dashboard' as Href, labelKey: 'nav_dashboard', icon: 'home' },
  { key: 'accounts', href: '/(app)/accounts' as Href, labelKey: 'nav_accounts', icon: 'accounts' },
  { key: 'invoices', href: '/(app)/invoices' as Href, labelKey: 'nav_invoices', icon: 'invoices' },
  { key: 'products', href: '/(app)/products' as Href, labelKey: 'nav_products', icon: 'products' },
  { key: 'inventory', href: '/(app)/inventory' as Href, labelKey: 'nav_inventory', icon: 'warehouse' },
  { key: 'more', href: '/(app)/more' as Href, labelKey: 'mob_more_tab', icon: 'more' },
];
