import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Image, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';

import { useApp } from '../core/AppProvider';
import { palette } from './theme';

/**
 * Renders an encrypted attachment (product image or factory logo) by loading
 * and decrypting its BLOB from SQLCipher on demand.
 */
export function AttachmentImage({
  attachmentId,
  size = 56,
  radius = 14,
  style,
  glyph = '👕',
  background = palette.primarySoft,
}: {
  attachmentId: number | null;
  size?: number;
  radius?: number;
  style?: StyleProp<ViewStyle>;
  glyph?: string;
  background?: string;
}) {
  const { services } = useApp();
  const [uri, setUri] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let mounted = true;
    if (!attachmentId) {
      setUri(null);
      return undefined;
    }
    setLoading(true);
    (async () => {
      try {
        const dataUri = await services.attachments.getDataUri(attachmentId);
        if (mounted) setUri(dataUri);
      } catch {
        if (mounted) setUri(null);
      } finally {
        if (mounted) setLoading(false);
      }
    })();
    return () => {
      mounted = false;
    };
  }, [attachmentId, services]);

  const box = { width: size, height: size, borderRadius: radius, backgroundColor: background };

  if (loading) {
    return (
      <View style={[styles.box, box, style]}>
        <ActivityIndicator size="small" color={palette.primary} />
      </View>
    );
  }
  if (uri) {
    return (
      <View style={[styles.box, box, style]}>
        <Image source={{ uri }} style={styles.image} resizeMode="cover" />
      </View>
    );
  }
  return (
    <View style={[styles.box, box, style]}>
      <Text style={[styles.glyph, { fontSize: Math.max(14, size * 0.4) }]}>{glyph}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  image: { width: '100%', height: '100%' },
  glyph: { color: palette.primary, fontWeight: '700' },
});
