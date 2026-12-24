param(
  [ValidateSet('debug', 'release')]
  [string]$Variant = 'release',

  # Comma-separated Android ABIs. Use arm64-v8a for the realme 12 Pro release APK.
  # Use arm64-v8a,x86_64 for an APK that also runs on the x86_64 emulator.
  [string]$Architectures = 'arm64-v8a',

  # Optional file name inside dist\. Defaults to a deterministic name.
  [string]$OutputName = ''
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

if (-not (Test-Path (Join-Path $root 'android'))) {
  Write-Host 'android/ is missing; running Expo prebuild...'
  npx expo prebuild --platform android --no-install
  if ($LASTEXITCODE -ne 0) { throw 'expo prebuild failed.' }
}

$jdkCandidates = @(
  $env:JAVA_HOME,
  'C:\Program Files\Eclipse Adoptium\jdk-21.0.13.10002-hotspot',
  'C:\Program Files\Eclipse Adoptium\jdk-17.0.17.10-hotspot'
) | Where-Object { $_ -and (Test-Path (Join-Path $_ 'bin\java.exe')) }

if (-not $jdkCandidates) { throw 'No JDK found. Set JAVA_HOME to JDK 17 or JDK 21.' }
$env:JAVA_HOME = $jdkCandidates[0]

$androidSdk = if ($env:ANDROID_HOME) { $env:ANDROID_HOME } else { Join-Path $env:LOCALAPPDATA 'Android\Sdk' }
if (-not (Test-Path $androidSdk)) { throw "Android SDK not found at $androidSdk. Set ANDROID_HOME." }
$env:ANDROID_HOME = $androidSdk
$env:ANDROID_SDK_ROOT = $androidSdk
$env:PATH = "$env:JAVA_HOME\bin;$androidSdk\platform-tools;$androidSdk\build-tools\37.0.0;$env:PATH"

if ($Variant -eq 'release') {
  $signingProperties = if ($env:FACTORYHUB_KEYSTORE_PROPERTIES) {
    $env:FACTORYHUB_KEYSTORE_PROPERTIES
  } else {
    Join-Path $env:USERPROFILE '.factoryhub-signing\keystore.properties'
  }
  if (-not (Test-Path $signingProperties)) {
    throw "Release signing properties not found at $signingProperties. Create the keystore and properties file before building a release APK."
  }
  $env:FACTORYHUB_KEYSTORE_PROPERTIES = $signingProperties
}

$task = if ($Variant -eq 'release') { ':app:assembleRelease' } else { ':app:assembleDebug' }

Push-Location (Join-Path $root 'android')
try {
  & .\gradlew.bat $task "-PreactNativeArchitectures=$Architectures" --no-daemon --console=plain
  if ($LASTEXITCODE -ne 0) { throw "Gradle build failed with exit code $LASTEXITCODE." }
} finally {
  Pop-Location
}

$apk = Join-Path $root "android\app\build\outputs\apk\$Variant\app-$Variant.apk"
if (-not (Test-Path $apk)) { throw "Built APK not found at $apk" }

if (-not $OutputName) {
  $safeArch = $Architectures -replace ',', '+'
  $OutputName = "FACTORYHUB-1.0.0-$Variant-$safeArch.apk"
}

$dist = Join-Path $root 'dist'
New-Item -ItemType Directory -Force $dist | Out-Null
$destination = Join-Path $dist $OutputName
Copy-Item $apk $destination -Force

$hash = (Get-FileHash $destination -Algorithm SHA256).Hash.ToLowerInvariant()
$size = (Get-Item $destination).Length
Write-Host ''
Write-Host "APK: $destination"
Write-Host "Size: $size bytes"
Write-Host "SHA-256: $hash"
