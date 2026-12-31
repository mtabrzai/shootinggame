# 🎈 Balloon Blitz

A party game for the **Fire TV**, played with your **phone**. Balloons drift down the TV screen.
Lean the phone left and right to turn the cannon, press **SHOOT** to pop them. Up to four people can
play together.

![Balloon Blitz on the TV](docs/img/tv-game.jpg)

| Shoot | Points |
|---|---|
| 🎈 Balloon | 10 |
| ⭐ Gold balloon (small and fast) | 50 |
| 💗 Heart | one extra life |
| 💣 Bomb | **don't!** It costs a life |

A balloon that gets past you costs a life too. Quick hits in a row build a combo that multiplies your
points up to five times, and clearing a wave without a single miss pays a double bonus.

## Install

There are two apps, one for each device. Both are in the [`apk`](apk) folder:

| App | Goes on | Download |
|---|---|---|
| Balloon Blitz TV | Fire TV or Fire TV Stick with Fire OS 6, 7 or 8 (see below) | [balloon-blitz-tv.apk](https://raw.githubusercontent.com/mtabrzai/shootinggame/main/apk/balloon-blitz-tv.apk) |
| Balloon Blitz Remote | Android phone (Android 7 or newer) | [balloon-blitz-remote.apk](https://raw.githubusercontent.com/mtabrzai/shootinggame/main/apk/balloon-blitz-remote.apk) |

**Phone:** open the download link on the phone and install the file. Android asks once whether your
browser may install apps.

**Fire TV:**

1. Install the free *Downloader* app from the Amazon Appstore.
2. Open *Settings → My Fire TV → Developer options → Install unknown apps* and switch Downloader on. (No
   Developer options? Open *About* and press OK on your Fire TV's name seven times. On older sticks the
   switch is called *Apps from Unknown Sources*.)
3. Type the download link for the TV app into Downloader and install it.

From a computer, `adb install apk/balloon-blitz-tv.apk` works too.

> **Some sticks can't run this.** The newest ones use Amazon's Vega OS, which does not install Android apps:
> the Fire TV Stick 4K Select (2025), the Fire TV Stick HD from 2026 and the Fire TV Stick 4K 3rd generation
> (2026). Sticks from before 2018 (Fire OS 5) are too old. The other sticks, the Cube and TVs with Fire TV
> built in are fine. *Settings → My Fire TV → About* shows which system yours has.

> **Updating:** if Android says the app could not be installed, uninstall the old version first. That
> happens when the new file was signed with a different key.

## Play

1. Open **Balloon Blitz TV**. A four-letter room code appears.
2. Open **Balloon Blitz Remote** on a phone that is on the same Wi-Fi, and tap your TV in the list.
3. Tap in the room code, hold the phone sideways and press **SHOOT**.

No app, or an iPhone? Point the camera at the QR code on the TV. The game controller opens in the
browser, and you aim with your finger instead of tilting.

![The lobby on the TV](docs/img/tv-lobby.jpg)

![The phone controller](docs/img/phone.jpg)

**On the phone:** you can fire from anywhere around the SHOOT button, so keep your eyes on the TV. Hold it
down to keep shooting. ◀ ▶ nudge the aim. The settings button (sliders) lets you set how sensitive the
tilt is and which position counts as straight ahead.

**With the TV's own remote:** ◀ ▶ aim, OK shoots, UP turns the sound on or off, BACK pauses, MENU shows the
connection.

## If something doesn't work

| Problem | Try this |
|---|---|
| The phone doesn't find the TV | Check that both are on the same Wi-Fi (not a guest network). If it still doesn't show up, type the address that is under the QR code on the TV. |
| The cannon turns the wrong way | Phone → settings → **Reverse tilt direction**. |
| The cannon isn't centred | Hold the phone the way you like, then phone → settings → **straight ahead**. |
| The phone lost the connection | It reconnects by itself and keeps your score for a minute. The game waits for you. |
| The TV app was closed by accident | Open it again. It keeps its room code for half an hour, so the phones come back by themselves. |

The game stays on your home network. It needs no internet, no account, and collects nothing.

## For developers

```bash
npm install
npm start                # the same game in a browser: prints the TV and phone addresses
npm run test:quick       # game rules, two seconds
npm test                 # everything, against both servers (needs a JDK 17+ and Google Chrome)
npm run apks             # build, sign and check both apps (needs Linux; fetches the Android SDK if missing)
```

The TV app *is* the server: it runs the game and serves the pages to itself and to the phones. The rules
exist twice, in JavaScript for development and in Java inside the TV app, and a test plays the same games
on both to make sure they never drift apart.

| Path | What |
|---|---|
| `public/` | The TV page (`index.html`, `js/game.js`) and the phone page (`remote.html`, `js/remote.js`); bundled into the TV app. `js/proto.js` holds the shared numbers and wave recipes, `js/art.js` all artwork, `js/audio.js` all sound. |
| `server.js`, `server/sim.mjs` | Development server and the game rules in JavaScript |
| `android/` | One Gradle project with two flavors, `tv` and `remote`. `Game.java` has the rules, `MiniServer.java` the server, `MainActivity.java` both apps. |
| `test/` | Rules, tilt maths, Node/Java parity, network and browser tests |
| `docs/REQUIREMENTS.md` | The full specification |

Every push runs all tests and builds the apps on GitHub ([workflow](.github/workflows/build.yml)). To
refresh the files in `apk/`, press **Run workflow** on the Actions tab, or write `[build apks]` in a commit
message.

### Keeping one signing key

Android only updates an app when the new file has the same key. Without a key of your own, every build on
GitHub makes a new one. To set one up, create it once and keep the file safe:

```bash
keytool -genkeypair -keystore balloon.jks -alias balloonblitz -keyalg RSA -keysize 2048 -validity 10000
base64 -w0 balloon.jks   # the text for the next step
```

Then add two repository secrets under *Settings → Secrets and variables → Actions*: `KEYSTORE_BASE64`
(that text) and `KEYSTORE_PASSWORD`. For builds on your own computer set `KEYSTORE_FILE` and
`KEYSTORE_PASSWORD`, or keep the `.build-tools` folder, where the script stores the key it made.

### Licences

The bundled fonts [Lilita One](public/fonts/OFL-LilitaOne.txt) and [Fredoka](public/fonts/OFL-Fredoka.txt)
are used under the SIL Open Font License.
