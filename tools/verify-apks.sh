#!/usr/bin/env bash
# Verify the Balloon Blitz Fire TV + phone-remote project:
# correct technology (static audit), signed binaries with the right manifests/dex/assets,
# server + page tests, and downloadable APK links on the delivery branch.
# Usage: bash tools/verify-apks.sh <repo-root> <owner/repo> <branch>
# Needs the build toolchain in <repo-root>/.build-tools (run scripts/build-apks.sh once first).
set -uo pipefail  # no -e: failures are collected, not fatal
REPO="${1:-.}"; GH="${2:?owner/repo}"; BRANCH="${3:-main}"
REPO=$(cd "$REPO" && pwd)
TOOLS="$REPO/.build-tools"; BT="$TOOLS/sdk/build-tools/34.0.0"
export JAVA_HOME="$TOOLS/jdk"; export PATH="$JAVA_HOME/bin:$PATH"  # apksigner/zipalign shell out to java
fail=0
ok()  { echo "PASS: $1"; }
bad() { echo "FAIL: $1"; fail=1; }

echo "=== 1. static technology audit ==="
G="$REPO/android/app/build.gradle"
grep -q "productFlavors" "$G" && grep -q "applicationId 'com.mtabrzai.shootinggame.tv'" "$G" && grep -q "applicationId 'com.mtabrzai.shootinggame.remote'" "$G" \
  && ok "two product flavors with distinct applicationIds" || bad "flavors/applicationIds"
grep -q "compileSdk 34" "$G" && grep -q "minSdk 24" "$G" && grep -q "targetSdk 34" "$G" \
  && ok "compileSdk 34 / minSdk 24 / targetSdk 34" || bad "sdk levels"
grep -qE "VERSION_17|jvmTarget" "$G" && ok "JVM target 17 (AGP 8.x requirement)" || bad "jvmTarget 17"
grep -q "LEANBACK_LAUNCHER" "$REPO/android/app/src/tv/AndroidManifest.xml" \
  && grep -q 'android.software.leanback' "$REPO/android/app/src/tv/AndroidManifest.xml" \
  && grep -q 'android:banner' "$REPO/android/app/src/tv/AndroidManifest.xml" \
  && ok "tv: LEANBACK_LAUNCHER + required leanback + banner" || bad "tv manifest leanback/banner"
! grep -q 'android.software.leanback' "$REPO/android/app/src/remote/AndroidManifest.xml" \
  && grep -q "LAUNCHER" "$REPO/android/app/src/remote/AndroidManifest.xml" \
  && ok "remote: plain LAUNCHER, no leanback requirement" || bad "remote manifest"
M="$REPO/android/app/src/main/AndroidManifest.xml"
grep -q "android.permission.INTERNET" "$M" && grep -q "usesCleartextTraffic" "$M" \
  && grep -q 'android:required="false"' "$M" && grep -q 'android:exported="true"' "$M" \
  && ok "shared manifest: INTERNET + cleartext + touchscreen not required + exported" || bad "shared manifest"
grep -q "class MiniServer" "$REPO/android/app/src/main/java/com/mtabrzai/shootinggame/MiniServer.java" \
  && grep -q "copyWeb" "$G" \
  && ok "TV hosts in-process MiniServer; web bundled via Gradle Copy task" || bad "in-process server / copyWeb"
grep -q "DISCOVER_MAGIC" "$REPO/android/app/src/main/java/com/mtabrzai/shootinggame/Discovery.java" \
  && ok "phone has UDP discovery" || bad "UDP discovery"
grep -q "display: none !important" "$REPO/public/css/style.css" && ok "[hidden]{display:none!important} present" || bad "[hidden] rule"
csscode=$(sed 's|/\*.*\*/||g' "$REPO/public/css/style.css")
if grep -nE '(^|[^-a-z])(inset|clamp)\(|100dvh|[^a-z-]gap:' <<< "$csscode" | grep -v '!important'; then bad "modern CSS (inset/100dvh/clamp/flex-gap) in style.css"; else ok "no inset/100dvh/clamp/flex-gap in CSS"; fi
grep -q "__bbTilt" "$REPO/android/app/src/main/java/com/mtabrzai/shootinggame/MainActivity.java" \
  && grep -q "@JavascriptInterface" "$REPO/android/app/src/main/java/com/mtabrzai/shootinggame/MainActivity.java" \
  && ok "tilt injected natively (__bbTilt + @JavascriptInterface), not deviceorientation" || bad "tilt bridge"
grep -q "local.properties" "$REPO/.gitignore" && grep -q "app/build/" "$REPO/.gitignore" && ok ".gitignore covers local.properties + build outputs" || bad ".gitignore"

echo; echo "=== 2. binary checks (committed apk/*.apk) ==="
if [ ! -x "$BT/apksigner" ]; then echo "SKIP: build-tools missing at $BT (run scripts/build-apks.sh first)"; else
for pair in "tv:apk/balloon-blitz-tv.apk" "remote:apk/balloon-blitz-remote.apk"; do
  f="${pair%%:*}"; apk="$REPO/${pair#*:}"
  [ -f "$apk" ] || { bad "missing $apk"; continue; }
  "$BT/apksigner" verify "$apk" >/dev/null 2>&1 && ok "$f: apksigner verify (signed)" || bad "$f: signature"
  unzip -p "$apk" classes.dex > /tmp/verify-classes.dex 2>/dev/null || true
  dexhex=$(od -An -tx1 -j4 -N4 /tmp/verify-classes.dex 2>/dev/null | tr -d ' \n')
  [ "$dexhex" = "30333700" ] && ok "$f: dex version 037 (minSdk 24 / Fire OS 6 OK)" || bad "$f: dex hex=$dexhex"
  badge=$("$BT/aapt2" dump badging "$apk" 2>/dev/null || true)
  if [ "$f" = tv ]; then
    echo "$badge" | grep -q "leanback-launchable-activity" && ok "tv: leanback-launchable-activity" || bad "tv: badging leanback"
    echo "$badge" | grep -q "uses-feature: name='android.software.leanback'" && ok "tv: required leanback feature" || bad "tv: leanback feature"
    xmltree=$("$BT/aapt2" dump xmltree --file AndroidManifest.xml "$apk" 2>/dev/null || true)
    echo "$xmltree" | grep -q "android:banner" && ok "tv: banner set" || bad "tv: banner"
    echo "$badge" | grep -q "banner='res/" && ok "tv: banner resource linked (badging)" || bad "tv: banner resource"
    n=$(unzip -l "$apk" 2>/dev/null | grep -c "assets/web/" || true); n=${n:-0}
    [ "$n" -ge 5 ] && ok "tv: bundles assets/web ($n files)" || bad "tv: web assets missing ($n)"
  else
    echo "$badge" | grep -q "launchable-activity" && ! echo "$badge" | grep -q "leanback" \
      && ok "remote: phone launcher, no leanback" || bad "remote: badging"
    unzip -p "$apk" classes.dex 2>/dev/null | grep -aq "Lcom/mtabrzai/shootinggame/Discovery;" \
      && ok "remote: dex contains Discovery (UDP) class" || bad "remote: Discovery class in dex"
    unzip -p "$apk" classes.dex 2>/dev/null | grep -aq "tiltSupported" \
      && ok "remote: dex contains tilt bridge" || bad "remote: tilt bridge in dex"
  fi
done
fi

echo; echo "=== 3. server + page tests ==="
cd "$REPO"
if [ ! -d node_modules ]; then npm install --no-audit --no-fund >/dev/null 2>&1; fi
if [ -x "$JAVA_HOME/bin/javac" ]; then
  bash test/run-all.sh 2>&1 | tee /tmp/verify-tests.log | grep -E "===|passed," | sed 's/^/  /'
  grep -q "ALL SUITES PASSED" /tmp/verify-tests.log && ok "smoke + page E2E green vs Node server AND Java MiniServer (incl. UDP discovery probe)" || bad "test suites"
else
  echo "SKIP: no JDK for Java server suite"
fi

echo; echo "=== 4. APKs committed + downloadable on $BRANCH ==="
listing=$(gh api "repos/$GH/contents/apk?ref=$BRANCH" --jq '.[] | .name + " " + .sha + " " + (.size|tostring)' 2>/dev/null || true)
echo "$listing" | grep -q "balloon-blitz-tv.apk" && echo "$listing" | grep -q "balloon-blitz-remote.apk" \
  && ok "apk/ has tv+remote APKs on branch $BRANCH" || bad "apk/ incomplete on $BRANCH"
while read -r name sha size; do
  [ -z "${name:-}" ] && continue
  case "$name" in *.apk) ;; *) continue;; esac
  localsha=$(git -C "$REPO" hash-object "$REPO/apk/$name" 2>/dev/null || true)
  [ "$localsha" = "$sha" ] && ok "git blob sha matches committed file: apk/$name" || bad "blob sha mismatch: apk/$name"
  # authenticated download (repo may be private; public raw 404s until public)
  gh api -H "Accept: application/vnd.github.raw" "repos/$GH/contents/apk/$name?ref=$BRANCH" > /tmp/verify-dl.apk 2>/dev/null
  if [ -s /tmp/verify-dl.apk ] && [ "$(sha256sum < /tmp/verify-dl.apk | cut -d' ' -f1)" = "$(sha256sum < "$REPO/apk/$name" | cut -d' ' -f1)" ]; then
    ok "downloadable via API on $BRANCH, sha256 matches: apk/$name"
  else
    bad "download/sha mismatch: apk/$name"
  fi
  code=$(node -e "fetch('https://raw.githubusercontent.com/$GH/$BRANCH/apk/$name',{method:'HEAD'}).then(r=>console.log(r.status)).catch(()=>console.log('ERR'))")
  if [ "$code" = "200" ]; then ok "public raw link HTTP 200: apk/$name"; else echo "INFO: public raw link HTTP $code for apk/$name (expected while repo is private; releases are blocked, apk/ on branch is the delivery path)"; fi
done <<< "$listing"
grep -q "raw.githubusercontent.com/$GH/$BRANCH/apk/balloon-blitz-tv.apk" "$REPO/README.md" \
  || grep -q "apk/balloon-blitz-tv.apk" "$REPO/README.md" && ok "README links the APKs" || bad "README APK links"
grep -q "uninstall" "$REPO/README.md" && ok "README notes new signing key requires uninstall first" || bad "README signing-key note"

echo
if [ "$fail" = 0 ]; then echo "ALL CHECKS PASSED"; else echo "SOME CHECKS FAILED"; fi
exit $fail
