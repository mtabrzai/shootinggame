/* Balloon Blitz — shared protocol constants and pure rules.
 * Classic script: sets globalThis.PROTO (browser + Node). Mirrored by Game.java;
 * test/parity.mjs fails if the two drift apart. */
(function (g) {
  'use strict';
  var PROTO = {
    // world (all coordinates are in this 1920x1080 space, whatever the real screen is)
    W: 1920,
    H: 1080,
    PIVOT_X: 960,
    PIVOT_Y: 1030,
    BARREL: 140,
    ANGLE_MIN: -80,
    ANGLE_MAX: 80,
    TILT_MAX: 80,
    AIM_EASE: 24,            // 1/s — cannon closes ~1/3 of the gap every tick
    TAKEOVER_DEG: 6,         // how far a resting phone must move before it takes the cannon

    // shooting
    PROJ_SPEED: 1600,
    PROJ_R: 12,
    HIT_EXTRA: 6,            // near misses on balloons still count...
    BOMB_CORE: 0.75,         // ...and grazing the edge of a bomb does not set it off
    COOLDOWN_MS: 250,
    MAX_PROJ_PER_PLAYER: 3,

    // rules
    START_LIVES: 3,
    MAX_LIVES: 5,
    COMBO_WINDOW_MS: 1200,
    COUNTDOWN_MS: 3000,
    INTERMISSION_MS: 2500,
    RESTART_GUARD_MS: 1500,  // a held SHOOT button must not skip the game-over screen

    // room
    MAX_REMOTES: 4,
    MAX_SPECTATORS: 8,
    RESUME_MS: 60000,        // a dropped phone gets its score back within this time
    ROOM_ALPHABET: 'ABCDEFGHJKMNPQRSTUVWXYZ23456789',
    PORT: 8772,              // preferred HTTP + WebSocket port (TCP)
    DISCOVERY_PORT: 8772,    // UDP
    DISCOVER_MAGIC: 'BALLOONBLITZ_DISCOVER',
    REPLY_MAGIC: 'BALLOONBLITZ',

    // balloon types
    TY_NORMAL: 0, TY_GOLD: 1, TY_BOMB: 2, TY_HEART: 3,
    PTS: [10, 50, 0, 0],

    // phases
    PH_LOBBY: 0, PH_COUNTDOWN: 1, PH_PLAYING: 2, PH_PAUSED: 3, PH_OVER: 4,

    PLAYER_COLORS: ['#4dd8ff', '#ff6de1', '#ffe14d', '#6dff6d'],
    TV_COLOR: '#ffffff',
    SPECTATOR_COLOR: '#9aa6d8'
  };

  /** Score multiplier for a combo of n pops: x2 at 3, x3 at 5, x4 at 8, x5 at 12+. */
  PROTO.mult = function (combo) {
    if (combo < 3) return 1;
    if (combo < 5) return 2;
    if (combo < 8) return 3;
    if (combo < 12) return 4;
    return 5;
  };

  /**
   * What wave n is made of. The banner text and the balloons that really spawn both come
   * from here, so a "GOLD RUSH" banner always means a gold rush.
   */
  PROTO.wave = function (n) {
    var w = {
      sub: '',
      count: 5 + n * 3,
      gap: Math.max(0.42, 1.15 - n * 0.07),   // seconds between balloons
      speed: Math.min(300, 72 + n * 9),       // px/s before the random part
      gold: n >= 2 ? 0.08 : 0,
      bomb: n >= 3 ? Math.min(0.2, 0.08 + n * 0.01) : 0,
      wind: 1,
      first: -1                               // type guaranteed to appear in this wave
    };
    if (n === 1) w.sub = 'POP THEM ALL!';
    else if (n === 2) { w.sub = 'GOLD IS WORTH 50'; w.first = PROTO.TY_GOLD; }
    else if (n === 3) { w.sub = "DON'T SHOOT THE BOMBS"; w.first = PROTO.TY_BOMB; }
    else if (n % 5 === 0) { w.sub = 'BOMB WAVE'; w.bomb = 0.34; }
    else if (n % 4 === 0) { w.sub = 'GOLD RUSH'; w.gold = 0.4; w.bomb = 0.06; }
    else if (n % 7 === 0) { w.sub = 'STORMY SKIES'; w.wind = 3.2; }
    else if (n % 6 === 0) { w.sub = 'SPEED ROUND'; w.speed = w.speed * 1.35; w.count = Math.round(w.count * 0.8); }
    else w.sub = n % 2 === 0 ? 'KEEP IT UP' : 'FASTER!';
    return w;
  };

  g.PROTO = PROTO;
})(typeof window !== 'undefined' ? window : globalThis);
