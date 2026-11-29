// Balloon Blitz — Node dev server: HTTP static (public/) + WebSocket game protocol + UDP discovery.
// Mirrors the Java MiniServer inside the TV APK. Run: node server.js [port]
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import dgram from 'node:dgram';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { WebSocketServer } from 'ws';
const require = createRequire(import.meta.url);
import './public/js/proto.js';
import { Game, Player } from './server/sim.mjs';

const P = globalThis.PROTO;
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(__dirname, 'public');
const PORT = Number(process.argv[2] || process.env.PORT || 8080);
const TV_NAME = process.env.TV_NAME || 'Dev TV';

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json'
};

function serveStatic(req, res) {
  let urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
  if (urlPath === '/') urlPath = '/index.html';
  if (urlPath === '/remote') urlPath = '/remote.html';
  const file = path.normalize(path.join(PUBLIC, urlPath));
  if (!file.startsWith(PUBLIC)) { res.writeHead(403); res.end('forbidden'); return; }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); res.end('not found'); return; }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(data);
  });
}

const server = http.createServer((req, res) => {
  if (req.url && req.url.startsWith('/healthz')) { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ ok: true, rooms: games.size })); return; }
  serveStatic(req, res);
});

const wss = new WebSocketServer({ server, path: '/ws' });
const games = new Map(); // room -> Game

function newRoom() {
  for (let i = 0; i < 100; i++) {
    let code = '';
    const bytes = crypto.randomBytes(4);
    for (let j = 0; j < 4; j++) code += P.ROOM_ALPHABET[bytes[j] % P.ROOM_ALPHABET.length];
    if (!games.has(code)) return code;
  }
  return crypto.randomBytes(4).toString('hex').slice(0, 4).toUpperCase();
}

wss.on('connection', (ws, req) => {
  let me = null, game = null;
  ws.on('message', (raw) => {
    let m;
    try { m = JSON.parse(raw.toString()); } catch { return; }
    if (m.t === 'hello') {
      const room = String(m.room || '').toUpperCase().trim();
      game = games.get(room);
      if (!game) { ws.send(JSON.stringify({ t: 'err', msg: 'No room ' + room })); ws.close(); return; }
      if (m.role === 'display') {
        if (game.display && game.display.ws && game.display.ws !== ws) { try { game.display.ws.close(); } catch {} }
        const id = game.display ? game.display.id : (games.size * 100 + 1);
        me = game.players.get(id) || new Player(id, TV_NAME, 'display');
        me.ws = ws; game.players.set(id, me); game.display = me;
        if (!game.players.has(id)) game.addPlayer(me); else { game.emit({ t: 'e', k: 'join', p: game.pub(me) }); game.broadcastLobby(); }
      } else {
        const remotes = [...game.players.values()].filter(p => p.role === 'remote').length;
        if (remotes >= 4) { ws.send(JSON.stringify({ t: 'err', msg: 'Room full (4 players max)' })); ws.close(); return; }
        me = new Player(nextPlayerId++, String(m.name || '').slice(0, 14) || undefined, 'remote');
        me.ws = ws;
        game.addPlayer(me);
      }
      ws.send(JSON.stringify({ t: 'welcome', room: game.room, you: me.id, role: me.role, w: P.W, h: P.H, muted: game.muted, best: game.best, phase: game.phase }));
      game.broadcastLobby();
      return;
    }
    if (!me || !game) return;
    if (m.t === 'tilt') game.setTilt(me.id, Number(m.a) || 0);
    else if (m.t === 'shoot') game.shoot(me.id);
    else if (m.t === 'a') {
      if (m.a === 'start' || m.a === 'restart') game.start(me.id);
      else if (m.a === 'pause') game.togglePause(me.id);
      else if (m.a === 'mute') game.setMuted(!game.muted);
    } else if (m.t === 'ping') ws.send(JSON.stringify({ t: 'pong', ts: m.ts }));
  });
  ws.on('close', () => { if (me && game) game.removePlayer(me.id); });
});

let nextPlayerId = 2;

// one game room for the dev server (like the TV app creates on boot)
const bootRoom = newRoom();
games.set(bootRoom, new Game(bootRoom, { best: 0 }));

// 60 Hz simulation loop
let last = Date.now();
setInterval(() => {
  const now = Date.now();
  const dt = now - last; last = now;
  for (const g of games.values()) g.tickStep(Math.min(dt, 100));
}, 1000 / 60);

// UDP discovery responder
const udp = dgram.createSocket('udp4');
udp.on('message', (msg, rinfo) => {
  const s = msg.toString();
  if (s.startsWith(P.DISCOVER_MAGIC)) {
    const reply = Buffer.from(`${P.REPLY_MAGIC} 1 ${rinfo.address === '127.0.0.1' ? '127.0.0.1' : localIp()} ${PORT} ${TV_NAME}`);
    udp.send(reply, rinfo.port, rinfo.address);
  }
});
udp.on('error', () => {});
udp.bind(P.DISCOVERY_PORT);

function localIp() {
  const os = require('node:os');
  for (const ifaces of Object.values(os.networkInterfaces())) {
    for (const i of ifaces || []) if (i.family === 'IPv4' && !i.internal) return i.address;
  }
  return '127.0.0.1';
}

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Balloon Blitz dev server: http://0.0.0.0:${PORT}/  room=${bootRoom}  udp discovery on ${P.DISCOVERY_PORT}`);
});

export function getBootRoom() { return bootRoom; }
