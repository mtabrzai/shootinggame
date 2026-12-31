// Fast checks of the game rules, the QR maker and the old-WebView limits. No server, no browser.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { Game, cleanName } from '../server/sim.mjs';

const P = globalThis.PROTO;
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const jsQR = createRequire(import.meta.url)('jsqr');
let passed = 0, failed = 0;
const ok = (cond, name, extra) => { if (cond) passed++; else failed++; console.log((cond ? '  ✓ ' : '  ✗ ') + name + (cond || extra === undefined ? '' : ' — ' + JSON.stringify(extra))); };

/** A game with n phones that is already being played, and helpers to drive it. */
function playing(n = 1, seed = 42) {
  const g = new Game('TEST', { seed });
  const phones = [];
  for (let i = 0; i < n; i++) phones.push(g.join('remote', 'P' + (i + 1), null, 'tok' + (i + 1)));
  g.start();
  run(g, 3100);
  g.spawnLeft = 0; g.balloons = []; g.drain(); // an empty sky: the test puts its own balloons there
  g.spawnLeft = 1; g.spawnTimer = 1e9;
  return { g, phones, p: phones[0] };
}
function run(g, ms) { const out = []; for (let t = 0; t < ms; t += 16) { g.step(16); out.push(...g.drain()); } return out; }
function balloon(g, ty, x = 960, y = 500, vy = 0) { const b = { id: g.nextId++, x, y, r: 36, ty, ci: 0, vy, ph: 0, f: 0 }; g.balloons.push(b); g.wind = 0; return b; }
const kinds = (ev, k) => ev.filter((e) => e.k === k);

console.log('rules');
{
  const { g, p } = playing();
  balloon(g, P.TY_NORMAL);
  g.shoot(p.id, 0);
  const pop = kinds(run(g, 600), 'pop')[0];
  ok(pop && pop.pts === 10 && pop.by === p.id && p.score === 10 && g.total === 10, 'normal balloon: 10 points for the shooter and the team', pop);
  balloon(g, P.TY_GOLD); run(g, 1300); g.shoot(p.id, 0); run(g, 600);
  ok(p.score === 60, 'gold balloon: 50 points', p.score);
  balloon(g, P.TY_HEART); run(g, 1300); g.shoot(p.id, 0); run(g, 600);
  ok(g.lives === 4 && p.score === 60, 'heart: one extra life', g.lives);
  g.lives = P.MAX_LIVES; balloon(g, P.TY_HEART); run(g, 1300); g.shoot(p.id, 0); run(g, 600);
  ok(g.lives === P.MAX_LIVES, 'never more than ' + P.MAX_LIVES + ' lives');
  balloon(g, P.TY_BOMB); run(g, 1300); g.shoot(p.id, 0);
  const ev = run(g, 600);
  ok(g.lives === P.MAX_LIVES - 1 && kinds(ev, 'life')[0].why === 'bomb' && kinds(ev, 'pop')[0].pts === 0, 'bomb: costs a life, gives nothing');
  g.shake = 0; balloon(g, P.TY_BOMB); run(g, 1300); g.shoot(p.id, 0); let max = 0; for (let i = 0; i < 40; i++) { g.step(16); max = Math.max(max, g.frame().shk); }
  ok(max > 0.9, 'bomb shakes the screen');
}
{
  const { g } = playing();
  balloon(g, P.TY_BOMB, 400, 1100, 300); balloon(g, P.TY_HEART, 600, 1100, 300);
  const ev = run(g, 400);
  ok(g.lives === 3 && kinds(ev, 'escape').length === 2, 'bombs and hearts may fall past for free');
  balloon(g, P.TY_NORMAL, 400, 1100, 300);
  ok(kinds(run(g, 400), 'life')[0].why === 'escape' && g.lives === 2, 'a missed balloon costs a life');
}
{
  const { g, p } = playing();
  const mults = [];
  for (let i = 0; i < 13; i++) { balloon(g, P.TY_NORMAL, 960, 800); g.shoot(p.id, 0); mults.push(kinds(run(g, 400), 'pop')[0].mult); }
  ok(mults.join() === '1,1,2,2,3,3,3,4,4,4,4,5,5', 'combo multiplier rises x2 x3 x4 x5 at 3, 5, 8 and 12 pops', mults);
  ok(g.frame().cb[p.id] === 13, 'combo is reported while it lasts');
  run(g, P.COMBO_WINDOW_MS + 50);
  ok(g.frame().cb[p.id] === 0, 'combo ends by itself 1.2 s after the last pop');
}
{
  const { g, p } = playing();
  let shots = 0;
  for (let t = 0; t < 2000; t += 16) { g.shoot(p.id, 0); g.step(16); shots += kinds(g.drain(), 'shoot').length; if (g.projs.length > 3) shots = 1e9; }
  ok(shots >= 6 && shots <= 9, 'holding fire: at most 4 shots a second and 3 in the air', shots);
}
{
  const g = new Game('TEST', { seed: 1 });
  const p = g.join('remote', '', null, 'a');
  ok(p.name === 'Player 1', 'default name');
  g.setAim(p.id, 60, false); run(g, 200);
  ok(g.ang > 55, 'the cannon already follows the phone in the lobby', g.ang);
  g.setAim(p.id, 500, false);
  ok(p.aim === 80, 'aim is limited to 80 degrees');
  g.setAim(p.id, NaN, false);
  ok(p.aim === 80, 'broken sensor values are ignored');
}
{
  const { g, phones: [a, b] } = playing(2);
  g.setAim(a.id, -30, false); g.setAim(b.id, 40, false);
  for (let i = 0; i < 60; i++) { g.setAim(b.id, 40 + (i % 2 ? 2 : -2), false); g.step(16); }
  ok(g.driver === a.id && Math.abs(g.ang + 30) < 1, 'a second phone that just trembles does not disturb the aim', g.ang);
  g.setAim(b.id, 20, false); run(g, 300);
  ok(g.driver === b.id && Math.abs(g.ang - 20) < 1, 'but really moving it takes the cannon', g.ang);
  g.shoot(a.id, -30);
  const s = g.projs[0];
  ok(s && s.ow === a.id && Math.abs(Math.atan2(s.vx, -s.vy) * 180 / Math.PI + 30) < 0.01, 'every player shoots where their own phone points');
}
{
  const g = new Game('TEST', { seed: 1 });
  const tv = g.join('display', 'TV', null, 't');
  g.setAim(tv.id, 25, true); run(g, 300);
  ok(Math.abs(g.ang - 25) < 1, 'the TV remote can aim', g.ang);
  g.start(); run(g, 3200); g.shoot(tv.id, null);
  ok(g.projs.length === 1, 'the TV remote can shoot');
}
{
  const { g, p } = playing();
  g.lives = 1; balloon(g, P.TY_NORMAL, 400, 1100, 300);
  const over = kinds(run(g, 300), 'over')[0];
  ok(over && g.phase === P.PH_OVER && over.stats.players[0].id === p.id && 'acc' in over.stats, 'no lives left: game over with stats');
  g.start(); ok(g.phase === P.PH_OVER, 'a held SHOOT button cannot skip the game-over screen');
  run(g, P.RESTART_GUARD_MS); g.start(); ok(g.phase === P.PH_COUNTDOWN && g.lives === 3 && g.total === 0, 'a fresh press starts again from zero');
}
{
  const { g, p } = playing(); let saved = 0; g.onBest = (v) => { saved = v; };
  p.score = 70; g.total = 70; g.lives = 1; balloon(g, P.TY_NORMAL, 400, 1100, 300); const o = kinds(run(g, 300), 'over')[0].stats;
  ok(saved === 70 && o.record && o.best === 70, 'a new best score is saved');
}
{
  const { g } = playing(); g.spawnLeft = 0;
  let ev = run(g, 40); const c = kinds(ev, 'waveclear')[0];
  ok(c && c.perfect && c.bonus === 40 && g.total === 40, 'clearing a wave without a miss pays a double bonus', c);
  ev = run(g, P.INTERMISSION_MS + 50); ok(kinds(ev, 'wave')[0].wv === 2, 'then the next wave starts');
}
{
  let sure = true, honest = true;
  for (let s = 1; s <= 25; s++) for (const [n, ty, sub] of [[2, P.TY_GOLD, 'GOLD IS WORTH 50'], [3, P.TY_BOMB, "DON'T SHOOT THE BOMBS"], [4, P.TY_GOLD, 'GOLD RUSH'], [5, P.TY_BOMB, 'BOMB WAVE']]) {
    const { g } = playing(1, s); g.wave = n - 1; g.nextWave(); g.balloons = []; g.lives = 5; g.drain();
    const total = g.spawnLeft; let special = 0; for (let i = 0; i < total; i++) { g.spawnBalloon(); if (g.balloons[i].ty === ty) special++; }
    if (P.wave(n).sub !== sub) honest = false; if (n <= 3 && special < 1) sure = false; if (n > 3 && special < total * 0.12) honest = false;
  }
  ok(sure, 'the wave that introduces gold or bombs always contains one');
  ok(honest, 'a GOLD RUSH or BOMB WAVE banner is always true');
  const { g } = playing(1, 3); for (let i = 0; i < 400; i++) { g.wave = 1; g.info = P.wave(1); g.spawnBalloon(); }
  ok(!g.balloons.some((b) => b.ty === P.TY_BOMB || b.ty === P.TY_GOLD), 'no bombs or gold in the first wave');
  ok(g.balloons.every((b) => b.x - b.r > 60 && b.x + b.r < P.W - 60), 'balloons never start off screen');
}
{
  const g = new Game('TEST', { seed: 1 }), all = [];
  for (let i = 0; i < 6; i++) all.push(g.join('remote', 'P' + i, null, 'k' + i));
  ok(all.map((p) => p.role).join() === 'remote,remote,remote,remote,spectator,spectator', 'the fifth phone watches');
  ok(new Set(all.slice(0, 4).map((p) => p.color)).size === 4, 'four players, four colours');
  g.leave(all[1].id); ok(all[4].role === 'remote' && all[4].color === P.PLAYER_COLORS[1], 'a free seat goes to the first one waiting');
  const back = g.join('remote', '', 'k1', 'x'); ok(back === all[1] && back.role === 'spectator' && back.name === 'P1', 'whoever left can come back');
}
{
  const { g, p } = playing(); p.score = 120; const color = p.color;
  g.leave(p.id); ok(g.phase === P.PH_PAUSED, 'the game waits when the only phone drops out');
  const q = g.join('remote', '', 'tok1', 'new'); ok(q.id === p.id && q.score === 120 && q.color === color, 'reconnecting restores score and colour');
  g.leave(q.id); run(g, P.RESUME_MS + 100); const r = g.join('remote', '', 'tok1', 'new2'); ok(r.id !== p.id && r.score === 0, 'after a minute the seat is gone');
}
{
  const { g } = playing(); balloon(g, P.TY_NORMAL, 500, 300, 100); g.togglePause(); const y = g.balloons[0].y; run(g, 1000);
  ok(g.balloons[0].y === y, 'nothing moves while paused'); g.resume(); g.resume(); run(g, 100); ok(g.phase === P.PH_PLAYING && g.balloons[0].y > y, 'resume carries on (and is safe to press twice)');
  g.pause(); g.toLobby(); ok(g.phase === P.PH_LOBBY && !g.balloons.length, 'a paused game can be left for the lobby');
}
ok(cleanName('  Zoë\u200b \n the   Magnificent 3rd ') === 'Zoë the Magnif' && cleanName('🎈'.repeat(20)) === '🎈'.repeat(14) && cleanName(null) === '', 'names are cleaned and shortened', cleanName('  Zoë\u200b \n the   Magnificent 3rd '));
{
  const { g } = playing(4); for (let i = 0; i < 45; i++) g.spawnBalloon(); const n = JSON.stringify(g.frame()).length;
  ok(n < 4096, 'a crowded frame stays under 4 KB (' + n + ' bytes)');
}

console.log('QR codes');
{
  const win = {}; new Function('window', fs.readFileSync(path.join(root, 'public/js/qr.js'), 'utf8'))(win);
  const read = (m) => { const s = 5, n = (m.length + 8) * s, d = new Uint8ClampedArray(n * n * 4).fill(255); m.forEach((r, y) => r.forEach((v, x) => { if (v) for (let i = 0; i < s; i++) for (let j = 0; j < s; j++) { const k = (((y + 4) * s + i) * n + (x + 4) * s + j) * 4; d[k] = d[k + 1] = d[k + 2] = 0; } })); return (jsQR.default || jsQR)(d, n, n)?.data; };
  const urls = ['http://10.0.0.2:8772/remote?room=ABCD', 'http://192.168.178.123:8772/remote?room=KX7Q', 'http://192.168.1.5:40123/remote?room=2345'];
  for (let n = 1; n <= 106; n += 3) urls.push(('http://tv/' + 'abcXYZ0189?=&'.repeat(9)).slice(0, n));
  ok(urls.every((u) => read(win.BBQr.make(u)) === u), urls.length + ' addresses of every length can be read back');
  ok(win.BBQr.make('x'.repeat(107)) === null, 'too long is refused, not garbled');
}

console.log('old WebViews (V10)');
for (const f of fs.readdirSync(path.join(root, 'public/css'))) {
  const css = fs.readFileSync(path.join(root, 'public/css', f), 'utf8').replace(/\/\*[^]*?\*\//g, '');
  const bad = css.match(/(^|[;{\s])(inset|gap|aspect-ratio)\s*:|clamp\(|\d(dvh|svh|lvh)\b|:is\(|:where\(|:has\(|@layer|@container/g);
  ok(!bad, f + ': no inset, gap, clamp(), dvh...', bad);
}
ok(/\[hidden\]\s*\{\s*display:\s*none\s*!important/.test(fs.readFileSync(path.join(root, 'public/css/style.css'), 'utf8')), '[hidden] always wins');
for (const f of fs.readdirSync(path.join(root, 'public/js'))) {
  const js = fs.readFileSync(path.join(root, 'public/js', f), 'utf8').replace(/\/\*[^]*?\*\/|(^|[^:'"])\/\/.*$/gm, '$1').replace(/'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"/g, "''");
  const bad = js.match(/=>|\b(let|const|class|async|await)\s|`|\.\.\.\w|\?\.\w|\?\?/g);
  ok(!bad, f + ': plain ES5', bad);
}
for (const f of ['index.html', 'remote.html']) {
  const html = fs.readFileSync(path.join(root, 'public', f), 'utf8');
  ok(!/https?:\/\//.test(html), f + ': loads nothing from the internet (N3)');
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
