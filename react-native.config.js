/**
 * Expo Router lists react-native-gesture-handler, react-native-reanimated and
 * react-native-worklets as optional peer dependencies, so npm installs them
 * transitively. FACTORYHUB does not use drawer/swipe gestures or Reanimated
 * worklets, and building those native modules pulls in very long codegen paths
 * that exceed the Windows ninja filename limit. Disable their autolinking.
 * If a future feature genuinely needs one of them, remove the entry here and
 * build from a shorter project path.
 */
module.exports = {
  dependencies: {
    'react-native-gesture-handler': {
      platforms: { android: null },
    },
    'react-native-reanimated': {
      platforms: { android: null },
    },
    'react-native-worklets': {
      platforms: { android: null },
    },
  },
};
