// Balloon Blitz — Node dev server: HTTP static (public/) + WebSocket game protocol + UDP discovery.
// Mirrors MiniServer.java, which does the same job inside the TV app.
// Run: npm start            (or: node server.js [port])
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import dgram from 'node:dgram';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { Game } from './server/sim.mjs';

const P = globalThis.PROTO;
const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), 'public');
const PORT = Number(process.argv[2] || process.env.PORT || P.PORT);
const TV_NAME = process.env.TV_NAME || 'Dev TV';

const HEARTBEAT_MS = 5000;     // ping every client this often...
const DEAD_MS = 16000;         // ...and drop it after this much silence
const SLOW_BYTES = 64 * 1024;  // a phone this far behind skips frames instead of stalling

// ------------------------------------------------------------------ HTTP
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8'
};

function reply(req, res, code, mime, body) {
  res.writeHead(code, { 'Content-Type': mime, 'Content-Length': Buffer.byteLength(body), 'Cache-Control': 'no-store' });
  res.end(req.method === 'HEAD' ? undefined : body);
}

const server = http.createServer((req, res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return reply(req, res, 405, 'text/plain', 'method not allowed');
  let url;
  try { url = decodeURIComponent((req.url || '/').split('?')[0]); } catch { return reply(req, res, 400, 'text/plain', 'bad request'); }
  if (url === '/healthz') return reply(req, res, 200, 'application/json', JSON.stringify({ ok: true, rooms: 1, players: game.players.size }));
  if (url === '/') url = '/index.html';
  if (url === '/remote') url = '/remote.html';
  const file = path.join(PUBLIC, url);
  if (url.includes('\0') || !file.startsWith(PUBLIC + path.sep)) return reply(req, res, 403, 'text/plain', 'forbidden');
  fs.readFile(file, (err, data) => {
    if (err) return reply(req, res, 404, 'text/plain', 'not found');
    reply(req, res, 200, MIME[path.extname(file).toLowerCase()] || 'application/octet-stream', data);
  });
});

// ------------------------------------------------------------------ game + sockets
// ROOM=ABCD keeps one code across restarts, like the TV app does when it is reopened soon
const room = new RegExp(`^[${P.ROOM_ALPHABET}]{4}$`).test(process.env.ROOM || '') ? process.env.ROOM
  : Array.from(crypto.randomBytes(4), (b) => P.ROOM_ALPHABET[b % P.ROOM_ALPHABET.length]).join('');
const game = new Game(room, { best: 0 });
const sockets = new Map(); // player id -> socket

const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 4096 });
const isLoopback = (ip) => ip === '::1' || /^(::ffff:)?127\./.test(ip || '');

wss.on('connection', (ws, req) => {
  const peer = req.socket.remoteAddress;
  let me = null;
  ws.seen = Date.now();
  const greet = setTimeout(() => { if (!me) ws.close(); }, 8000);
  const send = (o) => { if (ws.readyState === 1) ws.send(JSON.stringify(o)); };
  const refuse = (code, msg) => setTimeout(() => { send({ t: 'err', code, msg }); ws.close(); }, 400); // slows code guessing

  function hello(m) {
    const display = m.role === 'display';
    const wanted = String(m.room || '').toUpperCase().trim();
    // The TV itself always gets in; everybody else needs the code on the screen.
    if (wanted !== game.room && !(display && isLoopback(peer))) return refuse('room', 'No room ' + wanted.slice(0, 8));
    const p = game.join(display ? 'display' : 'remote', display ? TV_NAME : m.name, m.tok ? String(m.tok) : null, crypto.randomBytes(8).toString('hex'));
    if (!p) return refuse('full', 'The room is full');
    clearTimeout(greet);
    const old = sockets.get(p.id);
    me = p;
    ws.player = p;
    sockets.set(p.id, ws);
    if (old && old !== ws) old.close(4000, 'replaced');
    send({
      t: 'welcome', room: game.room, you: p.id, role: p.role, tok: p.tok, name: p.name, w: P.W, h: P.H, tv: TV_NAME,
      muted: game.muted, music: game.music, best: game.best, phase: game.phase, addr: display ? lanIp(peer) + ':' + PORT : null
    });
    send(game.lobby());
  }

  ws.on('pong', () => { ws.seen = Date.now(); });
  ws.on('error', () => {});
  ws.on('message', (raw) => {
    ws.seen = Date.now();
    let m;
    try { m = JSON.parse(raw.toString()); } catch { return; }
    if (!m || typeof m !== 'object') return;
    if (m.t === 'ping') return send({ t: 'pong', ts: m.ts });
    if (m.t === 'hello') { if (!me) hello(m); return; }
    if (!me || me.role === 'spectator') return;
    if (m.t === 'tilt') game.setAim(me.id, Number(m.a), !!m.m);
    else if (m.t === 'shoot') game.shoot(me.id, m.a == null ? null : Number(m.a));
    else if (m.t === 'a') {
      if (m.a === 'start' || m.a === 'restart') game.start();
      else if (m.a === 'pause') game.togglePause();
      else if (m.a === 'resume') game.resume();
      else if (m.a === 'lobby') game.toLobby();
      else if (m.a === 'mute') game.setMuted(!game.muted);
      else if (m.a === 'music') game.setMusic(!game.music);
    }
  });
  ws.on('close', () => {
    clearTimeout(greet);
    if (me && sockets.get(me.id) === ws) { sockets.delete(me.id); game.leave(me.id); }
  });
});

// ------------------------------------------------------------------ 60 Hz loop
let last = performance.now(), tick = 0;
setInterval(() => {
  const now = performance.now();
  const dt = Math.min(now - last, 100);
  last = now;
  tick++;
  game.step(dt);
  const events = game.drain().map((e) => JSON.stringify(e));
  const lobby = game.lobbyDirty ? JSON.stringify(game.lobby()) : null;
  game.lobbyDirty = false;
  const frame = JSON.stringify(game.frame());
  for (const ws of sockets.values()) {
    if (ws.readyState !== 1) continue;
    if (ws.bufferedAmount > SLOW_BYTES * 8) { ws.terminate(); continue; }
    // the TV draws every tick; phones only need the numbers, 30 a second is plenty
    if ((ws.player.role === 'display' || tick % 2 === 0) && ws.bufferedAmount < SLOW_BYTES) ws.send(frame);
    if (lobby) ws.send(lobby);
    for (const e of events) ws.send(e);
  }
}, 1000 / 60);

setInterval(() => {
  const now = Date.now();
  for (const ws of wss.clients) { if (now - ws.seen > DEAD_MS) ws.terminate(); else ws.ping(); }
}, HEARTBEAT_MS);

// ------------------------------------------------------------------ LAN discovery
/** Our IPv4 address as seen by peer (same subnet), else the first one on the LAN. */
function lanIp(peer) {
  const ip = String(peer || '').replace(/^::ffff:/, '');
  if (isLoopback(ip) && process.env.LAN_IP) return process.env.LAN_IP;
  const num = (s) => s.split('.').reduce((n, x) => (n << 8 | x) >>> 0, 0);
  let first = null;
  for (const list of Object.values(os.networkInterfaces())) {
    for (const i of list || []) {
      if (i.family !== 'IPv4' || i.internal) continue;
      if (!first) first = i.address;
      if (/^\d+\.\d+\.\d+\.\d+$/.test(ip) && ((num(ip) & num(i.netmask)) >>> 0) === ((num(i.address) & num(i.netmask)) >>> 0)) return i.address;
    }
  }
  return first || '127.0.0.1';
}

const udp = dgram.createSocket({ type: 'udp4', reuseAddr: true });
udp.on('message', (msg, from) => {
  if (!msg.toString().startsWith(P.DISCOVER_MAGIC)) return;
  const ip = isLoopback(from.address) ? '127.0.0.1' : lanIp(from.address);
  udp.send(Buffer.from(`${P.REPLY_MAGIC} 1 ${ip} ${PORT} ${TV_NAME}`), from.port, from.address);
});
udp.on('error', (e) => console.error('UDP discovery unavailable: ' + e.message));
udp.bind(P.DISCOVERY_PORT);

server.on('error', (e) => {
  console.error(e.code === 'EADDRINUSE' ? `Port ${PORT} is already in use. Try: npm start -- ${PORT + 1}` : e.message);
  process.exit(1);
});
server.listen(PORT, '0.0.0.0', () => {
  const ip = lanIp();
  console.log(`Balloon Blitz dev server  room=${room}
  TV screen:  http://localhost:${PORT}/
  Phone:      http://${ip}:${PORT}/remote?room=${room}
  UDP discovery on ${P.DISCOVERY_PORT}`);
});
