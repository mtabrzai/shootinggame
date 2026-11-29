// Headless page E2E: loads the real index.html / remote.html in jsdom against the real
// Node server, with a stubbed 2D canvas, and checks for JS errors + basic flow.
// Usage: BASE=http://127.0.0.1:8899 ROOM=ABCD node test/pages.mjs
import { JSDOM } from 'jsdom';
import WebSocket from 'ws';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const BASE = process.env.BASE || 'http://127.0.0.1:8899';
const ROOM = (process.env.ROOM || '').toUpperCase();
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

let passed = 0, failed = 0;
const ok = (c, name, extra) => { if (c) { passed++; console.log('  ✓ ' + name); } else { failed++; console.log('  ✗ ' + name + (extra ? ' — ' + extra : '')); } };

function stubCanvas(dom) {
  const proto = dom.window.HTMLCanvasElement.prototype;
  proto.getContext = () => {
    const grad = { addColorStop() {} };
    return new Proxy({}, {
      get: (t, k) => {
        if (k === 'createLinearGradient' || k === 'createRadialGradient') return () => grad;
        if (k === 'measureText') return () => ({ width: 10 });
        if (k === 'getImageData') return () => ({ data: [] });
        return typeof k === 'string' ? (() => {}) : undefined;
      },
      set: () => true
    });
  };
  Object.defineProperty(proto, 'width', { set() {}, get() { return 300; } });
  Object.defineProperty(proto, 'height', { set() {}, get() { return 150; } });
}

async function loadPage(file, url, label) {
  const html = fs.readFileSync(path.join(root, file), 'utf8');
  const errors = [];
  const dom = new JSDOM(html, {
    url,
    runScripts: 'outside-only',
    pretendToBeVisual: true,
  });
  dom.window.WebSocket = WebSocket;
  stubCanvas(dom);
  dom.window.addEventListener('error', (e) => errors.push(String(e.error || e.message)));
  const scripts = [...dom.window.document.querySelectorAll('script[src]')];
  for (const s of scripts) {
    const code = fs.readFileSync(path.join(root, s.getAttribute('src')), 'utf8');
    try { dom.window.eval(code); } catch (e) { errors.push(file + ': ' + e.message); }
  }
  return { dom, errors };
}

async function main() {
  console.log('pages E2E against ' + BASE + ' room=' + ROOM);

  // TV page
  const tv = await loadPage('index.html', BASE + '/?room=' + ROOM + '&name=E2E TV', 'tv');
  await sleep(1200);
  ok(tv.errors.length === 0, 'tv page: no JS errors', tv.errors.join(' | '));
  const roomShown = tv.dom.window.document.getElementById('room-code').textContent;
  ok(roomShown === ROOM, 'tv lobby shows room code ' + roomShown);
  const lobbyEl = tv.dom.window.document.getElementById('lobby');
  const hudEl = tv.dom.window.document.getElementById('hud');
  ok(lobbyEl.hidden === false || hudEl.hidden === false, 'tv shows lobby or HUD');

  // remote page (pre-paired via query)
  const rem = await loadPage('remote.html', BASE + '/remote?room=' + ROOM + '&name=E2E', 'remote');
  await sleep(1500);
  ok(rem.errors.length === 0, 'remote page: no JS errors', rem.errors.join(' | '));
  const ctrlVisible = rem.dom.window.document.getElementById('controller').hidden === false;
  ok(ctrlVisible, 'remote auto-joined via ?room= and shows controller');

  // simulate tilt + shoot from the remote page and verify TV HUD updates
  rem.dom.window.eval('window.__bbTilt(-30)');
  await sleep(400);
  const shootBtn = rem.dom.window.document.getElementById('shoot');
  shootBtn.dispatchEvent(new rem.dom.window.Event('pointerdown'));
  await sleep(600);
  shootBtn.dispatchEvent(new rem.dom.window.Event('pointerup'));
  // start game from remote (phase lobby -> start happens on shoot in lobby)
  await sleep(3500); // countdown
  const hud = tv.dom.window.document.getElementById('hud');
  ok(hud.hidden === false, 'tv HUD visible after game start');
  const wave = tv.dom.window.document.getElementById('hud-wave').textContent;
  ok(/WAVE \d+/.test(wave), 'tv HUD wave label: ' + wave);
  const players = tv.dom.window.document.getElementById('lobby-players').innerHTML;
  ok(players.includes('E2E'), 'lobby lists remote player name');

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}
main().catch(e => { console.error('FATAL', e); process.exit(1); });
