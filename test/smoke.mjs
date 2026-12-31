// Drives real sockets against a running server. The same suite runs against server.js and the
// Java MiniServer from the TV app, because both must behave the same (F26).
// Usage: BASE=http://127.0.0.1:8899 ROOM=ABCD node test/smoke.mjs
import WebSocket from 'ws';
import dgram from 'node:dgram';
import net from 'node:net';
import '../public/js/proto.js';

const P = globalThis.PROTO;
const BASE = process.env.BASE || 'http://127.0.0.1:' + P.PORT;
const ROOM = (process.env.ROOM || '').toUpperCase();
const { hostname, port } = new URL(BASE);
const WS = BASE.replace(/^http/, 'ws') + '/ws';

let passed = 0, failed = 0;
const ok = (cond, name, extra) => { if (cond) passed++; else failed++; console.log((cond ? '  ✓ ' : '  ✗ ') + name + (cond || extra === undefined ? '' : ' — ' + JSON.stringify(extra))); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(test, ms) { const end = Date.now() + ms; while (Date.now() < end) { const v = test(); if (v) return v; await sleep(10); } return test(); }

class Client {
  constructor(hello) {
    this.state = null; this.lobby = null; this.events = []; this.other = []; this.frames = 0; this.closed = null; this.me = null; this.error = null;
    this.ws = new WebSocket(WS);
    this.ws.on('open', () => { if (hello) this.send({ t: 'hello', ...hello }); });
    this.ws.on('message', (raw) => {
      const m = JSON.parse(raw.toString());
      if (m.t === 's') { this.state = m; this.frames++; } else if (m.t === 'lobby') this.lobby = m;
      else if (m.t === 'e') this.events.push(m);
      else if (m.t === 'welcome') this.me = m;
      else if (m.t === 'err') this.error = m;
      else this.other.push(m);
    });
    this.ws.on('close', (code) => { this.closed = code || 1; });
    this.ws.on('error', () => { this.closed = this.closed || 1; });
  }
  send(o) { if (this.ws.readyState === 1) this.ws.send(JSON.stringify(o)); }
  act(a) { this.send({ t: 'a', a }); }
  async joined() { await until(() => this.me || this.error || this.closed, 5000); return this; }
  event(k, ms = 3000, more = () => true) { return until(() => this.events.find((e) => e.k === k && more(e)), ms); }
  close() { this.ws.close(); }
}
const phone = (name, more) => new Client({ role: 'remote', room: ROOM, name, ...more }).joined();
/** Sends bytes as they are, so nothing tidies the request up first. */
function raw(text) {
  return new Promise((resolve) => {
    let got = '';
    const s = net.connect(Number(port), hostname, () => s.write(text));
    s.on('data', (d) => { got += d.toString('latin1'); });
    s.on('close', () => resolve(got)); s.on('error', () => resolve(got));
    setTimeout(() => s.destroy(), 2500);
  });
}

console.log(`smoke test against ${BASE}  room=${ROOM}`);
const begun = Date.now();

// ---------------------------------------------------------------- these two just sit there until the end
const idleTv = new Client({ role: 'display' }); // the TV page never says anything by itself
await idleTv.joined();
let ghostGone = 0;
const ghost = net.connect(Number(port), hostname, () => {
  // a phone that vanished without saying goodbye: it is counted in, then never answers a ping
  ghost.write('GET /ws HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n');
  const hello = Buffer.from(JSON.stringify({ t: 'hello', role: 'remote', room: ROOM, name: 'Ghost' }));
  setTimeout(() => ghost.write(Buffer.concat([Buffer.from([0x81, 0x80 | hello.length, 0, 0, 0, 0]), hello])), 150);
});
let handshake = '';
ghost.on('data', (d) => { if (handshake.length < 400) handshake += d.toString('latin1'); });
ghost.on('close', () => { ghostGone = Date.now(); }); ghost.on('error', () => {});
await until(() => idleTv.lobby && idleTv.lobby.players.some((p) => p.name === 'Ghost'), 3000);
ok(/Sec-WebSocket-Accept: s3pPLMBiTxaQ9kYGzzhZRbK\+xOo=/i.test(handshake), 'WebSocket handshake matches the standard\'s own example');

// ---------------------------------------------------------------- HTTP
const get = (p, o) => fetch(BASE + p, o);
ok((await get('/healthz')).status === 200, 'GET /healthz');
let r = await get('/'); ok(r.status === 200 && (await r.text()).includes('Balloon Blitz TV'), 'GET / is the TV page');
r = await get('/remote'); ok(r.status === 200 && (await r.text()).includes('SHOOT'), 'GET /remote is the phone page');
for (const [f, type] of [['/js/game.js', 'text/javascript'], ['/css/tv.css', 'text/css'], ['/fonts/lilita-one.woff2', 'font/woff2']]) { r = await get(f); ok(r.status === 200 && r.headers.get('content-type').startsWith(type), f + ' as ' + type, r.headers.get('content-type')); }
ok((await get('/nope.js')).status === 404, 'missing file: 404');
r = await get('/', { method: 'HEAD' }); ok(r.status === 200 && (await r.text()) === '', 'HEAD sends no body');
ok((await get('/', { method: 'POST' })).status === 405, 'POST is refused');
for (const p of ['/../../../../etc/passwd', '/%2e%2e/%2e%2e/%2e%2e/etc/passwd', '/..%2f..%2f..%2fetc%2fpasswd', '/js/../../package.json', '/%']) {
  const a = await raw(`GET ${p} HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`);
  ok(/^HTTP\/1\.1 40[034]/.test(a) && !/root:|"name"/.test(a), 'cannot leave the web folder: ' + p, a.slice(0, 60));
}

// ---------------------------------------------------------------- discovery and the room code
const reply = await new Promise((resolve) => {
  const s = dgram.createSocket('udp4');
  const t = setTimeout(() => { s.close(); resolve(''); }, 3000);
  s.on('message', (m) => { clearTimeout(t); s.close(); resolve(m.toString()); });
  s.send(Buffer.from('BALLOONBLITZ_DISCOVER 1'), P.DISCOVERY_PORT, '127.0.0.1');
});
ok(new RegExp(`^BALLOONBLITZ 1 127\\.0\\.0\\.1 ${port} \\S`).test(reply), 'UDP discovery answers: ' + reply);
ok(!reply.includes(ROOM), 'without giving the room code away');
const silent = new Client(null); await sleep(600);
ok(!silent.state && !silent.lobby && !silent.events.length, 'a connection that does not know the code hears nothing');
silent.close();
const wrong = await phone('x', { room: 'ZZZZ' });
ok(wrong.error && wrong.error.code === 'room' && !wrong.me, 'wrong code is refused', wrong.error);
ok(await until(() => wrong.closed, 2000), 'and the connection closed');

// ---------------------------------------------------------------- joining
const tv = await new Client({ role: 'display' }).joined();
ok(tv.me && tv.me.role === 'display' && tv.me.room === ROOM && tv.me.w === 1920 && /^[\d.]+:\d+$/.test(tv.me.addr), 'the TV gets in without a code and learns its address', tv.me);
const amy = await phone('Amy');
ok(amy.me && amy.me.role === 'remote' && /^[0-9a-f]{16}$/.test(amy.me.tok), 'phone joins');
const bob = await phone('Bob\u0000<b> \u202e and a very long name');
ok(await until(() => tv.lobby.players.filter((p) => p.role === 'remote').length === 3, 2000), 'the lobby lists the phones');
ok([...tv.lobby.players.find((p) => p.id === bob.me.you).name].length <= 14, 'long names are cut', bob.me.name);
amy.send({ t: 'ping', ts: 7 }); ok(await until(() => amy.other.find((m) => m.t === 'pong' && m.ts === 7), 1000), 'ping / pong');
amy.ws.send('not json'); amy.ws.send('[[[[[[[[[[[[[[[[[[[[[[[[[[1]]]]'); amy.ws.send('null'); amy.send({ t: 'tilt', a: 'x' }); amy.send({ t: 'a' }); await sleep(100);
ok(!amy.closed, 'junk messages do no harm');

// ---------------------------------------------------------------- aiming in the lobby, then the game
amy.send({ t: 'tilt', a: -45 }); ok(await until(() => tv.state.ang < -44, 1000), 'tilting turns the cannon left', tv.state.ang);
const t0 = performance.now(), before = tv.state.ang; amy.send({ t: 'tilt', a: 45 }); await until(() => tv.state.ang > before + 5, 1000);
const lag = Math.round(performance.now() - t0); ok(lag < 50, `the cannon reacts within 50 ms (N2): ${lag} ms`);
tv.send({ t: 'tilt', a: 12, m: 1 }); ok(await until(() => Math.abs(tv.state.ang - 12) < 0.5, 1000), 'the TV remote aims too (F16)', tv.state.ang);
amy.act('start');
ok((await amy.event('cd')).n === 3, 'countdown starts at 3');
ok(await until(() => tv.state.ph === P.PH_PLAYING, 4500), 'the game starts');
ok((await tv.event('wave')).sub === 'POP THEM ALL!', 'wave 1 is announced');
ok(await until(() => tv.state.bl.length > 0, 5000), 'balloons appear');
let n0 = tv.frames; await sleep(2000); const fps = Math.round((tv.frames - n0) / 2);
ok(fps >= 55 && fps <= 66, `the TV gets 60 pictures a second: ${fps}`);

// aim ahead of a balloon and shoot it down
let pop = null;
for (const end = Date.now() + 25000; Date.now() < end && !pop;) {
  const s = tv.state, b = s.bl.filter((x) => x[4] === P.TY_NORMAL && x[2] > 60 && x[2] < 900).sort((x, y) => y[2] - x[2])[0];
  if (b) {
    const t = Math.hypot(b[1] - P.PIVOT_X, b[2] - P.PIVOT_Y) / P.PROJ_SPEED;
    amy.send({ t: 'shoot', a: Math.atan2(b[1] - P.PIVOT_X, P.PIVOT_Y - b[2] - 100 * t) * 180 / Math.PI });
  }
  pop = await until(() => tv.events.find((e) => e.k === 'pop'), 700);
}
ok(pop && pop.by === amy.me.you && pop.pts === 10, 'an aimed shot pops a balloon', pop);
ok(tv.state.sc[amy.me.you] >= 10 && tv.state.to >= 10 && tv.state.sc[bob.me.you] === 0, 'the points go to whoever shot', tv.state.sc);
let most = 0; for (let i = 0; i < 40; i++) { bob.send({ t: 'shoot', a: 75 }); await sleep(20); most = Math.max(most, tv.state.pr.filter((p) => p[3] === bob.me.you).length); }
ok(most >= 1 && most <= P.MAX_PROJ_PER_PLAYER, 'never more than 3 shots in the air per player', most);

// ---------------------------------------------------------------- one bad phone must not freeze the others
const jam = net.connect(Number(port), hostname); jam.on('error', () => {});
await new Promise((res) => jam.on('connect', res));
jam.write('GET /ws HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: AAAAAAAAAAAAAAAAAAAAAA==\r\n\r\n');
const frameOf = (o) => { const b = Buffer.from(JSON.stringify(o)); return Buffer.concat([b.length < 126 ? Buffer.from([0x81, 0x80 | b.length, 0, 0, 0, 0]) : Buffer.from([0x81, 0xfe, b.length >> 8, b.length & 255, 0, 0, 0, 0]), b]); };
await sleep(200); jam.write(frameOf({ t: 'hello', role: 'remote', room: ROOM, name: 'Jammed' })); await sleep(200);
jam.pause(); // stops reading while asking for megabytes of answers
const big = frameOf({ t: 'ping', ts: 'x'.repeat(3800) });
for (let i = 0; i < 3000; i++) jam.write(big);
n0 = tv.frames; const w0 = Date.now(); let gap = 0, seen = Date.now(), last = tv.frames;
while (Date.now() - w0 < 3000) { await sleep(5); if (tv.frames !== last) { last = tv.frames; seen = Date.now(); } gap = Math.max(gap, Date.now() - seen); }
ok((tv.frames - n0) / 3 > 50 && gap < 400, `a phone with a jammed connection does not freeze the game: ${Math.round((tv.frames - n0) / 3)} pictures/s, longest gap ${gap} ms`);
jam.destroy();

// ---------------------------------------------------------------- pause, losing the phone, coming back
amy.act('pause'); ok(await until(() => tv.state.ph === P.PH_PAUSED, 1000), 'pause');
amy.act('resume'); amy.act('resume'); await sleep(200); ok(tv.state.ph === P.PH_PLAYING, 'resume (twice is harmless)');
const score = tv.state.sc[amy.me.you];
amy.ws.terminate();
ok(await tv.event('leave', 3000, (e) => e.id === amy.me.you), 'a lost phone is noticed');
const amy2 = await phone('', { tok: amy.me.tok });
ok(amy2.me.you === amy.me.you && amy2.me.name === 'Amy' && await until(() => tv.state.sc[amy.me.you] === score, 1000), 'it comes back with its name and score');
const twin = await phone('', { tok: amy.me.tok });
ok(await until(() => amy2.closed === 4000, 2000) && twin.me.you === amy.me.you, 'the same phone twice: the newer connection wins', amy2.closed);

// ---------------------------------------------------------------- full room, spectators
await until(() => tv.lobby.players.filter((p) => p.role === 'remote' && p.name !== 'Jammed').length <= 3, 3000);
const cat = await phone('Cat'), dan = await phone('Dan');
const seats = () => tv.lobby.players.filter((p) => p.role === 'remote').length;
ok(await until(() => seats() === 4 && tv.lobby.players.some((p) => p.role === 'spectator'), 2000), 'four players, the next phone watches', tv.lobby.players.map((p) => p.role));
const watcher = [dan, cat].find((c) => c.me.role === 'spectator');
watcher.act('pause'); await sleep(150); ok(tv.state.ph === P.PH_PLAYING && await until(() => watcher.state, 1000), 'spectators see the game but cannot touch it');
bob.close(); ok(await watcher.event('seat', 3000, (e) => e.p.id === watcher.me.you), 'a free seat goes to the spectator');

// ---------------------------------------------------------------- nobody shoots: lives run out
const over = await tv.event('over', 60000);
ok(over && tv.events.some((e) => e.k === 'life' && e.why === 'escape'), 'missed balloons cost lives until the game is over');
ok(over && ['total', 'wave', 'pops', 'shots', 'acc', 'bestCombo', 'best', 'players'].every((k) => k in over.stats) && over.stats.best >= over.stats.total, 'final stats are complete (F8)', over && Object.keys(over.stats));
twin.act('start'); await sleep(200); ok(tv.state.ph === P.PH_OVER, 'the result cannot be skipped by accident');
await sleep(P.RESTART_GUARD_MS); twin.act('start'); ok(await until(() => tv.state.ph === P.PH_COUNTDOWN, 1000) && tv.state.to === 0, 'then a new game starts from zero');
twin.act('pause'); await until(() => tv.state.ph === P.PH_PAUSED, 1000); twin.act('lobby'); ok(await until(() => tv.state.ph === P.PH_LOBBY, 1000), 'a paused game can be left for the lobby');
twin.act('mute'); ok(await until(() => tv.lobby.muted === true, 1000), 'mute reaches the TV'); twin.act('mute');

// ---------------------------------------------------------------- the two quiet ones
await until(() => ghostGone, 25000);
ok(ghostGone && ghostGone - begun < 30000, `a phone that vanished is dropped after ${Math.round((ghostGone - begun) / 1000)} s`);
while (Date.now() - begun < 36000) await sleep(200);
ok(!idleTv.closed && Date.now() - begun >= 36000, `the quiet TV page is still connected after ${Math.round((Date.now() - begun) / 1000)} s`);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
