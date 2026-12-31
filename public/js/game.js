/* Balloon Blitz — TV page. Draws the state the in-app server sends over a WebSocket.
 * Old-WebView safe: ES5, Canvas 2D only. The rules live in the server; nothing here decides them. */
(function () {
  'use strict';
  var P = window.PROTO, Art = window.BBArt, Snd = window.BBAudio;
  var W = P.W, H = P.H, TAU = Math.PI * 2, RAD = Math.PI / 180;
  function $(id) { return document.getElementById(id); }

  // ================================================================ screen and drawing quality
  var stage = $('stage'), canvas = $('game');
  var ctx = canvas.getContext('2d', { alpha: false });
  var LEVELS = [1, 0.75, 0.5];   // picture sharpness steps for slow devices
  var level = 0, q = 0, S = null; // q: real pixels per world unit; S: the sprites

  function fit() {
    var unit = Math.min(window.innerWidth / 16, window.innerHeight / 9);
    var sw = Math.max(320, Math.round(unit * 16)), sh = Math.round(sw * 9 / 16);
    stage.style.width = sw + 'px';
    stage.style.height = sh + 'px';
    stage.style.left = Math.max(0, (window.innerWidth - sw) / 2) + 'px';
    stage.style.top = Math.max(0, (window.innerHeight - sh) / 2) + 'px';
    document.documentElement.style.fontSize = sw / 120 + 'px';
    var full = Math.min(1, sw * Math.min(window.devicePixelRatio || 1, 3) / W);
    var next = Math.max(0.3, full * LEVELS[level]);
    if (S && Math.abs(next - q) < 0.02) return;
    q = next;
    canvas.width = Math.round(W * q);
    canvas.height = Math.round(H * q);
    S = Art.build(q, W, H);
  }
  var fitTimer = 0;
  window.addEventListener('resize', function () { clearTimeout(fitTimer); fitTimer = setTimeout(fit, 120); });
  fit();

  // Drops the drawing resolution when the device cannot keep up (V11). Never goes back up by itself.
  var perfSum = 0, perfN = 0;
  function watchSpeed(dt) {
    if (dt > 0.25 || document.hidden) { perfSum = perfN = 0; return; }
    perfSum += dt;
    if (++perfN < 120) return;
    if (perfSum / perfN > 0.0215 && level < LEVELS.length - 1) { level++; fit(); }
    perfSum = perfN = 0;
  }

  // ================================================================ connection
  function query(name) {
    var m = new RegExp('[?&]' + name + '=([^&]*)').exec(location.search);
    return m ? decodeURIComponent(m[1].replace(/\+/g, ' ')) : '';
  }
  var ws = null, room = query('room').toUpperCase(), tok = null, retryIn = 400, retryTimer = 0, heardAt = 0, closedForGood = false;

  function connect() {
    clearTimeout(retryTimer);
    var s = ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws');
    heardAt = Date.now();
    s.onopen = function () { s.send(JSON.stringify({ t: 'hello', role: 'display', room: room, tok: tok })); };
    s.onmessage = function (ev) {
      if (s !== ws) return;
      heardAt = Date.now();
      var m;
      try { m = JSON.parse(ev.data); } catch (e) { return; }
      onMessage(m);
    };
    s.onclose = function (ev) {
      if (s !== ws) return;
      ws = null;
      if (closedForGood) return;
      if (ev && ev.code === 4000) { closedForGood = true; toast('Opened on another screen', '#ffe14d', 1e9); return; }
      $('link').hidden = false;
      retryTimer = setTimeout(connect, retryIn);
      retryIn = Math.min(3000, retryIn * 1.6);
    };
    s.onerror = function () { };
  }
  // A dead link can stay silent for minutes before the browser notices; frames normally come 60 times a second.
  setInterval(function () { if (ws && Date.now() - heardAt > 6000) { var s = ws; ws = null; try { s.close(); } catch (e) { } $('link').hidden = false; connect(); } }, 2000);

  function send(o) { if (ws && ws.readyState === 1) ws.send(JSON.stringify(o)); }
  function act(a) { send({ t: 'a', a: a }); }

  // ================================================================ state from the server
  var phase = -1, frame = null, offset = null, frameNo = 0;
  var players = {}, order = [];            // id -> {id,name,color,role}
  var balls = {}, ballList = [], shots = {}, shotList = [];
  var ang = 0, driverColor = '#4dd8ff', muted = false, best = 0, roomCode = '';

  /** Keeps the last two positions of every object, so it can be drawn at any moment between ticks. */
  function track(list, table, out, isShot) {
    out.length = 0;
    for (var i = 0; i < list.length; i++) {
      var a = list[i], v = table[a[0]];
      if (!v) {
        v = table[a[0]] = { id: a[0], x: a[1], y: a[2], at: frame.n, vx: 0, vy: isShot ? 0 : 0.1, seen: 0, r: 0, ty: 0, ci: 0, ow: 0, wob: a[0] * 1.7 % TAU, wf: 2.2 + a[0] * 0.37 % 1.2 };
        if (isShot) {
          v.ow = a[3];
          var dx = a[1] - P.PIVOT_X, dy = a[2] - P.PIVOT_Y, d = Math.sqrt(dx * dx + dy * dy) || 1;
          v.vx = dx / d * P.PROJ_SPEED / 1000;
          v.vy = dy / d * P.PROJ_SPEED / 1000;
        } else { v.r = a[3]; v.ty = a[4]; v.ci = a[5]; }
      } else {
        var t = frame.n - v.at;
        if (t > 0) {
          if (!isShot) { v.vx += ((a[1] - v.x) / t - v.vx) * 0.5; v.vy += ((a[2] - v.y) / t - v.vy) * 0.5; }
          v.at = frame.n;
        }
        v.x = a[1];
        v.y = a[2];
      }
      v.seen = frameNo;
      out.push(v);
    }
    for (var id in table) if (table[id].seen !== frameNo) delete table[id];
  }

  function onMessage(m) {
    if (m.t === 's') return onFrame(m);
    if (m.t === 'e') return onEvent(m);
    if (m.t === 'lobby') return onLobby(m);
    if (m.t === 'welcome') {
      tok = m.tok;
      room = roomCode = m.room;
      retryIn = 400;
      offset = null;
      $('link').hidden = true;
      $('room-entry').hidden = true;
      $('room-code').textContent = $('pause-room').textContent = m.room;
      fitCode();
      $('tv-name').textContent = m.tv || 'this TV';
      showAddress(m.addr);
      return;
    }
    if (m.t === 'addr') return showAddress(m.addr);
    if (m.t === 'err') { // only a second screen can get here; the TV itself is always let in
      closedForGood = true;
      $('room-entry').hidden = false;
      $('room-err').textContent = room ? m.msg : '';
    }
  }

  function onFrame(m) {
    frame = m;
    frameNo++;
    var o = performance.now() - m.n;
    offset = offset === null || o < offset ? o : offset + (o - offset) * 0.02; // follows the quickest deliveries
    track(m.bl, balls, ballList, false);
    track(m.pr, shots, shotList, true);
    if (m.ph !== phase) setPhase(m.ph);
    var d = players[m.dr];
    if (d) driverColor = d.role === 'display' ? '#ffffff' : d.color;
    hud(m);
  }

  function onLobby(m) {
    players = {};
    order = m.players;
    for (var i = 0; i < order.length; i++) players[order[i].id] = order[i];
    best = m.best;
    if (m.muted !== muted || !muteShown) { muted = m.muted; muteShown = true; $('hud-mute').className = muted ? 'icon-off' : 'icon-on'; Snd.setMuted(muted); }
    Snd.setMusic(m.music);
    if (m.phase !== phase) setPhase(m.phase);
    if (m.over && $('over').hidden) showOver(m.over);
    renderSlots();
    hudBest();
  }
  var muteShown = false;

  function setPhase(ph) {
    var was = phase;
    phase = ph;
    var lobby = ph === P.PH_LOBBY;
    $('lobby').hidden = $('legend').hidden = $('keys').hidden = !lobby;
    $('hud').hidden = lobby;
    if (lobby) fitCode();
    $('pause').hidden = ph !== P.PH_PAUSED;
    if (ph !== P.PH_OVER) $('over').hidden = true;
    if (ph === P.PH_LOBBY || ph === P.PH_PAUSED || ph === P.PH_OVER) { $('countdown').hidden = true; if (ph !== P.PH_OVER) $('banner').hidden = true; }
    if (ph === P.PH_COUNTDOWN && was !== P.PH_PAUSED) { shownScore = 0; $('hud-score').textContent = '0'; comboUntil = 0; hudCache = {}; }
    scene();
  }
  function scene() {
    var playing = phase === P.PH_PLAYING || phase === P.PH_COUNTDOWN;
    Snd.scene(playing ? 'play' : phase === P.PH_LOBBY ? 'lobby' : 'off', frame ? frame.wv : 0);
  }

  // ================================================================ events: sound, effects, messages
  function onEvent(m) {
    switch (m.k) {
      case 'shoot': recoil = 1; muzzle = 1; muzzleSpin = Math.random() * TAU; smokePuff(m.a); Snd.play('shoot'); break;
      case 'pop': popped(m); break;
      case 'escape': if (m.ty === P.TY_NORMAL || m.ty === P.TY_GOLD) { Snd.play('escape'); textAt(m.x, H - 90, 'MISSED', '#ff8a96', 40); } break;
      case 'life': hurtHeart = true; if (m.why === 'bomb') { flash = 0.85; flashColor = '255,60,70'; } else { Snd.play('lifeLost'); flash = 0.4; flashColor = '255,60,90'; } break;
      case 'cd': countdown(m.n); break;
      case 'wave': banner('WAVE ' + m.wv, m.sub, false, m.wv === 1 ? 650 : 0); Snd.play('wave'); scene(); break;
      case 'waveclear':
        banner(m.perfect ? 'PERFECT!' : 'WAVE CLEAR', '+' + m.bonus + ' BONUS', true, 0);
        Snd.play(m.perfect ? 'perfect' : 'clear');
        if (m.perfect) confetti(70);
        break;
      case 'over': showOver(m.stats); Snd.play(m.stats.record ? 'record' : 'over'); if (m.stats.record) confetti(150); break;
      case 'phase': if (m.ph === P.PH_PAUSED) $('pause-why').textContent = m.why === 'lost' ? 'Phone disconnected — waiting for it to come back' : ''; break;
      case 'join': if (m.p.role !== 'display') { toast(esc(m.p.name) + (m.back ? ' is back' : m.p.role === 'spectator' ? ' is watching' : ' joined'), m.p.color); Snd.play('join'); } break;
      case 'seat': toast(esc(m.p.name) + ' is now playing', m.p.color); Snd.play('join'); break;
      case 'leave': if (m.role !== 'display') { toast(esc(m.name) + ' left', '#b9c3ff'); Snd.play('leave'); } break;
      case 'mute': toast(m.muted ? 'Sound off' : 'Sound on', '#b9c3ff'); break;
      case 'music': toast(m.music ? 'Music on' : 'Music off', '#b9c3ff'); break;
    }
  }

  function popped(m) {
    var c = m.ty === P.TY_GOLD ? Art.GOLD : m.ty === P.TY_HEART ? Art.HEART : Art.COLORS[m.ci % Art.COLORS.length];
    if (m.ty === P.TY_BOMB) {
      Snd.play('bomb');
      shake = Math.max(shake, 1);
      ring(m.x, m.y, 1150, 0.6, '#ff5d5d', 14);
      ring(m.x, m.y, 700, 0.5, '#ffd08a', 9);
      flashAt(m.x, m.y, 5.2, 0.26);
      spray(m.x, m.y, 30, ['#ff5d5d', '#ffb84d', '#fff3c4'], 620, 1);
      for (var i = 0; i < 9; i++) smoke(m.x + rand(-34, 34), m.y + rand(-34, 34), rand(-90, 90), rand(-110, 30), rand(1.3, 2.4), rand(0.6, 1.1));
      textAt(m.x, m.y - 50, 'OUCH!', '#ff7a8a', 58);
      return;
    }
    Snd.play('pop', m.combo);
    if (m.ty === P.TY_GOLD) Snd.play('gold');
    if (m.ty === P.TY_HEART) Snd.play('heart');
    if (m.combo === 3 || m.combo === 5 || m.combo === 8 || m.combo === 12) Snd.play('combo', m.mult);
    if (m.combo >= 3) shake = Math.max(shake, Math.min(0.5, 0.1 + m.combo * 0.035));
    if (m.combo >= 5) burst(m.x, m.y);
    var who = players[m.by], tint = who && who.role === 'remote' ? who.color : '#ffffff';
    flashAt(m.x, m.y, 2.1, 0.12);
    ring(m.x, m.y, 560, 0.42, tint, 8);
    spray(m.x, m.y, 14 + Math.min(8, m.combo), [c[0], c[1], c[1], c[2]], 470, 0);
    if (m.ty === P.TY_HEART) { gainHeart = true; textAt(m.x, m.y - 46, m.pts ? '+' + m.pts : '+1 LIFE', '#ff9dbd', 54); }
    else textAt(m.x, m.y - 46, '+' + m.pts, m.ty === P.TY_GOLD ? '#ffe14d' : tint, 44 + Math.min(26, m.combo * 3));
    if (m.combo >= 2) comboUntil = performance.now() + P.COMBO_WINDOW_MS;
  }

  function countdown(n) {
    $('countdown').hidden = false;
    $('cd-num').textContent = n > 0 ? n : 'GO!';
    replay($('cd-num'), 'zoom');
    Snd.play('count', n);
    clearTimeout(countdown.t);
    if (n <= 0) countdown.t = setTimeout(function () { $('countdown').hidden = true; }, 700);
  }
  function banner(txt, sub, good, delay) {
    clearTimeout(banner.t);
    clearTimeout(banner.d);
    banner.d = setTimeout(function () {
      if (phase !== P.PH_PLAYING) return;
      $('banner').className = good ? 'good' : '';
      $('banner-txt').textContent = txt;
      $('banner-sub').textContent = sub || '';
      $('banner').hidden = false;
      replay($('banner-txt'), 'slide');
      replay($('banner-sub'), 'slide-late');
      banner.t = setTimeout(function () { $('banner').hidden = true; }, 2150);
    }, delay);
  }
  function replay(el, cls) { el.className = ''; void el.offsetWidth; el.className = cls; }
  function toast(html, color, ms) {
    var d = document.createElement('div');
    d.innerHTML = html;
    d.style.color = color;
    $('toasts').appendChild(d);
    if ($('toasts').children.length > 3) $('toasts').removeChild($('toasts').firstChild);
    setTimeout(function () { if (d.parentNode) d.parentNode.removeChild(d); }, Math.min(ms || 2400, 2e9));
  }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function num(n) { return String(n).replace(/\B(?=(\d{3})+$)/g, ','); }

  // ================================================================ lobby and results
  /** W and M are much wider than the other letters: shrink the code until it fits its card. */
  function fitCode() {
    var el = $('room-code');
    if (!el.offsetParent) return;
    el.style.fontSize = '';
    var room = el.parentNode.clientWidth * 0.9, size = 12;
    while (size > 6 && el.scrollWidth > room) { size -= 0.5; el.style.fontSize = size + 'rem'; }
  }
  window.addEventListener('resize', function () { setTimeout(fitCode, 200); });
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(fitCode);

  function showAddress(addr) {
    var ok = !!addr && addr.indexOf('127.') !== 0;
    $('scan').hidden = !ok;
    if (!ok) return;
    $('tv-addr').textContent = addr;
    window.BBQr.draw($('qr'), 'http://' + addr + '/remote?room=' + roomCode);
  }

  function renderSlots() {
    var html = '', n = 0, watching = 0;
    for (var i = 0; i < order.length; i++) {
      if (order[i].role === 'remote') { n++; html += '<div class="slot on" style="color:' + order[i].color + '"><i></i>' + esc(order[i].name) + '</div>'; }
      if (order[i].role === 'spectator') watching++;
    }
    for (var k = n; k < P.MAX_REMOTES; k++) html += '<div class="slot">Player ' + (k + 1) + '</div>';
    if (watching) html += '<div class="watchers">+' + watching + ' watching</div>';
    if (html === renderSlots.last) return;
    renderSlots.last = html;
    $('lobby-players').innerHTML = html;
    $('lobby-hint').innerHTML = n ? 'Tilt to aim &nbsp;&middot;&nbsp; <span style="color:#ff8a6a">Press SHOOT to start</span>' : 'Grab a phone, or press OK to play with the TV remote';
    $('lobby-hint').className = n ? 'pulse' : '';
  }

  function showOver(st) {
    clearTimeout(banner.d);
    $('banner').hidden = true;
    $('over-score').textContent = num(st.total);
    $('over-record').hidden = !st.record;
    $('over-stats').innerHTML = [['WAVE', st.wave], ['POPS', st.pops], ['ACCURACY', st.acc + '%'], ['BEST COMBO', st.bestCombo], ['BEST SCORE', num(st.best)]]
      .map(function (x) { return '<div><b>' + x[1] + '</b>' + x[0] + '</div>'; }).join('');
    $('over-players').innerHTML = st.players.slice(0, 5).map(function (p, i) {
      var name = players[p.id] && players[p.id].role === 'display' ? 'TV remote' : p.name;
      return '<div class="' + (i === 0 && st.players.length > 1 ? 'first' : '') + '" style="color:' + p.color + '"><span class="who">' + (i === 0 && st.players.length > 1 ? '&#9733; ' : '') + esc(name) +
        '</span><span>' + p.pops + (p.pops === 1 ? ' pop' : ' pops') + '</span><span>' + p.acc + '%</span><span>combo ' + p.bestCombo + '</span><span class="pts">' + num(p.score) + '</span></div>';
    }).join('');
    $('over').hidden = false;
    $('over-hint').style.visibility = 'hidden'; // appears once the server accepts a restart
    clearTimeout(showOver.t);
    showOver.t = setTimeout(function () { $('over-hint').style.visibility = 'visible'; }, P.RESTART_GUARD_MS);
  }

  Array.prototype.forEach.call(document.querySelectorAll('#legend canvas'), function (c) {
    c.width = c.height = 160;
    var g = c.getContext('2d');
    g.translate(80, 80);
    var kind = c.getAttribute('data-art');
    if (kind === 'gold') Art.paintGold(g, 50);
    else if (kind === 'heart') Art.paintHeart(g, 50);
    else if (kind === 'bomb') { g.translate(0, 8); Art.paintBomb(g, 48); }
    else Art.paintBalloon(g, 50, 4);
  });
  Array.prototype.forEach.call(document.querySelectorAll('.logo span'), function (s, i) {
    s.style.color = Art.COLORS[(i * 3 + 4) % Art.COLORS.length][1];
    s.style.animationDelay = -i * 0.23 + 's';
  });

  // ================================================================ top bar (the page is only touched when a value changes)
  var hudCache = {}, shownScore = 0, comboUntil = 0, hurtHeart = false, gainHeart = false, hearts = [];
  for (var hi = 0; hi < P.MAX_LIVES; hi++) { var hEl = document.createElement('span'); hEl.className = 'heart'; $('hud-lives').appendChild(hEl); hearts.push(hEl); }

  function put(key, value, apply) { if (hudCache[key] !== value) { hudCache[key] = value; apply(value); } }
  function hud(m) {
    put('wave', m.wv, function (v) { $('hud-wave').textContent = 'WAVE ' + Math.max(1, v); });
    put('lives', m.lv, function (v) {
      for (var i = 0; i < hearts.length; i++) {
        var cls = 'heart' + (i < v ? '' : ' off');
        if (hurtHeart && i === v) cls += ' hurt';
        if (gainHeart && i === v - 1) cls += ' gain';
        hearts[i].className = cls;
      }
      hurtHeart = gainHeart = false;
    });
    var combo = 0, key = '';
    for (var id in m.cb) if (m.cb[id] > combo) combo = m.cb[id];
    put('combo', combo, function (v) {
      $('hud-combo').hidden = v < 2;
      $('combo-mult').textContent = P.mult(v) > 1 ? 'x' + P.mult(v) : '';
      $('combo-n').textContent = v + ' COMBO';
    });
    for (var i = 0; i < order.length; i++) {
      var p = order[i];
      if (p.role === 'spectator' || (p.role === 'display' && !m.sc[p.id])) continue;
      key += p.id + p.name + p.color + ':' + (m.sc[p.id] || 0) + (m.dr === p.id ? '*' : '') + ' ';
    }
    put('players', key, function () {
      var html = '';
      for (var i = 0; i < order.length; i++) {
        var p = order[i];
        if (p.role === 'spectator' || (p.role === 'display' && !m.sc[p.id])) continue;
        html += '<div class="' + (m.dr === p.id ? 'aim' : '') + '" style="color:' + p.color + '">' + (p.role === 'display' ? 'TV remote' : esc(p.name)) + '<b>' + num(m.sc[p.id] || 0) + '</b></div>';
      }
      $('hud-players').innerHTML = html;
    });
    hudBest();
  }
  function hudBest() {
    var beaten = !!frame && best > 0 && frame.to > best && phase !== P.PH_LOBBY;
    put('best', (beaten ? '*' : '') + (beaten ? frame.to : best), function () {
      $('hud-best').textContent = (beaten ? 'NEW BEST ' : 'BEST ') + num(beaten ? frame.to : best);
      $('hud-best').className = beaten ? 'beaten' : '';
    });
  }
  function hudAnimate(dt, now) {
    if (!frame) return;
    if (shownScore !== frame.to) {
      var d = frame.to - shownScore;
      shownScore = Math.abs(d) < 1.5 ? frame.to : shownScore + d * Math.min(1, dt * 11);
      put('score', num(Math.round(shownScore)), function (v) { $('hud-score').textContent = v; });
    }
    if (!$('hud-combo').hidden) $('combo-bar').style.transform = 'scaleX(' + Math.max(0, Math.min(1, (comboUntil - now) / P.COMBO_WINDOW_MS)).toFixed(3) + ')';
  }

  // ================================================================ effects: fixed pools, nothing is created while playing
  function rand(a, b) { return a + Math.random() * (b - a); }
  function pool(n, make) { var a = []; for (var i = 0; i < n; i++) { a.push(make()); a[i].on = false; } a.next = 0; return a; }
  function take(a) { var o = a[a.next]; a.next = (a.next + 1) % a.length; o.on = true; o.t = 0; return o; }
  var bits = pool(300, function () { return { x: 0, y: 0, vx: 0, vy: 0, r: 0, t: 0, life: 1, color: '', kind: 0, rot: 0, spin: 0 }; });
  var smokes = pool(40, function () { return { x: 0, y: 0, vx: 0, vy: 0, t: 0, life: 1, size: 1 }; });
  var rings = pool(16, function () { return { x: 0, y: 0, v: 0, t: 0, life: 1, color: '', w: 1 }; });
  var texts = pool(18, function () { return { x: 0, y: 0, t: 0, life: 1, txt: '', color: '', font: '' }; });
  var flashes = pool(10, function () { return { x: 0, y: 0, t: 0, life: 1, size: 1 }; });
  var bursts = pool(4, function () { return { x: 0, y: 0, t: 0, life: 0.45, rot: 0 }; });
  var recoil = 0, muzzle = 0, muzzleSpin = 0, shake = 0, flash = 0, flashColor = '255,255,255';

  /** Balloon shreds and glowing dots flying out of a pop. */
  function spray(x, y, n, colors, speed, sparks) {
    for (var i = 0; i < n; i++) {
      var b = take(bits), a = Math.random() * TAU, v = speed * rand(0.35, 1.1);
      b.x = x; b.y = y;
      b.vx = Math.cos(a) * v; b.vy = Math.sin(a) * v - 120;
      b.r = rand(5, 12);
      b.life = rand(0.5, 1);
      b.color = colors[i % colors.length];
      b.kind = sparks || i % 3 === 0 ? 0 : 1;
      b.rot = a; b.spin = rand(-14, 14);
    }
  }
  function confetti(n) {
    for (var i = 0; i < n; i++) {
      var b = take(bits);
      b.x = rand(0, W); b.y = rand(-420, -10);
      b.vx = rand(-60, 60); b.vy = rand(160, 380);
      b.r = rand(7, 13);
      b.life = rand(2.4, 3.8);
      b.color = Art.COLORS[i % Art.COLORS.length][1];
      b.kind = 2;
      b.rot = rand(0, TAU); b.spin = rand(-7, 7);
    }
  }
  function smoke(x, y, vx, vy, size, life) { var s = take(smokes); s.x = x; s.y = y; s.vx = vx; s.vy = vy; s.size = size; s.life = life; }
  function smokePuff(deg) {
    var a = deg * RAD, dx = Math.sin(a), dy = -Math.cos(a);
    for (var i = 0; i < 3; i++) smoke(P.PIVOT_X + dx * (P.BARREL + 18), P.PIVOT_Y + dy * (P.BARREL + 18), dx * rand(60, 200) + rand(-40, 40), dy * rand(60, 200) + rand(-40, 10), rand(0.5, 1), rand(0.35, 0.65));
  }
  function ring(x, y, v, life, color, width) { var r = take(rings); r.x = x; r.y = y; r.v = v; r.life = life; r.color = color; r.w = width; }
  function flashAt(x, y, size, life) { var f = take(flashes); f.x = x; f.y = y; f.size = size; f.life = life; }
  function burst(x, y) { var b = take(bursts); b.x = x; b.y = y; b.rot = Math.random(); }
  function textAt(x, y, txt, color, size) {
    var t = take(texts);
    t.x = Math.max(130, Math.min(W - 130, x));
    t.y = Math.max(120, y);
    t.txt = txt; t.color = color; t.life = 1.05;
    t.font = Math.round(size) + 'px "Lilita One", sans-serif';
  }

  function moveEffects(dt) {
    var i, o, drag = Math.exp(-dt * 1.9);
    recoil *= Math.exp(-dt * 13);
    muzzle = Math.max(0, muzzle - dt * 11);
    shake *= Math.exp(-dt * 6.5);
    flash = Math.max(0, flash - dt * 2.6);
    for (i = 0; i < bits.length; i++) {
      o = bits[i];
      if (!o.on) continue;
      o.t += dt;
      if (o.t >= o.life || o.y > H + 40) { o.on = false; continue; }
      if (o.kind === 2) o.vx += Math.sin(o.t * 5 + o.rot) * 130 * dt;
      else { o.vx *= drag; o.vy = o.vy * drag + 820 * dt; }
      o.x += o.vx * dt; o.y += o.vy * dt;
      o.rot += o.spin * dt;
    }
    for (i = 0; i < smokes.length; i++) { o = smokes[i]; if (o.on) { o.t += dt; if (o.t >= o.life) o.on = false; o.x += o.vx * dt; o.y += o.vy * dt; o.vx *= drag; o.vy = o.vy * drag - 60 * dt; } }
    for (i = 0; i < rings.length; i++) { o = rings[i]; if (o.on && (o.t += dt) >= o.life) o.on = false; }
    for (i = 0; i < texts.length; i++) { o = texts[i]; if (o.on && (o.t += dt) >= o.life) o.on = false; }
    for (i = 0; i < flashes.length; i++) { o = flashes[i]; if (o.on && (o.t += dt) >= o.life) o.on = false; }
    for (i = 0; i < bursts.length; i++) { o = bursts[i]; if (o.on && (o.t += dt) >= o.life) o.on = false; }
  }

  // ================================================================ drawing
  var shx = 0, shy = 0;
  /** Moves the pen: world position, rotation, scale. */
  function pen(x, y, rot, sx, sy) {
    var c = Math.cos(rot) * q, s = Math.sin(rot) * q;
    ctx.setTransform(c * sx, s * sx, -s * sy, c * sy, (x + shx) * q, (y + shy) * q);
  }
  function put2(s) { ctx.drawImage(s.img, s.x, s.y, s.w, s.h); }

  var midStars = [], nearStars = [], clouds = [], lobbyBalls = [], i0;
  for (i0 = 0; i0 < 46; i0++) midStars.push({ x: Math.random() * W, y: Math.random() * H * 0.72, s: rand(0.1, 0.2), p: rand(0, TAU), f: rand(0.6, 1.6) });
  for (i0 = 0; i0 < 18; i0++) nearStars.push({ x: Math.random() * W, y: Math.random() * H * 0.6, s: rand(0.35, 0.8), p: rand(0, TAU), f: rand(0.8, 2) });
  for (i0 = 0; i0 < 6; i0++) clouds.push({ x: i0 * 400 + rand(0, 200), y: rand(90, 620), s: rand(0.9, 1.7), v: rand(7, 16), k: i0 % 3 });
  for (i0 = 0; i0 < 9; i0++) lobbyBalls.push({ x: i0 < 5 ? rand(60, 330) : rand(1590, 1860), y: rand(-200, H), vx: 0, vy: 0, v: rand(34, 66), r: rand(34, 54), ty: i0 === 2 ? P.TY_GOLD : i0 === 6 ? P.TY_HEART : P.TY_NORMAL, ci: i0, wob: rand(0, TAU), wf: rand(1.6, 2.6) });
  var comet = { at: 5, x: 0, y: 0, t: 1 };

  function drawSky(now, dt) {
    var i, s, lean = ang * -0.35;
    // the sky moves less than the game when the screen shakes, and is drawn larger so no edge shows
    ctx.setTransform(q, 0, 0, q, 0, 0);
    ctx.globalAlpha = 1;
    ctx.drawImage(S.sky.img, -16 + shx * 0.35, -9 + shy * 0.35, W + 32, H + 18);
    for (i = 0; i < midStars.length; i++) {
      s = midStars[i];
      ctx.globalAlpha = 0.45 + 0.4 * Math.sin(now * s.f + s.p);
      var x = (s.x + now * 2.5 + lean * 0.6 + W * 4) % W, w = 64 * s.s;
      ctx.drawImage(S.white.img, x - w / 2, s.y - w / 2, w, w);
    }
    for (i = 0; i < nearStars.length; i++) {
      s = nearStars[i];
      var k = 0.5 + 0.5 * Math.sin(now * s.f + s.p), nx = (s.x + now * 6 + lean * 1.4 + W * 4) % W, nw = 64 * s.s * (0.55 + 0.45 * k);
      ctx.globalAlpha = 0.25 + 0.7 * k;
      ctx.drawImage(S.sparkle.img, nx - nw / 2, s.y - nw / 2, nw, nw);
    }
    comet.at -= dt;
    if (comet.at <= 0) { comet.at = rand(8, 17); comet.t = 0; comet.x = rand(200, W - 500); comet.y = rand(40, 300); }
    if (comet.t < 0.8) {
      comet.t += dt;
      ctx.globalAlpha = Math.sin(Math.min(1, comet.t / 0.8) * Math.PI);
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(comet.x + comet.t * 700, comet.y + comet.t * 230);
      ctx.lineTo(comet.x + comet.t * 700 - 130, comet.y + comet.t * 230 - 43);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    for (i = 0; i < clouds.length; i++) {
      var c = clouds[i], sp = S.clouds[c.k], cw = sp.w * c.s, cx = (c.x + now * c.v + lean + W * 2) % (W + cw * 2) - cw;
      ctx.drawImage(sp.img, cx, c.y - sp.h * c.s / 2, cw, sp.h * c.s);
    }
  }

  function drawBalloon(v, x, y, now) {
    var k = v.r / Art.REF, w = Math.sin(now * v.wf * 1.6 + v.wob);
    var tilt = Math.max(-0.3, Math.min(0.3, v.vx * 2.4)) + Math.sin(now * v.wf * 0.7 + v.wob) * 0.07;
    if (v.ty === P.TY_BOMB) {
      pen(x, y, tilt * 1.4, k, k);
      put2(S.bomb);
      if (Math.sin(now * 21 + v.id) > -0.45) { // blinking fuse
        ctx.globalCompositeOperation = 'lighter';
        var f = rand(1, 1.9) * 44;
        ctx.drawImage(S.spark.img, Art.REF * 0.52 - f / 2, -Art.REF * 1.38 - f / 2, f, f);
        ctx.globalCompositeOperation = 'source-over';
      }
      return;
    }
    // string: a wave travels down it
    pen(x, y, tilt, 1, 1);
    ctx.strokeStyle = 'rgba(255,255,255,0.55)';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(0, v.r * 1.18);
    var a = Math.sin(now * 3.1 + v.wob) * 9, b = Math.sin(now * 3.1 + v.wob - 1.5) * 13;
    ctx.bezierCurveTo(a, v.r * 1.55, -b, v.r * 1.95, b * 0.8 - v.vx * 90, v.r * 2.4);
    ctx.stroke();
    var pulse = v.ty === P.TY_HEART ? 1 + 0.09 * Math.pow(Math.abs(Math.sin(now * 3.6 + v.wob)), 3) : 1;
    pen(x, y, tilt, k * pulse * (1 + w * 0.035), k * pulse * (1 - w * 0.035));
    put2(v.ty === P.TY_GOLD ? S.gold : v.ty === P.TY_HEART ? S.heart : S.balloons[v.ci % S.balloons.length]);
    if (v.ty === P.TY_GOLD) { // glints wander over the gold
      ctx.globalCompositeOperation = 'lighter';
      for (var i = 0; i < 3; i++) {
        var p = (now * 0.9 + i / 3 + v.wob) % 1, sz = Math.sin(p * Math.PI) * 46, an = i * 2.1 + Math.floor(now * 0.9 + i / 3 + v.wob) * 1.9;
        ctx.drawImage(S.sparkle.img, Math.cos(an) * Art.REF * 0.62 - sz / 2, Math.sin(an) * Art.REF * 0.62 - sz / 2, sz, sz);
      }
      ctx.globalCompositeOperation = 'source-over';
    }
  }

  /** Dotted line along a player's aim: bright for whoever has the cannon, faint for the others. */
  function aimLine(deg, color, main, now) {
    var a = deg * RAD, dx = Math.sin(a), dy = -Math.cos(a), dot = S.aimDot(color), far = main ? 1080 : 470, gap = main ? 44 : 36;
    pen(0, 0, 0, 1, 1);
    for (var d = P.BARREL + 34 + (main ? now * 95 % gap : 0); d < far; d += gap) {
      var fade = 1 - d / far, s = main ? 13 + 13 * fade : 17;
      ctx.globalAlpha = main ? Math.min(1, fade * 1.5) : fade * 0.75;
      ctx.drawImage(dot.img, P.PIVOT_X + dx * d - s / 2, P.PIVOT_Y + dy * d - s / 2, s, s);
    }
    ctx.globalAlpha = 1;
  }

  function drawCannon(now) {
    var a = ang * RAD, dx = Math.sin(a), dy = -Math.cos(a), bob = Math.sin(now * 1.8) * 1.6, back = recoil * 26;
    pen(P.PIVOT_X, P.PIVOT_Y + recoil * 3, 0, 1 + recoil * 0.02, 1 - recoil * 0.05);
    put2(S.base);
    ctx.globalAlpha = 0.65 + 0.35 * Math.sin(now * 4);
    ctx.fillStyle = driverColor;
    ctx.fillRect(-120, 23, 240, 7);
    ctx.globalAlpha = 1;
    pen(P.PIVOT_X - dx * back, P.PIVOT_Y - dy * back + bob, a, 1 + recoil * 0.06, 1 - recoil * 0.07);
    put2(S.barrel);
    ctx.fillStyle = driverColor;
    ctx.fillRect(-37, -P.BARREL * 0.42 - 13, 74, 8);
    pen(P.PIVOT_X, P.PIVOT_Y + bob, 0, 1, 1);
    put2(S.hub);
    ctx.fillStyle = driverColor;
    ctx.globalAlpha = 0.75 + 0.25 * Math.sin(now * 4);
    ctx.beginPath();
    ctx.arc(0, 0, 13, 0, TAU);
    ctx.fill();
    ctx.globalAlpha = 1;
    if (muzzle > 0) {
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = muzzle;
      pen(P.PIVOT_X + dx * (P.BARREL + 22), P.PIVOT_Y + dy * (P.BARREL + 22), muzzleSpin, 0.65 + (1 - muzzle) * 0.6, 0.65 + (1 - muzzle) * 0.6);
      put2(S.flash);
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
    }
  }

  function drawEffects() {
    var i, o, k;
    pen(0, 0, 0, 1, 1);
    for (i = 0; i < smokes.length; i++) {
      o = smokes[i];
      if (!o.on) continue;
      k = o.t / o.life;
      var sw = 80 * o.size * (0.5 + k);
      ctx.globalAlpha = 0.5 * (1 - k);
      ctx.drawImage(S.smoke.img, o.x - sw / 2, o.y - sw / 2, sw, sw);
    }
    for (i = 0; i < rings.length; i++) {
      o = rings[i];
      if (!o.on) continue;
      k = o.t / o.life;
      ctx.globalAlpha = (1 - k) * 0.9;
      ctx.strokeStyle = o.color;
      ctx.lineWidth = o.w * (1 - k) + 1;
      ctx.beginPath();
      ctx.arc(o.x, o.y, 14 + o.v * o.life * k * (2 - k) * 0.6, 0, TAU);
      ctx.stroke();
    }
    ctx.globalCompositeOperation = 'lighter';
    for (i = 0; i < flashes.length; i++) {
      o = flashes[i];
      if (!o.on) continue;
      k = 1 - o.t / o.life;
      var fw = 128 * o.size * (0.6 + 0.4 * k);
      ctx.globalAlpha = k;
      ctx.drawImage(S.white.img, o.x - fw / 2, o.y - fw / 2, fw, fw);
    }
    ctx.globalCompositeOperation = 'source-over';
    for (i = 0; i < bits.length; i++) {
      o = bits[i];
      if (!o.on) continue;
      k = o.t / o.life;
      ctx.globalAlpha = k < 0.6 ? 1 : (1 - k) / 0.4;
      if (o.kind === 0) {
        var dw = o.r * 2.6 * (1 - k * 0.6);
        ctx.drawImage(S.dot(o.color).img, o.x - dw / 2, o.y - dw / 2, dw, dw);
      } else {
        ctx.fillStyle = o.color;
        pen(o.x, o.y, o.rot, 1, o.kind === 2 ? Math.cos(o.t * 9 + o.spin) : 1);
        if (o.kind === 2) ctx.fillRect(-o.r, -o.r * 0.55, o.r * 2, o.r * 1.1);
        else { ctx.beginPath(); ctx.moveTo(-o.r, 0); ctx.quadraticCurveTo(0, -o.r * 1.3, o.r, 0); ctx.quadraticCurveTo(0, -o.r * 0.2, -o.r, 0); ctx.fill(); }
        pen(0, 0, 0, 1, 1);
      }
    }
    ctx.textAlign = 'center';
    ctx.lineJoin = 'round';
    for (i = 0; i < texts.length; i++) {
      o = texts[i];
      if (!o.on) continue;
      k = o.t / o.life;
      var pop = k < 0.12 ? 0.5 + k / 0.12 * 0.65 : k < 0.2 ? 1.15 - (k - 0.12) / 0.08 * 0.15 : 1;
      pen(o.x, o.y - 95 * k * (2 - k), 0, pop, pop);
      ctx.globalAlpha = k < 0.65 ? 1 : (1 - k) / 0.35;
      ctx.font = o.font;
      ctx.lineWidth = 9;
      ctx.strokeStyle = 'rgba(16,6,50,0.85)';
      ctx.strokeText(o.txt, 0, 0);
      ctx.fillStyle = o.color;
      ctx.fillText(o.txt, 0, 0);
    }
    ctx.globalAlpha = 1;
  }

  function draw(now, dt, ms) {
    var i, v, x, y;
    shx = shake > 0.005 ? rand(-1, 1) * shake * 30 : 0;
    shy = shake > 0.005 ? rand(-1, 1) * shake * 30 : 0;
    drawSky(now, dt);

    if (phase === P.PH_LOBBY || !frame) {
      for (i = 0; i < lobbyBalls.length; i++) {
        v = lobbyBalls[i];
        v.y += v.v * dt;
        if (v.y > H + 170) { v.y = -130; v.ci = (v.ci + 3) % 8; }
        drawBalloon(v, v.x + Math.sin(now * 0.6 + v.wob) * 34, v.y, now);
      }
    }
    for (i = 0; i < bursts.length; i++) { // rays behind a combo pop
      v = bursts[i];
      if (!v.on) continue;
      var k = v.t / v.life;
      ctx.globalAlpha = 1 - k;
      pen(v.x, v.y, v.rot + k * 0.5, 0.35 + k * 0.75, 0.35 + k * 0.75);
      put2(S.burst);
      ctx.globalAlpha = 1;
    }
    if (frame) {
      // where things are right now: the last known position plus its speed (at most 70 ms ahead)
      var t = ms - offset;
      if (phase === P.PH_LOBBY || phase === P.PH_COUNTDOWN || phase === P.PH_PLAYING) {
        for (i = 0; i < frame.am.length; i++) {
          var who = players[frame.am[i][0]];
          if (who && who.id !== frame.dr) aimLine(frame.am[i][1], who.color, false, now);
        }
        aimLine(ang, driverColor, true, now);
      }
      for (i = 0; i < ballList.length; i++) {
        v = ballList[i];
        var ahead = phase === P.PH_PLAYING || phase === P.PH_OVER ? Math.max(-40, Math.min(70, t - v.at)) : 0;
        x = v.x + v.vx * ahead;
        y = v.y + v.vy * ahead;
        if (phase === P.PH_PLAYING && y > H - 250 && (v.ty === P.TY_NORMAL || v.ty === P.TY_GOLD)) { // last chance!
          ctx.globalAlpha = Math.min(1, (y - H + 250) / 170) * (0.6 + 0.4 * Math.sin(now * 16));
          pen(x, H, 0, 1, 1);
          put2(S.warn);
          ctx.globalAlpha = 1;
        }
        drawBalloon(v, x, y, now);
      }
      ctx.globalCompositeOperation = 'lighter';
      for (i = 0; i < shotList.length; i++) {
        v = shotList[i];
        var go = phase === P.PH_PLAYING ? Math.max(-40, Math.min(70, t - v.at)) : 0;
        var o = players[v.ow];
        pen(v.x + v.vx * go, v.y + v.vy * go, Math.atan2(v.vx, -v.vy), 1, 1);
        put2(S.shot(o ? o.color : '#ffffff'));
      }
      ctx.globalCompositeOperation = 'source-over';
    }
    drawCannon(now);
    drawEffects();
    if (flash > 0) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = 'rgba(' + flashColor + ',' + (flash * 0.42).toFixed(3) + ')';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }
  }

  var lastMs = 0;
  function loop(ms) {
    requestAnimationFrame(loop);
    var real = (ms - lastMs) / 1000, dt = Math.min(0.05, Math.max(0, real));
    lastMs = ms;
    watchSpeed(real);
    steerWithKeys(dt);
    if (frame) ang += (frame.ang - ang) * (1 - Math.exp(-dt * 55));
    moveEffects(dt);
    hudAnimate(dt, performance.now());
    draw(ms / 1000, dt, performance.now());
  }

  // ================================================================ TV remote and keyboard
  var steer = 0, held = 0, aim = 0, sentAt = 0, fireTimer = 0, exitArmed = 0;

  function steerWithKeys(dt) {
    if (!steer) return;
    held += dt;
    aim = Math.max(P.ANGLE_MIN, Math.min(P.ANGLE_MAX, aim + steer * dt * Math.min(150, 38 + held * 260)));
    var now = performance.now();
    if (now - sentAt > 30) { sentAt = now; send({ t: 'tilt', a: Math.round(aim * 10) / 10, m: 1 }); }
  }

  /** Called by the TV app for the remote's keys (down = false when a key is let go) and by the keyboard below. */
  window.__bbKey = function (key, down) {
    if (down === undefined) down = true;
    if (key === 'left' || key === 'right') {
      var dir = key === 'left' ? -1 : 1;
      if (down) { if (steer !== dir) { steer = dir; held = 0; aim = frame ? frame.ang : ang; } } else if (steer === dir) steer = 0;
      return;
    }
    if (key === 'fire') {
      clearInterval(fireTimer);
      if (!down) return;
      Snd.unlock();
      if (phase === P.PH_LOBBY || phase === P.PH_OVER) return act('start');
      if (phase === P.PH_PAUSED) return act('resume');
      send({ t: 'shoot' });
      fireTimer = setInterval(function () { if (phase === P.PH_PLAYING) send({ t: 'shoot' }); else clearInterval(fireTimer); }, 90);
      return;
    }
    if (!down) return;
    if (key === 'pause') act('pause');
    else if (key === 'mute') act('mute');
    else if (key === 'back') {
      if (phase === P.PH_PLAYING || phase === P.PH_COUNTDOWN) act('pause');
      else if (phase === P.PH_PAUSED || phase === P.PH_OVER) act('lobby');
      else if (Date.now() - exitArmed < 2600) { if (window.Android && window.Android.quit) window.Android.quit(); }
      else { exitArmed = Date.now(); toast('Press BACK again to leave', '#ffe14d'); }
    }
  };
  var KEYS = { ArrowLeft: 'left', ArrowRight: 'right', Enter: 'fire', ' ': 'fire', ArrowUp: 'mute', m: 'mute', p: 'pause', Escape: 'back' };
  function onKey(e, down) {
    if (e.target === $('room-input')) { if (down && e.key === 'Enter') $('room-go').onclick(); return; }
    var k = KEYS[e.key];
    if (!k) return;
    e.preventDefault();
    if (!e.repeat) window.__bbKey(k, down);
  }
  window.addEventListener('keydown', function (e) { onKey(e, true); });
  window.addEventListener('keyup', function (e) { onKey(e, false); });
  window.addEventListener('pointerdown', function () { Snd.unlock(); });
  window.addEventListener('blur', function () { steer = 0; clearInterval(fireTimer); });
  $('hud-mute').onclick = function () { act('mute'); };
  $('room-go').onclick = function () {
    var c = $('room-input').value.trim().toUpperCase();
    if (c.length !== 4) { $('room-err').textContent = 'The code has 4 characters'; return; }
    room = c;
    closedForGood = false;
    connect();
  };
  document.addEventListener('visibilitychange', function () { if (document.hidden) Snd.scene('off'); else scene(); });

  connect();
  requestAnimationFrame(loop);
})();
