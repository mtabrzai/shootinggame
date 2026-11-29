/* Balloon Blitz — phone remote controller. Tilt arrives natively via window.__bbTilt(deg). */
(function () {
  'use strict';
  var P = window.PROTO;
  var $ = function (id) { return document.getElementById(id); };
  var el = {
    status: $('status-pill'), pair: $('pair-card'), pairName: $('pair-name'), pairRoom: $('pair-room'),
    pairGo: $('pair-go'), pairErr: $('pair-err'), ctrl: $('controller'),
    aim: $('aim-canvas'), shoot: $('shoot'), left: $('btn-left'), right: $('btn-right'),
    mute: $('btn-mute'), quit: $('btn-quit'),
    me: $('rh-me'), score: $('rh-score'), wave: $('rh-wave'), lives: $('rh-lives')
  };

  var ws = null, myId = 0, room = null, phase = 0, muted = false;
  var players = {}, myScore = 0, myCombo = 0;
  var tilt = 0, tiltSupported = false, lastSentTilt = 999, keyTilt = 0;
  var shooting = false, shootTimer = null;

  // native bridge (injected by the Android wrapper)
  var native = window.Android || null;
  function haptic(kind) { if (native && native.haptic) { try { native.haptic(kind); } catch (e) {} } }
  function nativeTiltSupported() { return !!(native && native.tiltSupported && native.tiltSupported()); }
  window.__bbTilt = function (deg) { tilt = Math.max(-P.TILT_MAX, Math.min(P.TILT_MAX, deg)); };
  window.__bbEvent = function (kind) { if (kind === 'pop') haptic('pop'); else if (kind === 'shoot') haptic('shoot'); else if (kind === 'bad') haptic('bad'); };

  function qs(name) {
    var m = new RegExp('[?&]' + name + '=([^&]*)').exec(location.search);
    return m ? decodeURIComponent(m[1]) : null;
  }
  var qRoom = qs('room'), qName = qs('name');
  if (qRoom) el.pairRoom.value = qRoom.toUpperCase();
  if (qName) el.pairName.value = qName;

  function setStatus(html) { el.status.innerHTML = html; }

  function connect() {
    room = el.pairRoom.value.trim().toUpperCase();
    if (room.length !== 4) { el.pairErr.textContent = 'enter the 4-letter code'; return; }
    if (ws) { try { ws.close(); } catch (e) {} }
    var proto = location.protocol === 'https:' ? 'wss://' : 'ws://';
    ws = new WebSocket(proto + location.host + '/ws');
    ws.onopen = function () {
      ws.send(JSON.stringify({ t: 'hello', role: 'remote', room: room, name: el.pairName.value.trim().slice(0, 14) }));
    };
    ws.onmessage = function (ev) {
      var m; try { m = JSON.parse(ev.data); } catch (e) { return; }
      onMsg(m);
    };
    ws.onclose = function () {
      setStatus('❌ disconnected — <b>reconnecting…</b>');
      setTimeout(connect, 1500);
    };
    ws.onerror = function () {};
  }

  el.pairGo.onclick = connect;
  el.pairRoom.addEventListener('keydown', function (e) { if (e.key === 'Enter') connect(); });
  el.pairName.addEventListener('keydown', function (e) { if (e.key === 'Enter') connect(); });

  function onMsg(m) {
    if (m.t === 'welcome') {
      myId = m.you; muted = !!m.muted; phase = m.phase;
      el.pair.hidden = true; el.ctrl.hidden = false;
      setStatus('🟢 connected to <b>' + location.host + '</b> • room <b>' + m.room + '</b>');
      send({ t: 'ping', ts: performance.now() });
      return;
    }
    if (m.t === 'err') { el.pairErr.textContent = m.msg; return; }
    if (m.t === 'lobby') {
      players = {};
      for (var i = 0; i < m.players.length; i++) { var p = m.players[i]; players[p.id] = p; }
      phase = m.phase; muted = m.muted;
      var me = players[myId];
      if (me) { myScore = me.score; myCombo = me.combo; el.me.innerHTML = '<b style="color:' + me.color + '">' + esc(me.name) + '</b>'; }
      return;
    }
    if (m.t === 's') {
      phase = m.ph;
      if (m.sc && m.sc[myId] != null) myScore = m.sc[myId];
      if (m.cb && m.cb[myId] != null) myCombo = m.cb[myId];
      el.score.innerHTML = 'SCORE <b>' + myScore + '</b>' + (myCombo >= 2 ? ' • COMBO x' + myCombo : '');
      el.wave.textContent = 'WAVE ' + m.wv;
      var hearts = '';
      for (var i = 0; i < P.MAX_LIVES; i++) hearts += i < m.lv ? '❤️' : '🖤';
      el.lives.textContent = hearts;
      return;
    }
    if (m.t === 'e') {
      if (m.k === 'pop') { if (m.by === myId) { haptic('pop'); blip(700 + (m.combo || 0) * 60); } else blip(0); }
      else if (m.k === 'shoot' && m.by === myId) haptic('shoot');
      else if (m.k === 'life' && m.why === 'bomb') haptic('bad');
      else if (m.k === 'over') haptic('bad');
      return;
    }
    if (m.t === 'pong') {
      var ms = Math.round(performance.now() - m.ts);
      setStatus('🟢 <b>' + location.host + '</b> • room <b>' + room + '</b> • ' + ms + ' ms');
    }
  }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function send(o) { if (ws && ws.readyState === 1) ws.send(JSON.stringify(o)); }

  // tiny local blip on the phone (audio unlocked by the SHOOT tap)
  var AC = null;
  function blip(freq) {
    if (!freq) return;
    try {
      if (!AC) AC = new (window.AudioContext || window.webkitAudioContext)();
      if (AC.state === 'suspended') AC.resume();
      var o = AC.createOscillator(), g = AC.createGain();
      o.type = 'sine'; o.frequency.value = freq;
      g.gain.setValueAtTime(0.08, AC.currentTime);
      g.gain.exponentialRampToValueAtTime(0.001, AC.currentTime + 0.09);
      o.connect(g); g.connect(AC.destination);
      o.start(); o.stop(AC.currentTime + 0.1);
    } catch (e) {}
  }

  // ---------- input ----------
  function currentTilt() {
    if (tiltSupported) return tilt + keyTilt;
    return keyTilt;
  }
  setInterval(function () {
    var a = Math.round(currentTilt() * 10) / 10;
    if (Math.abs(a - lastSentTilt) >= 0.5) { lastSentTilt = a; send({ t: 'tilt', a: a }); }
  }, 33);

  function pressShoot() {
    send({ t: 'shoot' });
    if (phase === P.PH_LOBBY || phase === P.PH_OVER) send({ t: 'a', a: 'start' });
    else if (phase === P.PH_PAUSED) send({ t: 'a', a: 'pause' });
    haptic('shoot');
  }
  el.shoot.addEventListener('pointerdown', function (e) {
    e.preventDefault();
    shooting = true; el.shoot.classList.add('pressed');
    pressShoot();
    shootTimer = setInterval(pressShoot, 140);
  });
  function releaseShoot() {
    shooting = false; el.shoot.classList.remove('pressed');
    if (shootTimer) { clearInterval(shootTimer); shootTimer = null; }
  }
  el.shoot.addEventListener('pointerup', releaseShoot);
  el.shoot.addEventListener('pointercancel', releaseShoot);
  el.shoot.addEventListener('pointerleave', releaseShoot);

  function nudge(dir) {
    keyTilt = Math.max(-P.TILT_MAX, Math.min(P.TILT_MAX, keyTilt + dir * 7));
    haptic('shoot');
  }
  var bindHold = function (btn, dir) {
    var t = null;
    btn.addEventListener('pointerdown', function (e) { e.preventDefault(); nudge(dir); t = setInterval(function () { nudge(dir); }, 90); });
    var stop = function () { if (t) { clearInterval(t); t = null; } };
    btn.addEventListener('pointerup', stop);
    btn.addEventListener('pointercancel', stop);
    btn.addEventListener('pointerleave', stop);
  };
  bindHold(el.left, -1);
  bindHold(el.right, 1);

  // drag on the aim pad = manual aim (fallback when no sensors)
  var dragging = false;
  function aimFromEvent(e) {
    var r = el.aim.getBoundingClientRect();
    var x = (e.clientX - r.left) / r.width; // 0..1
    keyTilt = Math.round((x * 2 - 1) * P.TILT_MAX);
  }
  el.aim.addEventListener('pointerdown', function (e) { dragging = true; aimFromEvent(e); });
  el.aim.addEventListener('pointermove', function (e) { if (dragging) aimFromEvent(e); });
  el.aim.addEventListener('pointerup', function () { dragging = false; });

  el.mute.onclick = function () { send({ t: 'a', a: 'mute' }); };
  el.quit.onclick = function () { location.href = 'about:blank'; if (native && native.quit) native.quit(); };

  // ---------- aim pad rendering ----------
  function sizeAim() {
    var r = el.aim.getBoundingClientRect();
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    el.aim.width = Math.max(2, Math.floor(r.width * dpr));
    el.aim.height = Math.max(2, Math.floor(r.height * dpr));
  }
  window.addEventListener('resize', sizeAim);
  sizeAim();
  setTimeout(sizeAim, 300);

  function drawAim() {
    sizeAim();
    var c = el.aim.getContext('2d');
    var w = el.aim.width, h = el.aim.height;
    c.clearRect(0, 0, w, h);
    var cx = w / 2, cy = h - 18;
    var a = currentTilt() * Math.PI / 180;
    var L = Math.min(w, h) * 0.62;
    // arc guide
    c.strokeStyle = 'rgba(125,125,255,0.5)';
    c.lineWidth = Math.max(2, w * 0.006);
    c.setLineDash([8, 10]);
    c.beginPath(); c.arc(cx, cy, L, -Math.PI / 2 - P.TILT_MAX * Math.PI / 180, -Math.PI / 2 + P.TILT_MAX * Math.PI / 180); c.stroke();
    c.setLineDash([]);
    // barrel
    c.strokeStyle = '#ff6de1';
    c.lineWidth = Math.max(6, w * 0.02);
    c.lineCap = 'round';
    c.beginPath(); c.moveTo(cx, cy); c.lineTo(cx + Math.sin(a) * L, cy - Math.cos(a) * L); c.stroke();
    // tip
    c.fillStyle = '#ffe14d';
    c.beginPath(); c.arc(cx + Math.sin(a) * L, cy - Math.cos(a) * L, Math.max(5, w * 0.014), 0, 6.2832); c.fill();
    // base
    c.fillStyle = '#8f8fc9';
    c.beginPath(); c.arc(cx, cy, Math.max(8, w * 0.024), 0, 6.2832); c.fill();
    // tilt needle text
    c.fillStyle = 'rgba(255,255,255,0.85)';
    c.font = '700 ' + Math.max(12, w * 0.045) + 'px Trebuchet MS, sans-serif';
    c.textAlign = 'center';
    c.fillText((tiltSupported ? 'TILT ' : 'AIM ') + (currentTilt() >= 0 ? '+' : '') + Math.round(currentTilt()) + '°', cx, 22 * (w / 300 + 0.6));
    requestAnimationFrame(drawAim);
  }

  // boot
  tiltSupported = nativeTiltSupported();
  setStatus('📱 connected to <b>' + location.host + '</b> — enter the TV code');
  if (qRoom && qRoom.length === 4) setTimeout(connect, 300);
  requestAnimationFrame(drawAim);
})();
