// Balloon Blitz — server-side game simulation (Node mirror of Java MiniServer.Game).
// Deterministic structure, 60 Hz tick, JSON protocol per public/js/proto.js.
import '../public/js/proto.js';
const P = globalThis.PROTO;

let nextId = 1;
const nid = () => nextId++;
const rand = (a, b) => a + Math.random() * (b - a);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export class Player {
  constructor(id, name, role) {
    this.id = id;
    this.name = name || ('Player ' + id);
    this.role = role; // 'display' | 'remote'
    this.color = P.PALETTE[(id - 1) % P.PALETTE.length];
    this.score = 0;
    this.combo = 0;
    this.lastPopAt = -1e9;
    this.cooldownUntil = 0;
    this.tilt = 0;
    this.projCount = 0;
    this.pops = 0;
    this.shots = 0;
    this.ws = null; // set by server
  }
}

export class Game {
  constructor(room, opts = {}) {
    this.room = room;
    this.phase = P.PH_LOBBY;
    this.players = new Map(); // id -> Player
    this.display = null;
    this.ang = 0;          // current cannon angle (eased)
    this.tiltTarget = 0;   // from remotes
    this.balloons = [];    // {id,x,y,r,ty,ci,vy,ph,wound}
    this.projs = [];       // {id,x,y,ow}
    this.wave = 0;
    this.lives = P.START_LIVES;
    this.tick = 0;
    this.now = 0;          // ms since game epoch
    this.events = [];      // queued events for this tick
    this.phaseAt = 0;      // when phase started (ms)
    this.countdownLeft = 0;
    this.spawnLeft = 0;    // balloons left to spawn this wave
    this.spawnTimer = 0;
    this.intermission = 0;
    this.wind = 0;
    this.shake = 0;
    this.banner = null;    // {txt, sub, until}
    this.muted = false;
    this.best = opts.best || 0;
    this.onBest = opts.onBest || null;
    this.stats = { pops: 0, shots: 0, bestCombo: 0 };
  }

  addPlayer(p) {
    this.players.set(p.id, p);
    if (p.role === 'display') this.display = p;
    this.emit({ t: 'e', k: 'join', p: this.pub(p) });
    this.broadcastLobby();
  }
  removePlayer(id) {
    const p = this.players.get(id);
    if (!p) return;
    this.players.delete(id);
    if (this.display && this.display.id === id) this.display = null;
    this.emit({ t: 'e', k: 'leave', id, name: p.name });
    this.broadcastLobby();
  }
  pub(p) { return { id: p.id, name: p.name, color: p.color, role: p.role, score: p.score, combo: p.combo }; }

  emit(ev) { this.events.push(ev); }
  broadcast(msg) {
    const s = JSON.stringify(msg);
    for (const p of this.players.values()) if (p.ws) p.ws.send(s);
  }
  broadcastLobby() {
    this.broadcast({ t: 'lobby', room: this.room, phase: this.phase, lives: this.lives, wave: this.wave, muted: this.muted, best: this.best, players: [...this.players.values()].map(p => this.pub(p)) });
  }

  start(byId) {
    if (this.phase === P.PH_PLAYING || this.phase === P.PH_COUNTDOWN || this.phase === P.PH_PAUSED) return;
    this.wave = 0;
    this.lives = P.START_LIVES;
    this.balloons = [];
    this.projs = [];
    this.ang = 0; this.tiltTarget = 0;
    this.shake = 0; this.banner = null;
    for (const p of this.players.values()) { p.score = 0; p.combo = 0; p.lastPopAt = -1e9; p.cooldownUntil = 0; p.projCount = 0; p.pops = 0; p.shots = 0; }
    this.stats = { pops: 0, shots: 0, bestCombo: 0 };
    this.phase = P.PH_COUNTDOWN;
    this.phaseAt = this.now;
    this.countdownLeft = P.COUNTDOWN_MS;
    this.emit({ t: 'e', k: 'phase', ph: this.phase });
    this.nextWave();
  }
  nextWave() {
    this.wave++;
    this.spawnLeft = 5 + this.wave * 3;
    this.spawnTimer = 0.4;
    this.wind = rand(-1, 1);
    const sub = this.wave === 1 ? 'GET READY' : (this.wave >= 3 && this.wave % 5 === 0 ? 'BOMB WAVE!' : (this.wave >= 2 && this.wave % 4 === 0 ? 'GOLD RUSH' : ''));
    this.banner = { txt: 'WAVE ' + this.wave, sub, until: this.now + 2200 };
    this.emit({ t: 'e', k: 'wave', wv: this.wave });
  }
  togglePause(byId) {
    if (this.phase === P.PH_PLAYING) { this.phase = P.PH_PAUSED; this.phaseAt = this.now; this.emit({ t: 'e', k: 'phase', ph: this.phase }); }
    else if (this.phase === P.PH_PAUSED) { this.phase = P.PH_PLAYING; this.phaseAt = this.now; this.emit({ t: 'e', k: 'phase', ph: this.phase }); }
  }
  setMuted(m) { this.muted = m; this.emit({ t: 'e', k: 'mute', muted: m }); }

  setTilt(playerId, a) {
    const p = this.players.get(playerId);
    if (!p || p.role !== 'remote') return;
    p.tilt = clamp(a, -P.TILT_MAX, P.TILT_MAX);
    this.tiltTarget = p.tilt; // last input wins
  }
  shoot(playerId) {
    const p = this.players.get(playerId);
    if (!p) return;
    if (this.phase !== P.PH_PLAYING) return;
    if (this.now < p.cooldownUntil) return;
    if (p.projCount >= P.MAX_PROJ_PER_PLAYER) return;
    p.cooldownUntil = this.now + P.COOLDOWN_MS;
    p.projCount++;
    p.shots++;
    this.stats.shots++;
    const a = this.ang * Math.PI / 180;
    const dx = Math.sin(a), dy = -Math.cos(a);
    const id = nid();
    this.projs.push({ id, x: P.PIVOT_X + dx * P.BARREL, y: P.PIVOT_Y + dy * P.BARREL, ow: p.id, vx: dx * P.PROJ_SPEED, vy: dy * P.PROJ_SPEED });
    this.emit({ t: 'e', k: 'shoot', by: p.id, a: this.ang });
  }

  spawnBalloon() {
    const wv = this.wave;
    let ty = P.TY_NORMAL;
    const roll = Math.random();
    if (roll < 0.03) ty = P.TY_HEART;
    else if (wv >= 2 && roll < 0.03 + 0.08) ty = P.TY_GOLD;
    else if (wv >= 3 && roll < 0.03 + 0.08 + 0.10) ty = P.TY_BOMB;
    const r = ty === P.TY_GOLD ? 24 : ty === P.TY_BOMB ? 36 : ty === P.TY_HEART ? 30 : rand(26, 46);
    const vyBase = 50 + wv * 9 + rand(0, 45);
    const vy = ty === P.TY_GOLD ? vyBase * 1.6 : vyBase;
    this.balloons.push({
      id: nid(), x: rand(r + 30, P.W - r - 30), y: -r - rand(0, 60), r, ty,
      ci: Math.floor(Math.random() * 8), vy, ph: rand(0, Math.PI * 2), f: rand(1.2, 2.4)
    });
  }

  tickStep(dtMs) {
    this.now += dtMs;
    const dt = dtMs / 1000;
    if (this.shake > 0) this.shake = Math.max(0, this.shake - dt * 2.2);

    if (this.phase === P.PH_COUNTDOWN) {
      const left = P.COUNTDOWN_MS - (this.now - this.phaseAt);
      const n = Math.ceil(left / 1000);
      if (n !== this.countdownLeft) { this.countdownLeft = n; this.emit({ t: 'e', k: 'cd', n }); }
      if (left <= 0) { this.phase = P.PH_PLAYING; this.phaseAt = this.now; this.emit({ t: 'e', k: 'phase', ph: this.phase }); }
    }

    if (this.phase === P.PH_PLAYING) {
      // cannon eases toward tilt target
      this.tiltTarget = clamp(this.tiltTarget, P.ANGLE_MIN, P.ANGLE_MAX);
      this.ang += (this.tiltTarget - this.ang) * Math.min(1, dt * 14);

      // spawning
      if (this.intermission > 0) {
        this.intermission -= dtMs;
        if (this.intermission <= 0) this.nextWave();
      } else if (this.spawnLeft > 0) {
        this.spawnTimer -= dt;
        if (this.spawnTimer <= 0) {
          this.spawnLeft--;
          this.spawnBalloon();
          const interval = Math.max(0.35, 1.15 - this.wave * 0.08);
          this.spawnTimer = interval * rand(0.7, 1.3);
        }
      } else if (this.balloons.length === 0) {
        this.intermission = P.INTERMISSION_MS;
        this.emit({ t: 'e', k: 'waveclear', wv: this.wave });
      }

      // balloons
      for (let i = this.balloons.length - 1; i >= 0; i--) {
        const b = this.balloons[i];
        b.y += b.vy * dt;
        b.x += (this.wind * 40 + Math.sin(this.now / 1000 * b.f + b.ph) * 22) * dt;
        if (b.x < b.r) { b.x = b.r; }
        if (b.x > P.W - b.r) { b.x = P.W - b.r; }
        if (b.y - b.r > P.H) {
          this.balloons.splice(i, 1);
          this.emit({ t: 'e', k: 'escape', id: b.id, ty: b.ty });
          if (b.ty === P.TY_NORMAL || b.ty === P.TY_GOLD) this.loseLife('escape');
        }
      }

      // projectiles
      for (let i = this.projs.length - 1; i >= 0; i--) {
        const pr = this.projs[i];
        pr.x += pr.vx * dt;
        pr.y += pr.vy * dt;
        let dead = false;
        if (pr.x < -60 || pr.x > P.W + 60 || pr.y < -60 || pr.y > P.H + 60) dead = true;
        if (!dead) {
          for (let j = this.balloons.length - 1; j >= 0; j--) {
            const b = this.balloons[j];
            const dx = b.x - pr.x, dy = b.y - pr.y;
            const rr = b.r + P.PROJ_R;
            if (dx * dx + dy * dy < rr * rr) {
              dead = true;
              this.balloons.splice(j, 1);
              this.pop(pr, b);
              break;
            }
          }
        }
        if (dead) {
          const owner = this.players.get(pr.ow);
          if (owner) owner.projCount = Math.max(0, owner.projCount - 1);
          this.projs.splice(i, 1);
        }
      }
    }

    this.tick++;
    // state frame
    const sc = {}, cb = {};
    for (const p of this.players.values()) { sc[p.id] = p.score; cb[p.id] = p.combo; }
    this.broadcast({
      t: 's', ph: this.phase, wv: this.wave, lv: this.lives, ang: +this.ang.toFixed(2),
      bl: this.balloons.map(b => [b.id, Math.round(b.x), Math.round(b.y), b.r, b.ty, b.ci]),
      pr: this.projs.map(p => [p.id, Math.round(p.x), Math.round(p.y), p.ow]),
      sc, cb, shk: +this.shake.toFixed(3),
      bn: this.banner && this.now < this.banner.until ? [this.banner.txt, this.banner.sub] : null,
      cd: this.phase === P.PH_COUNTDOWN ? Math.max(0, P.COUNTDOWN_MS - (this.now - this.phaseAt)) : null
    });
    for (const ev of this.events) this.broadcast(ev);
    this.events = [];
  }

  pop(pr, b) {
    const p = this.players.get(pr.ow);
    this.stats.pops++;
    if (b.ty === P.TY_BOMB) {
      if (p) { p.combo = 0; }
      this.shake = 1;
      this.loseLife('bomb', b.x, b.y);
      this.emit({ t: 'e', k: 'pop', id: b.id, x: Math.round(b.x), y: Math.round(b.y), ty: b.ty, ci: b.ci, pts: 0, mult: 0, by: pr.ow, combo: 0 });
      return;
    }
    let combo = 1, m = 1, pts = 0;
    if (p) {
      combo = (this.now - p.lastPopAt <= P.COMBO_WINDOW_MS) ? p.combo + 1 : 1;
      p.combo = combo; p.lastPopAt = this.now;
      p.pops++;
      m = P.mult(combo);
      pts = P.PTS[b.ty] * m;
      p.score += pts;
      if (combo > this.stats.bestCombo) this.stats.bestCombo = combo;
    }
    if (b.ty === P.TY_HEART) this.lives = Math.min(P.MAX_LIVES, this.lives + 1);
    if (combo >= 3) this.shake = Math.max(this.shake, Math.min(0.6, combo * 0.06));
    this.emit({ t: 'e', k: 'pop', id: b.id, x: Math.round(b.x), y: Math.round(b.y), ty: b.ty, ci: b.ci, pts, mult: m, by: pr.ow, combo });
  }

  loseLife(why, x, y) {
    this.lives--;
    this.emit({ t: 'e', k: 'life', lv: this.lives, why, x: x ? Math.round(x) : null, y: y ? Math.round(y) : null });
    if (this.lives <= 0) {
      this.phase = P.PH_OVER;
      this.phaseAt = this.now;
      const total = [...this.players.values()].reduce((s, p) => s + p.score, 0);
      if (total > this.best) { this.best = total; if (this.onBest) this.onBest(total); }
      let winner = null, ws = -1;
      for (const p of this.players.values()) if (p.role === 'remote' && p.score > ws) { ws = p.score; winner = this.pub(p); }
      this.emit({ t: 'e', k: 'over', stats: { total, pops: this.stats.pops, shots: this.stats.shots, bestCombo: this.stats.bestCombo, best: this.best, winner } });
      this.emit({ t: 'e', k: 'phase', ph: this.phase });
      this.broadcastLobby();
    }
  }
}
