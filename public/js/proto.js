/* Balloon Blitz — shared protocol constants. Classic script: sets globalThis.PROTO (browser + Node). */
(function (g) {
  'use strict';
  var PROTO = {
    W: 1920,
    H: 1080,
    PIVOT_X: 960,
    PIVOT_Y: 1042,
    BARREL: 95,
    ANGLE_MIN: -80,
    ANGLE_MAX: 80,
    PROJ_SPEED: 1500,
    PROJ_R: 9,
    COOLDOWN_MS: 250,
    MAX_PROJ_PER_PLAYER: 3,
    START_LIVES: 3,
    MAX_LIVES: 5,
    COMBO_WINDOW_MS: 1200,
    COUNTDOWN_MS: 3000,
    INTERMISSION_MS: 2500,
    DISCOVERY_PORT: 8772,
    DISCOVER_MAGIC: 'BALLOONBLITZ_DISCOVER',
    REPLY_MAGIC: 'BALLOONBLITZ',
    ROOM_ALPHABET: 'ABCDEFGHJKMNPQRSTUVWXYZ23456789',
    // balloon types
    TY_NORMAL: 0, TY_GOLD: 1, TY_BOMB: 2, TY_HEART: 3,
    PTS: [10, 50, 20, 0],
    // phases
    PH_LOBBY: 0, PH_COUNTDOWN: 1, PH_PLAYING: 2, PH_PAUSED: 3, PH_OVER: 4,
    PALETTE: ['#ff5d5d', '#ffb84d', '#ffe14d', '#6dff6d', '#4dd8ff', '#7d7dff', '#ff6de1', '#ff8a5c'],
    TILT_MAX: 80
  };
  function mult(combo) {
    if (combo < 3) return 1;
    if (combo < 5) return 2;
    if (combo < 8) return 3;
    if (combo < 12) return 4;
    return 5;
  }
  PROTO.mult = mult;
  g.PROTO = PROTO;
})(typeof window !== 'undefined' ? window : globalThis);
