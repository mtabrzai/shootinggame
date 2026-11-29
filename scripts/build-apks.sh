#!/usr/bin/env bash
# Balloon Blitz — sandbox build recipe: JDK17 + Android cmdline-tools + Gradle 8.7, then sign.
# Usage: bash scripts/build-apks.sh   (run from the repo root)
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT="$PWD"
TOOLS="$ROOT/.build-tools"
mkdir -p "$TOOLS"

dl() { # dl <url> <out>
  if [ ! -s "$2" ]; then
    echo "downloading $1"
    node -e "
      (async()=>{const r=await fetch(process.argv[1],{signal:AbortSignal.timeout(600000)});
      if(!r.ok) throw new Error('HTTP '+r.status);
      require('fs').writeFileSync(process.argv[2],Buffer.from(await r.arrayBuffer()));})().catch(e=>{console.error(e);process.exit(1)});
    " "$1" "$2"
  fi
}

# 1. JDK 17
if [ ! -x "$TOOLS/jdk/bin/java" ]; then
  dl "https://api.adoptium.net/v3/binary/latest/17/ga/linux/x64/jdk/hotspot/normal/eclipse" "$TOOLS/jdk17.tar.gz"
  mkdir -p "$TOOLS/jdk-raw" && tar xzf "$TOOLS/jdk17.tar.gz" -C "$TOOLS/jdk-raw"
  mv "$TOOLS"/jdk-raw/jdk-* "$TOOLS/jdk"
fi
export JAVA_HOME="$TOOLS/jdk"
export PATH="$JAVA_HOME/bin:$PATH"
java -version

# 2. Android cmdline-tools (sdkmanager expects layout cmdline-tools/latest/bin/sdkmanager)
if [ ! -x "$TOOLS/cmdline-tools/latest/bin/sdkmanager" ]; then
  dl "https://dl.google.com/android/repository/commandlinetools-linux-11076708_latest.zip" "$TOOLS/cmdline-tools.zip"
  rm -rf "$TOOLS/cmdline-tools" "$TOOLS/cmdline-tools-tmp"
  mkdir -p "$TOOLS/cmdline-tools-tmp" "$TOOLS/cmdline-tools"
  unzip -q "$TOOLS/cmdline-tools.zip" -d "$TOOLS/cmdline-tools-tmp"
  mv "$TOOLS/cmdline-tools-tmp/cmdline-tools" "$TOOLS/cmdline-tools/latest"
  rm -rf "$TOOLS/cmdline-tools-tmp"
fi
export ANDROID_HOME="$TOOLS/sdk"
export ANDROID_SDK_ROOT="$ANDROID_HOME"
mkdir -p "$ANDROID_HOME"

set +o pipefail
yes | "$TOOLS/cmdline-tools/latest/bin/sdkmanager" --sdk_root="$ANDROID_HOME" --licenses > /dev/null
set -o pipefail
"$TOOLS/cmdline-tools/latest/bin/sdkmanager" --sdk_root="$ANDROID_HOME" "platforms;android-34" "build-tools;34.0.0" "platform-tools" > /dev/null
echo "sdk.dir=$ANDROID_HOME" > android/local.properties

# 3. Gradle 8.7
if [ ! -x "$TOOLS/gradle/bin/gradle" ]; then
  dl "https://services.gradle.org/distributions/gradle-8.7-bin.zip" "$TOOLS/gradle-8.7-bin.zip"
  mkdir -p "$TOOLS/gradle-raw" && unzip -q "$TOOLS/gradle-8.7-bin.zip" -d "$TOOLS/gradle-raw"
  mv "$TOOLS"/gradle-raw/gradle-* "$TOOLS/gradle"
fi

# 4. Build both flavors
cd android
"$TOOLS/gradle/bin/gradle" --no-daemon :app:assembleTvRelease :app:assembleRemoteRelease

TV_APK=app/build/outputs/apk/tv/release/app-tv-release-unsigned.apk
RM_APK=app/build/outputs/apk/remote/release/app-remote-release-unsigned.apk

# 5. Sign (keystore password in a chmod 600 file, never printed/committed)
cd "$ROOT"
KEYSTORE="$TOOLS/keystore.jks"
PASSFILE="$TOOLS/keystore.pass"
if [ ! -f "$KEYSTORE" ]; then
  node -e "require('fs').writeFileSync(process.argv[1], require('crypto').randomBytes(24).toString('base64'))" "$PASSFILE"
  chmod 600 "$PASSFILE"
  export KS_PASS="$(cat "$PASSFILE")"
  keytool -genkeypair -keystore "$KEYSTORE" -alias balloonblitz -keyalg RSA -keysize 2048 -validity 10000 \
    -storepass "$KS_PASS" -keypass "$KS_PASS" -dname "CN=Balloon Blitz, OU=dev, O=mtabrzai, C=US" > /dev/null
fi
export KS_PASS="$(cat "$PASSFILE")"
mkdir -p apk
for pair in "tv:$TV_APK:balloon-blitz-tv.apk" "remote:$RM_APK:balloon-blitz-remote.apk"; do
  flavor="${pair%%:*}"; rest="${pair#*:}"; src="${rest%%:*}"; out="${rest#*:}"
  "$ANDROID_HOME/build-tools/34.0.0/zipalign" -f 4 "android/$src" "$TOOLS/$flavor-aligned.apk"
  "$ANDROID_HOME/build-tools/34.0.0/apksigner" sign --ks "$KEYSTORE" --ks-pass "env:KS_PASS" --key-pass "env:KS_PASS" \
    --out "apk/$out" "$TOOLS/$flavor-aligned.apk"
  "$ANDROID_HOME/build-tools/34.0.0/apksigner" verify --print-certs "apk/$out" > /dev/null
  echo "signed apk/$out"
done

# 6. Verify
for a in apk/balloon-blitz-tv.apk apk/balloon-blitz-remote.apk; do
  "$ANDROID_HOME/build-tools/34.0.0/aapt2" dump badging "$a" | head -3
done
echo "BUILD OK"
