import React from 'react';
import { Image, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';

import { fonts, palette } from './theme';

const MARK_FOR_DARK = require('../../assets/logo-mark.png');
const MARK_FOR_LIGHT = require('../../assets/logo-mark-ink.png');

/**
 * FACTORYHUB brand mark rendered from the generated raster assets. `onDark`
 * selects the light-on-transparent mark for navy/dark surfaces.
 */
export function LogoMark({
  size = 48,
  onDark = false,
  boxed = true,
  style,
}: {
  size?: number;
  onDark?: boolean;
  boxed?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const image = (
    <Image
      source={onDark ? MARK_FOR_DARK : MARK_FOR_LIGHT}
      style={{ width: size * 0.76, height: size * 0.76 }}
      resizeMode="contain"
      accessibilityIgnoresInvertColors
    />
  );
  if (!boxed) {
    return <View style={[{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }, style]}>{image}</View>;
  }
  return (
    <View
      style={[
        styles.box,
        {
          width: size,
          height: size,
          borderRadius: size * 0.3,
          backgroundColor: onDark ? palette.primary : palette.primarySoft,
          borderColor: onDark ? 'rgba(255,255,255,0.22)' : palette.primaryBorder,
        },
        style,
      ]}
    >
      {image}
    </View>
  );
}

/** Wordmark used under/next to the mark. */
export function BrandWordmark({
  onDark = false,
  tagline,
  align = 'start',
  wordSize = 22,
}: {
  onDark?: boolean;
  tagline?: string;
  align?: 'start' | 'center';
  wordSize?: number;
}) {
  const wordColor = onDark ? '#ffffff' : palette.navy900;
  const tagColor = onDark ? '#a5b4cf' : palette.muted;
  const textAlign = align === 'center' ? 'center' : 'left';
  return (
    <View style={align === 'center' ? styles.wordCenter : styles.wordStart}>
      <Text
        style={[
          styles.word,
          { color: wordColor, fontSize: wordSize, textAlign },
        ]}
      >
        FACTORYHUB
      </Text>
      {tagline ? (
        <Text style={[styles.tagline, { color: tagColor, textAlign }]} numberOfLines={2}>
          {tagline}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    shadowColor: '#000',
    shadowOpacity: 0.18,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 5 },
    elevation: 4,
  },
  wordStart: { alignItems: 'flex-start' },
  wordCenter: { alignItems: 'center' },
  word: {
    fontFamily: fonts.extraBold,
    letterSpacing: 0.6,
  },
  tagline: {
    marginTop: 2,
    fontFamily: fonts.regular,
    fontSize: 11,
    letterSpacing: 0.2,
  },
});
