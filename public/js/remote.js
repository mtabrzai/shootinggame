/* Balloon Blitz — phone controller. In the Android app the tilt arrives through window.__bbTilt(degrees),
 * because browsers block motion sensors on plain http pages. In a normal browser the same page works
 * with touch: drag on the aim pad. Old-WebView safe: ES5. */
(function () {
  'use strict';
  var P = window.PROTO, TAU = Math.PI * 2;
  var native = window.Android || null;
  function $(id) { return document.getElementById(id); }
  function call(name, arg) { try { if (native && native[name]) return arg === undefined ? native[name]() : native[name](arg); } catch (e) { } return undefined; }

  // ================================================================ remembered settings
  function load(key) {
    var v;
    try { if (native && native.load) v = native.load(key); else v = localStorage.getItem('bb.' + key); } catch (e) { }
    return v === undefined || v === null || v === '' ? null : String(v);
  }
  function save(key, v) { try { if (native && native.save) native.save(key, String(v)); else localStorage.setItem('bb.' + key, String(v)); } catch (e) { } }
  var set = { sens: load('sens') || 'mid', flip: load('flip') === '1', buzz: load('buzz') !== '0', hold: load('hold') || 'side', zero: Number(load('zero')) || 0 };
  var GAIN = { low: 1.15, mid: 1.7, high: 2.4 }; // "mid": leaning the phone 47 degrees reaches the far left or right

  function buzz(kind) {
    if (!set.buzz) return;
    if (native && native.haptic) { call('haptic', kind); return; }
    if (navigator.vibrate) try { navigator.vibrate(kind === 'bad' ? 110 : kind === 'gold' ? 45 : kind === 'pop' ? 28 : 12); } catch (e) { }
  }
  window.__bbEvent = buzz;

  // ================================================================ connection
  var ws = null, live = false, room = '', tok = null, me = 0, role = '', heardAt = 0, tries = 0, retryTimer = 0, lostAt = 0;
  var phase = -1, players = {}, frame = null, muted = false, music = true, tvName = '', ping = 0, overAt = 0;

  function query(name) {
    var m = new RegExp('[?&]' + name + '=([^&]*)').exec(location.search);
    return m ? decodeURIComponent(m[1].replace(/\+/g, ' ')) : '';
  }

  function connect() {
    clearTimeout(retryTimer);
    if (ws) { var old = ws; ws = null; try { old.close(); } catch (e) { } }
    var s = ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws');
    heardAt = Date.now();
    s.onopen = function () { s.send(JSON.stringify({ t: 'hello', role: 'remote', room: room, name: $('pair-name').value.trim(), tok: tok })); };
    s.onmessage = function (ev) {
      if (s !== ws) return;
      heardAt = Date.now();
      var m;
      try { m = JSON.parse(ev.data); } catch (e) { return; }
      onMessage(m);
    };
    s.onclose = function (ev) { if (s === ws) { ws = null; dropped(ev && ev.code === 4000); } };
    s.onerror = function () { };
  }
  function send(o) { if (ws && ws.readyState === 1) ws.send(JSON.stringify(o)); }
  function act(a) { send({ t: 'a', a: a }); }

  /** The line went dead: keep trying, the TV holds our seat and score for a minute. */
  function dropped(replaced) {
    var wasLive = live;
    live = false;
    stopFire();
    $('led').className = '';
    if (!tok) { // never got in: still on the pairing screen
      busy(false);
      pairError('Can\'t reach the TV. Is it on the same Wi-Fi?');
      return;
    }
    if (replaced) { trouble('Playing on another phone', 'This player has joined from another screen.', true); return; }
    if (wasLive) { lostAt = Date.now(); tries = 0; }
    tries++;
    if (Date.now() - lostAt > 25000) { trouble('The TV is gone', 'Open Balloon Blitz on the TV, then try again.', true); return; }
    trouble('Reconnecting\u2026', 'Your score is safe.', false);
    retryTimer = setTimeout(connect, Math.min(2500, 300 * tries));
  }
  function trouble(title, text, ended) {
    $('lost').hidden = false;
    $('lost-title').textContent = title;
    $('lost-text').textContent = text;
    $('lost-spin').hidden = ended;
    $('lost-retry').hidden = !ended;
    $('lost-find').hidden = !(ended && native && native.menu);
  }
  setInterval(function () {
    if (!ws) return;
    if (Date.now() - heardAt > (live ? 4000 : 9000)) { var s = ws; ws = null; try { s.close(); } catch (e) { } dropped(false); return; }
    if (live) send({ t: 'ping', ts: Math.round(performance.now()) });
  }, 1500);

  function onMessage(m) {
    if (m.t === 's') return onFrame(m);
    if (m.t === 'e') return onEvent(m);
    if (m.t === 'pong') { ping = Math.max(0, Math.round(performance.now() - m.ts)); status(); return; }
    if (m.t === 'welcome') {
      live = true;
      tries = 0;
      me = m.you; role = m.role; tok = m.tok; room = m.room; tvName = m.tv || 'TV';
      muted = m.muted; music = m.music;
      try { sessionStorage.setItem('bb.seat', JSON.stringify({ room: room, tok: tok })); } catch (e) { }
      $('lost').hidden = true;
      $('pair-card').hidden = true;
      $('controller').hidden = false;
      $('led').className = 'ok';
      busy(false);
      if ($('set-name') !== document.activeElement) $('set-name').value = m.name;
      call('controller', true);
      sent = null;
      sizePad();
      status();
      pushAim(false); // tells the TV where we point without taking the cannon from anybody
      return;
    }
    if (m.t === 'lobby') {
      players = {};
      for (var i = 0; i < m.players.length; i++) players[m.players[i].id] = m.players[i];
      if (players[me]) role = players[me].role;
      muted = m.muted; music = m.music;
      if (m.over) result = m.over;
      if (m.phase !== phase) onPhase(m.phase);
      paint();
      return;
    }
    if (m.t === 'err') {
      var s = ws;
      ws = null;
      if (s) try { s.close(); } catch (e) { }
      live = false;
      if (tok && m.code === 'room') unpair('The TV started a new room. Enter the new code.');
      else unpair(m.code === 'full' ? 'The room is full right now.' : 'That code doesn\'t match. Check the TV.');
    }
  }
  function onFrame(m) {
    frame = m;
    if (m.ph !== phase) onPhase(m.ph);
    paint();
  }
  function onPhase(ph) {
    phase = ph;
    if (ph === P.PH_OVER) overAt = Date.now();
    else if (ph !== P.PH_PAUSED) result = null;
    if (ph !== P.PH_PLAYING) stopFire();
  }
  var result = null;
  function onEvent(m) {
    if (m.k === 'shoot') { if (m.by === me) buzz('shoot'); }
    else if (m.k === 'pop') { if (m.by === me) { buzz(m.ty === P.TY_BOMB ? 'bad' : m.ty === P.TY_GOLD || m.ty === P.TY_HEART ? 'gold' : 'pop'); if (m.pts) popText = { txt: '+' + m.pts, at: Date.now() }; } }
    else if (m.k === 'life') { if (m.why !== 'bomb') buzz('bad'); }
    else if (m.k === 'over') { result = m.stats; buzz('bad'); }
    else if (m.k === 'seat') { if (m.p.id === me) { role = 'remote'; note('You\'re in! The next shot is yours'); buzz('gold'); sent = null; pushAim(false); } }
  }
  var popText = null;

  // ================================================================ pairing screen
  var code = '';
  function busy(on) { $('pair-go').textContent = on ? 'JOINING\u2026' : 'JOIN'; $('pair-go').disabled = on || code.length !== 4; busy.on = on; }
  function showCode() {
    var cells = $('pair-code').children;
    for (var i = 0; i < 4; i++) { cells[i].textContent = code.charAt(i); cells[i].className = i === code.length ? 'next' : ''; }
    $('pair-go').disabled = code.length !== 4;
  }
  function key(k) {
    if (busy.on) return;
    $('pair-err').textContent = '';
    if (k === 'DEL') code = code.slice(0, -1);
    else if (code.length < 4 && P.ROOM_ALPHABET.indexOf(k) >= 0) { code += k; buzz('shoot'); }
    showCode();
    if (k !== 'DEL' && code.length === 4) join();
  }
  function join() {
    if (code.length !== 4 || busy.on) return;
    doneTyping();
    room = code;
    save('name', $('pair-name').value.trim());
    busy(true);
    connect();
  }
  function pairError(text) {
    $('pair-err').textContent = text;
    $('pair-code').className = '';
    void $('pair-code').offsetWidth;
    $('pair-code').className = 'bad';
    buzz('bad');
  }
  function unpair(text) {
    tok = null;
    code = '';
    try { sessionStorage.removeItem('bb.seat'); } catch (e) { }
    $('controller').hidden = $('lost').hidden = $('sheet').hidden = true;
    $('pair-card').hidden = false;
    call('controller', false);
    busy(false);
    showCode();
    if (text) pairError(text);
  }
  (function buildKeypad() {
    var keys = P.ROOM_ALPHABET.split('').concat('DEL');
    keys.forEach(function (k) {
      var b = document.createElement('button');
      b.textContent = k === 'DEL' ? 'DELETE' : k;
      if (k === 'DEL') b.className = 'del';
      press(b, function () { key(k); });
      $('keypad').appendChild(b);
    });
  })();
  window.addEventListener('keydown', function (e) { // a real keyboard works too
    if (e.target.tagName === 'INPUT') { if (e.key === 'Enter') e.target.blur(); return; }
    if ($('pair-card').hidden) return;
    if (e.key === 'Backspace') key('DEL');
    else if (e.key === 'Enter') join();
    else if (e.key.length === 1) key(e.key.toUpperCase());
  });

  // ================================================================ aiming
  var lean = null, smooth = 0, trim = 0, hand = 0, dragging = false, sent = null, sentAt = 0, lateTimer = 0;

  function clamp(v) { return Math.max(-P.TILT_MAX, Math.min(P.TILT_MAX, v)); }
  /** Where this phone points the cannon, in degrees. Tilt when there is a sensor, touch otherwise. */
  function aim() {
    if (lean === null || dragging) return clamp(hand);
    return clamp((smooth - set.zero) * GAIN[set.sens] * (set.flip ? -1 : 1) + trim);
  }
  /** Called by the Android app up to 50 times a second with how far the phone leans (+ = right). */
  window.__bbTilt = function (deg) {
    if (typeof deg !== 'number' || deg !== deg) return;
    if (lean === null) { smooth = deg; document.body.className = 'tilt'; }
    lean = deg;
    var d = deg - smooth;
    smooth += d * Math.min(1, 0.22 + Math.abs(d) / 7); // steady hand when still, no lag when moving
    pushAim(false);
  };
  /** Sends the aim straight away (N2: under 50 ms to the screen), at most 60 times a second. */
  function pushAim(manual) {
    if (!live || role === 'spectator') return;
    if (lean === null && !manual && !dragging && sent !== null) return;
    var a = Math.round(aim() * 10) / 10;
    if (sent !== null && Math.abs(a - sent) < 0.25) return;
    var now = Date.now();
    clearTimeout(lateTimer);
    if (now - sentAt < 15) { lateTimer = setTimeout(function () { pushAim(manual); }, 16); return; }
    sentAt = now;
    sent = a;
    send(manual ? { t: 'tilt', a: a, m: 1 } : { t: 'tilt', a: a });
  }
  function recenter() {
    if (lean === null) hand = 0; else { set.zero = Math.round(smooth * 10) / 10; save('zero', set.zero); }
    trim = 0;
    sent = null;
    pushAim(true);
    note('Straight ahead is set');
    buzz('pop');
  }

  document.addEventListener('contextmenu', function (e) { e.preventDefault(); }); // holding a button is not a long press
  /** Android opens its keyboard on every tap while a text field has the focus, right over our own keys. */
  function doneTyping() { var a = document.activeElement; if (a && a.tagName === 'INPUT') a.blur(); }
  function press(el, down, up) {
    el.addEventListener('pointerdown', function (e) {
      e.preventDefault();
      doneTyping();
      if (el.setPointerCapture) try { el.setPointerCapture(e.pointerId); } catch (x) { }
      down(e);
    });
    if (up) ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(function (n) { el.addEventListener(n, up); });
  }
  function tap(el, fn) { el.addEventListener('click', fn); }

  function hold(btn, dir) {
    var t = 0, since = 0;
    function move() {
      var v = dir * Math.min(3.4, 0.9 + (Date.now() - since) / 260);
      if (lean === null) hand = clamp(hand + v); else trim = Math.max(-60, Math.min(60, trim + v));
      pushAim(true);
    }
    press(btn, function () { since = Date.now(); clearInterval(t); buzz('shoot'); move(); t = setInterval(move, 22); }, function () { clearInterval(t); });
  }
  hold($('btn-left'), -1);
  hold($('btn-right'), 1);

  function dragTo(e) { // points the cannon at the finger, seen from the little cannon on the pad
    var r = $('aim-canvas').getBoundingClientRect(), v = padView(r.width, r.height);
    var dx = e.clientX - r.left - (v.x + P.PIVOT_X * v.k), dy = v.y + P.PIVOT_Y * v.k - (e.clientY - r.top);
    hand = clamp(Math.atan2(dx, Math.max(4, dy)) * 180 / Math.PI);
    pushAim(true);
  }
  press($('aim-area'), function (e) { dragging = true; dragTo(e); }, function () { dragging = false; });
  $('aim-area').addEventListener('pointermove', function (e) { if (dragging) dragTo(e); });

  // ================================================================ shooting
  var fireTimer = 0;
  function stopFire() { clearInterval(fireTimer); fireTimer = 0; }
  function fire() { send({ t: 'shoot', a: Math.round(aim() * 10) / 10 }); }
  press($('shoot'), function () {
    $('shoot').className = 'pressed';
    if (!live || role === 'spectator') return;
    if (phase === P.PH_PLAYING) {
      fire();
      stopFire();
      fireTimer = setInterval(fire, 85); // hold to keep firing; the server decides how fast
      return;
    }
    // starting, resuming and restarting need a fresh press, so holding SHOOT never skips a screen
    if (phase === P.PH_PAUSED) act('resume');
    else if (phase === P.PH_LOBBY || (phase === P.PH_OVER && Date.now() - overAt > P.RESTART_GUARD_MS)) { act('start'); buzz('pop'); }
  }, function () { $('shoot').className = shootOff ? 'off' : ''; stopFire(); });
  var shootOff = false;

  // ================================================================ buttons and settings
  function note(text) {
    $('note').textContent = text;
    $('note').hidden = false;
    clearTimeout(note.t);
    note.t = setTimeout(function () { $('note').hidden = true; }, 1900);
  }
  tap($('pair-go'), join);
  tap($('btn-pause'), function () { act('pause'); });
  tap($('btn-mute'), function () { act('mute'); });
  tap($('btn-set'), function () { paintSettings(); $('sheet').hidden = false; });
  tap($('set-close'), function () { closeSettings(); });
  $('sheet').addEventListener('click', function (e) { if (e.target === $('sheet')) closeSettings(); });
  tap($('btn-quit'), quit);
  tap($('lost-retry'), function () { lostAt = Date.now(); tries = 0; trouble('Reconnecting\u2026', 'One moment.', false); connect(); });
  tap($('lost-find'), function () { leaveRoom(); call('menu'); });
  tap($('set-find'), function () { leaveRoom(); call('menu'); });
  tap($('set-center'), function () { closeSettings(); recenter(); });
  tap($('set-flip'), function () { set.flip = !set.flip; save('flip', set.flip ? 1 : 0); sent = null; paintSettings(); });
  tap($('set-buzz'), function () { set.buzz = !set.buzz; save('buzz', set.buzz ? 1 : 0); paintSettings(); buzz('pop'); });
  tap($('set-music'), function () { act('music'); music = !music; paintSettings(); });
  Array.prototype.forEach.call($('set-sens').children, function (b) { tap(b, function () { set.sens = b.getAttribute('data-v'); save('sens', set.sens); sent = null; paintSettings(); }); });
  Array.prototype.forEach.call($('set-hold').children, function (b) { tap(b, function () { set.hold = b.getAttribute('data-v'); save('hold', set.hold); call('controller', true); paintSettings(); }); });

  function paintSettings() {
    Array.prototype.forEach.call($('set-sens').children, function (b) { b.className = b.getAttribute('data-v') === set.sens ? 'on' : ''; });
    Array.prototype.forEach.call($('set-hold').children, function (b) { b.className = b.getAttribute('data-v') === set.hold ? 'on' : ''; });
    $('set-flip').className = 'sw' + (set.flip ? ' on' : '');
    $('set-buzz').className = 'sw' + (set.buzz ? ' on' : '');
    $('set-music').className = 'sw' + (music ? ' on' : '');
    $('set-find').hidden = !(native && native.menu);
    show('.tilt-only', lean !== null);
    show('.native-only', !!(native && native.controller));
  }
  function show(sel, on) { Array.prototype.forEach.call(document.querySelectorAll(sel), function (n) { n.hidden = !on; }); }
  function closeSettings() {
    $('sheet').hidden = true;
    var name = $('set-name').value.trim(), mine = players[me];
    if (name && mine && name !== mine.name) { $('pair-name').value = name; save('name', name); connect(); } // same seat, new name
  }

  function leaveRoom() {
    clearTimeout(retryTimer);
    live = false;
    if (ws) { var s = ws; ws = null; try { s.close(); } catch (e) { } }
    unpair('');
  }
  /** Leaving takes two taps, so a stray thumb cannot end somebody's game. */
  function quit() {
    if (Date.now() - (quit.at || 0) < 2600) { quit.at = 0; $('btn-quit').className = 'round'; leaveRoom(); call('menu'); return; }
    quit.at = Date.now();
    $('btn-quit').className = 'round armed';
    note('Tap again to disconnect');
    setTimeout(function () { $('btn-quit').className = 'round'; }, 2600);
  }
  /** The phone's BACK button; returns false when the app should handle it. */
  window.__bbBack = function () {
    if (!$('sheet').hidden) { closeSettings(); return true; }
    if ($('controller').hidden) return false;
    quit();
    return true;
  };

  // ================================================================ readouts (touched only when something changes)
  var shown = {};
  function put(key, value, apply) { if (shown[key] !== value) { shown[key] = value; apply(value); } }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }

  function status() { put('status', tvName + '  \u00b7  ' + room + (ping ? '  \u00b7  ' + ping + ' ms' : ''), function (v) { $('status-text').textContent = v; }); }
  function paint() {
    var mine = players[me], watch = role === 'spectator', score = frame && frame.sc[me] || 0, combo = frame && frame.cb[me] || 0;
    put('me', mine ? mine.color + mine.name + role : '', function () { if (mine) $('rh-me').innerHTML = '<span style="color:' + mine.color + '">' + esc(mine.name) + '</span>'; });
    put('score', watch ? 'WATCHING' : score, function (v) { $('rh-score').textContent = v; $('rh-score').style.fontSize = watch ? '24px' : ''; });
    put('combo', combo, function (v) { $('rh-combo').textContent = v >= 2 ? v + ' combo' + (P.mult(v) > 1 ? '  x' + P.mult(v) : '') : ''; });
    if (frame) {
      put('wave', frame.wv, function (v) { $('rh-wave').textContent = v ? 'WAVE ' + v : ''; });
      put('lives', frame.lv, function (v) { var h = ''; for (var i = 0; i < P.MAX_LIVES; i++) h += '<span class="heart' + (i < v ? '' : ' off') + '"></span>'; $('rh-lives').innerHTML = h; });
    }
    put('watch', watch, function (v) { $('controller').className = v ? 'watch' : ''; setTimeout(sizePad, 0); });
    put('mute', muted, function (v) { $('btn-mute').firstChild.className = v ? 'icon-off' : 'icon-on'; });
    var running = !watch && (phase === P.PH_PLAYING || phase === P.PH_COUNTDOWN || phase === P.PH_PAUSED);
    put('pause', phase === P.PH_PAUSED ? 2 : running ? 1 : 0, function (v) { $('btn-pause').firstChild.className = v === 2 ? 'ico-play' : 'ico-pause'; $('btn-pause').style.visibility = v ? 'visible' : 'hidden'; });

    var small = '', msg = '', off = false, tilt = lean !== null;
    if (watch) { msg = '<big>Game is full</big>You get the next free seat'; off = true; }
    else if (phase === P.PH_LOBBY) { small = 'to start'; msg = tilt ? '<big>Tilt to aim</big>The cannon on the TV follows you' : '<big>Drag to aim</big>The cannon on the TV follows your finger'; }
    else if (phase === P.PH_COUNTDOWN) msg = '<big>Get ready!</big>';
    else if (phase === P.PH_PAUSED) { small = 'to resume'; msg = '<big>Paused</big>'; }
    else if (phase === P.PH_OVER) {
      off = Date.now() - overAt < P.RESTART_GUARD_MS;
      small = 'to play again';
      msg = '<big>' + (result && result.record ? 'New record!' : 'Game over') + '</big>';
      if (result) {
        var rank = 0, row = null;
        for (var i = 0; i < result.players.length; i++) if (result.players[i].id === me) { rank = i + 1; row = result.players[i]; }
        msg += 'Team score ' + result.total + (row ? '<br>You: ' + row.score + ' points, ' + row.pops + (row.pops === 1 ? ' pop, ' : ' pops, ') + row.acc + '%' + (result.players.length > 1 ? '<br>#' + rank + ' of ' + result.players.length : '') : '');
      }
    }
    put('msg', msg, function (v) { $('aim-msg').innerHTML = v; });
    put('small', small, function (v) { $('shoot-face').lastChild.textContent = v; });
    if (off !== shootOff) { shootOff = off; if ($('shoot').className !== 'pressed') $('shoot').className = off ? 'off' : ''; }
  }

  // ================================================================ aim pad: a live miniature of the TV picture
  var pad = $('aim-canvas'), g = pad.getContext('2d'), padW = 0, padH = 0;
  var TINT = ['#ff4d5e', '#ff9a2e', '#ffd92e', '#4fe065', '#35d3ff', '#6b7bff', '#f45dff', '#ff7eb0'];

  function sizePad() {
    var r = pad.getBoundingClientRect(), dpr = Math.min(window.devicePixelRatio || 1, 2);
    padW = r.width; padH = r.height;
    pad.width = Math.max(2, Math.round(r.width * dpr));
    pad.height = Math.max(2, Math.round(r.height * dpr));
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  window.addEventListener('resize', function () { setTimeout(sizePad, 60); });

  /** Places the 1920x1080 world into the pad: as large as fits, standing on the bottom edge. */
  function padView(w, h) { var k = Math.min(w / P.W, h / P.H); return { k: k, x: (w - P.W * k) / 2, y: h - P.H * k }; }

  function drawPad() {
    requestAnimationFrame(drawPad);
    if ($('controller').hidden || !padW) return;
    var v = padView(padW, padH), k = v.k, a = (role === 'spectator' && frame ? frame.ang : aim()) * Math.PI / 180, mine = players[me], color = mine ? mine.color : '#4dd8ff', i, o;
    var cx = v.x + P.PIVOT_X * k, cy = v.y + P.PIVOT_Y * k - 6;
    g.clearRect(0, 0, padW, padH);
    var live2 = frame && (phase === P.PH_PLAYING || phase === P.PH_PAUSED || (phase === P.PH_OVER && !result));
    if (live2) {
      for (i = 0; i < frame.bl.length; i++) {
        o = frame.bl[i];
        g.beginPath();
        g.arc(v.x + o[1] * k, v.y + o[2] * k, Math.max(4, o[3] * k * 1.25), 0, TAU);
        g.fillStyle = o[4] === P.TY_BOMB ? '#101018' : o[4] === P.TY_GOLD ? '#ffe14d' : o[4] === P.TY_HEART ? '#ff5c93' : TINT[o[5] % 8];
        g.fill();
        if (o[4]) { g.lineWidth = 2; g.strokeStyle = o[4] === P.TY_BOMB ? '#ff4d5e' : '#ffffff'; g.stroke(); }
      }
      g.fillStyle = '#ffffff';
      for (i = 0; i < frame.pr.length; i++) { g.beginPath(); g.arc(v.x + frame.pr[i][1] * k, v.y + frame.pr[i][2] * k, 3, 0, TAU); g.fill(); }
    }
    // how far the cannon can turn, and where it points
    var L = Math.min(padW * 0.44, padH * 0.52);
    g.lineCap = 'round';
    g.lineWidth = 3;
    g.strokeStyle = 'rgba(160,165,255,0.4)';
    g.beginPath();
    g.arc(cx, cy, L, -Math.PI / 2 - P.TILT_MAX * Math.PI / 180, -Math.PI / 2 + P.TILT_MAX * Math.PI / 180);
    g.stroke();
    g.strokeStyle = 'rgba(160,165,255,0.6)';
    g.beginPath();
    g.moveTo(cx, cy - L - 5);
    g.lineTo(cx, cy - L + 5);
    g.stroke();
    var dx = Math.sin(a), dy = -Math.cos(a);
    g.strokeStyle = color;
    g.globalAlpha = 0.35;
    g.lineWidth = 3;
    g.beginPath();
    g.moveTo(cx, cy);
    g.lineTo(cx + dx * L * 1.6, cy + dy * L * 1.6);
    g.stroke();
    g.globalAlpha = 1;
    g.lineWidth = 11;
    g.beginPath();
    g.moveTo(cx, cy);
    g.lineTo(cx + dx * L * 0.5, cy + dy * L * 0.5);
    g.stroke();
    g.fillStyle = '#ffffff';
    g.beginPath();
    g.arc(cx + dx * L, cy + dy * L, 7, 0, TAU);
    g.fill();
    g.fillStyle = '#7f88dd';
    g.beginPath();
    g.arc(cx, cy, 13, 0, TAU);
    g.fill();
    if (popText && Date.now() - popText.at < 700) {
      var t = (Date.now() - popText.at) / 700;
      g.globalAlpha = 1 - t * t;
      g.font = '30px "Lilita One", sans-serif';
      g.textAlign = 'center';
      g.fillStyle = '#ffe14d';
      g.fillText(popText.txt, padW / 2, padH * 0.42 - t * 26);
      g.globalAlpha = 1;
    }
  }

  // ================================================================ go
  $('pair-name').value = query('name') || load('name') || '';
  code = query('room').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);
  try { // a page reload in the middle of a game takes the same seat again
    var seat = JSON.parse(sessionStorage.getItem('bb.seat') || 'null');
    if (seat && (!code || code === seat.room)) { code = seat.room; tok = seat.tok; }
  } catch (e) { }
  showCode();
  busy(false);
  call('controller', false);
  requestAnimationFrame(drawPad);
  if (code.length === 4) join();
})();
