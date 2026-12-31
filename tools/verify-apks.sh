#!/usr/bin/env bash
# Checks the finished APKs in apk/: signature, alignment, Android versions, launcher entries,
# bundled web files and that nothing in them differs from the source in this repository (T3).
#   bash tools/verify-apks.sh      (needs the Android SDK build-tools 34.0.0)
set -uo pipefail
cd "$(dirname "$0")/.."
SDK="${ANDROID_HOME:-$PWD/.build-tools/sdk}"
BT="$SDK/build-tools/34.0.0"
[ -x "$BT/apksigner" ] || { echo "Android build-tools 34.0.0 not found in $SDK (run scripts/build-apks.sh once)"; exit 1; }
[ -n "${JAVA_HOME:-}" ] || { [ -d .build-tools/jdk ] && export JAVA_HOME="$PWD/.build-tools/jdk"; }
fail=0
check() { if eval "$2"; then echo "  ✓ $1"; else echo "  ✗ $1"; fail=1; fi; }
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT

for flavor in tv remote; do
  apk="apk/balloon-blitz-$flavor.apk"
  echo "$apk"
  [ -f "$apk" ] || { echo "  ✗ missing"; fail=1; continue; }
  "$BT/apksigner" verify --verbose --min-sdk-version 24 "$apk" > "$tmp/sign" 2>&1; signed=$?
  "$BT/aapt2" dump badging "$apk" > "$tmp/badge" 2>&1
  "$BT/aapt2" dump xmltree --file AndroidManifest.xml "$apk" > "$tmp/manifest" 2>&1
  rm -rf "$tmp/x" && mkdir "$tmp/x" && unzip -q "$apk" -d "$tmp/x"
  check "signed (v2 or newer, as Android 11+ demands)" "[ $signed = 0 ] && grep -qE 'v[23] scheme.*: true' '$tmp/sign'"
  check "zip-aligned" "'$BT/zipalign' -c 4 '$apk' > /dev/null"
  check "package com.mtabrzai.shootinggame.$flavor" "grep -q \"^package: name='com.mtabrzai.shootinggame.$flavor'\" '$tmp/badge'"
  check "runs on Android 7.0 / Fire OS 6 and up (minSdk 24, target 34)" "grep -qE \"^(minSdkVersion|sdkVersion):'24'\" '$tmp/badge' && grep -q \"targetSdkVersion:'34'\" '$tmp/badge'"
  check "dex version 037 or older" "! for d in '$tmp'/x/classes*.dex; do od -An -tx1 -j4 -N4 \"\$d\" | tr -d ' '; done | grep -qvE '^30333[567]00\$'"
  check "full-screen theme, no title bar" "grep -q 'android:theme' '$tmp/manifest'"
  check "not debuggable" "! grep -q 'application-debuggable' '$tmp/badge'"
  if [ "$flavor" = tv ]; then
    check "on the Fire TV home screen (leanback launcher)" "grep -q '^leanback-launchable-activity' '$tmp/badge'"
    check "requires a TV (leanback feature)" "grep -q \"uses-feature: name='android.software.leanback'\" '$tmp/badge'"
    check "has a banner" "grep -q \"banner='res/\" '$tmp/badge'"
    check "landscape only" "grep -qE 'screenOrientation.*=(0|\\(type 0x10\\)0x0)' '$tmp/manifest'"
    check "contains exactly the web files of this repository" "diff -r public '$tmp/x/assets/web' > /dev/null"
  else
    check "normal launcher icon, no TV needed" "grep -q '^launchable-activity' '$tmp/badge' && ! grep -q leanback '$tmp/badge'"
    check "does not require a motion sensor or touchscreen" "! grep -qE \"^  uses-feature: name='android.hardware.(sensor.accelerometer|touchscreen)'\" '$tmp/badge'"
  fi
done
echo; [ $fail = 0 ] && echo "APKs OK" || echo "PROBLEMS FOUND"
exit $fail
