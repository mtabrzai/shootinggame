// The TV app is closed by accident in the middle of a game and opened again: with the same room
// code the TV page and the phone must both come back without anybody typing anything.
// Usage: node test/restart.mjs node|java <port> <dir with compiled Java classes>
import { spawn } from 'node:child_process';
import { launchChrome } from './chrome.mjs';

const [kind, port, classes] = process.argv.slice(2);
let passed = 0, failed = 0;
const ok = (cond, name, extra) => { if (cond) passed++; else failed++; console.log((cond ? '  ✓ ' : '  ✗ ') + name + (cond || extra === undefined ? '' : ' — ' + JSON.stringify(extra))); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(test, ms) { const end = Date.now() + ms; let v; while (Date.now() < end) { v = await test().catch(() => null); if (v) return v; await sleep(50); } return v; }

function start(room) {
  return new Promise((resolve, reject) => {
    const [cmd, args] = kind === 'node' ? ['node', ['server.js', port]] : [process.env.JAVA_HOME ? process.env.JAVA_HOME + '/bin/java' : 'java', ['-cp', classes, 'com.mtabrzai.shootinggame.MiniServer', port, 'public', 'Java TV']];
    const p = spawn(cmd, args, { env: { ...process.env, ROOM: room } });
    let out = '';
    p.stdout.on('data', (d) => { out += d; const m = out.match(/room=([A-Z0-9]{4})/); if (m) resolve({ room: m[1], stop: () => new Promise((r) => { p.on('exit', r); p.kill('SIGKILL'); }) }); });
    p.on('exit', () => reject(new Error('server ended: ' + out)));
    p.stderr.on('data', (d) => { out += d; });
  });
}

let server = await start('');
const first = server.room;
const browser = await launchChrome();
const tv = await browser.newPage();
await tv.goto(`http://127.0.0.1:${port}/`);
const phone = await (await browser.newContext({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true })).newPage();
await phone.goto(`http://127.0.0.1:${port}/remote?room=${first}&name=Sam`);
await phone.waitForSelector('#controller:not([hidden])', { timeout: 5000 });
await phone.dispatchEvent('#shoot', 'pointerdown', { pointerId: 1 });
await phone.dispatchEvent('#shoot', 'pointerup', { pointerId: 1 });
ok(await until(() => tv.isVisible('#hud-score'), 6000), 'a game is running');

await server.stop();
ok(await until(async () => (await phone.isVisible('#lost')) && (await tv.isVisible('#link')), 6000), 'both notice that the TV app is gone');
await sleep(1500);
server = await start(first);
ok(server.room === first, 'the reopened TV app keeps its room code', [first, server.room]);
ok(await until(async () => (await tv.isVisible('#lobby')) && !(await tv.isVisible('#link')) && (await tv.textContent('#room-code')) === first, 8000), 'the TV page is back in the lobby');
ok(await until(async () => (await phone.isVisible('#controller')) && !(await phone.isVisible('#lost')) && !(await phone.isVisible('#pair-card')), 8000), 'the phone is back on the controller');
ok(await until(async () => /Sam/.test(await tv.textContent('#lobby-players')), 3000), 'under its own name');

await server.stop();
server = await start('');
ok(await until(async () => (await phone.isVisible('#pair-card')) && /new code/.test(await phone.textContent('#pair-err')), 10000), 'after a restart with a new code the phone asks for it', await phone.textContent('#pair-err'));
await browser.close();
await server.stop();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
