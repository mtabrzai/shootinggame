// The game rules exist twice: server/sim.mjs (Node) and Game.java (inside the TV app).
// Bots play complete games on the Node version; every input is recorded, replayed through the
// Java version, and each of the thousands of frames and events must come out the same.
// Usage: node test/parity.mjs <dir with compiled Java classes>
import { spawnSync } from 'node:child_process';
import { Game, rng } from '../server/sim.mjs';

const P = globalThis.PROTO;
const CLASSES = process.argv[2] || '/tmp/bb-classes';
const JAVA = process.env.JAVA_HOME ? process.env.JAVA_HOME + '/bin/java' : 'java';

/** Plays one game and returns the script plus what the Node version produced. */
function record(seed, minutes, crew) {
  const g = new Game('TEST', { best: 500, seed });
  const dice = rng(seed * 7 + 1);
  const script = [['new', 500, seed]], out = [];
  const seen = { pops: [0, 0, 0, 0], over: 0, wave: 0, combo: 0, bonus: 0, spectators: 0, resumed: 0, perfect: 0 };
  const run = (...c) => {
    script.push(c);
    const [op, a, b, d, e] = c;
    if (op === 'join') return g.join(a, b, d, e);
    if (op === 'leave') return g.leave(a);
    if (op === 'aim') return g.setAim(a, b, d);
    if (op === 'shoot') return g.shoot(a, b);
    if (op === 'start') return g.start();
    if (op === 'pause') return g.togglePause();
    if (op === 'lobby') return g.toLobby();
    if (op === 'mute') return g.setMuted(!g.muted);
    if (op === 'music') return g.setMusic(!g.music);
    if (op === 'state') { out.push(JSON.parse(JSON.stringify(g.lobby()))); return; }
    if (op === 'step') {
      g.step(a);
      out.push(JSON.parse(JSON.stringify(g.frame())));
      const ev = JSON.parse(JSON.stringify(g.drain()));
      out.push(ev);
      for (const m of ev) {
        if (m.k === 'pop') { seen.pops[m.ty]++; seen.combo = Math.max(seen.combo, m.combo); }
        if (m.k === 'over') seen.over++;
        if (m.k === 'wave') seen.wave = Math.max(seen.wave, m.wv);
        if (m.k === 'waveclear') { seen.bonus += m.bonus; if (m.perfect) seen.perfect++; }
        if (m.k === 'join' && m.back) seen.resumed++;
      }
      seen.spectators = Math.max(seen.spectators, g.count('spectator'));
    }
  };

  run('join', 'display', 'TV', null, 'tv');
  const names = ['Sam', '', ' Zoë\u200b  the  \u{1F388} very long name', '"<b>\\', 'Eve', 'Fay'];
  for (let i = 0; i < crew; i++) run('join', 'remote', names[i], null, 'tok' + i);
  run('state');
  for (let i = 0; i < 20; i++) run('step', 16);
  run('start');

  const ticks = minutes * 3600;
  for (let t = 0; t < ticks; t++) {
    if (t % 3 === 0) {
      for (const p of [...g.players.values()]) {
        if (p.role === 'spectator' || (p.role === 'display' && crew > 0 && dice() < 0.995)) continue;
        // aim at the lowest balloon worth shooting, leading it by the flight time, with human error
        let best = null;
        for (const b of g.balloons) if ((b.ty !== P.TY_BOMB || dice() < 0.02) && b.y > 40 && (!best || b.y > best.y)) best = b;
        if (!best) continue;
        const flight = Math.hypot(best.x - P.PIVOT_X, best.y - P.PIVOT_Y) / P.PROJ_SPEED;
        const a = Math.atan2(best.x - P.PIVOT_X, P.PIVOT_Y - (best.y + best.vy * flight)) * 180 / Math.PI + (dice() - 0.5) * 5;
        const aim = Math.round(a * 10) / 10;
        run('aim', p.id, aim, p.role === 'display');
        if (dice() < 0.5) run('shoot', p.id, dice() < 0.5 ? aim : null);
      }
    }
    const luck = dice();
    if (luck < 0.0006) run('pause');
    else if (luck < 0.0009) run('mute');
    else if (luck < 0.0012) run('music');
    else if (luck < 0.0030 && crew > 1) { // somebody drops out, and usually comes back
      const phones = [...g.players.values()].filter((p) => p.role !== 'display');
      const p = phones[Math.floor(dice() * phones.length)];
      if (p) run('leave', p.id);
    } else if (luck < 0.0070 && g.gone.size) {
      const p = [...g.gone.values()][0];
      run('join', 'remote', '', p.tok, 'x' + t);
    }
    if (g.phase === P.PH_PAUSED && dice() < 0.05) run('pause');
    if (g.phase === P.PH_OVER && dice() < 0.02) run(dice() < 0.8 ? 'start' : 'lobby');
    if (g.phase === P.PH_LOBBY && dice() < 0.02) run('start');
    run('step', t % 7 === 0 ? 17.25 : 16);
    if (t % 600 === 0) run('state');
  }
  return { script, out, seen };
}

/** Deep comparison; positions may differ by one rounding step (last-digit differences in sin/exp). */
function differs(a, b, path = '') {
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) <= (/\.(bl|pr|am|x|y|a|ang)\b/.test(path) ? 0.11 : 1e-9) ? null : `${path}: ${a} vs ${b}`;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return a === b ? null : `${path}: ${JSON.stringify(a)} vs ${JSON.stringify(b)}`;
  const ka = Object.keys(a), kb = Object.keys(b);
  if (ka.length !== kb.length) return `${path}: keys ${ka} vs ${kb}`;
  for (const k of ka) { const d = differs(a[k], b[k], path + '.' + k); if (d) return d; }
  return null;
}

let failed = 0;
const ok = (cond, name, extra) => { if (!cond) failed++; console.log((cond ? '  ✓ ' : '  ✗ ') + name + (cond || !extra ? '' : ' — ' + extra)); };

console.log('parity: Node rules vs Java rules');
const all = { pops: [0, 0, 0, 0], over: 0, wave: 0, combo: 0, spectators: 0, resumed: 0, perfect: 0 };
for (const [seed, minutes, crew] of [[1, 4, 1], [2, 4, 0], [3, 5, 2], [4, 5, 4], [5, 5, 6]]) {
  const { script, out, seen } = record(seed, minutes, crew);
  const r = spawnSync(JAVA, ['-cp', CLASSES, 'com.mtabrzai.shootinggame.ParityMain'], { input: script.map((c) => JSON.stringify(c)).join('\n') + '\n', maxBuffer: 1 << 30, encoding: 'utf8' });
  if (r.status !== 0) { ok(false, `game ${seed} runs on Java`, r.stderr); continue; }
  const lines = r.stdout.trimEnd().split('\n');
  let diff = lines.length === out.length ? null : `${out.length} vs ${lines.length} lines`;
  for (let i = 0; i < out.length && !diff; i++) { const d = differs(out[i], JSON.parse(lines[i])); if (d) diff = `line ${i}${d}`; }
  ok(!diff, `game ${seed}: ${minutes} min, ${crew || 'no'} phone${crew === 1 ? '' : 's'} — ${out.length} frames identical (wave ${seen.wave}, ${seen.pops.reduce((a, b) => a + b)} pops, ${seen.over} game over)`, diff);
  for (const k of Object.keys(all)) all[k] = Array.isArray(all[k]) ? all[k].map((v, i) => v + seen[k][i]) : ['wave', 'combo', 'spectators'].includes(k) ? Math.max(all[k], seen[k]) : all[k] + seen[k];
}
// a parity test is only worth something if the games reached the interesting rules
ok(all.pops.every((n) => n > 0), `every balloon type was popped (${all.pops})`);
ok(all.over >= 5 && all.wave >= 7 && all.combo >= 5, `games got far enough (${all.over} game overs, wave ${all.wave}, combo ${all.combo})`);
ok(all.spectators > 0 && all.resumed > 0 && all.perfect > 0, `spectators, reconnects and perfect waves happened (${all.spectators}, ${all.resumed}, ${all.perfect})`);
process.exit(failed ? 1 : 0);
