import { useRouter } from 'expo-router';
import { useEffect } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';

import { routeForAuthState } from '../src/core/authRoutes';
import { useApp } from '../src/core/AppProvider';
import { palette } from '../src/ui/theme';

export default function Index() {
  const { auth } = useApp();
  const router = useRouter();

  useEffect(() => {
    if (!auth) return;
    router.replace(routeForAuthState(auth.state));
  }, [auth, router]);

  return (
    <View style={styles.container}>
      <ActivityIndicator size="large" color="#ffffff" />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: palette.navy950,
  },
});
