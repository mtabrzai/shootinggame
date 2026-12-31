// Uses both pages in a real Chrome the way people do: tap the code, tilt, hold SHOOT, press the
// TV remote. The phone page is opened exactly like the Android app opens it (no code in the
// address, a fake "Android" bridge), because that is where the first version could not be used.
// Usage: BASE=http://127.0.0.1:8899 ROOM=ABCD node test/pages.mjs [folder for screenshots]
import { launchChrome } from './chrome.mjs';
import '../public/js/proto.js';

const P = globalThis.PROTO;
const BASE = process.env.BASE || 'http://127.0.0.1:' + P.PORT;
const ROOM = (process.env.ROOM || '').toUpperCase();
const SHOTS = process.argv[2];
let passed = 0, failed = 0;
const ok = (cond, name, extra) => { if (cond) passed++; else failed++; console.log((cond ? '  ✓ ' : '  ✗ ') + name + (cond || extra === undefined ? '' : ' — ' + JSON.stringify(extra))); return cond; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(test, ms) { const end = Date.now() + ms; let v; while (Date.now() < end) { v = await test(); if (v) return v; await sleep(30); } return test(); }

console.log(`page test against ${BASE}  room=${ROOM}`);
const browser = await launchChrome();
const errors = [];
async function open(url, size, mobile, init) {
  const cx = await browser.newContext({ viewport: size, deviceScaleFactor: 2, hasTouch: !!mobile, isMobile: !!mobile });
  const page = await cx.newPage();
  page.on('pageerror', (e) => errors.push(url + ': ' + e));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(url + ': ' + m.text()); });
  // remember what the server says, so the test can look at the real state
  await page.addInitScript(() => { const W = window.WebSocket; window.WebSocket = function (u) { const s = new W(u); window.__ws = s; s.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.t === 's') window.__state = m; if (m.t === 'e') (window.__events = window.__events || []).push(m); }); return s; }; });
  if (init) await page.addInitScript(init);
  await page.goto(BASE + url);
  return page;
}
const visible = (p, sel) => p.isVisible(sel);
const text = (p, sel) => p.textContent(sel);
const state = (p) => p.evaluate(() => window.__state);
const shot = async (p, name) => { if (SHOTS) await p.screenshot({ path: `${SHOTS}/${name}.png` }); };
/** Everything with text or a picture in it must be inside the screen, with room for TVs that cut the edge. */
const cutOff = (p, margin) => p.evaluate((m) => {
  const out = [], w = innerWidth, h = innerHeight;
  for (const e of document.querySelectorAll('#stage *')) {
    if (e.id === 'game' || e.children.length || !e.offsetParent || getComputedStyle(e).visibility === 'hidden') continue;
    if (!e.textContent.trim() && !['CANVAS', 'I'].includes(e.tagName) && !/heart|icon/.test(e.className)) continue;
    const r = e.getBoundingClientRect();
    if (r.width && (r.left < w * m || r.right > w * (1 - m) || r.top < h * m || r.bottom > h * (1 - m))) out.push((e.id || e.className || e.tagName) + ' ' + [r.left, r.top, r.right, r.bottom].map(Math.round));
  }
  return out;
}, margin);

// ================================================================ TV lobby on the sizes a TV really has
const tv = await open('/', { width: 960, height: 540 }); // what a Fire TV WebView reports on a 1080p screen
await until(async () => (await text(tv, '#room-code')) === ROOM, 4000);
await sleep(700);
ok((await text(tv, '#room-code')) === ROOM, 'the TV shows the room code');
ok(await visible(tv, '#qr') && /^\d+\.\d+\.\d+\.\d+:\d+$/.test(await text(tv, '#tv-addr')), 'and a QR code with its address', await text(tv, '#tv-addr'));
for (const [w, h] of [[960, 540], [1280, 720], [1920, 1080]]) {
  await tv.setViewportSize({ width: w, height: h }); await sleep(250);
  const bad = await cutOff(tv, 0.025); ok(!bad.length, `lobby fits a ${w}x${h} screen`, bad);
}
await tv.setViewportSize({ width: 960, height: 540 }); await sleep(300);
for (const code of ['WWWW', 'MWMW', ROOM]) {
  const over = await tv.evaluate((c) => { const e = document.getElementById('room-code'); e.textContent = c; window.dispatchEvent(new Event('resize')); return new Promise((r) => setTimeout(() => { const a = e.getBoundingClientRect(), b = e.parentNode.getBoundingClientRect(); r(Math.round(Math.max(b.left - a.left, a.right - b.right))); }, 450)); }, code);
  ok(over < -5, `the code ${code} stays inside its card`, over);
}

// ================================================================ phone, opened like the app does
const bridge = () => {
  window.__calls = []; const store = {};
  const log = (n) => (...a) => { window.__calls.push([n, ...a]); };
  window.Android = { haptic: log('haptic'), menu: log('menu'), quit: log('quit'), controller: log('controller'), tiltSupported: () => true, load: (k) => store[k] || null, save: (k, v) => { store[k] = v; } };
};
const phone = await open('/remote', { width: 844, height: 390 }, true, bridge);
ok(await visible(phone, '#keypad button') && !(await visible(phone, '#controller')), 'the phone shows keys to type the code');
const wrong = ROOM === 'AAAA' ? 'BBBB' : 'AAAA';
for (const c of wrong) await phone.tap(`#keypad button:text-is("${c}")`);
ok(await until(async () => /doesn't match/.test(await text(phone, '#pair-err')), 3000), 'a wrong code gets a clear message', await text(phone, '#pair-err'));
// sideways, Android's keyboard covers the lower half of the page
const share = (page, sel) => page.evaluate((q) => document.querySelector(q).getBoundingClientRect().bottom / innerHeight, sel);
for (const [w, h, most] of [[844, 390, 0.4], [640, 360, 0.4], [568, 320, 0.4], [390, 844, 0.5], [360, 640, 0.5]]) {
  await phone.setViewportSize({ width: w, height: h });
  const low = await share(phone, '#pair-name'), out = await phone.evaluate(() => [...document.querySelectorAll('#pair-card *')].filter((n) => { const r = n.getBoundingClientRect(); return r.width && (r.left < 0 || r.top < 0 || r.right > innerWidth + 0.5 || r.bottom > innerHeight + 0.5); }).map((n) => n.id || n.textContent));
  ok(low < most && !out.length, `joining on a ${w}x${h} phone: everything fits, the keyboard leaves the name field free`, [low, out]);
  await shot(phone, `phone-join-${w}x${h}`);
}
await phone.setViewportSize({ width: 844, height: 390 });
await phone.tap('#pair-name'); await phone.keyboard.type('Sam');
ok(await phone.evaluate(() => document.activeElement.id === 'pair-name'), 'the name can be typed');
await phone.tap(`#keypad button:text-is("${ROOM[0]}")`);
ok(await phone.evaluate(() => document.activeElement.tagName !== 'INPUT'), 'the first code key puts the keyboard away');
for (const c of ROOM.slice(1)) await phone.tap(`#keypad button:text-is("${c}")`);
ok(await until(() => visible(phone, '#controller'), 3000), 'the right code opens the controller');
ok((await phone.evaluate(() => window.__calls)).some((c) => c[0] === 'controller' && c[1] === true), 'the app is told to lock the screen rotation');
ok(await until(async () => /Sam/.test(await text(tv, '#lobby-players')), 2000), 'the TV greets the player by name');

// ================================================================ aim and shoot
const tilt = (deg) => phone.evaluate((d) => { for (let i = 0; i < 12; i++) window.__bbTilt(d); }, deg);
await tilt(0); await sleep(150); await tilt(20);
ok(await until(async () => (await state(tv)).ang > 25, 1500), 'leaning the phone right turns the cannon right', (await state(tv)).ang);
await tilt(-20);
ok(await until(async () => (await state(tv)).ang < -25, 1500), 'leaning it left turns the cannon left', (await state(tv)).ang);
await phone.tap('#btn-set');
ok(await share(phone, '#set-name') < 0.4, 'the keyboard leaves the name field in the settings free too', await share(phone, '#set-name'));
await phone.tap('#set-center'); await sleep(250);
ok(Math.abs((await state(tv)).ang) < 1.5, '"straight ahead" can be set for any way of holding the phone', (await state(tv)).ang);
await phone.tap('#btn-set'); await phone.tap('#set-flip'); await phone.tap('#set-close'); await tilt(-10); // zero is at -20
ok(await until(async () => (await state(tv)).ang < -10, 1000), 'the tilt direction can be reversed', (await state(tv)).ang);
await phone.tap('#btn-set'); await phone.tap('#set-flip'); await phone.tap('#set-close'); await tilt(-20);
await shot(phone, 'phone-lobby');

const down = () => phone.dispatchEvent('#shoot', 'pointerdown', { pointerId: 1, isPrimary: true, button: 0 });
const up = () => phone.dispatchEvent('#shoot', 'pointerup', { pointerId: 1, isPrimary: true, button: 0 });
await down(); await up();
ok(await until(async () => (await state(tv)).ph === P.PH_COUNTDOWN, 1500) && await visible(tv, '#countdown'), 'SHOOT starts the game, the TV counts down');
await until(async () => (await state(tv)).ph === P.PH_PLAYING, 5000);
ok(await until(async () => (await text(tv, '#banner-txt')) === 'WAVE 1' && await visible(tv, '#banner'), 2500), 'the wave banner slides in');
ok(!(await visible(tv, '#lobby')) && await visible(tv, '#hud-score'), 'the lobby makes room for the score');

// the phone hunts balloons while SHOOT is held down
await down();
const hunt = async () => {
  const s = await state(tv), b = s.bl.filter((x) => x[4] !== P.TY_BOMB && x[2] > 40).sort((x, y) => y[2] - x[2])[0];
  if (b) { const t = Math.hypot(b[1] - P.PIVOT_X, b[2] - P.PIVOT_Y) / P.PROJ_SPEED; await tilt(-20 + Math.atan2(b[1] - P.PIVOT_X, P.PIVOT_Y - b[2] - 95 * t) * 180 / Math.PI / 1.7); }
};
const hits = () => tv.evaluate(() => (window.__events || []).filter((e) => e.k === 'pop').length);
for (const end = Date.now() + 25000; Date.now() < end && (await hits()) < 4;) { await hunt(); await sleep(60); }
ok(await hits() >= 4, 'tilting and holding SHOOT pops balloons', await hits());
await shot(tv, 'tv-play'); await shot(phone, 'phone-play');
const buzz = (await phone.evaluate(() => window.__calls)).filter((c) => c[0] === 'haptic').map((c) => c[1]);
ok(buzz.includes('shoot') && buzz.includes('pop'), 'the phone buzzes on shots and hits', [...new Set(buzz)]);
ok(await until(async () => Number((await text(tv, '#hud-score')).replace(/,/g, '')) === (await state(tv)).to, 2000), 'the TV shows the team score');
ok(Number(await text(phone, '#rh-score')) > 0, 'the phone shows its own score', await text(phone, '#rh-score'));

// ================================================================ pause, connection loss
await up();
await phone.tap('#btn-pause');
ok(await until(() => visible(tv, '#pause'), 1000) && (await text(tv, '#pause-room')) === ROOM, 'pause shows the room code, so others can still join');
let bad = await cutOff(tv, 0.025); ok(!bad.length, 'the pause screen fits', bad);
await tv.keyboard.press('Enter'); ok(await until(async () => (await state(tv)).ph === P.PH_PLAYING, 1000), 'OK on the TV remote resumes');
const mine = Number(await text(phone, '#rh-score'));
await phone.evaluate(() => window.__ws.close());
ok(await until(() => visible(tv, '#pause'), 2000) && /disconnected/.test(await text(tv, '#pause-why')), 'the game waits when the phone drops out, and says why');
ok(await until(async () => (await phone.evaluate(() => window.__ws.readyState)) === 1 && !(await visible(phone, '#lost')), 5000) && Number(await text(phone, '#rh-score')) === mine, 'the phone reconnects by itself and keeps its score');
await tv.keyboard.press('p');
await until(async () => (await state(tv)).ph === P.PH_PLAYING, 1000);

// ================================================================ the TV's own remote: hold RIGHT, then OK
let a0 = (await state(tv)).ang; await tv.keyboard.down('ArrowRight'); await sleep(450); await tv.keyboard.up('ArrowRight'); await sleep(200);
const a1 = (await state(tv)).ang; ok(a1 > a0 + 15, 'holding RIGHT on the TV remote swings the cannon', [a0, a1]);
await sleep(200); ok(Math.abs((await state(tv)).ang - a1) < 1, 'and it stops when the key is let go');
await tv.keyboard.press('Enter');
ok(await until(() => tv.evaluate(() => (window.__events || []).some((e) => e.k === 'shoot')), 1000), 'OK shoots');

// ================================================================ game over with a thumb still on SHOOT
await tilt(-20 - 47); await down(); // shooting into the far corner
ok(await until(async () => (await state(tv)).ph === P.PH_OVER, 60000), 'missed balloons end the game');
await sleep(1200); ok(await visible(tv, '#over') && (await state(tv)).ph === P.PH_OVER, 'a held SHOOT button does not skip the result');
await sleep(900); ok((await state(tv)).ph === P.PH_OVER, 'not even after a while');
const stats = await text(tv, '#over-stats'); ok(/WAVE/.test(stats) && /ACCURACY/.test(stats) && /BEST COMBO/.test(stats), 'the result shows wave, accuracy, combo and best score', stats);
ok(/Sam/.test(await text(tv, '#over-players')), 'and every player');
bad = await cutOff(tv, 0.025); ok(!bad.length, 'the result fits the screen', bad);
await shot(tv, 'tv-over'); await shot(phone, 'phone-over');
await up(); await sleep(100); await down(); await up();
ok(await until(async () => (await state(tv)).ph === P.PH_COUNTDOWN, 1500), 'a fresh press plays again');
await tv.keyboard.press('Escape'); await until(() => visible(tv, '#pause'), 1000); await tv.keyboard.press('Escape');
ok(await until(() => visible(tv, '#lobby'), 1500), 'BACK pauses, BACK again returns to the lobby');
await tv.keyboard.press('Escape'); ok(await until(async () => /again to leave/.test(await text(tv, '#toasts')), 1000), 'and warns before leaving the app');
ok(await tv.evaluate(() => { const a = document.querySelector('#toasts div').getBoundingClientRect(); return [...document.querySelectorAll('#lobby-hint, .slot, #keys, #hud-mute, .card')].every((e) => { const b = e.getBoundingClientRect(); return a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top; }); }), 'without covering anything');

// ================================================================ leaving takes two taps; browsers without tilt can drag
await phone.tap('#btn-quit'); await sleep(150); ok(await visible(phone, '#controller'), 'one stray tap on X does nothing');
await phone.tap('#btn-quit'); ok(await until(() => visible(phone, '#pair-card'), 1000) && (await phone.evaluate(() => window.__calls)).some((c) => c[0] === 'menu'), 'two taps leave and open the TV list');
const guest = await open('/remote?room=' + ROOM, { width: 390, height: 844 }, true); // scanned the QR code, no app
ok(await until(() => visible(guest, '#controller'), 3000), 'the QR code link joins without typing');
const box = await guest.locator('#aim-area').boundingBox();
await guest.touchscreen.tap(box.x + box.width * 0.85, box.y + box.height * 0.6);
ok(await until(async () => (await state(tv)).ang > 25, 1500), 'and aims by touch', (await state(tv)).ang);

// ================================================================ sound: every effect is audible and none distorts
const audio = await tv.evaluate(async () => {
  const names = ['shoot', 'pop', 'gold', 'heart', 'bomb', 'combo', 'escape', 'lifeLost', 'wave', 'clear', 'perfect', 'count', 'over', 'record', 'join', 'leave', 'blip'];
  const out = {};
  for (const n of names) {
    const ac = new OfflineAudioContext(1, 44100 * 2, 44100); window.BBAudio.create(ac)[n](3);
    const d = (await ac.startRendering()).getChannelData(0); let peak = 0; for (const v of d) peak = Math.max(peak, Math.abs(v)); out[n] = +peak.toFixed(3);
  }
  return out;
});
ok(Object.values(audio).every((p) => p > 0.03 && p <= 1), 'all ' + Object.keys(audio).length + ' sound effects play cleanly', audio);
const busy = await tv.evaluate(async () => { // music, rapid fire, pops, gold and a bomb all at once
  const secs = 5, ac = new OfflineAudioContext(1, 44100 * secs, 44100), s = window.BBAudio.create(ac); s.scene('play', 8); s.pump();
  for (let i = 1; i < secs * 5; i++) ac.suspend(i / 5).then(() => { s.pump(); s.shoot(); if (i % 2) s.pop(i % 12); if (i % 7 === 0) s.gold(); if (i === 12) { s.bomb(); s.lifeLost(); } ac.resume(); });
  const d = (await ac.startRendering()).getChannelData(0); let peak = 0; for (const v of d) peak = Math.max(peak, Math.abs(v)); return +peak.toFixed(3);
});
ok(busy > 0.3 && busy < 1, 'a very busy moment does not distort either', busy);

ok(!errors.length, 'no JavaScript errors on any page', errors);
await browser.close();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
