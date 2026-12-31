// Balloon Blitz — server-side game simulation. Pure rules: no sockets, no timers, no clock.
// Game.java is a step-by-step mirror of this file; test/parity.mjs plays the same scripted
// game on both and fails on any difference. Change them together.
import '../public/js/proto.js';

const P = globalThis.PROTO;
const NEVER = -1e9;

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const r1 = (v) => Math.round(v * 10) / 10;

/** mulberry32 — tiny seeded generator with an identical Java twin, so games can be replayed. */
export function rng(seed) {
  let a = seed | 0;
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Trims, drops control/invisible characters and caps the length at 14 characters. */
export function cleanName(s) {
  const t = String(s == null ? '' : s)
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b\u200c\u200e\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return Array.from(t).slice(0, 14).join('').trim();
}

export class Player {
  constructor(id, tok) {
    this.id = id;
    this.tok = tok;          // secret that lets a dropped phone get its seat and score back
    this.name = '';
    this.role = 'remote';    // 'display' | 'remote' | 'spectator'
    this.color = P.SPECTATOR_COLOR;
    this.aim = null;         // where this player points, null until the first input
    this.restAim = 0;        // aim when the cannon last left this player's hands
    this.leftAt = 0;
    this.resetScore();
  }
  resetScore() {
    this.score = 0;
    this.combo = 0;
    this.bestCombo = 0;
    this.lastPopAt = NEVER;
    this.lastShotAt = NEVER;
    this.cooldownUntil = 0;
    this.proj = 0;
    this.pops = 0;
    this.shots = 0;
  }
}

export class Game {
  constructor(room, opts = {}) {
    this.room = room;
    this.best = opts.best || 0;
    this.onBest = opts.onBest || null;
    this.rand01 = rng(opts.seed == null ? Math.floor(Math.random() * 0x7fffffff) : opts.seed);

    this.players = new Map();   // id -> Player
    this.gone = new Map();      // tok -> Player who dropped out recently
    this.nextPlayerId = 1;
    this.nextId = 1;

    this.now = 0;               // ms of simulated time
    this.phase = P.PH_LOBBY;
    this.phaseAt = 0;
    this.pausedFrom = P.PH_PLAYING;
    this.events = [];
    this.lobbyDirty = true;
    this.muted = false;
    this.music = true;

    this.ang = 0;               // cannon angle, eased
    this.target = 0;
    this.driver = 0;            // id of the player the cannon follows
    this.shake = 0;
    this.over = null;           // stats of the last finished game
    this.resetBoard();
  }

  resetBoard() {
    this.balloons = [];         // {id,x,y,r,ty,ci,vy,ph,f}
    this.projs = [];            // {id,x,y,vx,vy,ow}
    this.wave = 0;
    this.lives = P.START_LIVES;
    this.total = 0;             // team score: every pop plus wave bonuses
    this.bonus = 0;
    this.pops = 0;
    this.shots = 0;
    this.bestCombo = 0;
    this.bestAtStart = this.best;
    this.waveMisses = 0;
    this.spawnLeft = 0;
    this.spawnTimer = 0;
    this.spawned = 0;
    this.gap = 1;
    this.info = P.wave(1);
    this.wind = 0;
    this.lastX = -9999;
    this.intermission = 0;
    this.cdLeft = 0;
    this.cdShown = -1;
    for (const p of this.players.values()) p.resetScore();
    for (const p of this.gone.values()) p.resetScore();
  }

  // ---------------------------------------------------------------- helpers
  rand(a, b) { return a + this.rand01() * (b - a); }
  emit(ev) { this.events.push(ev); }
  drain() { const e = this.events; this.events = []; return e; }
  count(role) { let n = 0; for (const p of this.players.values()) if (p.role === role) n++; return n; }
  find(id) {
    const p = this.players.get(id);
    if (p) return p;
    for (const g of this.gone.values()) if (g.id === id) return g;
    return null;
  }
  setPhase(ph, why) {
    this.phase = ph;
    this.phaseAt = this.now;
    this.lobbyDirty = true;
    this.emit({ t: 'e', k: 'phase', ph, why: why || null });
  }
  pub(p) {
    return { id: p.id, name: p.name, color: p.color, role: p.role, score: p.score, combo: p.combo };
  }

  // ---------------------------------------------------------------- players
  freeName() {
    for (let n = 1; ; n++) {
      const name = 'Player ' + n;
      let used = false;
      for (const p of this.players.values()) if (p.name === name) used = true;
      if (!used) return name;
    }
  }
  freeColor(wanted) {
    const used = new Set();
    for (const p of this.players.values()) if (p.role === 'remote') used.add(p.color);
    if (wanted && P.PLAYER_COLORS.includes(wanted) && !used.has(wanted)) return wanted;
    for (const c of P.PLAYER_COLORS) if (!used.has(c)) return c;
    return P.SPECTATOR_COLOR;
  }

  /**
   * Seats a new connection. A known token brings a dropped player back with name, colour and
   * score. Phones beyond MAX_REMOTES watch as spectators. Returns null when nobody fits.
   */
  join(role, name, tok, freshTok) {
    const display = role === 'display';
    let p = null;
    if (tok) {
      for (const q of this.players.values()) if (q.tok === tok) p = q; // old socket not noticed dead yet
      if (p && (p.role === 'display') === display) {
        const nm = cleanName(name);
        if (nm) p.name = nm;
        this.lobbyDirty = true;
        return p;
      }
      p = this.gone.get(tok) || null;
      if (p && (p.role === 'display') !== display) p = null;
    }
    let seat = 'display';
    if (!display) {
      seat = this.count('remote') < P.MAX_REMOTES ? 'remote' : 'spectator';
      if (seat === 'spectator' && this.count('spectator') >= P.MAX_SPECTATORS) return null;
    }
    const back = p !== null;
    if (back) this.gone.delete(tok);
    else p = new Player(this.nextPlayerId++, freshTok);
    p.name = cleanName(name) || p.name || (display ? 'TV' : this.freeName());
    p.color = display ? P.TV_COLOR : seat === 'remote' ? this.freeColor(p.color) : P.SPECTATOR_COLOR;
    p.role = seat;
    p.aim = null;
    this.players.set(p.id, p);
    this.lobbyDirty = true;
    this.emit({ t: 'e', k: 'join', p: this.pub(p), back });
    return p;
  }

  leave(id) {
    const p = this.players.get(id);
    if (!p) return;
    this.players.delete(id);
    p.leftAt = this.now;
    this.gone.set(p.tok, p);
    if (this.driver === id) this.driver = 0;
    this.lobbyDirty = true;
    this.emit({ t: 'e', k: 'leave', id, name: p.name, role: p.role });
    if (p.role !== 'remote') return;
    for (const q of this.players.values()) {
      if (q.role !== 'spectator') continue;
      q.color = this.freeColor(null);
      q.role = 'remote';
      this.emit({ t: 'e', k: 'seat', p: this.pub(q) });
      break;
    }
    if (this.count('remote') === 0 && !this.tvPlaying()) this.pause('lost');
  }

  /** True while somebody is really playing with the TV's own remote. */
  tvPlaying() {
    for (const p of this.players.values()) if (p.role === 'display' && this.now - p.lastShotAt < 15000) return true;
    return false;
  }

  // ---------------------------------------------------------------- input
  /**
   * One cannon, many hands: the last player who really moves gets it. Sensor noise from a
   * phone lying on the sofa does not count, so two phones never fight over the aim.
   * Buttons, dragging and the TV remote (manual) always count.
   */
  setAim(id, a, manual) {
    const p = this.players.get(id);
    if (!p || p.role === 'spectator' || !Number.isFinite(a)) return;
    const first = p.aim === null;
    p.aim = clamp(a, P.ANGLE_MIN, P.ANGLE_MAX);
    if (first) p.restAim = p.aim;
    if (this.driver === id) return;
    if (!this.players.has(this.driver) || manual || Math.abs(p.aim - p.restAim) >= P.TAKEOVER_DEG) this.setDriver(id);
  }
  setDriver(id) {
    const old = this.players.get(this.driver);
    if (old && old.aim !== null) old.restAim = old.aim;
    this.driver = id;
  }

  /** Fires along the shooter's own aim: the cannon snaps to whoever pulls the trigger. */
  shoot(id, a) {
    const p = this.players.get(id);
    if (!p || p.role === 'spectator') return;
    if (a !== undefined && a !== null) this.setAim(id, a, false);
    if (this.phase !== P.PH_PLAYING) return;
    if (this.now < p.cooldownUntil || p.proj >= P.MAX_PROJ_PER_PLAYER) return;
    if (p.aim === null || (p.role === 'display' && this.driver !== id)) p.aim = this.ang;
    if (this.driver !== id) this.setDriver(id);
    this.target = p.aim;
    this.ang = p.aim;
    p.cooldownUntil = this.now + P.COOLDOWN_MS;
    p.lastShotAt = this.now;
    p.proj++;
    p.shots++;
    this.shots++;
    const rad = this.ang * Math.PI / 180;
    const dx = Math.sin(rad), dy = -Math.cos(rad);
    this.projs.push({
      id: this.nextId++, ow: id,
      x: P.PIVOT_X + dx * P.BARREL, y: P.PIVOT_Y + dy * P.BARREL,
      vx: dx * P.PROJ_SPEED, vy: dy * P.PROJ_SPEED
    });
    this.emit({ t: 'e', k: 'shoot', by: id, a: r1(this.ang) });
  }

  // ---------------------------------------------------------------- flow
  start() {
    if (this.phase === P.PH_OVER) { if (this.now - this.phaseAt < P.RESTART_GUARD_MS) return; }
    else if (this.phase !== P.PH_LOBBY) return;
    this.resetBoard();
    this.over = null;
    this.shake = 0;
    this.cdLeft = P.COUNTDOWN_MS;
    this.setPhase(P.PH_COUNTDOWN);
  }
  pause(why) {
    if (this.phase !== P.PH_PLAYING && this.phase !== P.PH_COUNTDOWN) return;
    this.pausedFrom = this.phase;
    this.setPhase(P.PH_PAUSED, why);
  }
  resume() { if (this.phase === P.PH_PAUSED) this.setPhase(this.pausedFrom); }
  togglePause() { if (this.phase === P.PH_PAUSED) this.resume(); else this.pause(); }
  /** Leaves a paused or finished game; the room stays open. */
  toLobby() {
    if (this.phase !== P.PH_PAUSED && this.phase !== P.PH_OVER) return;
    this.saveBest();
    this.resetBoard();
    this.over = null;
    this.setPhase(P.PH_LOBBY);
  }
  setMuted(m) { this.muted = !!m; this.lobbyDirty = true; this.emit({ t: 'e', k: 'mute', muted: this.muted }); }
  setMusic(m) { this.music = !!m; this.lobbyDirty = true; this.emit({ t: 'e', k: 'music', music: this.music }); }

  saveBest() {
    if (this.total <= this.best) return;
    this.best = this.total;
    if (this.onBest) this.onBest(this.best);
  }

  nextWave() {
    this.wave++;
    const w = P.wave(this.wave);
    const crowd = 1 + 0.35 * Math.max(0, this.count('remote') - 1); // more phones, more balloons
    w.bomb /= crowd;                                                 // ...but not more bombs
    this.info = w;
    this.spawnLeft = Math.round(w.count * crowd);
    this.gap = w.gap / crowd;
    this.spawnTimer = 0.4;
    this.spawned = 0;
    this.waveMisses = 0;
    this.wind = this.rand(-1, 1) * w.wind;
    this.emit({ t: 'e', k: 'wave', wv: this.wave, sub: w.sub });
  }
  clearWave() {
    const perfect = this.waveMisses === 0;
    const bonus = this.wave * 20 * (perfect ? 2 : 1);
    this.total += bonus;
    this.bonus += bonus;
    this.intermission = P.INTERMISSION_MS;
    this.saveBest();
    this.emit({ t: 'e', k: 'waveclear', wv: this.wave, bonus, perfect });
  }

  spawnBalloon() {
    const w = this.info;
    this.spawned++;
    const roll = this.rand01();
    const heart = this.lives >= P.MAX_LIVES ? 0 : this.lives === 1 ? 0.06 : 0.03;
    let ty = P.TY_NORMAL;
    if (this.spawned === 3 && w.first >= 0) ty = w.first;
    else if (roll < heart) ty = P.TY_HEART;
    else if (roll < heart + w.gold) ty = P.TY_GOLD;
    else if (roll < heart + w.gold + w.bomb) ty = P.TY_BOMB;
    const size = this.rand01();
    const r = ty === P.TY_GOLD ? 28 : ty === P.TY_BOMB ? 38 : ty === P.TY_HEART ? 34 : Math.round(30 + size * 18);
    const lo = r + 70, hi = P.W - r - 70;
    let x = this.rand(lo, hi);
    for (let i = 0; i < 4 && Math.abs(x - this.lastX) < 180; i++) x = this.rand(lo, hi);
    this.lastX = x;
    const vy = (w.speed + this.rand(0, 50)) * (ty === P.TY_GOLD ? 1.5 : 1);
    this.balloons.push({
      id: this.nextId++, x, y: -r - this.rand(0, 60), r, ty,
      ci: Math.floor(this.rand01() * 8), vy, ph: this.rand(0, Math.PI * 2), f: this.rand(1.2, 2.4)
    });
  }

  // ---------------------------------------------------------------- 60 Hz step
  step(dtMs) {
    this.now += dtMs;
    const dt = dtMs / 1000;
    if (this.shake > 0) this.shake = Math.max(0, this.shake - dt * 2.2);
    for (const [tok, p] of this.gone) if (this.now - p.leftAt > P.RESUME_MS) this.gone.delete(tok);

    if (this.phase !== P.PH_PAUSED && this.phase !== P.PH_OVER) {
      const d = this.players.get(this.driver);
      if (d && d.aim !== null) this.target = d.aim;
      this.ang += (this.target - this.ang) * (1 - Math.exp(-dt * P.AIM_EASE));
    }

    if (this.phase === P.PH_COUNTDOWN) {
      this.cdLeft -= dtMs;
      const n = Math.max(0, Math.ceil(this.cdLeft / 1000));
      if (n !== this.cdShown) { this.cdShown = n; this.emit({ t: 'e', k: 'cd', n }); }
      if (this.cdLeft <= 0) { this.setPhase(P.PH_PLAYING); this.nextWave(); }
    } else if (this.phase === P.PH_PLAYING) {
      this.play(dtMs, dt);
    } else if (this.phase === P.PH_OVER) {
      for (let i = this.balloons.length - 1; i >= 0; i--) { // the survivors drift back up
        const b = this.balloons[i];
        b.y -= 160 * dt;
        if (b.y < -b.r - 80) this.balloons.splice(i, 1);
      }
    }
  }

  play(dtMs, dt) {
    for (const p of this.players.values()) {
      if (p.combo > 0 && this.now - p.lastPopAt > P.COMBO_WINDOW_MS) p.combo = 0;
    }

    if (this.intermission > 0) {
      this.intermission -= dtMs;
      if (this.intermission <= 0) this.nextWave();
    } else if (this.spawnLeft > 0) {
      this.spawnTimer -= dt;
      if (this.spawnTimer <= 0) {
        this.spawnLeft--;
        this.spawnBalloon();
        this.spawnTimer = this.gap * this.rand(0.7, 1.3);
      }
    } else if (this.balloons.length === 0) {
      this.clearWave();
    }

    for (let i = this.balloons.length - 1; i >= 0; i--) {
      const b = this.balloons[i];
      b.y += b.vy * dt;
      b.x = clamp(b.x + (this.wind * 40 + Math.sin(this.now / 1000 * b.f + b.ph) * 26) * dt, b.r, P.W - b.r);
      if (b.y - b.r > P.H) {
        this.balloons.splice(i, 1);
        this.emit({ t: 'e', k: 'escape', id: b.id, ty: b.ty, x: Math.round(b.x) });
        if (b.ty === P.TY_NORMAL || b.ty === P.TY_GOLD) {
          this.waveMisses++;
          this.loseLife('escape', b.x, P.H);
          if (this.phase !== P.PH_PLAYING) return;
        }
      }
    }

    for (let i = this.projs.length - 1; i >= 0; i--) {
      const s = this.projs[i];
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      let hit = null;
      let dead = s.x < -60 || s.x > P.W + 60 || s.y < -60 || s.y > P.H + 60;
      if (!dead) {
        for (let j = this.balloons.length - 1; j >= 0; j--) {
          const b = this.balloons[j];
          const dx = b.x - s.x, dy = b.y - s.y;
          const rr = P.PROJ_R + (b.ty === P.TY_BOMB ? b.r * P.BOMB_CORE : b.r + P.HIT_EXTRA);
          if (dx * dx + dy * dy < rr * rr) { hit = b; dead = true; this.balloons.splice(j, 1); break; }
        }
      }
      if (!dead) continue;
      this.projs.splice(i, 1);
      const owner = this.find(s.ow);
      if (owner) owner.proj = Math.max(0, owner.proj - 1);
      if (hit) {
        this.pop(owner, s.ow, hit);
        if (this.phase !== P.PH_PLAYING) return;
      }
    }
  }

  pop(p, by, b) {
    const ev = { t: 'e', k: 'pop', id: b.id, x: Math.round(b.x), y: Math.round(b.y), ty: b.ty, ci: b.ci, pts: 0, mult: 0, by, combo: 0 };
    if (b.ty === P.TY_BOMB) {
      if (p) p.combo = 0;
      this.waveMisses++;
      this.shake = 1;
      this.emit(ev);
      this.loseLife('bomb', b.x, b.y);
      return;
    }
    let combo = 1;
    if (p) {
      combo = this.now - p.lastPopAt <= P.COMBO_WINDOW_MS ? p.combo + 1 : 1;
      p.combo = combo;
      p.lastPopAt = this.now;
      p.pops++;
      if (combo > p.bestCombo) p.bestCombo = combo;
    }
    this.pops++;
    if (combo > this.bestCombo) this.bestCombo = combo;
    ev.combo = combo;
    ev.mult = P.mult(combo);
    ev.pts = P.PTS[b.ty] * ev.mult;
    if (p) p.score += ev.pts;
    this.total += ev.pts;
    if (b.ty === P.TY_HEART) this.lives = Math.min(P.MAX_LIVES, this.lives + 1);
    if (combo >= 3) this.shake = Math.max(this.shake, Math.min(0.6, combo * 0.06));
    this.emit(ev);
  }

  loseLife(why, x, y) {
    this.lives--;
    this.emit({ t: 'e', k: 'life', lv: this.lives, why, x: Math.round(x), y: Math.round(y) });
    if (this.lives <= 0) this.gameOver();
  }

  gameOver() {
    this.projs = [];
    this.saveBest();
    const board = [];
    for (const p of this.players.values()) if (p.role === 'remote' || p.shots > 0) board.push(p);
    for (const p of this.gone.values()) if (p.shots > 0) board.push(p);
    board.sort((a, b) => b.score - a.score || a.id - b.id);
    const acc = (pops, shots) => (shots ? Math.round(pops * 100 / shots) : 0);
    this.over = {
      total: this.total, bonus: this.bonus, wave: this.wave, pops: this.pops, shots: this.shots,
      acc: acc(this.pops, this.shots), bestCombo: this.bestCombo, best: this.best,
      record: this.total > this.bestAtStart,
      winner: board.length ? this.pub(board[0]) : null,
      players: board.map((p) => ({ id: p.id, name: p.name, color: p.color, score: p.score, pops: p.pops, acc: acc(p.pops, p.shots), bestCombo: p.bestCombo }))
    };
    this.setPhase(P.PH_OVER);
    this.emit({ t: 'e', k: 'over', stats: this.over });
  }

  // ---------------------------------------------------------------- wire format
  /** Everything a screen needs to draw one tick. Kept small: it goes out 60 times a second. */
  frame() {
    const sc = {}, cb = {}, am = [];
    for (const p of this.players.values()) {
      if (p.role === 'spectator') continue;
      sc[p.id] = p.score;
      cb[p.id] = p.combo;
      if (p.aim !== null && (p.role === 'remote' || p.id === this.driver)) am.push([p.id, r1(p.aim)]);
    }
    return {
      t: 's', n: Math.round(this.now), ph: this.phase, wv: this.wave, lv: this.lives, to: this.total,
      ang: Math.round(this.ang * 100) / 100, dr: this.driver, am,
      bl: this.balloons.map((b) => [b.id, r1(b.x), r1(b.y), b.r, b.ty, b.ci]),
      pr: this.projs.map((s) => [s.id, r1(s.x), r1(s.y), s.ow]),
      sc, cb, left: this.spawnLeft + this.balloons.length,
      shk: Math.round(this.shake * 1000) / 1000,
      cd: this.phase === P.PH_COUNTDOWN ? Math.max(0, Math.round(this.cdLeft)) : null
    };
  }
  lobby() {
    return {
      t: 'lobby', room: this.room, phase: this.phase, lives: this.lives, wave: this.wave, total: this.total,
      muted: this.muted, music: this.music, best: this.best, over: this.over,
      players: [...this.players.values()].map((p) => this.pub(p))
    };
  }
}
