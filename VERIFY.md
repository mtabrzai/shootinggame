# Verification checklist — Balloon Blitz (Fire TV + phone remote)

Run the automated audit (needs the toolchain from `scripts/build-apks.sh` once):

```bash
bash tools/verify-apks.sh . mtabrzai/shootinggame vibe/balloon-blitz-902a0c
```

## 1. Source / technology audit (static)

- `android/app/build.gradle`: two product flavors `tv` / `remote` with distinct
  `applicationId`s, `compileSdk 34`, `minSdk 24`, `targetSdk 34`, JVM target 17
  (`compileOptions` `VERSION_17`), Gradle `Copy` task bundling `public/` into the
  tv flavor's `assets/web`.
- `src/tv/AndroidManifest.xml`: `LEANBACK_LAUNCHER` + required
  `android.software.leanback` + `android:banner`. `src/remote/AndroidManifest.xml`:
  plain `LAUNCHER`, **no** leanback. Shared manifest: `INTERNET`,
  `usesCleartextTraffic=true`, touchscreen `required=false`, activity `exported=true`.
- TV hosts the game server in-process (`MiniServer.java`: HTTP + WebSocket + 60 Hz sim
  + UDP discovery on 8772, dependency-free, JVM-runnable via `main()`); phone has UDP
  discovery (`Discovery.java`).
- Web: `[hidden]{display:none!important}` present; no `inset` / `100dvh` / `clamp()` /
  flex `gap`; tilt injected natively (`window.__bbTilt` + `@JavascriptInterface`), never
  relying on `deviceorientation` (dead on insecure http in WebView).
- `.gitignore` covers `android/local.properties` and build outputs.

## 2. Binary checks (per committed `apk/*.apk`)

- `apksigner verify` passes (signed; unsigned release APKs are not installable).
- `aapt2 dump badging`: tv → `leanback-launchable-activity`, required
  `android.software.leanback`, banner in manifest; remote → plain
  `launchable-activity`, **no** leanback.
- `classes.dex` header bytes 4–7 = `30 33 37 00` (dex `037`) → minSdk 24, Fire OS 6
  (API 25) OK.
- tv APK contains `assets/web/*` (all web files); remote APK dex contains the
  `Discovery` (UDP) and tilt-bridge classes.

## 3. Server + page tests

- `bash test/run-all.sh` — smoke suite (23 checks incl. UDP discovery probe) + jsdom
  page E2E (8 checks), run against **both** the Node server (`server.js`) and the Java
  `MiniServer` on the JVM: all green.

## 4. APKs available for download

- Signed APKs committed under `apk/` on the delivery branch; for each,
  `https://raw.githubusercontent.com/<owner>/<repo>/<branch>/apk/<file>.apk` returns
  HTTP 200 and its git blob SHA matches the committed file.
- README links the APKs and notes that a new signing key requires uninstalling the old
  app first.

## Red flags (audit fails)

remote flavor requiring leanback · tv missing banner/LEANBACK_LAUNCHER · dex version
> 037 with minSdk 24 · unsigned APKs · APKs not on the branch / links 404 · blank web
pages (missing `[hidden]` rule) · tilt only via `deviceorientation`.
