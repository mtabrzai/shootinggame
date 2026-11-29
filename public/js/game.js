/* Balloon Blitz — TV display renderer. Talks to the in-APK server over WebSocket. */
(function () {
  'use strict';
  var P = window.PROTO;
  var canvas = document.getElementById('game');
  var ctx = canvas.getContext('2d');
  var W = P.W, H = P.H;

  function resize() {
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.floor(innerWidth * dpr);
    canvas.height = Math.floor(innerHeight * dpr);
    ctx.setTransform(canvas.width / W, 0, 0, canvas.height / H, 0, 0);
  }
  window.addEventListener('resize', resize);
  resize();

  // ---------- DOM ----------
  var $ = function (id) { return document.getElementById(id); };
  var el = {
    hud: $('hud'), score: $('hud-score'), best: $('hud-best'), wave: $('hud-wave'),
    lives: $('hud-lives'), combo: $('hud-combo'), players: $('hud-players'), mute: $('hud-mute'),
    lobby: $('lobby'), roomCode: $('room-code'), tvName: $('tv-name'), lobbyPlayers: $('lobby-players'),
    countdown: $('countdown'), cdNum: $('cd-num'), banner: $('banner'), bannerTxt: $('banner-txt'), bannerSub: $('banner-sub'),
    pause: $('pause'), over: $('over'), overWinner: $('over-winner'), overStats: $('over-stats'), overBest: $('over-best'),
    roomEntry: $('room-entry'), roomInput: $('room-input'), roomGo: $('room-go'), roomErr: $('room-err')
  };

  // ---------- net ----------
  var ws = null, myId = 0, room = null, phase = P.PH_LOBBY, muted = false, best = 0;
  var players = {}; // id -> {id,name,color,role,score,combo}
  var s0 = null, s1 = null, t0 = 0, t1 = 0; // state frames for interpolation

  function qs(name) {
    var m = new RegExp('[?&]' + name + '=([^&]*)').exec(location.search);
    return m ? decodeURIComponent(m[1]) : null;
  }
  room = qs('room');
  if (qs('name')) el.tvName.textContent = qs('name');

  function connect(code) {
    if (ws) { try { ws.close(); } catch (e) {} }
    room = code;
    var proto = location.protocol === 'https:' ? 'wss://' : 'ws://';
    ws = new WebSocket(proto + location.host + '/ws');
    ws.onopen = function () {
      ws.send(JSON.stringify({ t: 'hello', role: 'display', room: room, name: (qs('name') || 'TV') }));
    };
    ws.onmessage = function (ev) {
      var m;
      try { m = JSON.parse(ev.data); } catch (e) { return; }
      onMsg(m);
    };
    ws.onclose = function () {
      if (phase !== P.PH_LOBBY || !room) showRoomEntry('connection lost — reconnect?');
      else showRoomEntry('could not connect');
    };
    ws.onerror = function () { };
  }

  function showRoomEntry(msg) {
    el.roomEntry.hidden = false;
    el.roomErr.textContent = msg || '';
    setTimeout(function () { el.roomInput.focus(); }, 50);
  }
  el.roomGo.onclick = function () {
    var c = el.roomInput.value.trim().toUpperCase();
    if (c.length === 4) { el.roomEntry.hidden = true; connect(c); }
    else el.roomErr.textContent = 'enter the 4-letter code';
  };
  el.roomInput.addEventListener('keydown', function (e) { if (e.key === 'Enter') el.roomGo.onclick(); });

  function onMsg(m) {
    if (m.t === 'welcome') {
      myId = m.you; muted = !!m.muted; best = m.best || 0;
      el.roomEntry.hidden = true;
      el.roomCode.textContent = m.room;
      phase = m.phase;
      updateHudStatic();
      return;
    }
    if (m.t === 'err') { showRoomEntry(m.msg); return; }
    if (m.t === 'lobby') {
      players = {};
      for (var i = 0; i < m.players.length; i++) { var p = m.players[i]; players[p.id] = p; }
      phase = m.phase; muted = m.muted; best = m.best; if (m.lives != null) lives = m.lives; if (m.wave) wave = m.wave;
      renderLobby(); updateHudStatic();
      return;
    }
    if (m.t === 's') {
      s0 = s1; t0 = t1; s1 = m; t1 = performance.now();
      phase = m.ph; lives = m.lv; wave = m.wv;
      if (m.ph !== s0Phase) { s0Phase = m.ph; onPhase(m.ph); }
      if (m.shk > shake) shake = m.shk;
      updateHud(m);
      return;
    }
    if (m.t === 'e') { onEvent(m); return; }
  }

  var s0Phase = -1, lives = P.START_LIVES, wave = 0, shake = 0;

  function onPhase(ph) {
    el.lobby.hidden = ph !== P.PH_LOBBY;
    el.hud.hidden = ph === P.PH_LOBBY;
    el.pause.hidden = ph !== P.PH_PAUSED;
    el.over.hidden = ph !== P.PH_OVER;
    el.countdown.hidden = ph !== P.PH_COUNTDOWN;
  }

  function onEvent(m) {
    if (m.k === 'shoot') { recoil = 1; muzzle = 1; sfxShoot(); flashAtCannon(); }
    else if (m.k === 'pop') { popFx(m); sfxPop(m); if (m.by === myId) {} }
    else if (m.k === 'escape') { sfxEscape(); }
    else if (m.k === 'life') { sfxLife(m.why); if (m.why === 'bomb') bigFlash(); }
    else if (m.k === 'wave') { showBanner('WAVE ' + m.wv, waveSub(m.wv)); sfxHorn(); }
    else if (m.k === 'waveclear') { showBanner('WAVE CLEAR!', '+' + 'bonus'); }
    else if (m.k === 'cd') { el.cdNum.textContent = m.n > 0 ? m.n : 'GO!'; restartAnim(el.cdNum); sfxCount(m.n); }
    else if (m.k === 'over') { showOver(m.stats); sfxOver(); }
    else if (m.k === 'join') { players[m.p.id] = m.p; renderLobby(); updateHudStatic(); sfxBlip(); }
    else if (m.k === 'leave') { delete players[m.id]; renderLobby(); updateHudStatic(); }
    else if (m.k === 'mute') { muted = m.muted; el.mute.innerHTML = muted ? '&#128263;' : '&#128266;'; }
  }

  function waveSub(wv) {
    if (wv % 5 === 0 && wv >= 5) return 'BOMB WAVE!';
    if (wv % 4 === 0 && wv >= 4) return 'GOLD RUSH';
    if (wv >= 3) return 'WATCH FOR BOMBS';
    if (wv >= 2) return 'GOLDEN BALLOONS';
    return 'POP THEM ALL!';
  }

  // ---------- lobby / hud ----------
  function renderLobby() {
    var html = '';
    for (var id in players) {
      var p = players[id];
      if (p.role === 'remote') html += '<span class="chip" style="color:' + p.color + ';border-color:' + p.color + '">' + esc(p.name) + ' &nbsp;' + p.score + '</span>';
    }
    el.lobbyPlayers.innerHTML = html || '<span class="hint dim">no players yet — grab your phone!</span>';
  }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function updateHudStatic() {
    el.best.textContent = 'BEST ' + best;
    el.mute.innerHTML = muted ? '&#128263;' : '&#128266;';
    renderLobby();
  }
  function updateHud(m) {
    var total = 0, comboMax = 0, html = '';
    for (var id in m.sc) {
      total += m.sc[id];
      var p = players[id];
      var c = m.cb[id] || 0;
      if (c > comboMax) comboMax = c;
      if (p && p.role === 'remote') html += '<div class="pl" style="color:' + p.color + '">' + esc(p.name) + ' — ' + m.sc[id] + '</div>';
    }
    el.score.textContent = total;
    el.wave.textContent = 'WAVE ' + m.wv;
    var hearts = '';
    for (var i = 0; i < P.MAX_LIVES; i++) hearts += i < m.lv ? '❤️' : '🖤';
    el.lives.textContent = hearts;
    if (comboMax >= 2) { el.combo.hidden = false; el.combo.textContent = 'COMBO x' + comboMax + '  (mult ×' + P.mult(comboMax) + ')'; }
    else el.combo.hidden = true;
    el.players.innerHTML = html;
  }
  function showBanner(txt, sub) {
    el.bannerTxt.textContent = txt;
    el.bannerSub.textContent = sub || '';
    el.banner.hidden = false;
    restartAnim(el.bannerTxt); restartAnim(el.bannerSub);
    clearTimeout(showBanner._t);
    showBanner._t = setTimeout(function () { el.banner.hidden = true; }, 2200);
  }
  function showOver(st) {
    el.over.hidden = false;
    el.overWinner.textContent = st.winner ? '🏆 ' + st.winner.name + ' wins with ' + st.winner.score : '';
    el.overStats.innerHTML = 'SCORE <b>' + st.total + '</b> &nbsp;•&nbsp; POPS <b>' + st.pops + '</b> &nbsp;•&nbsp; SHOTS <b>' + st.shots + '</b><br>BEST COMBO <b>x' + st.bestCombo + '</b>';
    el.overBest.textContent = 'BEST ' + st.best + (st.total >= st.best && st.total > 0 ? ' — NEW RECORD!' : '');
  }
  function restartAnim(node) {
    node.style.animation = 'none';
    void node.offsetWidth;
    node.style.animation = '';
  }

  // ---------- input (native DPAD injects window.__bbKey) ----------
  var keyTilt = 0;
  window.__bbKey = function (k) {
    if (k === 'left') keyTilt = Math.max(P.ANGLE_MIN, keyTilt - 6);
    else if (k === 'right') keyTilt = Math.min(P.ANGLE_MAX, keyTilt + 6);
    else if (k === 'fire') { if (ws && ws.readyState === 1) ws.send(JSON.stringify({ t: 'shoot' })); if (phase === P.PH_LOBBY || phase === P.PH_OVER) sendAction('start'); else if (phase === P.PH_PAUSED) sendAction('pause'); }
    else if (k === 'start') sendAction('start');
    else if (k === 'pause') sendAction('pause');
  };
  function sendAction(a) { if (ws && ws.readyState === 1) ws.send(JSON.stringify({ t: 'a', a: a })); }
  window.addEventListener('keydown', function (e) {
    if (e.key === 'ArrowLeft') window.__bbKey('left');
    else if (e.key === 'ArrowRight') window.__bbKey('right');
    else if (e.key === 'Enter' || e.key === ' ') window.__bbKey('fire');
  });
  setInterval(function () {
    if (keyTilt !== 0 && ws && ws.readyState === 1) ws.send(JSON.stringify({ t: 'tilt', a: keyTilt }));
  }, 50);

  // ---------- audio (synthesized) ----------
  var AC = null;
  function ac() {
    if (!AC) { try { AC = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { return null; } }
    if (AC && AC.state === 'suspended') AC.resume();
    return AC;
  }
  function tone(freq, dur, type, vol, slideTo, delay) {
    if (muted) return;
    var a = ac(); if (!a) return;
    var t = a.currentTime + (delay || 0);
    var o = a.createOscillator(), g = a.createGain();
    o.type = type || 'square';
    o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(Math.max(30, slideTo), t + dur);
    g.gain.setValueAtTime(vol || 0.15, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g); g.connect(a.destination);
    o.start(t); o.stop(t + dur + 0.02);
  }
  function noise(dur, vol, freq) {
    if (muted) return;
    var a = ac(); if (!a) return;
    var len = Math.floor(a.sampleRate * dur);
    var buf = a.createBuffer(1, len, a.sampleRate);
    var d = buf.getChannelData(0);
    for (var i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
    var src = a.createBufferSource(); src.buffer = buf;
    var f = a.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = freq || 1200;
    var g = a.createGain(); g.gain.value = vol || 0.3;
    src.connect(f); f.connect(g); g.connect(a.destination);
    src.start();
  }
  function sfxShoot() { tone(880, 0.12, 'square', 0.10, 220); noise(0.06, 0.08, 3000); }
  function sfxPop(m) {
    if (m.ty === 2) { noise(0.5, 0.5, 500); tone(120, 0.5, 'sawtooth', 0.3, 40); return; }
    var base = m.ty === 1 ? 1200 : m.ty === 3 ? 900 : 600;
    tone(base, 0.12, 'triangle', 0.22, base * 2);
    tone(base * 1.5, 0.16, 'sine', 0.18, base * 3, 0.03);
    if (m.combo >= 3) tone(500 + m.combo * 80, 0.2, 'sine', 0.16, 1200, 0.05);
    if (m.ty === 1) { tone(1568, 0.3, 'sine', 0.12, 2093, 0.05); }
  }
  function sfxEscape() { tone(300, 0.25, 'sine', 0.10, 120); }
  function sfxLife(why) { if (why === 'bomb') { noise(0.6, 0.5, 400); } else { tone(220, 0.4, 'sawtooth', 0.2, 80); } }
  function sfxHorn() { tone(392, 0.3, 'square', 0.12); tone(523, 0.35, 'square', 0.12, null, 0.12); }
  function sfxCount(n) { tone(n > 0 ? 440 : 880, n > 0 ? 0.12 : 0.35, 'square', 0.12); }
  function sfxOver() { tone(392, 0.3, 'triangle', 0.2); tone(311, 0.3, 'triangle', 0.2, null, 0.3); tone(233, 0.6, 'triangle', 0.2, null, 0.6); }
  function sfxBlip() { tone(660, 0.08, 'sine', 0.1); }

  // ---------- background ----------
  var stars = [], clouds = [];
  for (var i = 0; i < 140; i++) stars.push({ x: Math.random() * W, y: Math.random() * H * 0.85, r: Math.random() * 1.8 + 0.4, p: Math.random() * Math.PI * 2, s: 0.5 + Math.random() * 1.5 });
  for (var c = 0; c < 6; c++) clouds.push({ x: Math.random() * W, y: 60 + Math.random() * H * 0.5, s: 60 + Math.random() * 120, v: 6 + Math.random() * 10 });
  var BALLOON_COLORS = [
    ['#ff5d5d', '#c22', '#ffb3b3'], ['#ffb84d', '#c80', '#ffe6b3'], ['#ffe14d', '#cc0', '#fff6b3'],
    ['#6dff6d', '#2a2', '#c9ffc9'], ['#4dd8ff', '#18a', '#c9f2ff'], ['#7d7dff', '#44c', '#d5d5ff'],
    ['#ff6de1', '#c2a', '#ffc9f2'], ['#ff8a5c', '#c50', '#ffd0b3']
  ];

  // ---------- FX pools ----------
  var particles = [], rings = [], texts = [], flashes = [];
  var recoil = 0, muzzle = 0, flash = 0;

  function popFx(m) {
    var col;
    if (m.ty === 1) col = ['#ffe14d', '#fff8d0', '#ffb84d'];
    else if (m.ty === 2) col = ['#555', '#222', '#ff5d5d'];
    else if (m.ty === 3) col = ['#ff6d9d', '#fff', '#ffc9de'];
    else col = BALLOON_COLORS[(m.ci != null ? m.ci : (m.id * 7 + 3)) % 8];
    var n = m.ty === 2 ? 30 : 18;
    for (var i = 0; i < n; i++) {
      var a = Math.random() * Math.PI * 2, sp = 120 + Math.random() * 420;
      particles.push({ x: m.x, y: m.y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 120, r: 3 + Math.random() * 6, life: 0.7 + Math.random() * 0.5, t: 0, c: col[i % col.length] });
    }
    rings.push({ x: m.x, y: m.y, r: 10, vr: m.ty === 2 ? 900 : 550, t: 0, life: 0.45, c: m.ty === 2 ? '#ff5d5d' : '#fff' });
    if (m.pts > 0) texts.push({ x: m.x, y: m.y - 30, t: 0, life: 1.1, txt: '+' + m.pts + (m.mult > 1 ? ' ×' + m.mult : ''), c: m.ty === 1 ? '#ffe14d' : '#fff' });
    if (m.combo >= 5) rings.push({ x: m.x, y: m.y, r: 6, vr: 700, t: 0, life: 0.6, c: '#ff6de1' });
  }
  function flashAtCannon() {
    var a = (s1 ? s1.ang : 0) * Math.PI / 180;
    flashes.push({ x: P.PIVOT_X + Math.sin(a) * (P.BARREL + 14), y: P.PIVOT_Y - Math.cos(a) * (P.BARREL + 14), t: 0, life: 0.12 });
  }
  function bigFlash() { flash = 0.5; }

  // ---------- render ----------
  var lastT = performance.now();
  function frame(now) {
    var dt = Math.min(0.05, (now - lastT) / 1000); lastT = now;
    updateFx(dt);
    draw(now / 1000);
    requestAnimationFrame(frame);
  }

  function updateFx(dt) {
    recoil = Math.max(0, recoil - dt * 6);
    muzzle = Math.max(0, muzzle - dt * 9);
    flash = Math.max(0, flash - dt * 3);
    shake = Math.max(0, shake - dt * 2.2);
    for (var i = particles.length - 1; i >= 0; i--) {
      var p = particles[i];
      p.t += dt;
      if (p.t >= p.life) { particles.splice(i, 1); continue; }
      p.vy += 900 * dt; p.vx *= (1 - dt * 1.5);
      p.x += p.vx * dt; p.y += p.vy * dt;
    }
    for (var j = rings.length - 1; j >= 0; j--) { var r = rings[j]; r.t += dt; r.r += r.vr * dt; if (r.t >= r.life) rings.splice(j, 1); }
    for (var k = texts.length - 1; k >= 0; k--) { var t = texts[k]; t.t += dt; t.y -= 60 * dt; if (t.t >= t.life) texts.splice(k, 1); }
    for (var f = flashes.length - 1; f >= 0; f--) { flashes[f].t += dt; if (flashes[f].t >= flashes[f].life) flashes.splice(f, 1); }
  }

  function lerpStates() {
    // returns interpolated snapshot at render time
    if (!s1) return null;
    if (!s0) return s1;
    var span = t1 - t0;
    var a = span > 0 ? Math.max(0, Math.min(1, (performance.now() - 33 - t0) / span)) : 1;
    function mapById(arr) { var m = {}; for (var i = 0; i < arr.length; i++) m[arr[i][0]] = arr[i]; return m; }
    var b0 = mapById(s0.bl), b1 = mapById(s1.bl);
    var bl = [];
    for (var id in b1) {
      var cur = b1[id], old = b0[id];
      bl.push([cur[0], old ? old[1] + (cur[1] - old[1]) * a : cur[1], old ? old[2] + (cur[2] - old[2]) * a : cur[2], cur[3], cur[4], cur[5]]);
    }
    var p0 = mapById(s0.pr), p1 = mapById(s1.pr);
    var pr = [];
    for (var pid in p1) {
      var cp = p1[pid], op = p0[pid];
      pr.push([cp[0], op ? op[1] + (cp[1] - op[1]) * a : cp[1], op ? op[2] + (cp[2] - op[2]) * a : cp[2], cp[3]]);
    }
    return { ang: s1.ang, bl: bl, pr: pr };
  }

  function draw(now) {
    ctx.save();
    var shx = 0, shy = 0;
    if (shake > 0.01) { shx = (Math.random() - 0.5) * shake * 26; shy = (Math.random() - 0.5) * shake * 26; }
    ctx.translate(shx, shy);

    // sky
    var g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, '#070318'); g.addColorStop(0.45, '#1b1050'); g.addColorStop(0.8, '#3b1a6e'); g.addColorStop(1, '#5b2a8e');
    ctx.fillStyle = g; ctx.fillRect(-40, -40, W + 80, H + 80);

    // stars
    for (var i = 0; i < stars.length; i++) {
      var s = stars[i];
      var tw = 0.4 + 0.6 * Math.abs(Math.sin(now * s.s + s.p));
      ctx.globalAlpha = tw * 0.9;
      ctx.fillStyle = '#ffffff';
      ctx.beginPath(); ctx.arc(s.x, s.y, s.r, 0, 6.2832); ctx.fill();
    }
    ctx.globalAlpha = 1;

    // clouds
    ctx.fillStyle = 'rgba(140,120,220,0.10)';
    for (var c = 0; c < clouds.length; c++) {
      var cl = clouds[c];
      var cx = ((cl.x + now * cl.v) % (W + 400)) - 200;
      ctx.beginPath();
      ctx.ellipse(cx, cl.y, cl.s, cl.s * 0.38, 0, 0, 6.2832);
      ctx.ellipse(cx - cl.s * 0.6, cl.y + 10, cl.s * 0.6, cl.s * 0.28, 0, 0, 6.2832);
      ctx.ellipse(cx + cl.s * 0.6, cl.y + 8, cl.s * 0.65, cl.s * 0.3, 0, 0, 6.2832);
      ctx.fill();
    }

    // horizon glow
    var hg = ctx.createRadialGradient(W / 2, H + 120, 100, W / 2, H + 120, H * 0.9);
    hg.addColorStop(0, 'rgba(255,109,225,0.28)'); hg.addColorStop(0.5, 'rgba(125,125,255,0.12)'); hg.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = hg; ctx.fillRect(0, 0, W, H);

    var st = lerpStates();
    var ang = st ? st.ang : 0;

    // balloons
    if (st) {
      for (var b = 0; b < st.bl.length; b++) {
        var bb = st.bl[b];
        drawBalloon(bb[1], bb[2], bb[3], bb[4], bb[5], now);
      }
    } else {
      drawLobbyBalloons(now);
    }

    // projectiles
    if (st) {
      for (var q = 0; q < st.pr.length; q++) {
        var pp = st.pr[q];
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        var pg = ctx.createRadialGradient(pp[1], pp[2], 0, pp[1], pp[2], 18);
        pg.addColorStop(0, 'rgba(255,255,220,1)'); pg.addColorStop(0.4, 'rgba(125,220,255,0.9)'); pg.addColorStop(1, 'rgba(125,220,255,0)');
        ctx.fillStyle = pg;
        ctx.beginPath(); ctx.arc(pp[1], pp[2], 18, 0, 6.2832); ctx.fill();
        ctx.restore();
      }
    }

    drawCannon(ang, now);

    // particles
    for (var pi = 0; pi < particles.length; pi++) {
      var pa = particles[pi];
      ctx.globalAlpha = Math.max(0, 1 - pa.t / pa.life);
      ctx.fillStyle = pa.c;
      ctx.beginPath(); ctx.arc(pa.x, pa.y, pa.r * (1 - pa.t / pa.life * 0.6), 0, 6.2832); ctx.fill();
    }
    ctx.globalAlpha = 1;

    // rings
    for (var ri = 0; ri < rings.length; ri++) {
      var rg = rings[ri];
      ctx.globalAlpha = Math.max(0, 1 - rg.t / rg.life) * 0.9;
      ctx.strokeStyle = rg.c; ctx.lineWidth = 5 * (1 - rg.t / rg.life) + 1;
      ctx.beginPath(); ctx.arc(rg.x, rg.y, rg.r, 0, 6.2832); ctx.stroke();
    }
    ctx.globalAlpha = 1;

    // floating texts
    ctx.textAlign = 'center';
    for (var ti = 0; ti < texts.length; ti++) {
      var tx = texts[ti];
      ctx.globalAlpha = Math.max(0, 1 - tx.t / tx.life);
      ctx.font = '900 34px Trebuchet MS, sans-serif';
      ctx.fillStyle = tx.c;
      ctx.shadowColor = tx.c; ctx.shadowBlur = 14;
      ctx.fillText(tx.txt, tx.x, tx.y);
      ctx.shadowBlur = 0;
    }
    ctx.globalAlpha = 1;

    // muzzle flashes
    ctx.save(); ctx.globalCompositeOperation = 'lighter';
    for (var fi = 0; fi < flashes.length; fi++) {
      var fl = flashes[fi];
      var a2 = 1 - fl.t / fl.life;
      var fg = ctx.createRadialGradient(fl.x, fl.y, 0, fl.x, fl.y, 46 * a2 + 10);
      fg.addColorStop(0, 'rgba(255,255,240,' + a2 + ')'); fg.addColorStop(0.5, 'rgba(255,200,80,' + a2 * 0.8 + ')'); fg.addColorStop(1, 'rgba(255,120,40,0)');
      ctx.fillStyle = fg;
      ctx.beginPath(); ctx.arc(fl.x, fl.y, 46 * a2 + 10, 0, 6.2832); ctx.fill();
    }
    ctx.restore();

    // full-screen flash (bomb)
    if (flash > 0) {
      ctx.fillStyle = 'rgba(255,60,60,' + flash * 0.35 + ')';
      ctx.fillRect(-40, -40, W + 80, H + 80);
    }

    ctx.restore();
  }

  function drawBalloon(x, y, r, ty, ci, now) {
    var wob = Math.sin(now * 3 + x * 0.01) * 0.06;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(wob);
    // string
    ctx.strokeStyle = 'rgba(255,255,255,0.5)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, r * 0.9);
    for (var i = 1; i <= 6; i++) ctx.lineTo(Math.sin(now * 4 + i) * 6 * i / 6, r * 0.9 + i * r * 0.22);
    ctx.stroke();
    // body
    var col;
    if (ty === 1) col = ['#ffe14d', '#c8a000', '#fffbe0'];
    else if (ty === 2) col = ['#3a3a44', '#0c0c12', '#8a8a99'];
    else if (ty === 3) col = ['#ff6d9d', '#c23a6d', '#ffd0e2'];
    else col = BALLOON_COLORS[ci % 8];
    var pulse = ty === 3 ? 1 + Math.sin(now * 6) * 0.08 : ty === 1 ? 1 + Math.sin(now * 8) * 0.05 : 1;
    var rr = r * pulse;
    var g = ctx.createRadialGradient(-rr * 0.35, -rr * 0.4, rr * 0.1, 0, 0, rr);
    g.addColorStop(0, col[2]); g.addColorStop(0.45, col[0]); g.addColorStop(1, col[1]);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(0, 0, rr * 0.92, rr, 0, 0, 6.2832);
    ctx.fill();
    // rim
    ctx.strokeStyle = 'rgba(255,255,255,0.35)'; ctx.lineWidth = 2; ctx.stroke();
    // knot
    ctx.fillStyle = col[1];
    ctx.beginPath(); ctx.moveTo(-5, rr * 0.95); ctx.lineTo(5, rr * 0.95); ctx.lineTo(0, rr * 1.12); ctx.closePath(); ctx.fill();
    // specular
    ctx.fillStyle = 'rgba(255,255,255,0.75)';
    ctx.beginPath(); ctx.ellipse(-rr * 0.38, -rr * 0.45, rr * 0.16, rr * 0.26, -0.6, 0, 6.2832); ctx.fill();
    // bomb skull / heart
    if (ty === 2) {
      var bl = 0.6 + 0.4 * Math.sin(now * 10);
      ctx.fillStyle = 'rgba(255,240,240,' + (0.7 + 0.3 * bl) + ')';
      ctx.font = '900 ' + Math.floor(rr * 0.9) + 'px Trebuchet MS, sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('☠', 0, 1);
    } else if (ty === 3) {
      ctx.fillStyle = 'rgba(255,255,255,0.9)';
      ctx.font = '900 ' + Math.floor(rr * 0.8) + 'px Trebuchet MS, sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('♥', 0, 1);
    }
    ctx.restore();
  }

  function drawLobbyBalloons(now) {
    // decorative floating balloons in lobby
    for (var i = 0; i < 7; i++) {
      var x = W * (0.12 + 0.13 * i) + Math.sin(now * 0.7 + i * 2) * 40;
      var y = H * 0.25 + ((now * 22 + i * 160) % (H * 0.7));
      drawBalloon(x, y, 30 + (i % 3) * 8, 0, i % 8, now);
    }
  }

  function drawCannon(angDeg, now) {
    var a = angDeg * Math.PI / 180;
    var rec = recoil * 16;
    ctx.save();
    ctx.translate(P.PIVOT_X, P.PIVOT_Y);
    // base
    var bg = ctx.createLinearGradient(-90, 0, 90, 40);
    bg.addColorStop(0, '#3a3a55'); bg.addColorStop(0.5, '#6a6a9a'); bg.addColorStop(1, '#2a2a40');
    ctx.fillStyle = bg;
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(-95, -6, 190, 46, 16); else ctx.rect(-95, -6, 190, 46);
    ctx.fill();
    ctx.strokeStyle = 'rgba(125,220,255,0.6)'; ctx.lineWidth = 3; ctx.stroke();
    // glow strip
    ctx.fillStyle = 'rgba(125,220,255,' + (0.5 + 0.3 * Math.sin(now * 5)) + ')';
    ctx.fillRect(-80, 4, 160, 6);
    // barrel
    ctx.rotate(a);
    ctx.translate(0, -rec);
    var lg = ctx.createLinearGradient(-26, 0, 26, 0);
    lg.addColorStop(0, '#2c2c46'); lg.addColorStop(0.45, '#8f8fc9'); lg.addColorStop(0.55, '#b9b9e8'); lg.addColorStop(1, '#23233a');
    ctx.fillStyle = lg;
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(-24, -P.BARREL, 48, P.BARREL + 6, 14); else ctx.rect(-24, -P.BARREL, 48, P.BARREL + 6);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,109,225,0.75)'; ctx.lineWidth = 3; ctx.stroke();
    // muzzle ring
    ctx.fillStyle = '#12122a';
    ctx.beginPath(); ctx.ellipse(0, -P.BARREL, 26, 10, 0, 0, 6.2832); ctx.fill();
    ctx.strokeStyle = 'rgba(255,225,77,0.9)'; ctx.stroke();
    // pivot cap
    ctx.fillStyle = '#ff6de1';
    ctx.beginPath(); ctx.arc(0, 0, 20, 0, 6.2832); ctx.fill();
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 3; ctx.stroke();
    ctx.restore();
    // muzzle flash overlay
    if (muzzle > 0) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      var tipX = P.PIVOT_X + Math.sin(a) * (P.BARREL + 20) - Math.sin(a) * rec;
      var tipY = P.PIVOT_Y - Math.cos(a) * (P.BARREL + 20) + Math.cos(a) * rec;
      var mg = ctx.createRadialGradient(tipX, tipY, 0, tipX, tipY, 60 * muzzle + 16);
      mg.addColorStop(0, 'rgba(255,255,230,' + muzzle + ')'); mg.addColorStop(0.4, 'rgba(255,190,60,' + muzzle * 0.85 + ')'); mg.addColorStop(1, 'rgba(255,110,40,0)');
      ctx.fillStyle = mg;
      ctx.beginPath(); ctx.arc(tipX, tipY, 60 * muzzle + 16, 0, 6.2832); ctx.fill();
      ctx.restore();
    }
  }

  // boot
  if (room && room.length === 4) { el.roomEntry.hidden = true; connect(room); }
  else showRoomEntry('');
  requestAnimationFrame(frame);
})();
