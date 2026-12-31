# Balloon Blitz — Fire TV + Phone Remote Shooting Game

## Requirements Specification

> Version 2.0. The numbers (F1, V1, N1, T1…) are stable: code comments and tests refer to them.

---

## 1. Vision & Concept

**Balloon Blitz** is a couch party game for **Amazon Fire TV** controlled by one or more
**Android phones** over the same Wi-Fi.

- The **TV** shows a big, juicy, neon arcade scene: a starry gradient night sky with
  parallax clouds, and **balloons that drift down from the top of the screen**.
- At the **bottom center of the TV screen sits a static cannon** (a "shooting machine")
  that only **rotates left/right** around its base pivot.
- The **phone is held horizontally (landscape)**. Tilting the phone **left rotates the
  cannon left**; tilting **right rotates the cannon right**, whichever way round the phone
  is held. A big on-screen **SHOOT button** fires a projectile.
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
  320×180 banner, landscape only, full screen without a title bar, so the app appears on
  the Fire TV home row.
- **F2** On launch it immediately shows a **lobby screen** (never a blank screen) with a
  big 4-letter **room code**, the TV's name, four player slots, a **QR code** that opens the
  controller in any phone's browser, the TV's address, and a legend of the balloons. The
  cannon already follows the phones, so players can try their tilt.
- **F3** Hosts an in-process server: **HTTP** (static web assets) + **WebSocket** (game
  protocol) on one TCP port (**8772**, or any free port if that one is taken) + **UDP
  discovery responder** on port **8772**. The TV loads `http://127.0.0.1:<port>/` in a
  full-screen WebView.
- **F4** Game loop runs **server-side at 60 Hz**; state is broadcast to the TV every tick and
  to phones every second tick (30 Hz is the minimum acceptable). Sending never blocks the
  loop: a client that cannot keep up skips frames and is finally dropped.
- **F5** Screens: **Lobby → Countdown → Playing → Wave banner → Game Over → Restart**.
  Any connected remote (or the TV remote's OK) can start/restart. Restarting needs a fresh
  press and is ignored for the first **1.5 s** after game over, so a held SHOOT button never
  skips the result. A paused or finished game can be left for the lobby.
- **F6** Waves: each wave spawns balloons from the top with random x, size, color, drift
  (wind), and fall speed; wave N increases count and speed. Every extra phone adds 35 %
  more balloons (but not more bombs). The banner always tells the truth about the wave:

  | Wave | Banner | What is special |
  |---|---|---|
  | 1 | POP THEM ALL! | plain balloons only |
  | 2 | GOLD IS WORTH 50 | gold appears (at least one) |
  | 3 | DON'T SHOOT THE BOMBS | bombs appear (at least one) |
  | every 5th | BOMB WAVE | one in three is a bomb |
  | every 4th | GOLD RUSH | 40 % gold |
  | every 7th | STORMY SKIES | strong wind |
  | every 6th | SPEED ROUND | faster, but fewer |

  Clearing a wave pays the team **20 × wave** points, doubled when nothing was missed and no
  bomb was hit (PERFECT!).
- **F7** Balloon types:
  - **Normal** (10 pts) — common colors.
  - **Gold** (50 pts) — rare, small, fast, shiny, with a star.
  - **Bomb** (black with skull) — popping it costs a life and shakes the screen; avoid it.
    Grazing its edge does not set it off.
  - **Heart** (rare, heart-shaped) — restores one life when popped; never appears while all
    lives are full.
- **F8** Lives: start with **3**, at most **5**. A normal or gold balloon that crosses the
  bottom edge costs 1 life; bombs and hearts may fall past for free. 0 lives → Game Over with
  final score, wave, pops, accuracy (pops ÷ shots), best combo, best score and a line per
  player; best score persists in SharedPreferences.
- **F9** Cannon: pivot fixed at bottom-center of the screen; angle range **−80° … +80°**
  from vertical; smooth easing toward the target angle driven by remote tilt; **fire
  cooldown ~250 ms**; recoil animation + muzzle flash on every shot; max **3 projectiles
  in flight** per player. A dotted aim line shows where it points.
- **F10** Projectiles travel straight along the shooter's aim at fixed speed, despawn at
  screen edges; circle-vs-circle collision vs balloons; popping spawns a **particle burst +
  shockwave ring + floating score text** and a pop sound.
- **F11** Combo system: pops within 1.2 s of each other increment a combo; it ends by itself
  after 1.2 s without a pop. Points are multiplied ×2 from 3 pops, ×3 from 5, ×4 from 8 and
  ×5 from 12, with a chime at each step. Combo, multiplier and remaining time shown on HUD.
- **F12** Multiplayer (co-op): every paired remote shares the one cannon. **Tilt from any
  remote rotates it** (last input wins, smoothed); **any remote can shoot**.
  - "Last input" means a real movement: a phone takes the cannon over once it has moved
    **6°** since it last had it. Sensor noise from a phone lying still never disturbs the aim.
    Buttons, dragging and the TV remote always count.
  - A shot flies where the *shooter's* phone points; the cannon snaps there. Each player's aim
    is drawn in their own color, so several people can play at the same time.
  - Each player's pops are credited to **their own score**, shown on a TV scoreboard with
    their name and color. The big score is the team's: all pops plus wave bonuses.
  - Max 4 remotes; extra remotes join as spectators (live picture on their phone, counted in
    the lobby) and get the next free seat automatically.
- **F13** Pause: any remote (or TV remote) can pause/resume; overlay on TV with the room code,
  so others can still join. The game also pauses by itself when the last phone drops out and
  when the TV shows something else: another app, the CONNECT screen, or nothing because its
  page has to be reloaded.
- **F14** Audio: fully synthesized with WebAudio (no asset files) — shoot zap, pop (one note
  higher with every pop of a combo), gold shimmer, bomb explosion, heart chime, combo chime,
  wave-start horn, wave-clear and record fanfares, game-over sting, lobby join blip, and light
  background music. Mute toggle on the TV (UP on the TV remote) and on each remote; music can
  be switched off separately in the phone's settings.
- **F15** Native CONNECT screen (full-screen overlay with server address + CONNECT +
  error + loading spinner) shown while loading, on load error, via MENU key, and via a
  ⚙ button injected into the page. Never exits the activity on cancel.
- **F16** TV remote (DPAD) support: holding LEFT/RIGHT swings the cannon, OK/CENTER fires
  (hold to keep firing), UP toggles the sound, MENU opens the connect overlay, BACK pauses;
  from pause or game over BACK goes to the lobby, and pressing it twice there leaves the app.
  Somebody with only the TV remote can play a full game and appears on the scoreboard.

### 2.2 Remote (phone) app

- **F17** Plain launcher icon (no leanback requirement). Pairing works in **portrait or
  landscape**; the controller locks the screen to **landscape (horizontal hold)** so tilting
  cannot flip it, with an upright mode in its settings.
- **F18** Discovery: while the list is open, keeps broadcasting a UDP probe
  (`BALLOONBLITZ_DISCOVER 1`) to `255.255.255.255:8772` and the subnet broadcast address
  (with a `WifiManager.MulticastLock`), plus the last TV used and now and then every address
  of the own /24, because many routers drop broadcasts between Wi-Fi devices. The TV replies
  `BALLOONBLITZ 1 <ip> <port> <name>`. Found TVs are listed; tap to select, or manually
  enter `IP:PORT` (the port may be left out). The app stays on Wi-Fi even if that has no
  internet.
- **F19** Pairing: after connecting, the phone loads `http://<tv-ip>:<port>/remote` in its
  WebView, enters a **name** (optional, default "Player N", remembered) and the **4-letter
  room code** shown on the TV on large on-screen keys; on success it becomes a controller.
- **F20** Controls on the remote page:
  - **Tilt**: native gravity sensor (accelerometer where there is none), converted to how far
    the phone leans to the side in **screen space**. The angle is the same whether the phone is
    held upright or nearly flat, and in every orientation; pushed into the WebView via
    `evaluateJavascript("window.__bbTilt(<deg>)")` at up to 50 Hz. Landscape lean left/right
    maps to cannon −/+. Sensitivity, "straight ahead" and direction can be set. A small live
    tilt indicator with a miniature of the game is drawn on the remote.
  - **SHOOT button**: big round button, bottom-right, and the whole corner around it fires too,
    so nobody has to look away from the TV; tap to fire; **hold-to-fire** respects the
    server-side cooldown; haptic `Vibrator` buzz on each shot, on pops and when a life is lost.
  - Also on-screen ◀ ▶ buttons to nudge the aim, and for phones without usable sensors (or in
    a plain browser) **drag anywhere on the aim area**.
- **F21** Remote HUD: connection status, latency, room code, your name/color/score/combo,
  wave, lives, pause, mute toggle, settings, disconnect button (two taps), and your own result
  after the game.
- **F22** Reconnect: if the WebSocket drops, the remote shows a reconnecting state and
  re-joins the room automatically with a secret token from its first visit, which restores
  name, color and score for **60 s**; if the TV is gone, back to discovery. The server drops
  silent connections after about 16 s. A TV app that was closed and is opened again within
  **30 minutes** keeps its room code, so the phones come back by themselves.

### 2.3 Networking & protocol

- **F23** LAN only, cleartext HTTP (`usesCleartextTraffic=true`), `INTERNET` permission.
  No internet dependency, no accounts, no cloud.
- **F24** UDP discovery on **8772**; room code is **never** broadcast — only exchanged
  inside the WebSocket session. A connection hears nothing at all until it has sent the right
  code. Only the TV's own screen (loopback) gets in without one.
- **F25** Protocol: JSON over WebSocket.
  - Client → server: `{t:'hello', role:'display'|'remote', room, name, tok?}`,
    `{t:'tilt', a: <degrees −80..80>, m?: 1 for buttons, dragging and the TV remote}`,
    `{t:'shoot', a?: <aim at this moment>}`,
    `{t:'a', a:'start'|'restart'|'pause'|'resume'|'lobby'|'mute'|'music'}`, `{t:'ping', ts}`.
  - Server → client: `{t:'welcome', room, you, role:'display'|'remote'|'spectator', tok, name,
    tv, addr, w, h, …}`, `{t:'err', code:'room'|'full', msg}`,
    `{t:'lobby', players:[...], room, phase, best, over, …}`, `{t:'addr', addr}` (TV only),
    `{t:'pong', ts}`, events `{t:'e', k:'join'|'leave'|'seat'|'phase'|'cd'|'wave'|'waveclear'|
    'shoot'|'pop'|'escape'|'life'|'over'|'mute'|'music', ...}`, and the state
    `{t:'s', n: <server ms>, ph, wv, lv, to: <team score>, ang, dr: <who has the cannon>,
    am:[[id, aim]], bl:[[id,x,y,r,type,color]], pr:[[id,x,y,owner]], sc:{id:score},
    cb:{id:combo}, left, shk, cd}`.
- **F26** The same protocol and simulation are implemented **twice and kept in sync**:
  `server.js` + `server/sim.mjs` (Node, for browser/dev play) and the Java `MiniServer` +
  `Game` inside the TV APK (with a `main()` + file-based asset source so it runs on a plain
  JVM for tests). `test/parity.mjs` plays the same games on both and compares every frame.
- **F27** HTTP server serves the bundled `web/` assets with correct MIME types, blocks
  path traversal, answers `/healthz`, and serves `/` (TV game) and `/remote` (phone UI).

---

## 3. Visual & Experience Requirements (the "very appealing" part)

- **V1** **Neon night-sky theme**: deep indigo→violet vertical gradient, twinkling
  parallax **starfield** (3 layers), slow-drifting translucent **clouds**, a distant
  **funfair** (big wheel, tents, string lights) under a soft **horizon glow**, and an occasional
  shooting star.
- **V2** **Balloons**: glossy radial-gradient spheres with a specular highlight, a knot,
  and a wavy string; slight squash-and-stretch wobble as they fall; gentle sway from wind;
  color palette: red, orange, yellow, green, cyan, blue, magenta, pink; **gold balloons
  shimmer**; bombs are matte black with a white skull, a red rim and a blinking fuse spark;
  hearts pulse. A balloon about to escape lights up the ground in red.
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
  top-right pause + mute + settings + disconnect. Big enough touch targets (≥ 64 dp). Haptic feedback on
  shoot and on pop events.
- **V10** **Old-WebView-safe CSS** (Fire OS 6 Chromium): no `inset`, no `100dvh`, no
  `clamp()`, no flex `gap` without fallback; `[hidden]{display:none!important}`; use
  px/rem and explicit fallbacks. Plain ES5, Canvas 2D only (no WebGL dependency). The TV
  layout is sized relative to the picture, because a Fire TV WebView is only 960×540 CSS px,
  and keeps clear of the edges a TV may cut off. Checked by `test/rules.mjs`.
- **V11** **Performance**: 60 fps on Fire TV Stick (Gen 1 class hardware): all artwork painted
  once into sprites, capped particle counts, object pooling for effects, HUD touched only when
  a value changes, `requestAnimationFrame` rendering that places everything by server time.
  If a device still cannot keep up, the picture resolution is lowered automatically.

---

## 4. Non-Functional Requirements

- **N1** Min SDK **24** (Fire OS 6 = API 25 OK; nothing newer may be used without a check, the
  build fails on lint `NewApi`), target/compile SDK **34**, JVM target **17**, AGP 8.1.x,
  Gradle 8.7 (wrapper), plain Java, no libraries. Fire OS 5 (API 22) is too old, and Vega OS
  sticks cannot run Android apps.
- **N2** Input latency on LAN: tilt→cannon visible change **< 50 ms** (input sent
  immediately, not batched with the 60 Hz frame).
- **N3** Works with **no internet**; all assets bundled; audio synthesized.
- **N4** Up to **4 remotes + 1 display** in one room; server tick 60 Hz; state frame kept
  small (< 4 KB typical).
- **N5** Secure by default: LAN only, room code needed for everything, no exposure beyond the local network; no secrets in
  the repo; signing keystore password stored in a `chmod 600` file, never committed.
- **N6** Sideloadable: release APKs signed (debug-style self-signed key is fine), zipaligned,
  verified with `apksigner verify`; dex header `037` (minSdk 24).

---

## 5. Architecture

One Gradle project under `android/` with two product flavors:

```
shootinggame/
├── docs/REQUIREMENTS.md          ← this document
├── public/                       ← shared web layer (served by the Node server AND bundled into the TV APK)
│   ├── index.html, css/tv.css    ← TV game
│   ├── remote.html, css/remote.css ← phone controller
│   ├── css/style.css             ← fonts, icons, [hidden] guard
│   ├── js/proto.js               ← shared numbers and wave recipes
│   ├── js/game.js                ← TV renderer, HUD, screens, TV remote
│   ├── js/remote.js              ← phone UI + input
│   ├── js/art.js, audio.js, qr.js ← all artwork, all sound, QR codes
│   └── fonts/, img/
├── server.js, server/sim.mjs     ← Node dev server (HTTP+WS+UDP) and the rules, mirroring the Java ones
├── android/                      ← one Gradle project (with wrapper), two flavors
│   ├── app/src/main/             ← shared code, manifest, theme, icons
│   │   └── java/.../             ← MainActivity, ConnectOverlay, Discovery, TiltMath,
│   │                               MiniServer (HTTP+WS+UDP), Game (rules), Json
│   ├── app/src/tv/               ← leanback manifest + banner; assets/web ← copied from public/
│   └── app/src/remote/           ← phone manifest
├── test/                         ← see section 6
├── scripts/build-apks.sh         ← build, sign, check (JDK 17 + SDK + Gradle wrapper)
├── scripts/gen-icons.mjs         ← paints icons and banner with js/art.js
├── tools/verify-apks.sh          ← checks the finished APKs
├── .github/workflows/build.yml   ← runs all of it on every push
└── apk/                          ← signed APKs for sideloading
```

- **TV app hosts everything in-process**: `MiniServer` starts in `MainActivity`, then the
  WebView loads `http://127.0.0.1:<port>/`. A room code is generated and shown in the lobby
  immediately.
- **Phone discovers the TV** via UDP; pairs with the room code over WebSocket.
- **Tilt is read natively** and pushed into the page via
  `evaluateJavascript("window.__bbTilt(...)")` — because `deviceorientation` is blocked on
  insecure http origins in Android WebView.
- **WebView pitfalls honored**: full native CONNECT overlay; `[hidden]` CSS guard; no
  modern CSS or JavaScript; `mediaPlaybackRequiresUserGesture=false` + AudioContext resume on
  start; the error screen survives the `onPageFinished` that follows an error; keys are taken
  before the WebView sees them; a killed page process is replaced.

---

## 6. Testing & Verification

`npm test` runs T1, T2, T5 and T6. The workflow adds T3 on every push.

- **T1** Network suite (`test/smoke.mjs`) against **both** `server.js` and the Java
  `MiniServer` on the JVM: pages, MIME types, path-traversal block, discovery without the room
  code, wrong-room error, joining, tilt → cannon (< 50 ms), TV-remote aim, shots, scores,
  pause, reconnect with score, spectators, life loss → game over → restart, 60 Hz, a jammed
  phone not freezing the others, a vanished phone dropped, a silent TV page kept for longer
  than 30 s.
- **T2** Page suite (`test/pages.mjs`) in a real Chrome against both servers: pairing on the
  on-screen keys exactly as the app opens the page, tilt direction, holding SHOOT, TV-remote
  keys, reconnect, game over with SHOOT held down, touch aiming, everything inside the screen
  at 960×540, 1280×720 and 1920×1080, every sound audible and undistorted, no JS errors.
  `test/restart.mjs`: the TV app is closed in mid-game and opened again, and everybody is back.
- **T3** APK verification (`tools/verify-apks.sh`): `apksigner verify`, zip alignment, SDK
  levels, dex version `037` or older, launcher entries, banner, landscape, theme, and
  `assets/web` identical to `public/`. Lint `NewApi` is fatal.
- **T4** Manual checklist for the user: install both APKs, same Wi-Fi, open TV app → room
  code, open phone app → TV appears → enter code → tilt phone in landscape → cannon
  rotates the same way, SHOOT button pops balloons, hearts/lives/waves/game-over work, TV
  remote DPAD works.
- **T5** Rules (`test/rules.mjs`), including the balloon types, waves, combos, co-op aiming,
  frame size, QR codes and the old-WebView limits; tilt maths in all four orientations and
  several ways of holding the phone (`test/java/TiltTest.java`).
- **T6** Parity (`test/parity.mjs`): bots play whole games on the Node rules; the recorded
  inputs replayed on the Java rules must give the same frames and events.

---

## 7. Delivery

- Everything lives on `main` of `mtabrzai/shootinggame`.
- Signed APKs committed under `apk/` (`balloon-blitz-tv.apk`, `balloon-blitz-remote.apk`)
  and linked in the README with `raw.githubusercontent.com` URLs. Changing the signing key
  requires uninstalling the old app first.
- `local.properties`, `build/`, keystore files in `.gitignore`.
