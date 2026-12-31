// Installs the committed release APKs as they are and plays with them. (Release builds have no page debugging: we look from outside.)
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
const WebSocket = createRequire(process.cwd() + '/')('ws');
const kind = process.argv[2], out = process.argv[3]; fs.mkdirSync(out, { recursive: true });
const lines = []; const say = (...a) => { const s = a.map((x) => typeof x === 'string' ? x : JSON.stringify(x)).join(' '); console.log(s); lines.push(s); fs.writeFileSync(out + '/report.txt', lines.join('\n') + '\n'); };
const ok = (c, name, extra) => say((c ? 'PASS  ' : 'FAIL  ') + name + (extra === undefined ? '' : '   ' + JSON.stringify(extra)));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const adb = (...a) => execFileSync('adb', a, { maxBuffer: 1 << 28 }).toString();
const sh = (c) => { try { return adb('shell', c); } catch (e) { return 'ERR ' + (e.stdout || '') + (e.stderr || ''); } };
let n = 0; const shot = (name) => fs.writeFileSync(`${out}/${String(++n).padStart(2, '0')}-${name}.png`, execFileSync('adb', ['exec-out', 'screencap', '-p'], { maxBuffer: 1 << 28 }));
const poll = async (f, ms = 15000) => { const end = Date.now() + ms; let v; while (Date.now() < end) { try { v = await f(); if (v) return v; } catch { v = false; } await sleep(300); } return v; };
process.on('uncaughtException', (e) => { say('SCRIPT ERROR ' + (e.stack || e)); try { shot('at-error'); } catch { } process.exit(1); });
const TV = 'com.mtabrzai.shootinggame.tv', RM = 'com.mtabrzai.shootinggame.remote', ACT = '/com.mtabrzai.shootinggame.MainActivity';
const sum = (f) => createHash('sha256').update(fs.readFileSync(f)).digest('hex').slice(0, 16);
const client = (hello) => new Promise((res, rej) => { const ws = new WebSocket('ws://127.0.0.1:8772/ws'), c = { ws, st: null, ev: [], me: null, lobby: null, send: (m) => ws.send(JSON.stringify(m)) }; ws.on('open', () => c.send(hello)); ws.on('error', rej); ws.on('message', (d) => { const m = JSON.parse(d); if (m.t === 'welcome') { c.me = m; res(c); } else if (m.t === 's') c.st = m; else if (m.t === 'e') c.ev.push(m); else if (m.t === 'lobby') c.lobby = m; else if (m.t === 'err') rej(new Error(m.msg)); }); });
say('Android', sh('getprop ro.build.version.release').trim(), 'API', sh('getprop ro.build.version.sdk').trim());
say('tv apk', sum('apk/balloon-blitz-tv.apk'), adb('install', '-r', 'apk/balloon-blitz-tv.apk').trim().split('\n').pop());
adb('logcat', '-c'); sh(`am start -n ${TV}${ACT}`); await sleep(7000); adb('forward', 'tcp:8772', 'tcp:8772');
const eye = await poll(() => client({ t: 'hello', role: 'display' }), 30000); const room = eye.me.room; ok(/^[A-Z2-9]{4}$/.test(room), 'the release TV app runs its game', [room, eye.me.tv]); shot('lobby');
let refused = ''; await client({ t: 'hello', role: 'remote', room: room === 'AAAA' ? 'BBBB' : 'AAAA', name: 'x' }).catch((e) => { refused = e.message; }); ok(/No room/.test(refused), 'a wrong code is refused', refused);
if (kind === 'tv') {
  const ph = await client({ t: 'hello', role: 'remote', room, name: 'Sam' }); ph.send({ t: 'a', a: 'start' }); ok(await poll(() => eye.st && eye.st.ph === 2 && eye.st.bl.length, 12000), 'a phone joins and starts the game');
  const end = Date.now() + 16000; let snapped = false; // aim at the lowest balloon and shoot, like a player
  while (Date.now() < end) { const b = eye.st.bl.filter((x) => x[4] !== 2).sort((p, q) => q[2] - p[2])[0]; if (b) { const a = Math.atan2(b[1] - 960, 1030 - b[2]) * 180 / Math.PI; ph.send({ t: 'tilt', a, m: 1 }); ph.send({ t: 'shoot', a }); } await sleep(260); if (!snapped && Date.now() > end - 9000) { snapped = true; shot('playing'); } }
  ok(eye.st.to > 0, 'balloons pop and score', { score: eye.st.to, pops: eye.ev.filter((e) => e.k === 'pop').length, lives: eye.st.lv }); ph.ws.close(); ok(await poll(() => eye.st.ph === 3 || eye.st.ph === 4, 6000), 'the game waits when the phone leaves', eye.st.ph); shot('paused');
} else {
  say('phone apk', sum('apk/balloon-blitz-remote.apk'), adb('install', '-r', 'apk/balloon-blitz-remote.apk').trim().split('\n').pop()); sh(`am start -n ${RM}${ACT}`); await sleep(2500);
  const ui = () => { sh('rm -f /sdcard/u.xml; uiautomator dump /sdcard/u.xml'); return sh('cat /sdcard/u.xml'); };
  const box = (re) => { const m = ui().match(re); return m && [(+m[1] + +m[3]) / 2, (+m[2] + +m[4]) / 2].map(Math.round).join(' '); };
  const hint = await poll(() => box(/text="GOT IT"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/i), 6000); say('Android\'s full screen hint:', hint ? 'shown, tapping GOT IT' : 'not shown'); if (hint) { shot('hint'); sh('input tap ' + hint); await sleep(1200); }
  const tv = await poll(() => box(/content-desc="Play on [^"]*"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/), 30000); ok(tv, 'the release phone app finds the TV by itself'); shot('finds-the-tv'); sh('input tap ' + tv);
  const keyAt = async (c) => poll(() => box(new RegExp(`text="${c}"[^>]*class="android.widget.Button"[^>]*bounds="\\[(\\d+),(\\d+)\\]\\[(\\d+),(\\d+)\\]"`)), 20000); await keyAt('A'); shot('code-keys');
  for (const c of room) { const at = await keyAt(c); if (!at) say('no key ' + c); else sh('input tap ' + at); await sleep(300); }
  ok(await poll(() => eye.lobby && eye.lobby.players.some((p) => /^Player/.test(p.name)), 12000), 'tapping in the room code joins the game', eye.lobby && eye.lobby.players.map((p) => p.name)); await sleep(3500); shot('controller');
  adb('emu', 'sensor', 'set', 'acceleration', '8.5:4.9:0'); ok(await poll(() => eye.st && eye.st.ang > 20, 9000), 'leaning the phone turns the cannon', eye.st && eye.st.ang); shot('leaning');
}
const crash = adb('logcat', '-d').split('\n').filter((x) => /FATAL EXCEPTION|Fatal signal/.test(x) && !/FastMixer/.test(x) || (/AndroidRuntime/.test(x) && /shootinggame/.test(x))); ok(!crash.length, 'no crashes', crash.slice(0, 4)); say('done'); process.exit(0);
