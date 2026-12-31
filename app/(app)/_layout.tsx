import { Slot, usePathname, useRouter, type Href } from 'expo-router';
import { useEffect } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { routeForAuthState, TAB_ROUTES } from '../../src/core/authRoutes';
import { useApp } from '../../src/core/AppProvider';
import { Icon } from '../../src/ui/icons';
import { Txt } from '../../src/ui/primitives';
import { palette, fontFamilyFor } from '../../src/ui/theme';

const TAB_PATHS = new Set<string>([
  '/(app)/dashboard',
  '/dashboard',
  '/(app)/accounts',
  '/accounts',
  '/(app)/invoices',
  '/invoices',
  '/(app)/products',
  '/products',
  '/(app)/inventory',
  '/inventory',
  '/(app)/more',
  '/more',
]);

export default function AppLayout() {
  const { auth, isRTL, language, t } = useApp();
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    if (!auth) return;
    if (auth.state !== 'unlocked') {
      router.replace(routeForAuthState(auth.state));
    }
  }, [auth, router]);

  if (!auth || auth.state !== 'unlocked') {
    return <View style={styles.guard} />;
  }

  const showTabs = TAB_PATHS.has(pathname);
  const isActive = (href: Href) => {
    const target = String(href);
    const short = target.replace('/(app)', '');
    return pathname === target || pathname === short;
  };

  return (
    <View style={styles.root}>
      <View style={styles.content}>
        <Slot />
      </View>
      {showTabs ? (
        <SafeAreaView edges={['bottom']} style={styles.tabSafe}>
          <View style={[styles.tabBar, { flexDirection: isRTL ? 'row-reverse' : 'row' }]}>
            {TAB_ROUTES.map((tab) => {
              const active = isActive(tab.href);
              const label =
                tab.key === 'products'
                  ? isRTL
                    ? 'الموديلات'
                    : 'Products'
                  : t(tab.labelKey);
              return (
                <Pressable
                  key={tab.key}
                  onPress={() => {
                    if (!active) router.replace(tab.href);
                  }}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: active }}
                  style={({ pressed }) => [styles.tab, pressed && styles.tabPressed]}
                >
                  <View style={[styles.tabIconBox, active && styles.tabIconBoxActive]}>
                    <Icon
                      name={tab.icon}
                      size={21}
                      color={active ? palette.primary : palette.muted}
                      strokeWidth={active ? 2.1 : 1.8}
                    />
                  </View>
                  <Txt
                    size={10.5}
                    weight={active ? 'bold' : 'regular'}
                    color={active ? palette.primary : palette.muted}
                    align="center"
                    numberOfLines={1}
                    style={[styles.tabLabel, { fontFamily: fontFamilyFor(language, active ? 'bold' : 'regular') }]}
                  >
                    {label}
                  </Txt>
                </Pressable>
              );
            })}
          </View>
        </SafeAreaView>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: palette.background },
  content: { flex: 1 },
  guard: { flex: 1, backgroundColor: palette.background },
  tabSafe: {
    backgroundColor: palette.card,
    borderTopWidth: 1,
    borderTopColor: palette.border,
  },
  tabBar: {
    alignItems: 'stretch',
    paddingTop: 6,
    paddingBottom: 4,
    paddingHorizontal: 2,
  },
  tab: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 4,
    gap: 2,
    minWidth: 0,
  },
  tabPressed: { opacity: 0.6 },
  tabIconBox: {
    width: 38,
    height: 28,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabIconBoxActive: { backgroundColor: palette.primarySoft },
  tabLabel: { marginTop: 1 },
});
