const fs = require('node:fs');
const path = require('node:path');
const {
  withAndroidManifest,
  withAppBuildGradle,
  withDangerousMod,
  withGradleProperties,
  withMainActivity,
  withMainApplication,
} = require('expo/config-plugins');

const SIGNING_PROPS_EXPR =
  'System.getenv("FACTORYHUB_KEYSTORE_PROPERTIES") ? new File(System.getenv("FACTORYHUB_KEYSTORE_PROPERTIES")) : new File(System.getProperty("user.home"), ".factoryhub-signing/keystore.properties")';

const SESSION_GUARD_DIR = path.join(__dirname, 'android-session-guard');
const SESSION_GUARD_FILES = [
  'SessionGuard.kt',
  'SessionExitService.kt',
  'SessionGuardModule.kt',
  'SessionGuardPackage.kt',
];
const MAIN_ACTIVITY_MARKER = 'SessionGuard.onMainActivityCreated(applicationContext, savedInstanceState)';

function replaceOnce(contents, search, replacement, label) {
  if (!contents.includes(search)) {
    throw new Error(`FACTORYHUB Android plugin could not find ${label}.`);
  }
  return contents.replace(search, replacement);
}

function replaceKotlinFunction(contents, signature, replacement, label) {
  const start = contents.indexOf(signature);
  if (start < 0) {
    throw new Error(`FACTORYHUB Android plugin could not find ${label}.`);
  }
  const braceStart = contents.indexOf('{', start);
  if (braceStart < 0) {
    throw new Error(`FACTORYHUB Android plugin could not parse ${label}.`);
  }
  let depth = 0;
  let end = -1;
  for (let i = braceStart; i < contents.length; i += 1) {
    const ch = contents[i];
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        end = i;
        break;
      }
    }
  }
  if (end < 0) {
    throw new Error(`FACTORYHUB Android plugin could not parse ${label}.`);
  }
  return contents.slice(0, start) + replacement + contents.slice(end + 1);
}

/**
 * Re-applies the FACTORYHUB session-guard native integration after
 * `expo prebuild` regenerates the Android project:
 *
 *  - copies the Kotlin SessionGuard / SessionExitService / native module files,
 *  - hooks fresh-task launch, finish and task-removal detection into
 *    MainActivity and the React package list,
 *  - registers the non-foreground SessionExitService in the manifest.
 */
function withSessionGuard(config) {
  config = withDangerousMod(config, [
    'android',
    async (config) => {
      const targetDir = path.join(
        config.modRequest.platformProjectRoot,
        'app',
        'src',
        'main',
        'java',
        'com',
        'factoryhub',
        'mobile'
      );
      fs.mkdirSync(targetDir, { recursive: true });
      for (const file of SESSION_GUARD_FILES) {
        fs.copyFileSync(path.join(SESSION_GUARD_DIR, file), path.join(targetDir, file));
      }
      return config;
    },
  ]);

  config = withMainActivity(config, (config) => {
    let contents = config.modResults.contents;
    if (contents.includes(MAIN_ACTIVITY_MARKER)) {
      return config;
    }

    contents = replaceOnce(
      contents,
      'package com.factoryhub.mobile',
      'package com.factoryhub.mobile\n\nimport android.content.Intent',
      'MainActivity package declaration'
    );

    contents = replaceOnce(
      contents,
      '    super.onCreate(null)\n  }',
      `    ${MAIN_ACTIVITY_MARKER}

    super.onCreate(null)
  }

  override fun onStart() {
    super.onStart()
    try {
      startService(Intent(this, SessionExitService::class.java))
    } catch (_: Exception) {
      // Fresh-launch and finishing-activity signals still record genuine exits.
    }
  }

  override fun onDestroy() {
    if (isFinishing) {
      SessionGuard.onMainActivityDestroyed(applicationContext, true)
      stopService(Intent(this, SessionExitService::class.java))
    }
    super.onDestroy()
  }`,
      'MainActivity onCreate block'
    );

    contents = replaceKotlinFunction(
      contents,
      'override fun invokeDefaultOnBackPressed()',
      `override fun invokeDefaultOnBackPressed() {
    // FACTORYHUB: Back on a root screen is an intentional exit. Finish and
    // remove the task so relaunching is a genuine fresh launch (and locks an
    // unlocked session) instead of only backgrounding the task.
    finishAndRemoveTask()
  }`,
      'MainActivity invokeDefaultOnBackPressed()'
    );

    config.modResults.contents = contents;
    return config;
  });

  config = withMainApplication(config, (config) => {
    let contents = config.modResults.contents;
    if (contents.includes('add(SessionGuardPackage())')) {
      return config;
    }
    contents = replaceOnce(
      contents,
      'PackageList(this).packages.apply {',
      'PackageList(this).packages.apply {\n          add(SessionGuardPackage())',
      'MainApplication PackageList block'
    );
    config.modResults.contents = contents;
    return config;
  });

  config = withAndroidManifest(config, (config) => {
    const application = config.modResults.manifest.application?.[0];
    if (!application) {
      throw new Error('FACTORYHUB Android plugin could not find <application> in AndroidManifest.xml.');
    }
    const services = application.service ?? [];
    const exists = services.some(
      (service) => service?.$?.['android:name'] === '.SessionExitService'
    );
    if (!exists) {
      services.push({
        $: {
          'android:name': '.SessionExitService',
          'android:exported': 'false',
          'android:stopWithTask': 'false',
        },
      });
    }
    application.service = services;
    return config;
  });

  return config;
}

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
  config = withSessionGuard(config);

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
