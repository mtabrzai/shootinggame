# 🎈 Balloon Blitz — Fire TV + phone remote shooting game

Balloons drift down from the top of the **TV** screen; a cannon sits at the bottom center.
Hold your **phone horizontally**: tilt left/right to rotate the cannon, tap the big **SHOOT**
button to pop balloons. Bombs cost a life, hearts restore one, gold balloons are worth 50.
Waves get faster and denser; combos multiply your points. Up to 4 phones can join one TV
(co-op, per-player scores on the TV). See [docs/REQUIREMENTS.md](docs/REQUIREMENTS.md) for
the exhaustive spec.

## Apps

| APK | Install on | What it does |
|---|---|---|
| `apk/balloon-blitz-tv.apk` | Fire TV / Fire TV Stick | Appears on the TV home screen (leanback). Hosts the whole game server in-process (HTTP + WebSocket + UDP discovery) and renders the game. Shows a 4-letter room code. |
| `apk/balloon-blitz-remote.apk` | Android phone | Finds the TV on the same Wi-Fi automatically (UDP broadcast), pair with the room code, then tilt = aim, SHOOT button = fire, haptics on pops. |

Sideload: enable "ADB debugging"/developer options on the Fire TV, `adb install apk/balloon-blitz-tv.apk`;
on the phone just open/install `apk/balloon-blitz-remote.apk`. Both must be on the **same Wi-Fi**.
Note: if you rebuild with a different signing key, uninstall the old app first.

## Play

1. Open **Balloon Blitz TV** on the Fire TV → a room code appears.
2. Open **Balloon Blitz Remote** on your phone → it auto-discovers the TV (tap it) → enter the code.
3. Hold the phone **horizontally**. Tilt **left/right** to swing the cannon. Press **SHOOT** (hold for auto-fire).
4. TV remote works too: ◀ ▶ aim, **OK** fire/start, **MENU** reconnect screen.

## Dev

```
npm install
npm start          # Node dev server on :8080 (same game as the APKs, for browser play)
npm test           # smoke suite against a running server (BASE/ROOM env)
bash scripts/build-apks.sh   # full sandbox build of both signed APKs into apk/
```

## Layout

- `public/` — shared web layer served by the Node server and bundled into the TV APK (`index.html` TV game, `remote.html` phone controller)
- `server.js` + `server/sim.mjs` — Node mirror of the in-APK server
- `android/` — one Gradle project, `tv` + `remote` product flavors; `MiniServer.java` is a dependency-free HTTP+WebSocket+UDP+sim server (also runnable on a plain JVM via its `main()`)
- `test/smoke.mjs` — WebSocket smoke suite run against **both** servers
- `docs/REQUIREMENTS.md` — full requirements
