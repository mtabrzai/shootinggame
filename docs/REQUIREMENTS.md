# Balloon Blitz — Fire TV + Phone Remote Shooting Game

## Exhaustive Requirements Specification

---

## 1. Vision & Concept

**Balloon Blitz** is a couch party game for **Amazon Fire TV** controlled by one or more
**Android phones** over the same Wi-Fi.

- The **TV** shows a big, juicy, neon arcade scene: a starry gradient night sky with
  parallax clouds, and **balloons that drift down from the top of the screen**.
- At the **bottom center of the TV screen sits a static cannon** (a "shooting machine")
  that only **rotates left/right** around its base pivot.
- The **phone is held horizontally (landscape)**. Tilting the phone **left rotates the
  cannon left**; tilting **right rotates the cannon right**. A big on-screen **SHOOT
  button** fires a projectile.
- Popping balloons scores points; missed balloons that escape past the bottom cost a life.
  Waves get faster and denser. High score persists on the TV.

Two installable apps come out of one project:

| App | Installed on | Role |
|---|---|---|
| **Balloon Blitz TV** (`...shootinggame.tv`) | Fire TV / Fire TV Stick | Shows on the TV home screen (leanback launcher), hosts the game server in-process, renders the game |
| **Balloon Blitz Remote** (`...shootinggame.remote`) | Android phone | Discovers the TV on the LAN, pairs with a 4-letter room code, sends tilt + shoot input |

---

## 2. Functional Requirements

### 2.1 TV app (game / display)

- **F1** Leanback launcher category + `android.software.leanback` feature **required** +
  320×180 banner, landscape only, so the app appears on the Fire TV home row.
- **F2** On launch it immediately shows a **lobby screen** (never a blank screen) with a
  big 4-letter **room code**, the TV's name, and a list of connected players.
- **F3** Hosts an in-process server: **HTTP** (static web assets) + **WebSocket** (game
  protocol) on one TCP port + **UDP discovery responder** on port **8772**. The TV loads
  `http://127.0.0.1:<port>/` in a full-screen WebView.
- **F4** Game loop runs **server-side at 60 Hz**; state is broadcast to all clients every
  tick (30 Hz is the minimum acceptable; 60 Hz target).
- **F5** Screens: **Lobby → Countdown → Playing → Wave banner → Game Over → Restart**.
  Any connected remote (or the TV remote's OK/DPAD) can start/restart.
- **F6** Waves: each wave spawns balloons from the top with random x, size, color, drift
  (wind), and fall speed; wave N increases count, speed, and introduces special balloons.
- **F7** Balloon types:
  - **Normal** (10 pts) — common colors.
  - **Gold** (50 pts) — rare, fast, shiny.
  - **Bomb** (black with skull) — popping it costs a life and shakes the screen; avoid it.
  - **Heart** (rare) — restores one life when popped.
- **F8** Lives: start with **3**. A balloon (not a bomb) that crosses the bottom edge
  costs 1 life. 0 lives → Game Over with final score, pops, accuracy, best combo, and
  best score; best score persists in SharedPreferences.
- **F9** Cannon: pivot fixed at bottom-center of the screen; angle range **−80° … +80°**
  from vertical; smooth easing toward the target angle driven by remote tilt; **fire
  cooldown ~250 ms**; recoil animation + muzzle flash on every shot; max **3 projectiles
  in flight** per player.
- **F10** Projectiles travel straight along the cannon angle at fixed speed, despawn at
  screen edges; circle-vs-circle collision vs balloons; popping spawns a **particle burst +
  shockwave ring + floating score text** and a pop sound.
- **F11** Combo system: pops within 1.2 s of each other increment a combo; combo ≥ 3 plays a
  chime and multiplies points (×1, ×2, ×3, ×5 at combo 3/5/8/12+). Combo shown on HUD.
- **F12** Multiplayer (co-op): every paired remote shares the one cannon. **Tilt from any
  remote rotates it** (last input wins, smoothed); **any remote can shoot**. Each player's
  pops are credited to **their own score**, shown on a TV scoreboard with their name and
  color. Max 4 remotes; extra remotes join as spectators (can still watch, shown in lobby).
- **F13** Pause: any remote (or TV remote) can pause/resume; overlay on TV.
- **F14** Audio: fully synthesized with WebAudio (no asset files) — shoot zap, pop pop,
  gold shimmer, bomb explosion, heart chime, combo chime, wave-start horn, game-over
  sting, lobby join blip. Mute toggle on TV HUD and on each remote.
- **F15** Native CONNECT screen (full-screen overlay with server address + CONNECT +
  error + loading spinner) shown on first launch, on load error, via MENU key, and via a
  ⚙ button injected into the page. Never exits the activity on cancel.
- **F16** TV remote (DPAD) support: LEFT/RIGHT nudge the cannon angle, OK/CENTER fires,
  MENU opens the connect overlay, BACK pauses.

### 2.2 Remote (phone) app

- **F17** Plain launcher icon (no leanback requirement), works in **portrait or
  landscape**, but tilt control is designed for **landscape (horizontal hold)**.
- **F18** Discovery: on launch, broadcasts a UDP probe (`BALLOONBLITZ_DISCOVER 1`) to
  `255.255.255.255:8772` and the subnet broadcast address (with a
  `WifiManager.MulticastLock`); the TV replies `BALLOONBLITZ 1 <ip> <port> <name>`.
  Found TVs are listed; tap to select, or manually enter `IP:PORT`.
- **F19** Pairing: after connecting, the phone loads `http://<tv-ip>:<port>/remote` in its
  WebView, enters a **name** (optional, default "Player N") and the **4-letter room
  code** shown on the TV; on success it becomes a controller.
- **F20** Controls on the remote page:
  - **Tilt**: native accelerometer/rotation-vector read, remapped to **screen space** so it
    works in any orientation; pushed into the WebView via
    `evaluateJavascript("window.__bbTilt(<deg>)")` at ~30 Hz. Landscape hold left/right
    maps to cannon −/+. A small live tilt indicator is drawn on the remote.
  - **SHOOT button**: big round button, bottom-right; tap to fire; **hold-to-fire**
    respects the server-side cooldown; haptic `Vibrator` buzz on each shot and on pops
    (events pushed to the phone via `window.__bbEvent(...)`).
  - Also on-screen ◀ ▶ buttons as a fallback for phones without usable sensors, and a
    **keyboard/slider** fallback: drag anywhere on the aim area.
- **F21** Remote HUD: connection status, room code, your name/color/score/combo, wave,
  lives, mute toggle, disconnect button.
- **F22** Reconnect: if the WebSocket drops, the remote shows a reconnecting state and
  re-joins the room automatically; if the TV is gone, back to discovery.

### 2.3 Networking & protocol

- **F23** LAN only, cleartext HTTP (`usesCleartextTraffic=true`), `INTERNET` permission.
  No internet dependency, no accounts, no cloud.
- **F24** UDP discovery on **8772**; room code is **never** broadcast — only exchanged
  inside the WebSocket session.
- **F25** Protocol: JSON over WebSocket.
  - Client → server: `{t:'hello', role:'display'|'remote', room, name}`,
    `{t:'tilt', a: <degrees −80..80>}`, `{t:'shoot'}`, `{t:'a', a:'start'|'restart'|'pause'|'mute'}`,
    `{t:'ping', ts}`.
  - Server → client: `{t:'welcome', room, you, role, w, h}`, `{t:'err', msg}`,
    `{t:'lobby', players:[...], room}`, 60 Hz `{t:'s', ...}` state (cannon angle, projectiles,
    balloons, scores, wave, lives, combo, phase), `{t:'e', k:'pop'|'shoot'|'wave'|'over'|'join'|'life'|..., ...}` events, `{t:'pong', ts}`.
- **F26** The same protocol and simulation are implemented **twice and kept in sync**:
  `server.js` (Node, for browser/dev play) and the Java `MiniServer` inside the TV APK
  (with a `main()` + file-based asset source so it runs on a plain JVM for tests).
- **F27** HTTP server serves the bundled `web/` assets with correct MIME types, blocks
  path traversal, answers `/healthz`, and serves `/` (TV game) and `/remote` (phone UI).

---

## 3. Visual & Experience Requirements (the "very appealing" part)

- **V1** **Neon night-sky theme**: deep indigo→violet vertical gradient, twinkling
  parallax **starfield** (3 layers), slow-drifting translucent **clouds**, and a soft
  glowing **horizon glow** at the bottom. Optional subtle shooting-star.
- **V2** **Balloons**: glossy radial-gradient spheres with a specular highlight, a knot,
  and a wavy string; slight squash-and-stretch wobble as they fall; gentle sway from wind;
  color palette: red, orange, yellow, green, cyan, blue, magenta, pink; **gold balloons
  shimmer**; bombs are matte black with a white skull and a blinking fuse spark; hearts
  pulse.
- **V3** **Cannon**: chunky cartoon turret on a fixed base at bottom-center — rounded
  barrel with metallic gradient and neon rim light, rotating smoothly around the pivot,
  recoil kick on fire, **muzzle flash** (starburst) + smoke puff, subtle idle bob.
- **V4** **Projectiles**: glowing tracer orbs with a short trail and additive glow.
- **V5** **Pop effects**: 14–22 colored particles with gravity, an expanding **shockwave
  ring**, a quick white flash, **floating "+10" score text** that rises and fades, and
  **screen shake** proportional to combo (bombs shake hard). Combo ≥ 5 triggers a brief
  radial "combo burst" behind the pop.
- **V6** **HUD** (top bar on TV): score (big, glowing), best score, wave number, lives as
  hearts, combo meter with multiplier, mute icon. Right side: player scoreboard (colored
  name + score per remote).
- **V7** **Screens**: lobby shows a huge room code in a glowing card, TV name, animated
  balloon decorations, and the connected-player chips; countdown is a big 3-2-1-GO with
  scale animation; wave banners slide in ("WAVE 3 — GOLD RUSH"); game over is a centered
  glass panel with stats and a pulsing "TAP SHOOT / PRESS OK TO PLAY AGAIN" hint.
- **V8** **Motion**: everything eased (no linear jumps); cannon eases to tilt target;
  balloons bob; particles have drag; banners use cubic-bezier overshoot. Screen shake
  decays exponentially.
- **V9** **Remote page look**: dark glassy controller — top status pill (TV name, room,
  latency), center **aim pad** showing a live cannon-angle arc + tilt needle, bottom-right
  huge circular **SHOOT** button with press animation, bottom-left small ◀ ▶ buttons,
  top-right mute + disconnect. Big enough touch targets (≥ 64 dp). Haptic feedback on
  shoot and on pop events.
- **V10** **Old-WebView-safe CSS** (Fire OS 6 Chromium): no `inset`, no `100dvh`, no
  `clamp()`, no flex `gap` without fallback; `[hidden]{display:none!important}`; use
  px/rem and explicit fallbacks. Canvas 2D only (no WebGL dependency).
- **V11** **Performance**: 60 fps on Fire TV Stick (Gen 1 class hardware): capped particle
  counts, object pooling for particles/projectiles/texts, no per-frame allocations in hot
  loop, `requestAnimationFrame` rendering with interpolation of server state.

---

## 4. Non-Functional Requirements

- **N1** Min SDK **24** (Fire OS 6 = API 25 OK), target/compile SDK **34**, JVM target
  **17**, AGP 8.1.x, Kotlin 1.9.x, Gradle 8.7.
- **N2** Input latency on LAN: tilt→cannon visible change **< 50 ms** (input sent
  immediately, not batched with the 60 Hz frame).
- **N3** Works with **no internet**; all assets bundled; audio synthesized.
- **N4** Up to **4 remotes + 1 display** in one room; server tick 60 Hz; state frame kept
  small (< 4 KB typical).
- **N5** Secure by default: LAN only, no exposure beyond the local network; no secrets in
  the repo; signing keystore password stored in a `chmod 600` file, never committed.
- **N6** Sideloadable: release APKs signed (debug-style self-signed key is fine), zipaligned,
  verified with `apksigner verify`; dex header `037` (minSdk 24).

---

## 5. Architecture

One Gradle project under `android/` with two product flavors, exactly per the proven
pattern:

```
shootinggame/
├── docs/REQUIREMENTS.md          ← this document
├── public/                       ← shared web layer (served by Node server AND bundled into the TV APK)
│   ├── index.html                ← TV game (canvas)
│   ├── remote.html               ← phone controller
│   ├── css/style.css
│   ├── js/game.js                ← TV renderer + interpolation
│   ├── js/remote.js              ← remote UI + input
│   └── js/proto.js               ← shared protocol constants
├── server.js                     ← Node dev server (HTTP+WS+UDP) mirroring the Java server
├── android/                      ← one Gradle project, two flavors
│   ├── app/src/main/             ← shared code + manifest
│   ├── app/src/tv/               ← leanback manifest + banner, assets/web ← copied from public/
│   ├── app/src/remote/           ← phone manifest
│   └── app/src/main/java/...     ← MainActivity, MiniServer (HTTP+WS+UDP+sim), SensorBridge, WebInterface
├── test/smoke.mjs                ← WebSocket smoke suite run against Node server AND Java MiniServer
├── scripts/build-apks.sh         ← sandbox build recipe (JDK17 + SDK + Gradle + sign)
└── apk/                          ← signed APKs committed for sideload (GitHub releases may be blocked)
```

- **TV app hosts everything in-process**: `MiniServer` starts in `MainActivity`, then the
  WebView loads `http://127.0.0.1:<port>/`. A room code is generated and shown in the lobby
  immediately.
- **Phone discovers the TV** via UDP broadcast; pairs with the room code over WebSocket.
- **Tilt is read natively** (accelerometer + rotation vector, remapped by display rotation)
  and pushed into the page via `evaluateJavascript("window.__bbTilt(...)")` — because
  `deviceorientation` is blocked on insecure http origins in Android WebView.
- **WebView pitfalls honored**: full native CONNECT overlay; `[hidden]` CSS guard; no
  modern CSS; `mediaPlaybackRequiresUserGesture=false` + AudioContext resume on start.

---

## 6. Testing & Verification

- **T1** Smoke suite (`test/smoke.mjs`, Node `ws` clients) against **both** `server.js` and
  the Java `MiniServer` run on the JVM: `/healthz`, page serving, path-traversal block,
  hello/welcome, wrong-room error, room join, lobby player list, start → state frames,
  tilt → cannon angle changes, shoot → projectile + cooldown, balloon hit → score/pop
  event, balloon escape → life loss, bomb → life loss + shake event, game over +
  restart, pause, multi-remote per-player scores, disconnect cleanup.
- **T2** Headless page check (jsdom or minimal stubs): no JS errors on load of both pages;
  lobby visible; `[hidden]` handling correct.
- **T3** APK verification: `apksigner verify`, `aapt2 dump badging` (leanback feature only
  on tv flavor), `aapt2 dump xmltree` for the remote manifest override, dex version `037`,
  `assets/web/*` present inside the tv APK.
- **T4** Manual checklist for the user: install both APKs, same Wi-Fi, open TV app → room
  code, open phone app → auto-discover → enter code → tilt phone in landscape → cannon
  rotates, SHOOT button pops balloons, hearts/lives/waves/game-over work, TV remote
  DPAD works.

---

## 7. Delivery

- Branch `vibe/balloon-blitz-902a0c` (or an updated targeted PR branch if one exists),
  draft PR in `mtabrzai/shootinggame`.
- Signed APKs committed under `apk/` (`balloon-blitz-tv.apk`, `balloon-blitz-remote.apk`)
  and linked in the PR body with `raw.githubusercontent.com` URLs (GitHub Releases may be
  blocked). Note in the PR: changing the signing key requires uninstalling the old app first.
- `local.properties`, `build/`, keystore files in `.gitignore`.
