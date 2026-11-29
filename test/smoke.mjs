// Balloon Blitz smoke suite — drives real WebSocket clients against a running server.
// Usage: BASE=http://127.0.0.1:8899 ROOM=ABCD node test/smoke.mjs
import WebSocket from 'ws';
import dgram from 'node:dgram';

const BASE = process.env.BASE || 'http://127.0.0.1:8899';
const ROOM = (process.env.ROOM || '').toUpperCase();
const PORT = Number(new URL(BASE).port || 80);
const WS = BASE.replace(/^http/, 'ws') + '/ws';

let passed = 0, failed = 0;
function ok(cond, name, extra) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (extra ? ' — ' + extra : '')); }
}
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

class Client {
  constructor() { this.msgs = []; this.waiters = []; this.ws = null; }
  connect(role, room, name) {
    return new Promise((resolve, reject) => {
      this.ws = new WebSocket(WS);
      this.ws.on('open', () => this.ws.send(JSON.stringify({ t: 'hello', role, room, name })));
      this.ws.on('message', (raw) => {
        const m = JSON.parse(raw.toString());
        this.msgs.push(m);
        this.waiters = this.waiters.filter(w => !w(m));
        if (m.t === 'welcome') resolve(m);
        if (m.t === 'err') reject(new Error(m.msg));
      });
      this.ws.on('error', reject);
      setTimeout(() => reject(new Error('connect timeout')), 5000);
    });
  }
  send(o) { this.ws.send(JSON.stringify(o)); }
  wait(pred, timeout = 8000, label = '') {
    const hit = this.msgs.find(pred);
    if (hit) return Promise.resolve(hit);
    return new Promise((resolve, reject) => {
      const w = (m) => { if (pred(m)) { clearTimeout(t); resolve(m); return true; } return false; };
      const t = setTimeout(() => { this.waiters = this.waiters.filter(x => x !== w); reject(new Error('timeout waiting ' + label)); }, timeout);
      this.waiters.push(w);
    });
  }
  close() { try { this.ws.close(); } catch {} }
}

async function main() {
  console.log('smoke against ' + BASE + ' room=' + ROOM);

  // HTTP
  const h = await fetch(BASE + '/healthz');
  ok(h.status === 200, 'GET /healthz 200');
  const idx = await fetch(BASE + '/');
  ok(idx.status === 200 && (await idx.text()).includes('Balloon'), 'GET / serves TV page');
  const rem = await fetch(BASE + '/remote');
  ok(rem.status === 200 && (await rem.text()).includes('SHOOT'), 'GET /remote serves controller');
  const trav = await fetch(BASE + '/%2e%2e/%2e%2e/etc/passwd');
  ok(trav.status === 403 || trav.status === 404, 'path traversal blocked (' + trav.status + ')');

  // UDP discovery
  const udpReply = await new Promise((resolve) => {
    const s = dgram.createSocket('udp4');
    const t = setTimeout(() => { s.close(); resolve(null); }, 3000);
    s.on('message', (msg) => { clearTimeout(t); s.close(); resolve(msg.toString()); });
    s.send(Buffer.from('BALLOONBLITZ_DISCOVER 1'), 8772, '127.0.0.1', () => {});
  });
  ok(!!udpReply && udpReply.startsWith('BALLOONBLITZ 1 '), 'UDP discovery reply: ' + udpReply);

  // wrong room
  const bad = new Client();
  let errOk = false;
  try { await bad.connect('remote', 'XXXX', 'x'); } catch (e) { errOk = /No room/.test(e.message); }
  ok(errOk, 'wrong room rejected');
  bad.close();

  // display + remote join
  const disp = new Client();
  const w1 = await disp.connect('display', ROOM, 'TV');
  ok(w1.role === 'display' && w1.room === ROOM && w1.w === 1920, 'display welcome');
  const rem1 = new Client();
  const w2 = await rem1.connect('remote', ROOM, 'Alice');
  ok(w2.role === 'remote', 'remote welcome');
  const lobby = await rem1.wait(m => m.t === 'lobby' && m.players.length >= 2, 4000, 'lobby 2 players');
  ok(lobby.players.some(p => p.name === 'Alice' && p.role === 'remote'), 'lobby lists Alice');
  ok(lobby.players.some(p => p.role === 'display'), 'lobby lists TV');

  // start -> countdown -> playing
  rem1.send({ t: 'a', a: 'start' });
  await rem1.wait(m => m.t === 'e' && m.k === 'phase' && m.ph === 1, 3000, 'countdown phase');
  const cd = await rem1.wait(m => m.t === 'e' && m.k === 'cd', 3000, 'cd event');
  ok(cd.n >= 1 && cd.n <= 3, 'countdown tick ' + cd.n);
  await rem1.wait(m => m.t === 's' && m.ph === 2, 5000, 'playing phase');
  ok(true, 'phase -> playing');
  await rem1.wait(m => m.t === 's' && m.bl.length > 0, 8000, 'balloons spawned');
  ok(true, 'balloons spawned');

  // tilt -> cannon angle
  rem1.send({ t: 'tilt', a: -45 });
  const ang = await rem1.wait(m => m.t === 's' && m.ang < -20, 3000, 'cannon turned left');
  ok(ang.ang < -20, 'tilt -45 -> ang ' + ang.ang);
  rem1.send({ t: 'tilt', a: 45 });
  await rem1.wait(m => m.t === 's' && m.ang > 20, 3000, 'cannon turned right');
  ok(true, 'cannon turned right');

  // aim at a balloon and shoot until pop
  let popped = null;
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline && !popped) {
    const st = [...rem1.msgs].reverse().find(m => m.t === 's' && m.bl.length);
    if (st) {
      const b = st.bl.find(b => b[4] !== 2 && b[2] > 100 && b[2] < 800); // avoid bombs, mid-screen
      if (b) {
        const dx = b[1] - 960, dy = b[2] - 1042;
        const aim = Math.max(-80, Math.min(80, Math.atan2(dx, -dy) * 180 / Math.PI));
        rem1.send({ t: 'tilt', a: Math.round(aim * 10) / 10 });
        await sleep(350);
        rem1.send({ t: 'shoot' });
        try { popped = await rem1.wait(m => m.t === 'e' && m.k === 'pop', 1200, 'pop'); }
        catch { /* keep trying */ }
      } else await sleep(200);
    } else await sleep(200);
  }
  ok(!!popped, 'balloon popped via aimed shot' + (popped ? ' (+' + popped.pts + ' pts, combo ' + popped.combo + ')' : ''));
  const sc = [...rem1.msgs].reverse().find(m => m.t === 's');
  ok(sc && sc.sc[w2.you] > 0, 'score credited to shooter: ' + (sc && sc.sc[w2.you]));

  // cooldown: 5 rapid shots -> at most 3 projectiles from one player
  rem1.msgs.length = 0;
  for (let i = 0; i < 5; i++) rem1.send({ t: 'shoot' });
  await sleep(400);
  const prs = [...rem1.msgs].reverse().find(m => m.t === 's');
  const mine = prs ? prs.pr.filter(p => p[3] === w2.you).length : 0;
  ok(mine <= 3, 'max 3 projectiles per player (saw ' + mine + ')');

  // pause / resume
  rem1.send({ t: 'a', a: 'pause' });
  await rem1.wait(m => m.t === 's' && m.ph === 3, 2000, 'paused');
  ok(true, 'paused');
  rem1.send({ t: 'a', a: 'pause' });
  await rem1.wait(m => m.t === 's' && m.ph === 2, 2000, 'resumed');
  ok(true, 'resumed');

  // second remote joins -> per-player scores
  const rem2 = new Client();
  const w3 = await rem2.connect('remote', ROOM, 'Bob');
  const lobby3 = await rem2.wait(m => m.t === 'lobby' && m.players.length >= 3, 4000, 'lobby 3 players');
  ok(lobby3.players.some(p => p.name === 'Bob'), 'Bob in lobby');

  // life loss on escape (balloons eventually cross the bottom)
  let lifeEv = null;
  try { lifeEv = await rem1.wait(m => m.t === 'e' && m.k === 'life', 30000, 'life lost'); } catch {}
  ok(!!lifeEv, 'life lost when balloon escaped' + (lifeEv ? ' (lv=' + lifeEv.lv + ', why=' + lifeEv.why + ')' : ''));

  // disconnect cleanup
  rem2.close();
  const lb = await rem1.wait(m => m.t === 'lobby' && !m.players.some(p => p.name === 'Bob'), 3000, 'Bob left');
  ok(true, 'disconnect removes player');

  disp.close(); rem1.close();
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

main().catch(e => { console.error('FATAL', e); process.exit(1); });
