#!/usr/bin/env bash
# Builds, signs and checks both apps. The results land in apk/.
#   bash scripts/build-apks.sh
# Uses the Android SDK in $ANDROID_HOME and the JDK in $JAVA_HOME (17 or newer) when they are there,
# otherwise downloads its own copies into .build-tools/ (Linux x64).
#
# Signing: set KEYSTORE_FILE and KEYSTORE_PASSWORD to use your own key. Without them a key is made
# once in .build-tools/. Keep that folder: an app can only be updated by an APK with the same key.
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT="$PWD"
TOOLS="$ROOT/.build-tools"
mkdir -p "$TOOLS"
fetch() { [ -s "$2" ] || { echo "downloading $1"; curl -fsSL --retry 3 -o "$2.part" "$1" && mv "$2.part" "$2"; }; }

# 1. JDK
java_ok() { [ -x "$1/bin/javac" ] && [ "$("$1/bin/javac" -version 2>&1 | sed -n 's/^javac \([0-9]*\).*/\1/p')" -ge 17 ]; }
if ! { [ -n "${JAVA_HOME:-}" ] && java_ok "$JAVA_HOME"; }; then
  if [ ! -x "$TOOLS/jdk/bin/javac" ]; then
    fetch "https://api.adoptium.net/v3/binary/latest/17/ga/linux/x64/jdk/hotspot/normal/eclipse" "$TOOLS/jdk17.tar.gz"
    mkdir -p "$TOOLS/jdk" && tar xzf "$TOOLS/jdk17.tar.gz" -C "$TOOLS/jdk" --strip-components=1
  fi
  export JAVA_HOME="$TOOLS/jdk"
fi
export PATH="$JAVA_HOME/bin:$PATH"

# 2. Android SDK
if [ -z "${ANDROID_HOME:-}" ] || [ ! -d "$ANDROID_HOME" ]; then
  export ANDROID_HOME="$TOOLS/sdk"
  if [ ! -x "$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager" ]; then
    fetch "https://dl.google.com/android/repository/commandlinetools-linux-11076708_latest.zip" "$TOOLS/cmdline-tools.zip"
    mkdir -p "$ANDROID_HOME/cmdline-tools" && unzip -q -o "$TOOLS/cmdline-tools.zip" -d "$ANDROID_HOME/cmdline-tools"
    mv "$ANDROID_HOME/cmdline-tools/cmdline-tools" "$ANDROID_HOME/cmdline-tools/latest"
  fi
fi
BT="$ANDROID_HOME/build-tools/34.0.0"
if [ ! -x "$BT/apksigner" ] || [ ! -d "$ANDROID_HOME/platforms/android-34" ]; then
  SDKM=$(ls "$ANDROID_HOME"/cmdline-tools/*/bin/sdkmanager | tail -1)
  (yes || true) | "$SDKM" --sdk_root="$ANDROID_HOME" --licenses > /dev/null
  "$SDKM" --sdk_root="$ANDROID_HOME" "platforms;android-34" "build-tools;34.0.0" > /dev/null
fi
echo "sdk.dir=$ANDROID_HOME" > android/local.properties

# 3. Build both flavors (the wrapper brings its own Gradle 8.7)
build() { (cd android && ./gradlew --no-daemon :app:assembleTvRelease :app:assembleRemoteRelease); }
build || { echo "Building failed. Trying once more, in case it was only a download..."; sleep 15; build; }

# 4. Sign (N5: the password lives in a chmod 600 file or in the environment, never in git)
if [ -z "${KEYSTORE_FILE:-}" ]; then
  KEYSTORE_FILE="$TOOLS/keystore.jks"
  if [ ! -f "$KEYSTORE_FILE" ]; then
    (umask 077 && head -c 24 /dev/urandom | base64 > "$TOOLS/keystore.pass")
    KEYSTORE_PASSWORD="$(cat "$TOOLS/keystore.pass")"; export KEYSTORE_PASSWORD
    keytool -genkeypair -keystore "$KEYSTORE_FILE" -alias balloonblitz -keyalg RSA -keysize 2048 -validity 10000 \
      -storepass:env KEYSTORE_PASSWORD -keypass:env KEYSTORE_PASSWORD -dname "CN=Balloon Blitz, O=mtabrzai" > /dev/null
  fi
  KEYSTORE_PASSWORD="$(cat "$TOOLS/keystore.pass")"
fi
export KEYSTORE_PASSWORD
mkdir -p apk
for flavor in tv remote; do
  "$BT/zipalign" -f 4 "android/app/build/outputs/apk/$flavor/release/app-$flavor-release-unsigned.apk" "$TOOLS/$flavor-aligned.apk"
  "$BT/apksigner" sign --ks "$KEYSTORE_FILE" --ks-pass env:KEYSTORE_PASSWORD --key-pass env:KEYSTORE_PASSWORD \
    --out "apk/balloon-blitz-$flavor.apk" "$TOOLS/$flavor-aligned.apk"
  rm -f "apk/balloon-blitz-$flavor.apk.idsig"
  echo "signed apk/balloon-blitz-$flavor.apk"
done

# 5. Check what came out
bash tools/verify-apks.sh
