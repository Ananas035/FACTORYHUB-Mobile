import { useRouter } from 'expo-router';
import React, { createContext, useCallback, useContext, useRef, useState, type ReactNode } from 'react';
import {
  ActivityIndicator,
  findNodeHandle,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
  type StyleProp,
  type TextInputProps,
  type TextProps,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useApp } from '../core/AppProvider';
import { BrandWordmark, LogoMark } from './BrandMark';
import { Icon } from './icons';
import { palette, fontFamilyFor, type FontWeightName } from './theme';

// ---------------------------------------------------------------------------
// Keyboard handling (shared across every scrolling form container)
// ---------------------------------------------------------------------------

type ScrollViewInstance = React.ComponentRef<typeof ScrollView>;
type TextInputInstance = React.ComponentRef<typeof TextInput>;

type KeyboardScrollView = ScrollViewInstance & {
  scrollResponderScrollNativeHandleToKeyboard?: (
    nodeHandle: number,
    additionalOffset?: number,
    preventNegativeScrollOffset?: boolean
  ) => void;
};

const KeyboardScrollContext = createContext<{ current: ScrollViewInstance | null } | null>(null);

/**
 * Scrolls the focused input above the soft keyboard inside the nearest
 * keyboard-aware container (Screen, AuthScaffold or ModalSheet). This is the
 * shared root-cause fix so every form benefits without per-screen wiring.
 */
function useScrollInputIntoView() {
  const scrollRef = useContext(KeyboardScrollContext);
  return useCallback(
    (input: TextInputInstance | null) => {
      if (!input || !scrollRef?.current) return;
      const scroll = scrollRef.current as KeyboardScrollView;
      if (typeof scroll.scrollResponderScrollNativeHandleToKeyboard !== 'function') return;
      const target = input;
      const timer = setTimeout(() => {
        try {
          const node = findNodeHandle(target);
          if (!node) return;
          (scrollRef.current as KeyboardScrollView | null)?.scrollResponderScrollNativeHandleToKeyboard?.(
            node,
            104,
            true
          );
        } catch {
          // Scrolling is a best-effort enhancement; never break focus handling.
        }
      }, 120);
      return () => clearTimeout(timer);
    },
    [scrollRef]
  );
}

// ---------------------------------------------------------------------------
// Text
// ---------------------------------------------------------------------------

export interface TxtProps extends TextProps {
  weight?: FontWeightName;
  size?: number;
  color?: string;
  align?: 'start' | 'center' | 'end';
  style?: StyleProp<TextStyle>;
}

export function Txt({ weight = 'regular', size = 14, color = palette.text, align, style, children, ...rest }: TxtProps) {
  const { isRTL, language } = useApp();
  const computedAlign = align === 'center' ? 'center' : align === 'end' ? (isRTL ? 'left' : 'right') : isRTL ? 'right' : 'left';
  return (
    <Text
      {...rest}
      style={[
        {
          fontFamily: fontFamilyFor(language, weight),
          fontSize: size,
          color,
          textAlign: computedAlign,
          writingDirection: isRTL ? 'rtl' : 'ltr',
        },
        style,
      ]}
    >
      {children}
    </Text>
  );
}

// ---------------------------------------------------------------------------
// Layout: Screen / Card / Section
// ---------------------------------------------------------------------------

export interface ScreenProps {
  title?: string;
  subtitle?: string;
  showBack?: boolean;
  onBack?: () => void;
  right?: ReactNode;
  children: ReactNode;
  scroll?: boolean;
  onRefresh?: () => void;
  refreshing?: boolean;
  contentStyle?: StyleProp<ViewStyle>;
  noPadding?: boolean;
}

export function Screen({
  title,
  subtitle,
  showBack = false,
  onBack,
  right,
  children,
  scroll = true,
  onRefresh,
  refreshing = false,
  contentStyle,
  noPadding = false,
}: ScreenProps) {
  const router = useRouter();
  const { isRTL } = useApp();
  const scrollRef = useRef<ScrollViewInstance | null>(null);
  const handleBack = () => {
    if (onBack) onBack();
    else if (router.canGoBack()) router.back();
    else router.replace('/(app)/dashboard' as never);
  };
  return (
    <View style={styles.screen}>
      {title ? (
        <SafeAreaView edges={['top']} style={styles.headerSafe}>
          <View style={[styles.headerRow, { flexDirection: isRTL ? 'row-reverse' : 'row' }]}>
            {showBack ? (
              <Pressable
                onPress={handleBack}
                accessibilityRole="button"
                accessibilityLabel={isRTL ? 'رجوع' : 'Back'}
                hitSlop={8}
                style={({ pressed }) => [styles.backBtn, pressed && styles.pressed]}
              >
                <Text style={styles.backGlyph}>{isRTL ? '→' : '←'}</Text>
              </Pressable>
            ) : null}
            <View style={styles.headerTextBox}>
              <Txt weight="extraBold" size={20} color="#ffffff" numberOfLines={1}>
                {title}
              </Txt>
              {subtitle ? (
                <Txt size={12} color="#94a3b8" numberOfLines={1} style={styles.headerSubtitle}>
                  {subtitle}
                </Txt>
              ) : null}
            </View>
            {right ? <View style={styles.headerRight}>{right}</View> : null}
          </View>
        </SafeAreaView>
      ) : null}
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        {scroll ? (
          <KeyboardScrollContext.Provider value={scrollRef}>
            <ScrollView
              ref={scrollRef}
              style={styles.flex}
              contentContainerStyle={[!noPadding && styles.scrollContent, contentStyle]}
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
              showsVerticalScrollIndicator={false}
              refreshControl={
                onRefresh ? (
                  <RefreshControl
                    refreshing={refreshing}
                    onRefresh={onRefresh}
                    colors={[palette.primary]}
                    tintColor={palette.primary}
                  />
                ) : undefined
              }
            >
              {children}
            </ScrollView>
          </KeyboardScrollContext.Provider>
        ) : (
          <View style={[styles.flex, !noPadding && styles.scrollContent, contentStyle]}>{children}</View>
        )}
      </KeyboardAvoidingView>
    </View>
  );
}

export function Card({
  children,
  style,
  onPress,
  padded = true,
}: {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  onPress?: () => void;
  padded?: boolean;
}) {
  if (onPress) {
    return (
      <Pressable
        onPress={onPress}
        style={({ pressed }) => [styles.card, padded && styles.cardPadded, style, pressed && styles.cardPressed]}
      >
        {children}
      </Pressable>
    );
  }
  return <View style={[styles.card, padded && styles.cardPadded, style]}>{children}</View>;
}

export function SectionHeader({
  title,
  actionLabel,
  onAction,
  style,
}: {
  title: string;
  actionLabel?: string;
  onAction?: () => void;
  style?: StyleProp<ViewStyle>;
}) {
  const { isRTL } = useApp();
  return (
    <View style={[styles.sectionHeader, { flexDirection: isRTL ? 'row-reverse' : 'row' }, style]}>
      <Txt weight="bold" size={15.5} style={styles.flex}>
        {title}
      </Txt>
      {actionLabel && onAction ? (
        <Pressable onPress={onAction} hitSlop={8}>
          <Txt weight="bold" size={13} color={palette.primary}>
            {actionLabel}
          </Txt>
        </Pressable>
      ) : null}
    </View>
  );
}

export function Divider({ style }: { style?: StyleProp<ViewStyle> }) {
  return <View style={[styles.divider, style]} />;
}

// ---------------------------------------------------------------------------
// Buttons
// ---------------------------------------------------------------------------

export interface ButtonProps {
  label: string;
  onPress: () => void;
  variant?: 'primary' | 'secondary' | 'outline' | 'ghost' | 'danger' | 'success';
  size?: 'sm' | 'md' | 'lg';
  loading?: boolean;
  disabled?: boolean;
  fullWidth?: boolean;
  icon?: string;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
}

export function Button({
  label,
  onPress,
  variant = 'primary',
  size = 'md',
  loading = false,
  disabled = false,
  fullWidth = false,
  icon,
  style,
  accessibilityLabel,
}: ButtonProps) {
  const { isRTL } = useApp();
  const isDisabled = disabled || loading;
  const height = size === 'sm' ? 38 : size === 'lg' ? 54 : 48;
  const textColor =
    variant === 'primary' || variant === 'danger' || variant === 'success' || variant === 'secondary'
      ? '#ffffff'
      : variant === 'outline'
        ? palette.primary
        : palette.primary;
  const spinnerColor = textColor;
  return (
    <Pressable
      onPress={onPress}
      disabled={isDisabled}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled: isDisabled, busy: loading }}
      style={({ pressed }) => [
        styles.btn,
        styles[`btn_${variant}` as keyof typeof styles] as ViewStyle,
        { height, flexDirection: isRTL ? 'row-reverse' : 'row' },
        size === 'sm' && styles.btnSm,
        fullWidth && styles.fullWidth,
        isDisabled && styles.btnDisabled,
        pressed && !isDisabled && styles.pressed,
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator size="small" color={spinnerColor} />
      ) : icon ? (
        <Text style={[styles.btnIcon, { color: textColor }]}>{icon}</Text>
      ) : null}
      <Txt
        weight="bold"
        size={size === 'sm' ? 12.5 : size === 'lg' ? 16 : 14.5}
        color={textColor}
        align="center"
        style={styles.btnLabel}
      >
        {label}
      </Txt>
    </Pressable>
  );
}

/** Fingerprint action button shared by login, lock and security screens. */
export function BiometricButton({
  label,
  onPress,
  loading = false,
  disabled = false,
  variant = 'outline',
  style,
}: {
  label: string;
  onPress: () => void;
  loading?: boolean;
  disabled?: boolean;
  variant?: 'outline' | 'primary';
  style?: StyleProp<ViewStyle>;
}) {
  const { isRTL } = useApp();
  const isPrimary = variant === 'primary';
  const fg = isPrimary ? '#ffffff' : palette.primary;
  const isDisabled = disabled || loading;
  return (
    <Pressable
      onPress={onPress}
      disabled={isDisabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: isDisabled, busy: loading }}
      style={({ pressed }) => [
        styles.bioBtn,
        {
          backgroundColor: isPrimary ? palette.primary : palette.primarySoft,
          borderColor: isPrimary ? palette.primary : palette.primaryBorder,
          flexDirection: isRTL ? 'row-reverse' : 'row',
        },
        isDisabled && styles.btnDisabled,
        pressed && !isDisabled && styles.pressed,
        style,
      ]}
    >
      {loading ? <ActivityIndicator size="small" color={fg} /> : <Icon name="fingerprint" size={23} color={fg} strokeWidth={1.9} />}
      <Txt weight="bold" size={14.5} color={fg}>
        {label}
      </Txt>
    </Pressable>
  );
}

export function IconButton({
  glyph,
  onPress,
  accessibilityLabel,
  tone = 'default',
  size = 38,
  disabled,
}: {
  glyph: string;
  onPress: () => void;
  accessibilityLabel: string;
  tone?: 'default' | 'danger' | 'primary' | 'header';
  size?: number;
  disabled?: boolean;
}) {
  const bg =
    tone === 'danger'
      ? palette.dangerBg
      : tone === 'primary'
        ? palette.primarySoft
        : tone === 'header'
          ? 'rgba(255,255,255,0.12)'
          : '#f1f5f9';
  const fg =
    tone === 'danger'
      ? palette.danger
      : tone === 'primary'
        ? palette.primary
        : tone === 'header'
          ? '#ffffff'
          : palette.body;
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      hitSlop={6}
      style={({ pressed }) => [
        styles.iconBtn,
        { width: size, height: size, borderRadius: size / 2, backgroundColor: bg },
        disabled && styles.btnDisabled,
        pressed && styles.pressed,
      ]}
    >
      <Text style={{ color: fg, fontSize: size * 0.44, fontWeight: '700', lineHeight: size * 0.6 }}>{glyph}</Text>
    </Pressable>
  );
}

// ---------------------------------------------------------------------------
// Forms
// ---------------------------------------------------------------------------

export interface TextFieldProps extends TextInputProps {
  label?: string;
  error?: string | null;
  hint?: string;
  required?: boolean;
  isPassword?: boolean;
  rightSlot?: ReactNode;
  containerStyle?: StyleProp<ViewStyle>;
}

export function TextField({
  label,
  error,
  hint,
  required,
  isPassword,
  rightSlot,
  containerStyle,
  style,
  multiline,
  onFocus,
  onBlur,
  secureTextEntry,
  ...rest
}: TextFieldProps) {
  const { isRTL, language, t } = useApp();
  const [focused, setFocused] = useState(false);
  const [showSecret, setShowSecret] = useState(false);
  const inputRef = useRef<TextInputInstance | null>(null);
  const scrollIntoView = useScrollInputIntoView();
  const secure = isPassword ? !showSecret : Boolean(secureTextEntry);
  const align = isRTL ? 'right' : 'left';
  return (
    <View style={[styles.fieldWrap, containerStyle]}>
      {label ? (
        <Txt weight="semibold" size={13} color={palette.body} style={styles.fieldLabel}>
          {label}
          {required ? <Txt weight="bold" size={13} color={palette.danger}> *</Txt> : null}
        </Txt>
      ) : null}
      <View
        style={[
          styles.inputBox,
          multiline && styles.inputBoxMultiline,
          focused && styles.inputBoxFocused,
          Boolean(error) && styles.inputBoxError,
        ]}
      >
        <TextInput
          {...rest}
          ref={inputRef}
          multiline={multiline}
          secureTextEntry={secure}
          placeholderTextColor={palette.faint}
          onFocus={(event) => {
            setFocused(true);
            onFocus?.(event);
            scrollIntoView(inputRef.current);
          }}
          onBlur={(event) => {
            setFocused(false);
            onBlur?.(event);
          }}
          style={[
            styles.input,
            multiline && styles.inputMultiline,
            {
              fontFamily: fontFamilyFor(language, 'regular'),
              textAlign: align,
              writingDirection: isRTL ? 'rtl' : 'ltr',
            },
            style,
          ]}
        />
        {isPassword ? (
          <Pressable
            onPress={() => setShowSecret((value) => !value)}
            accessibilityRole="button"
            accessibilityLabel={showSecret ? t('mob_hide_password') : t('mob_show_password')}
            hitSlop={8}
            style={styles.inputAccessoryBtn}
          >
            <Txt weight="bold" size={12} color={palette.primary}>
              {showSecret ? t('mob_hide_password') : t('mob_show_password')}
            </Txt>
          </Pressable>
        ) : rightSlot ? (
          <View style={styles.inputAccessoryBtn}>{rightSlot}</View>
        ) : null}
      </View>
      {error ? (
        <Txt size={12} color={palette.danger} style={styles.fieldMessage}>
          {error}
        </Txt>
      ) : hint ? (
        <Txt size={11.5} color={palette.muted} style={styles.fieldMessage}>
          {hint}
        </Txt>
      ) : null}
    </View>
  );
}

export function SearchBar({
  value,
  onChangeText,
  placeholder,
  style,
}: {
  value: string;
  onChangeText: (text: string) => void;
  placeholder: string;
  style?: StyleProp<ViewStyle>;
}) {
  const { isRTL, t, language } = useApp();
  const inputRef = useRef<TextInputInstance | null>(null);
  const scrollIntoView = useScrollInputIntoView();
  return (
    <View style={[styles.searchWrap, style]}>
      <Text style={styles.searchGlyph}>⌕</Text>
      <TextInput
        ref={inputRef}
        value={value}
        onChangeText={onChangeText}
        onFocus={() => scrollIntoView(inputRef.current)}
        placeholder={placeholder}
        placeholderTextColor={palette.faint}
        style={[
          styles.searchInput,
          {
            textAlign: isRTL ? 'right' : 'left',
            writingDirection: isRTL ? 'rtl' : 'ltr',
            fontFamily: fontFamilyFor(language, 'regular'),
          },
        ]}
        accessibilityLabel={placeholder}
        returnKeyType="search"
      />
      {value.length > 0 ? (
        <Pressable onPress={() => onChangeText('')} hitSlop={10} accessibilityLabel={t('mob_cancel')}>
          <Text style={styles.searchClear}>✕</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

export function SegmentedChips<T extends string>({
  options,
  value,
  onChange,
  style,
}: {
  options: { key: T; label: string; count?: number }[];
  value: T;
  onChange: (key: T) => void;
  style?: StyleProp<ViewStyle>;
}) {
  const { isRTL } = useApp();
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={[styles.chipsRow, { flexDirection: isRTL ? 'row-reverse' : 'row' }, style]}
    >
      {options.map((option) => {
        const active = option.key === value;
        return (
          <Pressable
            key={option.key}
            onPress={() => onChange(option.key)}
            style={({ pressed }) => [styles.chip, active && styles.chipActive, pressed && styles.pressed]}
          >
            <Txt weight="semibold" size={12.5} color={active ? '#ffffff' : palette.body}>
              {option.label}
              {typeof option.count === 'number' ? ` (${option.count})` : ''}
            </Txt>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

export function ToggleRow({
  label,
  description,
  value,
  onValueChange,
  disabled,
}: {
  label: string;
  description?: string;
  value: boolean;
  onValueChange: (value: boolean) => void;
  disabled?: boolean;
}) {
  const { isRTL } = useApp();
  return (
    <Pressable
      onPress={() => {
        if (!disabled) onValueChange(!value);
      }}
      disabled={disabled}
      accessibilityRole="switch"
      accessibilityLabel={label}
      accessibilityState={{ checked: value, disabled: Boolean(disabled) }}
      style={[styles.toggleRow, { flexDirection: isRTL ? 'row-reverse' : 'row' }, disabled && styles.btnDisabled]}
    >
      <View style={styles.flex}>
        <Txt weight="semibold" size={14}>
          {label}
        </Txt>
        {description ? (
          <Txt size={12} color={palette.muted} style={{ marginTop: 2 }}>
            {description}
          </Txt>
        ) : null}
      </View>
      <Switch
        value={value}
        onValueChange={onValueChange}
        disabled={disabled}
        pointerEvents="none"
        trackColor={{ false: '#cbd5e1', true: '#93c5fd' }}
        thumbColor={value ? palette.primary : '#ffffff'}
      />
    </Pressable>
  );
}

// ---------------------------------------------------------------------------
// Badges / banners / states
// ---------------------------------------------------------------------------

type BadgeTone = 'neutral' | 'success' | 'warning' | 'danger' | 'info' | 'purple';

export function Badge({ label, tone = 'neutral' }: { label: string; tone?: BadgeTone }) {
  const bg =
    tone === 'success'
      ? palette.successBg
      : tone === 'warning'
        ? palette.warningBg
        : tone === 'danger'
          ? palette.dangerBg
          : tone === 'info'
            ? palette.primarySoft
            : tone === 'purple'
              ? palette.purpleBg
              : '#f1f5f9';
  const fg =
    tone === 'success'
      ? palette.success
      : tone === 'warning'
        ? palette.warning
        : tone === 'danger'
          ? palette.danger
          : tone === 'info'
            ? palette.primaryHover
            : tone === 'purple'
              ? palette.purple
              : palette.body;
  return (
    <View style={[styles.badge, { backgroundColor: bg }]}>
      <Txt weight="bold" size={10.5} color={fg} align="center">
        {label}
      </Txt>
    </View>
  );
}

export function Banner({
  tone = 'info',
  text,
  actionLabel,
  onAction,
  style,
}: {
  tone?: 'info' | 'warning' | 'danger' | 'success';
  text: string;
  actionLabel?: string;
  onAction?: () => void;
  style?: StyleProp<ViewStyle>;
}) {
  const { isRTL } = useApp();
  const bg =
    tone === 'warning'
      ? palette.warningBg
      : tone === 'danger'
        ? palette.dangerBg
        : tone === 'success'
          ? palette.successBg
          : palette.primarySoft;
  const fg =
    tone === 'warning'
      ? palette.warning
      : tone === 'danger'
        ? palette.danger
        : tone === 'success'
          ? palette.success
          : palette.primaryHover;
  const glyph = tone === 'warning' ? '⚠' : tone === 'danger' ? '⛔' : tone === 'success' ? '✓' : 'ℹ';
  return (
    <View style={[styles.banner, { backgroundColor: bg, borderColor: fg + '44' }, style]}>
      <View style={[styles.bannerInner, { flexDirection: isRTL ? 'row-reverse' : 'row' }]}>
        <Text style={[styles.bannerGlyph, { color: fg }]}>{glyph}</Text>
        <Txt size={12.5} color={fg} style={styles.flex}>
          {text}
        </Txt>
      </View>
      {actionLabel && onAction ? (
        <Pressable onPress={onAction} style={[styles.bannerAction, { backgroundColor: fg }]} accessibilityRole="button">
          <Txt weight="bold" size={12} color="#ffffff" align="center">
            {actionLabel}
          </Txt>
        </Pressable>
      ) : null}
    </View>
  );
}

export function LoadingState({ text, compact = false }: { text?: string; compact?: boolean }) {
  const { t } = useApp();
  return (
    <View style={[styles.stateBox, compact && styles.stateBoxCompact]}>
      <ActivityIndicator size={compact ? 'small' : 'large'} color={palette.primary} />
      <Txt size={13} color={palette.muted} align="center" style={{ marginTop: 10 }}>
        {text ?? t('mob_loading')}
      </Txt>
    </View>
  );
}

export function EmptyState({
  glyph = '📄',
  title,
  subtitle,
  actionLabel,
  onAction,
}: {
  glyph?: string;
  title: string;
  subtitle?: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  return (
    <View style={styles.stateBox}>
      <View style={styles.emptyGlyphBox}>
        <Text style={styles.emptyGlyph}>{glyph}</Text>
      </View>
      <Txt weight="bold" size={16} align="center" style={{ marginTop: 12 }}>
        {title}
      </Txt>
      {subtitle ? (
        <Txt size={13} color={palette.muted} align="center" style={{ marginTop: 6, lineHeight: 20 }}>
          {subtitle}
        </Txt>
      ) : null}
      {actionLabel && onAction ? (
        <Button label={actionLabel} onPress={onAction} style={{ marginTop: 16 }} icon="+" />
      ) : null}
    </View>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  const { t } = useApp();
  return (
    <View style={styles.stateBox}>
      <View style={[styles.emptyGlyphBox, { backgroundColor: palette.dangerBg }]}>
        <Text style={[styles.emptyGlyph, { color: palette.danger }]}>!</Text>
      </View>
      <Txt weight="bold" size={15} align="center" style={{ marginTop: 12 }}>
        {t('mob_error')}
      </Txt>
      <Txt size={13} color={palette.muted} align="center" style={{ marginTop: 5 }}>
        {message}
      </Txt>
      {onRetry ? <Button label={t('mob_retry')} onPress={onRetry} variant="outline" style={{ marginTop: 14 }} /> : null}
    </View>
  );
}

// ---------------------------------------------------------------------------
// Rows / stats
// ---------------------------------------------------------------------------

export function KeyValueRow({
  label,
  value,
  emphasis,
  valueTone,
  last,
}: {
  label: string;
  value: string;
  emphasis?: boolean;
  valueTone?: 'default' | 'success' | 'danger' | 'primary';
  last?: boolean;
}) {
  const { isRTL } = useApp();
  const color =
    valueTone === 'success'
      ? palette.success
      : valueTone === 'danger'
        ? palette.danger
        : valueTone === 'primary'
          ? palette.primary
          : palette.text;
  return (
    <View
      style={[
        styles.kvRow,
        !last && styles.kvBorder,
        { flexDirection: isRTL ? 'row-reverse' : 'row' },
      ]}
    >
      <Txt size={emphasis ? 14 : 12.5} color={palette.muted} weight={emphasis ? 'bold' : 'regular'}>
        {label}
      </Txt>
      <Txt size={emphasis ? 16 : 13.5} weight={emphasis ? 'extraBold' : 'bold'} color={color}>
        {value}
      </Txt>
    </View>
  );
}

export function StatCard({
  label,
  value,
  sub,
  accent = palette.primary,
  onPress,
}: {
  label: string;
  value: string;
  sub?: string;
  accent?: string;
  onPress?: () => void;
}) {
  const body = (
    <>
      <View style={[styles.statAccent, { backgroundColor: accent }]} />
      <Txt size={11.5} color={palette.muted} weight="semibold" numberOfLines={1}>
        {label}
      </Txt>
      <Txt size={21} weight="extraBold" style={{ marginTop: 4 }} numberOfLines={1} adjustsFontSizeToFit>
        {value}
      </Txt>
      {sub ? (
        <Txt size={11} color={palette.muted} style={{ marginTop: 2 }} numberOfLines={1}>
          {sub}
        </Txt>
      ) : null}
    </>
  );
  return (
    <Card style={styles.statCard} padded={false} onPress={onPress}>
      <View style={styles.statInner}>{body}</View>
    </Card>
  );
}

export function MenuRow({
  glyph,
  title,
  subtitle,
  rightText,
  tone = 'primary',
  onPress,
  danger = false,
  last = false,
}: {
  glyph: string;
  title: string;
  subtitle?: string;
  rightText?: string;
  tone?: 'primary' | 'success' | 'warning' | 'purple' | 'neutral' | 'danger';
  onPress: () => void;
  danger?: boolean;
  last?: boolean;
}) {
  const { isRTL } = useApp();
  const bg =
    tone === 'success'
      ? palette.successBg
      : tone === 'warning'
        ? palette.warningBg
        : tone === 'purple'
          ? palette.purpleBg
          : tone === 'neutral'
            ? '#f1f5f9'
            : tone === 'danger'
              ? palette.dangerBg
              : palette.primarySoft;
  const fg =
    tone === 'success'
      ? palette.success
      : tone === 'warning'
        ? palette.warning
        : tone === 'purple'
          ? palette.purple
          : tone === 'neutral'
            ? palette.body
            : tone === 'danger'
              ? palette.danger
              : palette.primary;
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [
        styles.menuRow,
        !last && styles.kvBorder,
        { flexDirection: isRTL ? 'row-reverse' : 'row' },
        pressed && styles.menuRowPressed,
      ]}
      accessibilityRole="button"
    >
      <View style={[styles.menuGlyphBox, { backgroundColor: danger ? palette.dangerBg : bg }]}>
        <Text style={[styles.menuGlyph, { color: danger ? palette.danger : fg }]}>{glyph}</Text>
      </View>
      <View style={styles.flex}>
        <Txt weight="bold" size={14.5} color={danger ? palette.danger : palette.text}>
          {title}
        </Txt>
        {subtitle ? (
          <Txt size={12} color={palette.muted} style={{ marginTop: 2, lineHeight: 18 }}>
            {subtitle}
          </Txt>
        ) : null}
      </View>
      {rightText ? (
        <Txt size={12} color={palette.muted} weight="semibold">
          {rightText}
        </Txt>
      ) : null}
      <Text style={styles.chevron}>{isRTL ? '‹' : '›'}</Text>
    </Pressable>
  );
}

// ---------------------------------------------------------------------------
// Overlays
// ---------------------------------------------------------------------------

export function ModalSheet({
  visible,
  title,
  onClose,
  children,
  footer,
  fullHeight = false,
}: {
  visible: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  fullHeight?: boolean;
}) {
  const { isRTL } = useApp();
  const scrollRef = useRef<ScrollViewInstance | null>(null);
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={styles.flex}>
        <View style={styles.sheetOverlay}>
          <Pressable style={styles.sheetBackdrop} onPress={onClose} accessibilityLabel="close" />
          <View style={[styles.sheet, fullHeight && styles.sheetTall]}>
            <View style={[styles.sheetHeader, { flexDirection: isRTL ? 'row-reverse' : 'row' }]}>
              <Txt weight="extraBold" size={17} style={styles.flex} numberOfLines={2}>
                {title}
              </Txt>
              <IconButton glyph="✕" onPress={onClose} accessibilityLabel="close" size={34} />
            </View>
            <KeyboardScrollContext.Provider value={scrollRef}>
              <ScrollView
                ref={scrollRef}
                style={fullHeight ? styles.flex : styles.sheetScrollAuto}
                contentContainerStyle={styles.sheetContent}
                keyboardShouldPersistTaps="handled"
                keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
                showsVerticalScrollIndicator={false}
              >
                {children}
              </ScrollView>
            </KeyboardScrollContext.Provider>
            {footer ? <SafeAreaView edges={['bottom']} style={styles.sheetFooter}>{footer}</SafeAreaView> : null}
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

export function ConfirmDialog({
  visible,
  title,
  message,
  confirmLabel,
  cancelLabel,
  onConfirm,
  onCancel,
  loading = false,
  danger = false,
  hideCancel = false,
  singleAction = false,
}: {
  visible: boolean;
  title: string;
  message?: string;
  confirmLabel: string;
  cancelLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
  loading?: boolean;
  danger?: boolean;
  hideCancel?: boolean;
  singleAction?: boolean;
}) {
  const { isRTL, t } = useApp();
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={() => { if (!loading) onCancel(); }} statusBarTranslucent>
      <View style={styles.dialogOverlay}>
        <Pressable style={[StyleSheet.absoluteFill, { position: 'absolute' }]} onPress={() => { if (!loading) onCancel(); }} />

        <View style={styles.dialogCard}>
          <View style={[styles.dialogIcon, { backgroundColor: danger ? palette.dangerBg : palette.primarySoft }]}>
            <Text style={[styles.dialogIconText, { color: danger ? palette.danger : palette.primary }]}>
              {danger ? '!' : '?'}
            </Text>
          </View>
          <Txt weight="extraBold" size={17} align="center" style={{ marginTop: 10 }}>
            {title}
          </Txt>
          {message ? (
            <Txt size={13.5} color={palette.body} align="center" style={{ marginTop: 8, lineHeight: 21 }}>
              {message}
            </Txt>
          ) : null}
          <View style={[styles.dialogActions, { flexDirection: isRTL ? 'row-reverse' : 'row' }]}>
            {!hideCancel && !singleAction ? (
              <Button
                label={cancelLabel ?? t('mob_cancel')}
                onPress={onCancel}
                variant="ghost"
                disabled={loading}
                style={styles.flex}
              />
            ) : null}
            <Button
              label={confirmLabel}
              onPress={onConfirm}
              variant={danger ? 'danger' : 'primary'}
              loading={loading}
              style={styles.flex}
            />
          </View>
        </View>
      </View>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Auth scaffold
// ---------------------------------------------------------------------------

export function LanguageSwitch({ dark = false }: { dark?: boolean }) {
  const { t, setLanguage, language, showError } = useApp();
  return (
    <Pressable
      onPress={async () => {
        try {
          await setLanguage(language === 'ar' ? 'en' : 'ar');
        } catch (error) {
          showError(error);
        }
      }}
      style={({ pressed }) => [
        styles.langBtn,
        dark ? styles.langBtnDark : styles.langBtnLight,
        pressed && styles.pressed,
      ]}
      accessibilityRole="button"
      accessibilityLabel={t('mob_language')}
    >
      <Txt weight="bold" size={12.5} color={dark ? '#e2e8f0' : palette.primary}>
        {t('lang_switch_label')}
      </Txt>
    </Pressable>
  );
}

export function AuthScaffold({
  title,
  subtitle,
  children,
  footer,
}: {
  title: string;
  subtitle?: string;
  children: ReactNode;
  footer?: string;
}) {
  const { isRTL, t } = useApp();
  const scrollRef = useRef<ScrollViewInstance | null>(null);
  return (
    <View style={styles.authRoot}>
      <View pointerEvents="none" style={styles.authGlowTop} />
      <View pointerEvents="none" style={styles.authGlowBottom} />
      <View pointerEvents="none" style={styles.authGridLineA} />
      <View pointerEvents="none" style={styles.authGridLineB} />
      <SafeAreaView edges={['top', 'bottom']} style={styles.flex}>
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={styles.flex}>
          <KeyboardScrollContext.Provider value={scrollRef}>
            <ScrollView
              ref={scrollRef}
              contentContainerStyle={styles.authScroll}
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
              showsVerticalScrollIndicator={false}
            >
              <View style={[styles.authTopRow, { flexDirection: isRTL ? 'row-reverse' : 'row' }]}>
                <View style={[styles.authBrandRow, { flexDirection: isRTL ? 'row-reverse' : 'row' }]}>
                  <LogoMark size={46} onDark />
                  <View style={styles.authBrandText}>
                    <BrandWordmark onDark tagline={t('mob_app_tagline')} wordSize={19} />
                  </View>
                </View>
                <LanguageSwitch dark />
              </View>
              <View style={styles.authHero}>
                <View style={styles.authHeroAccent} />
                <Txt weight="extraBold" size={27} color="#ffffff" style={styles.authHeroTitle}>
                  {title}
                </Txt>
                {subtitle ? (
                  <Txt size={13.5} color="#cbd5e1" style={{ marginTop: 8, lineHeight: 21 }}>
                    {subtitle}
                  </Txt>
                ) : null}
              </View>
              {children}
              {footer ? (
                <Txt size={11} color="#7c8aa5" align="center" style={styles.authFooter}>
                  {footer}
                </Txt>
              ) : null}
            </ScrollView>
          </KeyboardScrollContext.Provider>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </View>
  );
}

export function AuthCard({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[styles.authCard, style]}>{children}</View>;
}

// ---------------------------------------------------------------------------
// Styles
// ---------------------------------------------------------------------------

const styles = StyleSheet.create({
  flex: { flex: 1 },
  fullWidth: { width: '100%' },
  pressed: { opacity: 0.72 },
  screen: { flex: 1, backgroundColor: palette.background },
  headerSafe: { backgroundColor: palette.navy900 },
  headerRow: {
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 14,
    gap: 10,
  },
  backBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: 'rgba(255,255,255,0.1)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  backGlyph: { color: '#ffffff', fontSize: 19, fontWeight: '700', lineHeight: 24 },
  headerTextBox: { flex: 1, minWidth: 0 },
  headerSubtitle: { marginTop: 2 },
  headerRight: { alignItems: 'flex-end' },
  scrollContent: { padding: 16, paddingBottom: 36, gap: 14 },
  card: {
    backgroundColor: palette.card,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: palette.border,
    shadowColor: '#0f172a',
    shadowOpacity: 0.04,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
    elevation: 1,
  },
  cardPadded: { padding: 14 },
  cardPressed: { opacity: 0.86, transform: [{ scale: 0.995 }] },
  sectionHeader: { alignItems: 'center', gap: 10, marginTop: 2 },
  divider: { height: 1, backgroundColor: palette.border, marginVertical: 10 },
  btn: {
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
    gap: 7,
  },
  btnSm: { paddingHorizontal: 12, borderRadius: 10 },
  btn_primary: { backgroundColor: palette.primary },
  btn_secondary: { backgroundColor: palette.navy900 },
  btn_outline: {
    backgroundColor: palette.card,
    borderWidth: 1.5,
    borderColor: palette.primary,
  },
  btn_ghost: { backgroundColor: 'transparent' },
  btn_danger: { backgroundColor: palette.danger },
  btn_success: { backgroundColor: palette.success },
  btnDisabled: { opacity: 0.45 },
  bioBtn: {
    minHeight: 52,
    borderRadius: 14,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
    gap: 9,
  },
  btnLabel: { flexShrink: 1 },
  btnIcon: { fontSize: 17, fontWeight: '700', lineHeight: 22 },
  iconBtn: { alignItems: 'center', justifyContent: 'center' },
  fieldWrap: { gap: 6 },
  fieldLabel: { marginBottom: 1 },
  inputBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: palette.card,
    borderWidth: 1.5,
    borderColor: palette.border,
    borderRadius: 12,
    minHeight: 48,
    paddingHorizontal: 12,
  },
  inputBoxMultiline: { alignItems: 'flex-start', paddingVertical: 4 },
  inputBoxFocused: { borderColor: palette.primary, backgroundColor: '#ffffff' },
  inputBoxError: { borderColor: palette.danger },
  input: {
    flex: 1,
    fontSize: 15,
    color: palette.text,
    paddingVertical: 10,
    minHeight: 44,
  },
  inputMultiline: { minHeight: 92, textAlignVertical: 'top', paddingTop: 10 },
  inputAccessoryBtn: { paddingHorizontal: 4, paddingVertical: 8, marginStart: 4 },
  fieldMessage: { marginTop: 1, lineHeight: 17 },
  searchWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: palette.card,
    borderWidth: 1.5,
    borderColor: palette.border,
    borderRadius: 13,
    paddingHorizontal: 12,
    height: 46,
    gap: 8,
  },
  searchGlyph: { fontSize: 20, color: palette.muted, marginTop: -2 },
  searchInput: { flex: 1, fontSize: 14, color: palette.text, paddingVertical: 8, height: 44 },
  searchClear: { fontSize: 14, color: palette.muted, padding: 4 },
  chipsRow: { gap: 8, paddingVertical: 2 },
  chip: {
    paddingHorizontal: 13,
    paddingVertical: 8,
    borderRadius: 999,
    backgroundColor: palette.card,
    borderWidth: 1,
    borderColor: palette.border,
  },
  chipActive: { backgroundColor: palette.primary, borderColor: palette.primary },
  toggleRow: { alignItems: 'center', gap: 12, paddingVertical: 4 },
  badge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999, alignSelf: 'flex-start' },
  banner: { borderRadius: 13, borderWidth: 1, padding: 11, gap: 9 },
  bannerInner: { alignItems: 'flex-start', gap: 8 },
  bannerGlyph: { fontSize: 15, lineHeight: 20, fontWeight: '700' },
  bannerAction: { alignSelf: 'flex-start', paddingHorizontal: 13, paddingVertical: 7, borderRadius: 9 },
  stateBox: { alignItems: 'center', justifyContent: 'center', paddingVertical: 38, paddingHorizontal: 22 },
  stateBoxCompact: { paddingVertical: 20 },
  emptyGlyphBox: {
    width: 66,
    height: 66,
    borderRadius: 22,
    backgroundColor: palette.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyGlyph: { fontSize: 28, color: palette.primary, fontWeight: '800' },
  kvRow: { alignItems: 'center', justifyContent: 'space-between', gap: 10, paddingVertical: 9 },
  kvBorder: { borderBottomWidth: 1, borderBottomColor: '#f1f5f9' },
  statCard: { flex: 1, minWidth: 0 },
  statInner: { padding: 12, paddingTop: 15, overflow: 'hidden' },
  statAccent: { position: 'absolute', top: 0, start: 0, end: 0, height: 3 },
  menuRow: {
    alignItems: 'center',
    gap: 12,
    paddingVertical: 12,
  },
  menuRowPressed: { opacity: 0.65 },
  menuGlyphBox: { width: 42, height: 42, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
  menuGlyph: { fontSize: 18, fontWeight: '700', lineHeight: 22 },
  chevron: { fontSize: 24, color: palette.faint, lineHeight: 26, marginTop: -2 },
  sheetOverlay: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(10,15,30,0.55)' },
  sheetBackdrop: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 },
  sheet: {
    backgroundColor: palette.card,
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    maxHeight: '88%',
    minHeight: 180,
    overflow: 'hidden',
  },
  sheetTall: { height: '92%' },
  sheetHeader: {
    alignItems: 'center',
    paddingHorizontal: 18,
    paddingTop: 16,
    paddingBottom: 10,
    gap: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#f1f5f9',
  },
  sheetScrollAuto: { flexGrow: 0, flexShrink: 1 },
  sheetContent: { padding: 18, paddingBottom: 26, gap: 13 },
  sheetFooter: {
    paddingHorizontal: 18,
    paddingTop: 10,
    paddingBottom: 10,
    borderTopWidth: 1,
    borderTopColor: '#f1f5f9',
    backgroundColor: palette.card,
  },
  dialogOverlay: {
    flex: 1,
    backgroundColor: 'rgba(10,15,30,0.55)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 22,
  },
  dialogCard: {
    width: '100%',
    maxWidth: 420,
    backgroundColor: palette.card,
    borderRadius: 20,
    padding: 20,
    alignItems: 'center',
  },
  dialogIcon: { width: 54, height: 54, borderRadius: 27, alignItems: 'center', justifyContent: 'center' },
  dialogIconText: { fontSize: 26, fontWeight: '800', lineHeight: 32 },
  dialogActions: { gap: 8, marginTop: 18, alignItems: 'center' },
  langBtn: { paddingHorizontal: 13, paddingVertical: 8, borderRadius: 999 },
  langBtnDark: { backgroundColor: 'rgba(255,255,255,0.1)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.16)' },
  langBtnLight: { backgroundColor: palette.primarySoft, borderWidth: 1, borderColor: palette.primaryBorder },
  authRoot: { flex: 1, backgroundColor: palette.navy950, overflow: 'hidden' },
  authGlowTop: {
    position: 'absolute',
    top: -150,
    end: -120,
    width: 360,
    height: 360,
    borderRadius: 180,
    backgroundColor: 'rgba(37,99,235,0.38)',
  },
  authGlowBottom: {
    position: 'absolute',
    bottom: -170,
    start: -140,
    width: 380,
    height: 380,
    borderRadius: 190,
    backgroundColor: 'rgba(13,148,136,0.22)',
  },
  authGridLineA: {
    position: 'absolute',
    top: 118,
    start: -70,
    width: 270,
    height: 270,
    borderRadius: 135,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.07)',
  },
  authGridLineB: {
    position: 'absolute',
    top: 54,
    end: -100,
    width: 320,
    height: 320,
    borderRadius: 160,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.06)',
  },
  authScroll: { paddingHorizontal: 20, paddingTop: 12, paddingBottom: 36, flexGrow: 1 },
  authTopRow: { alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  authBrandRow: { alignItems: 'center', gap: 11, flexShrink: 1 },
  authBrandText: { flexShrink: 1 },
  authHero: { marginTop: 30, marginBottom: 20 },
  authHeroAccent: { width: 44, height: 4, borderRadius: 2, backgroundColor: '#60a5fa', marginBottom: 12 },
  authHeroTitle: { lineHeight: 36 },
  authCard: {
    backgroundColor: palette.card,
    borderRadius: 24,
    padding: 20,
    gap: 15,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.4)',
    shadowColor: '#000',
    shadowOpacity: 0.3,
    shadowRadius: 24,
    shadowOffset: { width: 0, height: 12 },
    elevation: 8,
  },
  authFooter: { marginTop: 22, lineHeight: 18 },
});

export const uiColors = palette;
