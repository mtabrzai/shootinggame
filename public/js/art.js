/* Balloon Blitz — all artwork, drawn by code. Every picture is painted once into an offscreen
 * canvas and then only copied, so a Fire TV Stick never builds a gradient during the game.
 * Units are world units (1920x1080); q is how many real pixels one unit gets. */
(function (w) {
  'use strict';
  var TAU = Math.PI * 2;
  var REF = 48; // balloon sprites are painted at this radius and scaled to the real one

  // [highlight, body, shade, glow]
  var BALLOONS = [
    ['#ffc2c2', '#ff4d5e', '#a30f35', '255,77,94'],    // red
    ['#ffe0b0', '#ff9a2e', '#b04a00', '255,154,46'],   // orange
    ['#fff7b8', '#ffd92e', '#b98200', '255,217,46'],   // yellow
    ['#d2ffc9', '#4fe065', '#0f7a3a', '79,224,101'],   // green
    ['#c9f8ff', '#35d3ff', '#0673a8', '53,211,255'],   // cyan
    ['#cfd4ff', '#6b7bff', '#2a2fa8', '107,123,255'],  // blue
    ['#ffd0fa', '#f45dff', '#8a1aa0', '244,93,255'],   // magenta
    ['#ffd6e6', '#ff7eb0', '#b3305f', '255,126,176']   // pink
  ];
  var GOLD = ['#fffbe0', '#ffd23a', '#a86400', '255,210,58'];
  var HEART = ['#ffe3ee', '#ff5c93', '#a8124e', '255,92,147'];

  function canvas(width, height) {
    var c = document.createElement('canvas');
    c.width = Math.max(1, Math.ceil(width));
    c.height = Math.max(1, Math.ceil(height));
    return c;
  }

  /** Paints a sprite of the given size whose (0,0) is at (ox, oy). */
  function sprite(q, width, height, ox, oy, paint) {
    var c = canvas(width * q, height * q), g = c.getContext('2d');
    g.scale(q, q);
    g.translate(ox, oy);
    paint(g);
    return { img: c, x: -ox, y: -oy, w: c.width / q, h: c.height / q };
  }

  function radial(g, x0, y0, r0, x1, y1, r1, stops) {
    var d = g.createRadialGradient(x0, y0, r0, x1, y1, r1);
    for (var i = 0; i < stops.length; i += 2) d.addColorStop(stops[i], stops[i + 1]);
    return d;
  }
  function linear(g, x0, y0, x1, y1, stops) {
    var d = g.createLinearGradient(x0, y0, x1, y1);
    for (var i = 0; i < stops.length; i += 2) d.addColorStop(stops[i], stops[i + 1]);
    return d;
  }
  function round(g, x, y, width, height, r) {
    g.beginPath();
    g.moveTo(x + r, y);
    g.arcTo(x + width, y, x + width, y + height, r);
    g.arcTo(x + width, y + height, x, y + height, r);
    g.arcTo(x, y + height, x, y, r);
    g.arcTo(x, y, x + width, y, r);
    g.closePath();
  }
  function star(g, x, y, R, r, n, rot) {
    g.beginPath();
    for (var i = 0; i < n * 2; i++) {
      var a = rot + i * Math.PI / n, d = i % 2 ? r : R;
      if (i) g.lineTo(x + Math.sin(a) * d, y - Math.cos(a) * d);
      else g.moveTo(x + Math.sin(a) * d, y - Math.cos(a) * d);
    }
    g.closePath();
  }

  // ------------------------------------------------------------ balloons
  function balloonPath(g, r) {
    g.beginPath();
    g.moveTo(0, r * 1.1);
    g.bezierCurveTo(-r * 0.42, r * 0.94, -r, r * 0.5, -r, -r * 0.05);
    g.bezierCurveTo(-r, -r * 0.62, -r * 0.56, -r, 0, -r);
    g.bezierCurveTo(r * 0.56, -r, r, -r * 0.62, r, -r * 0.05);
    g.bezierCurveTo(r, r * 0.5, r * 0.42, r * 0.94, 0, r * 1.1);
    g.closePath();
  }
  function heartPath(g, r) {
    g.beginPath();
    g.moveTo(0, r * 1.08);
    g.bezierCurveTo(-r * 0.5, r * 0.72, -r * 1.12, r * 0.25, -r * 1.12, -r * 0.32);
    g.bezierCurveTo(-r * 1.12, -r * 0.82, -r * 0.78, -r * 0.98, -r * 0.54, -r * 0.98);
    g.bezierCurveTo(-r * 0.24, -r * 0.98, -r * 0.06, -r * 0.8, 0, -r * 0.6);
    g.bezierCurveTo(r * 0.06, -r * 0.8, r * 0.24, -r * 0.98, r * 0.54, -r * 0.98);
    g.bezierCurveTo(r * 0.78, -r * 0.98, r * 1.12, -r * 0.82, r * 1.12, -r * 0.32);
    g.bezierCurveTo(r * 1.12, r * 0.25, r * 0.5, r * 0.72, 0, r * 1.08);
    g.closePath();
  }

  /** The shared glossy look: glow, body, bounced light from the horizon, rim and highlights. */
  function glossy(g, r, c, path) {
    g.fillStyle = radial(g, 0, 0, r * 0.7, 0, 0, r * 1.55, [0, 'rgba(' + c[3] + ',0.38)', 1, 'rgba(' + c[3] + ',0)']);
    g.fillRect(-r * 1.6, -r * 1.6, r * 3.2, r * 3.2);
    // knot
    g.fillStyle = c[2];
    g.beginPath();
    g.moveTo(-r * 0.04, r * 1.04);
    g.lineTo(-r * 0.16, r * 1.24);
    g.quadraticCurveTo(0, r * 1.17, r * 0.16, r * 1.24);
    g.lineTo(r * 0.04, r * 1.04);
    g.fill();
    path(g, r);
    g.save();
    g.clip();
    g.fillStyle = radial(g, -r * 0.34, -r * 0.42, r * 0.05, 0, 0, r * 1.25, [0, c[0], 0.42, c[1], 1, c[2]]);
    g.fillRect(-r * 1.3, -r * 1.3, r * 2.6, r * 2.6);
    g.fillStyle = radial(g, r * 0.25, r * 0.95, 0, r * 0.25, r * 0.95, r * 0.9, [0, 'rgba(255,150,240,0.42)', 1, 'rgba(255,150,240,0)']);
    g.fillRect(-r * 1.3, -r * 0.2, r * 2.6, r * 1.6);
    // soft window reflection
    g.save();
    g.translate(-r * 0.42, -r * 0.44);
    g.rotate(-0.62);
    g.scale(1, 1.7);
    g.fillStyle = radial(g, 0, 0, 0, 0, 0, r * 0.3, [0, 'rgba(255,255,255,0.95)', 0.45, 'rgba(255,255,255,0.55)', 1, 'rgba(255,255,255,0)']);
    g.beginPath();
    g.arc(0, 0, r * 0.3, 0, TAU);
    g.fill();
    g.restore();
    g.restore();
    path(g, r);
    g.lineWidth = r * 0.045;
    g.strokeStyle = 'rgba(255,255,255,0.4)';
    g.stroke();
    // small crisp glint
    g.fillStyle = 'rgba(255,255,255,0.9)';
    g.beginPath();
    g.arc(r * 0.5, r * 0.36, r * 0.05, 0, TAU);
    g.fill();
  }

  function paintBomb(g, r) {
    // red danger halo keeps the black ball readable against the night sky
    g.fillStyle = radial(g, 0, 0, r * 0.8, 0, 0, r * 1.6, [0, 'rgba(255,50,60,0.6)', 1, 'rgba(255,50,60,0)']);
    g.fillRect(-r * 1.6, -r * 1.6, r * 3.2, r * 3.2);
    // fuse and cap
    g.strokeStyle = '#c9a26a';
    g.lineWidth = r * 0.1;
    g.lineCap = 'round';
    g.beginPath();
    g.moveTo(r * 0.12, -r * 1.05);
    g.quadraticCurveTo(r * 0.2, -r * 1.42, r * 0.52, -r * 1.38);
    g.stroke();
    g.save();
    g.rotate(0.12);
    g.fillStyle = '#3c3c50';
    round(g, -r * 0.26, -r * 1.14, r * 0.52, r * 0.28, r * 0.07);
    g.fill();
    g.restore();
    g.fillStyle = radial(g, -r * 0.36, -r * 0.42, r * 0.04, 0, 0, r * 1.05, [0, '#6a6a80', 0.3, '#2b2b38', 1, '#07070c']);
    g.beginPath();
    g.arc(0, 0, r, 0, TAU);
    g.fill();
    g.lineWidth = r * 0.07;
    g.strokeStyle = '#ff4d5e';
    g.stroke();
    // skull
    g.fillStyle = '#fbf8ff';
    g.beginPath();
    g.arc(0, -r * 0.1, r * 0.5, 0, TAU);
    g.fill();
    round(g, -r * 0.27, r * 0.18, r * 0.54, r * 0.4, r * 0.1);
    g.fill();
    g.fillStyle = '#14141c';
    g.beginPath();
    g.ellipse(-r * 0.2, -r * 0.08, r * 0.15, r * 0.17, 0.15, 0, TAU);
    g.ellipse(r * 0.2, -r * 0.08, r * 0.15, r * 0.17, -0.15, 0, TAU);
    g.fill();
    g.beginPath();
    g.moveTo(0, r * 0.08);
    g.lineTo(-r * 0.07, r * 0.21);
    g.lineTo(r * 0.07, r * 0.21);
    g.fill();
    g.fillRect(-r * 0.115, r * 0.36, r * 0.04, r * 0.2);
    g.fillRect(r * 0.075, r * 0.36, r * 0.04, r * 0.2);
    g.fillRect(-r * 0.02, r * 0.36, r * 0.04, r * 0.2);
  }

  // ------------------------------------------------------------ cannon
  function paintBarrel(g, len) {
    var metal = linear(g, -46, 0, 46, 0, [0, '#1b1d42', 0.18, '#4c55a8', 0.42, '#e6eaff', 0.56, '#9aa4f0', 0.8, '#444c9e', 1, '#15173a']);
    g.fillStyle = metal;
    g.beginPath();
    g.moveTo(-44, 14);
    g.lineTo(-33, -len + 26);
    g.lineTo(33, -len + 26);
    g.lineTo(44, 14);
    g.closePath();
    g.fill();
    // bands
    g.fillStyle = 'rgba(12,12,40,0.55)';
    g.fillRect(-39, -len * 0.42, 78, 9);
    g.fillStyle = 'rgba(255,255,255,0.22)';
    g.fillRect(-39, -len * 0.42 + 9, 78, 3);
    // neon rim light
    g.lineWidth = 4;
    g.lineCap = 'round';
    g.strokeStyle = '#4dd8ff';
    g.beginPath();
    g.moveTo(-44, 10);
    g.lineTo(-34, -len + 26);
    g.stroke();
    g.strokeStyle = '#ff6de1';
    g.beginPath();
    g.moveTo(44, 10);
    g.lineTo(34, -len + 26);
    g.stroke();
    // muzzle
    g.fillStyle = metal;
    round(g, -45, -len, 90, 30, 11);
    g.fill();
    g.lineWidth = 3.5;
    g.strokeStyle = '#ffe14d';
    g.stroke();
    g.fillStyle = '#0a0a1e';
    g.beginPath();
    g.ellipse(0, -len + 5, 31, 6.5, 0, 0, TAU);
    g.fill();
  }
  function paintHub(g) {
    g.fillStyle = radial(g, -14, -18, 4, 0, 0, 54, [0, '#aeb6ff', 0.45, '#5660b8', 1, '#1b1d44']);
    g.beginPath();
    g.arc(0, 0, 52, 0, TAU);
    g.fill();
    g.lineWidth = 4;
    g.strokeStyle = '#9fb0ff';
    g.stroke();
    g.fillStyle = '#14163a';
    g.beginPath();
    g.arc(0, 0, 25, 0, TAU);
    g.fill();
  }
  function paintBase(g) {
    g.fillStyle = 'rgba(3,2,16,0.45)';
    g.beginPath();
    g.ellipse(0, 52, 250, 26, 0, 0, TAU);
    g.fill();
    g.fillStyle = linear(g, 0, -20, 0, 60, [0, '#5b64bd', 0.35, '#363c86', 1, '#16183c']);
    g.beginPath();
    g.moveTo(-172, 60);
    g.quadraticCurveTo(-166, 6, -112, 0);
    g.lineTo(112, 0);
    g.quadraticCurveTo(166, 6, 172, 60);
    g.closePath();
    g.fill();
    g.lineWidth = 3.5;
    g.strokeStyle = 'rgba(170,190,255,0.75)';
    g.stroke();
    g.fillStyle = '#0d0f2c';
    round(g, -128, 20, 256, 13, 6.5);
    g.fill();
  }

  // ------------------------------------------------------------ night sky
  function rnd(seed) { // small repeatable random, so the scenery looks the same every time
    var s = seed;
    return function () { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; };
  }

  function paintSky(g, W, H) {
    var i;
    g.fillStyle = linear(g, 0, 0, 0, H, [0, '#060218', 0.35, '#170c47', 0.68, '#3d1a78', 0.88, '#7a2c92', 1, '#b5408f']);
    g.fillRect(0, 0, W, H);
    var clouds = [[420, 330, 620, '90,60,220'], [1500, 250, 700, '30,110,220'], [980, 640, 820, '170,50,190']];
    for (i = 0; i < clouds.length; i++) {
      var n = clouds[i];
      g.fillStyle = radial(g, n[0], n[1], 0, n[0], n[1], n[2], [0, 'rgba(' + n[3] + ',0.2)', 1, 'rgba(' + n[3] + ',0)']);
      g.fillRect(0, 0, W, H);
    }
    g.fillStyle = radial(g, W / 2, H + 130, 60, W / 2, H + 130, 940, [0, 'rgba(255,150,210,0.75)', 0.4, 'rgba(255,90,190,0.28)', 1, 'rgba(255,90,190,0)']);
    g.fillRect(0, 0, W, H);

    paintStars(g, W, H * 0.9, 210, 1.1, 11);

    // far hills
    g.fillStyle = 'rgba(52,20,98,0.85)';
    g.beginPath();
    g.moveTo(0, H);
    for (i = 0; i <= 24; i++) g.lineTo(i * W / 24, H - 128 - Math.sin(i * 0.9) * 26 - Math.sin(i * 0.37 + 1) * 34);
    g.lineTo(W, H);
    g.fill();

    fair(g, W, H);

    // near ground
    g.fillStyle = linear(g, 0, H - 90, 0, H, [0, '#1c0d49', 1, '#0a0524']);
    g.beginPath();
    g.moveTo(0, H);
    g.lineTo(0, H - 66);
    g.quadraticCurveTo(W * 0.25, H - 22, W * 0.5, H - 46);
    g.quadraticCurveTo(W * 0.78, H - 74, W, H - 40);
    g.lineTo(W, H);
    g.fill();
    g.lineWidth = 3;
    g.strokeStyle = 'rgba(255,130,220,0.55)';
    g.beginPath();
    g.moveTo(0, H - 66);
    g.quadraticCurveTo(W * 0.25, H - 22, W * 0.5, H - 46);
    g.quadraticCurveTo(W * 0.78, H - 74, W, H - 40);
    g.stroke();
  }

  function bulb(g, x, y, r, rgb) {
    g.fillStyle = radial(g, x, y, 0, x, y, r * 4, [0, 'rgba(' + rgb + ',0.75)', 0.3, 'rgba(' + rgb + ',0.28)', 1, 'rgba(' + rgb + ',0)']);
    g.fillRect(x - r * 4, y - r * 4, r * 8, r * 8);
    g.fillStyle = '#fff';
    g.beginPath();
    g.arc(x, y, r * 0.7, 0, TAU);
    g.fill();
  }
  /** Distant funfair on the horizon: a big wheel, tents and strings of lights. */
  function fair(g, W, H) {
    var dark = '#200c50', rgb = ['255,225,120', '120,230,255', '255,140,225', '150,255,170'], i, a;
    var wx = 360, wy = H - 205, wr = 128;
    g.strokeStyle = dark;
    g.lineWidth = 11;
    g.beginPath();
    g.moveTo(wx, wy); g.lineTo(wx - 74, H - 40);
    g.moveTo(wx, wy); g.lineTo(wx + 74, H - 40);
    g.stroke();
    g.lineWidth = 7;
    g.beginPath(); g.arc(wx, wy, wr, 0, TAU); g.stroke();
    g.lineWidth = 3;
    g.beginPath(); g.arc(wx, wy, wr * 0.72, 0, TAU);
    for (i = 0; i < 12; i++) { a = i * TAU / 12; g.moveTo(wx, wy); g.lineTo(wx + Math.cos(a) * wr, wy + Math.sin(a) * wr); }
    g.stroke();
    for (i = 0; i < 12; i++) { a = i * TAU / 12 + 0.26; bulb(g, wx + Math.cos(a) * wr, wy + Math.sin(a) * wr, 4.5, rgb[i % 4]); }
    bulb(g, wx, wy, 8, rgb[0]);

    var tents = [[640, 150, 118], [1345, 210, 150], [1560, 140, 104], [120, 130, 92]];
    for (i = 0; i < tents.length; i++) {
      var x = tents[i][0], tw = tents[i][1], th = tents[i][2], y = H - 42;
      g.fillStyle = dark;
      g.beginPath();
      g.moveTo(x - tw / 2, y);
      g.lineTo(x - tw / 2 + 8, y - th * 0.45);
      g.quadraticCurveTo(x - tw * 0.12, y - th * 0.62, x, y - th);
      g.quadraticCurveTo(x + tw * 0.12, y - th * 0.62, x + tw / 2 - 8, y - th * 0.45);
      g.lineTo(x + tw / 2, y);
      g.fill();
      g.fillStyle = 'rgba(255,120,215,0.28)';
      g.beginPath();
      g.moveTo(x, y - th); g.lineTo(x + 26, y - th - 9); g.lineTo(x, y - th - 18);
      g.fill();
      for (var k = -2; k <= 2; k++) bulb(g, x + k * tw * 0.2, y - th * 0.44, 3, rgb[(k + 6 + i) % 4]);
    }
    // string lights
    var poles = [[790, 96], [1120, 96], [1700, 120], [1905, 100]];
    for (i = 0; i < poles.length; i += 2) {
      var p = poles[i], s = poles[i + 1];
      g.strokeStyle = dark;
      g.lineWidth = 5;
      g.beginPath();
      g.moveTo(p[0], H - 40); g.lineTo(p[0], H - 40 - p[1]);
      g.moveTo(s[0], H - 40); g.lineTo(s[0], H - 40 - s[1]);
      g.stroke();
      for (var t = 0; t <= 8; t++) {
        var u = t / 8;
        bulb(g, p[0] + (s[0] - p[0]) * u, H - 40 - (p[1] + (s[1] - p[1]) * u) + Math.sin(u * Math.PI) * 26, 2.8, rgb[t % 4]);
      }
    }
  }

  function paintStars(g, W, H, count, size, seed) {
    var r = rnd(seed);
    for (var i = 0; i < count; i++) {
      var x = r() * W, y = r() * r() * H, s = size * (0.45 + r() * 0.75);
      g.globalAlpha = 0.35 + r() * 0.6;
      g.fillStyle = r() < 0.2 ? '#bfe6ff' : r() < 0.15 ? '#ffd9f4' : '#ffffff';
      g.beginPath();
      g.arc(x, y, s, 0, TAU);
      g.fill();
    }
    g.globalAlpha = 1;
  }
  function paintCloud(g, seed) {
    var r = rnd(seed);
    for (var i = 0; i < 46; i++) {
      var u = (r() + r() + r()) / 1.5 - 1, x = u * 165, s = (30 + r() * 44) * (1.15 - Math.abs(u) * 0.75);
      var y = 26 - r() * 62 * (1 - u * u);
      g.fillStyle = radial(g, x, y, 0, x, y, s, [0, 'rgba(196,180,255,0.05)', 0.5, 'rgba(196,180,255,0.032)', 1, 'rgba(196,180,255,0)']);
      g.fillRect(x - s, y - s, s * 2, s * 2);
    }
  }

  // ------------------------------------------------------------ small effects
  function glow(q, r, rgb, core) {
    return sprite(q, r * 2, r * 2, r, r, function (g) {
      g.fillStyle = radial(g, 0, 0, 0, 0, 0, r, [0, core || 'rgba(' + rgb + ',1)', 0.3, 'rgba(' + rgb + ',0.75)', 1, 'rgba(' + rgb + ',0)']);
      g.fillRect(-r, -r, r * 2, r * 2);
    });
  }
  function rgbOf(hex) {
    var n = parseInt(hex.slice(1), 16);
    return (n >> 16) + ',' + (n >> 8 & 255) + ',' + (n & 255);
  }

  /** Builds the complete set of sprites for one drawing quality. */
  function build(q, W, H) {
    var s = { q: q, balloons: [], shots: {}, dots: {}, clouds: [] }, i;
    function item(paint) { return sprite(q, REF * 3.3, REF * 3.3, REF * 1.65, REF * 1.65, paint); }
    for (i = 0; i < BALLOONS.length; i++) (function (c) {
      s.balloons.push(item(function (g) { glossy(g, REF, c, balloonPath); }));
    })(BALLOONS[i]);
    s.gold = item(function (g) {
      glossy(g, REF, GOLD, balloonPath);
      star(g, 0, 3, REF * 0.46, REF * 0.2, 5, 0);
      g.fillStyle = 'rgba(255,250,215,0.92)';
      g.fill();
      g.lineWidth = 2;
      g.strokeStyle = 'rgba(160,95,0,0.55)';
      g.stroke();
    });
    s.heart = item(function (g) { glossy(g, REF, HEART, heartPath); });
    s.bomb = item(function (g) { paintBomb(g, REF); });

    s.sky = sprite(q, W, H, 0, 0, function (g) { paintSky(g, W, H); });
    for (i = 0; i < 3; i++) (function (seed) {
      s.clouds.push(sprite(q, 480, 220, 240, 110, function (g) { paintCloud(g, seed); }));
    })(100 + i * 17);

    s.barrel = sprite(q, 110, 210, 55, 180, function (g) { paintBarrel(g, w.PROTO.BARREL); });
    s.hub = sprite(q, 112, 112, 56, 56, paintHub);
    s.base = sprite(q, 520, 120, 260, 36, paintBase);
    s.flash = sprite(q, 260, 260, 130, 130, function (g) {
      g.fillStyle = radial(g, 0, 0, 0, 0, 0, 125, [0, 'rgba(255,250,220,0.95)', 0.25, 'rgba(255,200,80,0.6)', 1, 'rgba(255,110,40,0)']);
      g.fillRect(-130, -130, 260, 260);
      star(g, 0, 0, 122, 30, 9, 0);
      g.fillStyle = radial(g, 0, 0, 0, 0, 0, 122, [0, '#ffffff', 0.5, 'rgba(255,225,120,0.9)', 1, 'rgba(255,140,40,0)']);
      g.fill();
    });
    s.burst = sprite(q, 600, 600, 300, 300, function (g) { // rays behind a combo pop
      g.fillStyle = radial(g, 0, 0, 20, 0, 0, 300, [0, 'rgba(255,240,170,0.85)', 0.5, 'rgba(255,109,225,0.45)', 1, 'rgba(255,109,225,0)']);
      for (var k = 0; k < 14; k++) {
        g.beginPath();
        g.moveTo(0, 0);
        g.arc(0, 0, 300, k * TAU / 14, k * TAU / 14 + 0.22);
        g.fill();
      }
    });
    s.sparkle = sprite(q, 64, 64, 32, 32, function (g) {
      star(g, 0, 0, 30, 4, 4, 0);
      g.fillStyle = radial(g, 0, 0, 0, 0, 0, 30, [0, '#ffffff', 0.4, 'rgba(255,250,210,0.9)', 1, 'rgba(255,240,170,0)']);
      g.fill();
    });
    s.smoke = glow(q, 40, '176,170,214', 'rgba(210,205,240,0.7)');
    s.white = glow(q, 64, '255,255,255');
    s.spark = glow(q, 22, '255,190,70', '#fffbe0');
    s.warn = sprite(q, 280, 130, 140, 130, function (g) { // red light under a balloon about to escape
      g.fillStyle = radial(g, 0, 0, 0, 0, 0, 130, [0, 'rgba(255,60,80,0.75)', 1, 'rgba(255,60,80,0)']);
      g.fillRect(-140, -130, 280, 130);
    });

    /** Glowing shot in a player's colour, with its tail pointing down (rotate to the flight path). */
    s.shot = function (hex) {
      if (!s.shots[hex]) {
        var rgb = rgbOf(hex);
        s.shots[hex] = sprite(q, 64, 190, 32, 32, function (g) {
          g.fillStyle = linear(g, 0, 0, 0, 155, [0, 'rgba(' + rgb + ',0.75)', 1, 'rgba(' + rgb + ',0)']);
          g.beginPath();
          g.moveTo(-13, 0);
          g.lineTo(0, 155);
          g.lineTo(13, 0);
          g.fill();
          g.fillStyle = radial(g, 0, 0, 0, 0, 0, 31, [0, '#ffffff', 0.32, 'rgba(255,255,255,0.95)', 0.42, 'rgba(' + rgb + ',0.8)', 1, 'rgba(' + rgb + ',0)']);
          g.beginPath();
          g.arc(0, 0, 31, 0, TAU);
          g.fill();
        });
      }
      return s.shots[hex];
    };
    /** Dot of the aim line: solid, with a dark edge so it shows on every part of the sky. */
    s.aims = {};
    s.aimDot = function (hex) {
      if (!s.aims[hex]) {
        s.aims[hex] = sprite(q, 32, 32, 16, 16, function (g) {
          g.fillStyle = radial(g, 0, 0, 6, 0, 0, 16, [0, 'rgba(10,4,40,0.6)', 1, 'rgba(10,4,40,0)']);
          g.fillRect(-16, -16, 32, 32);
          g.fillStyle = hex;
          g.beginPath();
          g.arc(0, 0, 9, 0, TAU);
          g.fill();
          g.fillStyle = 'rgba(255,255,255,0.9)';
          g.beginPath();
          g.arc(0, 0, 4.5, 0, TAU);
          g.fill();
        });
      }
      return s.aims[hex];
    };
    /** Small glowing dot in any colour, for particles. */
    s.dot = function (hex) {
      if (!s.dots[hex]) s.dots[hex] = glow(q, 14, rgbOf(hex), '#ffffff');
      return s.dots[hex];
    };
    return s;
  }

  w.BBArt = {
    REF: REF,
    COLORS: BALLOONS,
    GOLD: GOLD,
    HEART: HEART,
    build: build,
    paintBomb: paintBomb,
    paintBalloon: function (g, r, i) { glossy(g, r, BALLOONS[i % BALLOONS.length], balloonPath); },
    paintGold: function (g, r) {
      glossy(g, r, GOLD, balloonPath);
      star(g, 0, r * 0.06, r * 0.46, r * 0.2, 5, 0);
      g.fillStyle = 'rgba(255,250,215,0.92)';
      g.fill();
    },
    paintHeart: function (g, r) { glossy(g, r, HEART, heartPath); },
    heartPath: heartPath
  };
})(window);
