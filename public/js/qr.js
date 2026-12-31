/* Balloon Blitz — small QR code maker (byte mode, error correction M, versions 1-6: up to 106 bytes).
 * Lets a phone without the app join by pointing its camera at the TV. No network, no library. */
(function (w) {
  'use strict';
  // per version: [data codewords, error-correction codewords per block, blocks]
  var LAYOUT = [null, [16, 10, 1], [28, 16, 1], [44, 26, 1], [64, 18, 2], [86, 24, 2], [108, 16, 4]];

  // GF(256) with the QR polynomial x^8 + x^4 + x^3 + x^2 + 1
  var EXP = [], LOG = [];
  (function () {
    for (var i = 0, x = 1; i < 255; i++) { EXP[i] = x; LOG[x] = i; x <<= 1; if (x & 256) x ^= 0x11d; }
    for (var j = 255; j < 512; j++) EXP[j] = EXP[j - 255];
  })();

  function errorWords(data, n) {
    var gen = [1], i, j;
    for (i = 0; i < n; i++) {
      gen.push(0);
      for (j = gen.length - 1; j > 0; j--) gen[j] = gen[j - 1] ^ (gen[j] ? EXP[LOG[gen[j]] + i] : 0);
      gen[0] = gen[0] ? EXP[LOG[gen[0]] + i] : 0;
    }
    // gen is stored lowest power first; its highest coefficient is 1
    var rest = [];
    for (i = 0; i < n; i++) rest.push(0);
    for (i = 0; i < data.length; i++) {
      var f = data[i] ^ rest.shift();
      rest.push(0);
      if (f) for (j = 0; j < n; j++) { var c = gen[n - 1 - j]; if (c) rest[j] ^= EXP[LOG[c] + LOG[f]]; }
    }
    return rest;
  }

  function utf8(text) {
    var s = unescape(encodeURIComponent(text)), out = [];
    for (var i = 0; i < s.length; i++) out.push(s.charCodeAt(i));
    return out;
  }

  function codewords(bytes, version) {
    var L = LAYOUT[version], bits = [], i, j;
    function put(v, n) { for (var k = n - 1; k >= 0; k--) bits.push(v >> k & 1); }
    put(4, 4);
    put(bytes.length, 8);
    for (i = 0; i < bytes.length; i++) put(bytes[i], 8);
    for (i = 0; i < 4 && bits.length < L[0] * 8; i++) bits.push(0);
    while (bits.length % 8) bits.push(0);
    var data = [];
    for (i = 0; i < bits.length; i += 8) { var b = 0; for (j = 0; j < 8; j++) b = b << 1 | bits[i + j]; data.push(b); }
    for (i = 0; data.length < L[0]; i++) data.push(i % 2 ? 0x11 : 0xec);

    var per = L[0] / L[2], blocks = [], ec = [], out = [];
    for (i = 0; i < L[2]; i++) { blocks.push(data.slice(i * per, (i + 1) * per)); ec.push(errorWords(blocks[i], L[1])); }
    for (j = 0; j < per; j++) for (i = 0; i < L[2]; i++) out.push(blocks[i][j]);
    for (j = 0; j < L[1]; j++) for (i = 0; i < L[2]; i++) out.push(ec[i][j]);
    return out;
  }

  function maskBit(m, x, y) {
    switch (m) {
      case 0: return (x + y) % 2 === 0;
      case 1: return y % 2 === 0;
      case 2: return x % 3 === 0;
      case 3: return (x + y) % 3 === 0;
      case 4: return (Math.floor(y / 2) + Math.floor(x / 3)) % 2 === 0;
      case 5: return x * y % 2 + x * y % 3 === 0;
      case 6: return (x * y % 2 + x * y % 3) % 2 === 0;
      default: return ((x + y) % 2 + x * y % 3) % 2 === 0;
    }
  }

  /** How hard a finished code is to scan (runs, blocks, finder look-alikes, balance). */
  function penalty(m) {
    var n = m.length, score = 0, dark = 0, x, y;
    function line(get) {
      var run = 1, bits = '';
      for (var i = 0; i < n; i++) {
        var v = get(i);
        bits += v ? '1' : '0';
        if (i && v === get(i - 1)) { run++; if (run === 5) score += 3; else if (run > 5) score++; } else run = 1;
      }
      for (var k = 0; k + 11 <= n; k++) { var t = bits.substr(k, 11); if (t === '10111010000' || t === '00001011101') score += 40; }
    }
    for (y = 0; y < n; y++) {
      line(function (i) { return m[y][i]; });
      line(function (i) { return m[i][y]; });
      for (x = 0; x < n; x++) {
        if (m[y][x]) dark++;
        if (x && y && m[y][x] === m[y][x - 1] && m[y][x] === m[y - 1][x] && m[y][x] === m[y - 1][x - 1]) score += 3;
      }
    }
    return score + Math.floor(Math.abs(dark * 20 / (n * n) - 10)) * 10;
  }

  /** @return square array of rows, true = dark module; or null if the text is too long */
  function make(text) {
    var bytes = utf8(text), version = 1;
    while (version < LAYOUT.length && LAYOUT[version][0] < bytes.length + 2) version++;
    if (version >= LAYOUT.length) return null;
    var n = 17 + version * 4, grid = [], fixed = [], x, y, i;
    for (y = 0; y < n; y++) { grid.push([]); fixed.push([]); for (x = 0; x < n; x++) { grid[y].push(false); fixed[y].push(false); } }
    function set(px, py, v) { if (px >= 0 && py >= 0 && px < n && py < n) { grid[py][px] = v; fixed[py][px] = true; } }

    // finders with their quiet border
    [[3, 3], [n - 4, 3], [3, n - 4]].forEach(function (c) {
      for (var dy = -4; dy <= 4; dy++) for (var dx = -4; dx <= 4; dx++) {
        var d = Math.max(Math.abs(dx), Math.abs(dy));
        set(c[0] + dx, c[1] + dy, d !== 2 && d !== 4);
      }
    });
    if (version > 1) {
      var a = n - 7;
      for (y = -2; y <= 2; y++) for (x = -2; x <= 2; x++) set(a + x, a + y, Math.max(Math.abs(x), Math.abs(y)) !== 1);
    }
    for (i = 8; i < n - 8; i++) { set(i, 6, i % 2 === 0); set(6, i, i % 2 === 0); }

    function format(mask) { // level M = 00
      var v = mask, r = v;
      for (var k = 0; k < 10; k++) r = r << 1 ^ (r >> 9) * 0x537;
      var f = (v << 10 | r) ^ 0x5412;
      function b(k) { return (f >> k & 1) === 1; }
      for (var j = 0; j < 6; j++) set(8, j, b(j));
      set(8, 7, b(6)); set(8, 8, b(7)); set(7, 8, b(8));
      for (j = 9; j < 15; j++) set(14 - j, 8, b(j));
      for (j = 0; j < 8; j++) set(n - 1 - j, 8, b(j));
      for (j = 8; j < 15; j++) set(8, n - 15 + j, b(j));
      set(8, n - 8, true);
    }
    format(0); // reserves the area

    var words = codewords(bytes, version), bit = 0;
    for (var right = n - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (var v = 0; v < n; v++) for (var j = 0; j < 2; j++) {
        x = right - j;
        y = (right + 1 & 2) === 0 ? n - 1 - v : v;
        if (fixed[y][x]) continue;
        if (bit < words.length * 8) grid[y][x] = (words[bit >> 3] >> 7 - (bit & 7) & 1) === 1;
        bit++;
      }
    }

    function flip(m) { for (var yy = 0; yy < n; yy++) for (var xx = 0; xx < n; xx++) if (!fixed[yy][xx] && maskBit(m, xx, yy)) grid[yy][xx] = !grid[yy][xx]; }
    var best = 0, low = Infinity;
    for (i = 0; i < 8; i++) {
      flip(i); format(i);
      var p = penalty(grid);
      if (p < low) { low = p; best = i; }
      flip(i);
    }
    flip(best); format(best);
    return grid;
  }

  w.BBQr = {
    make: make,
    /**
     * Paints the code with its white margin over the whole canvas. The canvas stays under 256 pixels
     * (the page scales it up without blur), so it is never handed to the graphics chip: this one has to
     * show up even on a TV with poor drivers.
     */
    draw: function (canvas, text) {
      var m = make(text);
      if (!m) return false;
      var n = m.length + 6, px = Math.max(2, Math.floor(250 / n)), g;
      canvas.width = canvas.height = n * px;
      g = canvas.getContext('2d');
      g.fillStyle = '#ffffff';
      g.fillRect(0, 0, canvas.width, canvas.height);
      g.fillStyle = '#120a33';
      for (var y = 0; y < m.length; y++) for (var x = 0; x < m.length; x++) if (m[y][x]) g.fillRect((x + 3) * px, (y + 3) * px, px, px);
      return true;
    }
  };
})(window);
