// Two emulators: a TV with the release TV app, a phone with the release phone app, playing together through the host.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
const WebSocket = createRequire(process.cwd() + '/')('ws');
const out = process.argv[2]; fs.mkdirSync(out, { recursive: true });
const lines = []; const say = (...a) => { const s = a.map((x) => typeof x === 'string' ? x : JSON.stringify(x)).join(' '); console.log(s); lines.push(s); fs.writeFileSync(out + '/report.txt', lines.join('\n') + '\n'); };
const ok = (c, name, extra) => say((c ? 'PASS  ' : 'FAIL  ') + name + (extra === undefined ? '' : '   ' + JSON.stringify(extra)));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const poll = async (f, ms = 15000) => { const end = Date.now() + ms; let v; while (Date.now() < end) { try { v = await f(); if (v) return v; } catch { v = false; } await sleep(300); } return v; };
let n = 0;
const device = (serial, name) => { const adb = (...a) => execFileSync('adb', ['-s', serial, ...a], { maxBuffer: 1 << 28 }).toString(); return { adb, sh: (c) => { try { return adb('shell', c); } catch (e) { return 'ERR ' + (e.stdout || '') + (e.stderr || ''); } }, shot: (t) => { try { fs.writeFileSync(`${out}/${String(++n).padStart(2, '0')}-${name}-${t}.png`, execFileSync('adb', ['-s', serial, 'exec-out', 'screencap', '-p'], { maxBuffer: 1 << 28 })); } catch (e) { say('no screenshot', String(e).slice(0, 90)); } } }; };
const tv = device('emulator-5554', 'tv'), ph = device('emulator-5556', 'phone');
process.on('uncaughtException', (e) => { say('SCRIPT ERROR ' + (e.stack || e)); tv.shot('at-error'); ph.shot('at-error'); process.exit(1); });
const TV = 'com.mtabrzai.shootinggame.tv', RM = 'com.mtabrzai.shootinggame.remote', ACT = '/com.mtabrzai.shootinggame.MainActivity';
let st = null, lobby = null, ev = [], room = '';
const watch = () => new Promise((res, rej) => { const ws = new WebSocket('ws://127.0.0.1:8772/ws'); ws.on('open', () => ws.send(JSON.stringify({ t: 'hello', role: 'display' }))); ws.on('error', rej); ws.on('close', () => { st = null; lobby = null; rej(new Error('closed')); }); ws.on('message', (d) => { const m = JSON.parse(d); if (m.t === 'welcome') { room = m.room; res(true); } else if (m.t === 's') st = m; else if (m.t === 'lobby') lobby = m; else if (m.t === 'e') ev.push(m); }); });
const players = () => lobby ? lobby.players.map((p) => p.name).filter((x) => /^Player/.test(x)) : [];
say('TV: Android', tv.sh('getprop ro.build.version.release').trim(), '| phone: Android', ph.sh('getprop ro.build.version.release').trim());
say('install', tv.adb('install', '-r', 'apk/balloon-blitz-tv.apk').trim().split('\n').pop(), ph.adb('install', '-r', 'apk/balloon-blitz-remote.apk').trim().split('\n').pop());
tv.sh(`am start -n ${TV}${ACT}`); await sleep(700); tv.shot('starting'); await sleep(9000); tv.adb('forward', 'tcp:8772', 'tcp:8772'); ok(await poll(watch, 40000), 'the TV app runs its game', room); tv.shot('lobby');
ph.sh(`am start -n ${RM}${ACT}`); await sleep(3000);
const ui = () => { ph.sh('rm -f /sdcard/u.xml; uiautomator dump /sdcard/u.xml'); return ph.sh('cat /sdcard/u.xml'); }, B = 'bounds="\\[(\\d+),(\\d+)\\]\\[(\\d+),(\\d+)\\]"';
const box = (re) => { const m = ui().match(new RegExp(re + '[^>]*' + B, 'i')); return m && [(+m[1] + +m[3]) / 2, (+m[2] + +m[4]) / 2].map(Math.round); };
const tap = (p) => ph.sh(`input tap ${p[0]} ${p[1]}`);
const hint = await poll(() => box('text="GOT IT"'), 6000); if (hint) { tap(hint); await sleep(1200); }
const field = await poll(() => box('class="android.widget.EditText"'), 20000); tap(field); await sleep(1200); ph.sh('input text 10.0.2.2'); await sleep(500); ph.sh('input keyevent 66');
const key = (c) => poll(() => box(`text="${c}"[^>]*class="android.widget.Button"`), 30000); ok(await key('A'), 'the phone app opens the TV\'s page'); ph.shot('code');
for (const c of room) { const at = await key(c); if (at) tap(at); else say('no key ' + c); await sleep(300); }
ok(await poll(() => players().length === 1, 20000), 'tapping in the room code joins the game', players()); await sleep(4000); ph.shot('controller'); tv.shot('lobby-with-player');
ph.adb('emu', 'sensor', 'set', 'acceleration', '8.5:4.9:0'); ok(await poll(() => st && st.ang > 25, 12000), 'leaning the phone right turns the cannon right', st && st.ang);
ph.adb('emu', 'sensor', 'set', 'acceleration', '8.5:-4.9:0'); ok(await poll(() => st && st.ang < -25, 12000), 'leaning it left turns the cannon left', st && st.ang); tv.shot('cannon-left');
ph.adb('emu', 'sensor', 'set', 'acceleration', '9.79:0.5:0'); await sleep(1500);
const shoot = await poll(() => box('text="SHOOT[^"]*"'), 20000); ok(shoot, 'the SHOOT button is there', shoot); tap(shoot); ok(await poll(() => st && (st.ph === 1 || st.ph === 2), 6000), 'SHOOT starts the game', st && st.ph); await poll(() => st && st.ph === 2 && st.bl.length > 1, 15000);
ev = []; const lean = setInterval(() => { try { ph.adb('emu', 'sensor', 'set', 'acceleration', ['9.7:1.2:0', '9.79:0:0', '9.7:-1.2:0'][Math.floor(Date.now() / 900) % 3]); } catch { } }, 900);
const hold = new Promise((r) => { import('node:child_process').then(({ exec }) => exec(`adb -s emulator-5556 shell input swipe ${shoot[0]} ${shoot[1]} ${shoot[0] + 2} ${shoot[1]} 9000`, () => r())); }); await sleep(5000); tv.shot('playing'); ph.shot('playing'); await hold; clearInterval(lean);
ok(ev.filter((e) => e.k === 'shoot').length > 12, 'holding SHOOT keeps firing', { shots: ev.filter((e) => e.k === 'shoot').length, pops: ev.filter((e) => e.k === 'pop').length, score: st && st.to });
const before = room; tv.sh(`am force-stop ${TV}`); await sleep(6000); ph.shot('tv-app-closed'); tv.sh(`am start -n ${TV}${ACT}`); ok(await poll(watch, 40000), 'the TV app is opened again', room); ok(room === before, 'with the same room code');
ok(await poll(() => players().length === 1, 25000), 'and the phone is back without touching it', players()); await sleep(2500); ph.shot('back-again'); tv.shot('back-again');
for (const [name, d] of [['TV', tv], ['phone', ph]]) { const crash = d.adb('logcat', '-d').split('\n').filter((x) => (/FATAL EXCEPTION|Fatal signal/.test(x) && !/FastMixer/.test(x)) || (/AndroidRuntime/.test(x) && /shootinggame/.test(x))); ok(!crash.length, 'no crashes on the ' + name, crash.slice(0, 3)); }
say('done'); process.exit(0);
