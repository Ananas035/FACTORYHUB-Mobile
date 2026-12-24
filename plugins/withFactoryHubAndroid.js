const {
  withAppBuildGradle,
  withGradleProperties,
} = require('expo/config-plugins');

const SIGNING_PROPS_EXPR =
  'System.getenv("FACTORYHUB_KEYSTORE_PROPERTIES") ? new File(System.getenv("FACTORYHUB_KEYSTORE_PROPERTIES")) : new File(System.getProperty("user.home"), ".factoryhub-signing/keystore.properties")';

/**
 * Applies the Android build hardening that is easy to lose when `expo prebuild`
 * regenerates the native project:
 *
 * 1. `expo.android.cmakeObjectPathMax=240` so CMake shortens codegen object names
 *    below Ninja's 260-character Windows limit (Expo SDK 58 defaults to 1024).
 * 2. Release builds are signed with the locally generated FACTORYHUB release
 *    keystore described by `~/.factoryhub-signing/keystore.properties` (or the
 *    file named by `FACTORYHUB_KEYSTORE_PROPERTIES`). The keystore and its
 *    passwords never live in the repository.
 */
function withFactoryHubAndroid(config) {
  config = withGradleProperties(config, (gradleConfig) => {
    const properties = gradleConfig.modResults;
    const existing = properties.find(
      (item) =>
        item.type === 'property' &&
        item.key === 'expo.android.cmakeObjectPathMax'
    );
    if (existing) {
      existing.value = '240';
    } else {
      properties.push({
        type: 'property',
        key: 'expo.android.cmakeObjectPathMax',
        value: '240',
      });
    }
    return gradleConfig;
  });

  config = withAppBuildGradle(config, (gradleConfig) => {
    if (gradleConfig.modResults.language !== 'groovy') {
      throw new Error(
        'FACTORYHUB Android signing plugin expects a Groovy app/build.gradle.'
      );
    }

    let contents = gradleConfig.modResults.contents;

    if (!contents.includes('factoryhubReleaseSigningProperties')) {
      const debugSigningBlock = `    signingConfigs {
        debug {
            storeFile file('debug.keystore')
            storePassword 'android'
            keyAlias 'androiddebugkey'
            keyPassword 'android'
        }
    }`;

      const hardenedSigningBlock = `    signingConfigs {
        debug {
            storeFile file('debug.keystore')
            storePassword 'android'
            keyAlias 'androiddebugkey'
            keyPassword 'android'
        }
        release {
            // FACTORYHUB release signing. Never commit the keystore or passwords.
            // Point FACTORYHUB_KEYSTORE_PROPERTIES at a properties file, or place it at
            // ~/.factoryhub-signing/keystore.properties with storeFile/storePassword/keyAlias/keyPassword.
            def factoryhubReleaseSigningProperties = ${SIGNING_PROPS_EXPR}
            if (factoryhubReleaseSigningProperties.exists()) {
                def factoryhubSigning = new Properties()
                factoryhubReleaseSigningProperties.withInputStream { factoryhubSigning.load(it) }
                storeFile file(factoryhubSigning['storeFile'])
                storePassword factoryhubSigning['storePassword']
                keyAlias factoryhubSigning['keyAlias']
                keyPassword factoryhubSigning['keyPassword']
            }
        }
    }`;

      if (!contents.includes(debugSigningBlock)) {
        throw new Error(
          'FACTORYHUB Android signing plugin could not find the template signingConfigs block.'
        );
      }
      contents = contents.replace(debugSigningBlock, hardenedSigningBlock);

      const releaseDebugSigning = `        release {
            // Caution! In production, you need to generate your own keystore file.
            // see https://reactnative.dev/docs/signed-apk-android.
            signingConfig signingConfigs.debug`;
      const releaseHardenedSigning = `        release {
            // FACTORYHUB release APK is signed with the local keystore loaded above.
            signingConfig signingConfigs.release`;

      if (!contents.includes(releaseDebugSigning)) {
        throw new Error(
          'FACTORYHUB Android signing plugin could not find the template release buildType block.'
        );
      }
      contents = contents.replace(releaseDebugSigning, releaseHardenedSigning);
    }

    gradleConfig.modResults.contents = contents;
    return gradleConfig;
  });

  return config;
}

module.exports = withFactoryHubAndroid;
