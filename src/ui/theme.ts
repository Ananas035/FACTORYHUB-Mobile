import { MD3LightTheme, type MD3Theme } from 'react-native-paper';

/**
 * Visual tokens ported from the original FACTORYHUB Angular frontend.
 * These stay stable across the migration so the mobile app keeps the same identity.
 */
export const palette = {
  navy950: '#0a0f1e',
  navy900: '#0d1526',
  navy800: '#16213a',
  primary: '#2563eb',
  primaryHover: '#1d4ed8',
  primarySoft: '#eff6ff',
  primaryBorder: '#bfdbfe',
  background: '#f8fafc',
  card: '#ffffff',
  border: '#e2e8f0',
  text: '#0f172a',
  body: '#334155',
  muted: '#64748b',
  faint: '#94a3b8',
  successBg: '#ecfdf5',
  success: '#047857',
  warningBg: '#fffbeb',
  warning: '#b45309',
  purpleBg: '#f5f3ff',
  purple: '#6d28d9',
  dangerBg: '#fef2f2',
  danger: '#b91c1c',
} as const;

export const fonts = {
  regular: 'PlusJakartaSans_400Regular',
  semibold: 'PlusJakartaSans_600SemiBold',
  bold: 'PlusJakartaSans_700Bold',
  extraBold: 'PlusJakartaSans_800ExtraBold',
  arabicRegular: 'NotoSansArabic_400Regular',
  arabicBold: 'NotoSansArabic_700Bold',
} as const;

export type FontWeightName = 'regular' | 'semibold' | 'bold' | 'extraBold';

export function fontFamilyFor(language: 'ar' | 'en', weight: FontWeightName): string {
  if (language === 'ar') {
    return weight === 'regular' ? fonts.arabicRegular : fonts.arabicBold;
  }
  if (weight === 'semibold') return fonts.semibold;
  if (weight === 'bold') return fonts.bold;
  if (weight === 'extraBold') return fonts.extraBold;
  return fonts.regular;
}

export const paperTheme: MD3Theme = {
  ...MD3LightTheme,
  roundness: 14,
  colors: {
    ...MD3LightTheme.colors,
    primary: palette.primary,
    onPrimary: '#ffffff',
    primaryContainer: palette.primarySoft,
    onPrimaryContainer: palette.primaryHover,
    secondary: palette.navy900,
    onSecondary: '#ffffff',
    secondaryContainer: '#e0e7ff',
    onSecondaryContainer: palette.navy900,
    background: palette.background,
    onBackground: palette.text,
    surface: palette.card,
    onSurface: palette.text,
    surfaceVariant: '#f1f5f9',
    onSurfaceVariant: palette.body,
    outline: palette.border,
    outlineVariant: '#f1f5f9',
    error: palette.danger,
    errorContainer: palette.dangerBg,
    onError: '#ffffff',
    onErrorContainer: palette.danger,
    elevation: {
      ...MD3LightTheme.colors.elevation,
      level0: 'transparent',
      level1: palette.card,
      level2: palette.card,
      level3: palette.card,
      level4: palette.card,
      level5: palette.card,
    },
  },
};
