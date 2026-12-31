/* Balloon Blitz — every sound is synthesized with WebAudio; there are no audio files.
 * BBAudio.create(ctx) builds a set of sounds on any AudioContext, so the test can render them offline. */
(function (w) {
  'use strict';

  function create(ac) {
    // sounds -> compressor (evens out busy moments) -> soft limiter (rounds off peaks instead of crackling)
    var master = ac.createGain(), sfx = ac.createGain(), music = ac.createGain();
    var squeeze = ac.createDynamicsCompressor(), limit = ac.createWaveShaper(), curve = new Float32Array(1025);
    squeeze.threshold.value = -16;
    squeeze.ratio.value = 5;
    squeeze.attack.value = 0.004;
    squeeze.release.value = 0.16;
    for (var c = 0; c <= 1024; c++) curve[c] = 0.96 * Math.tanh((c / 512 - 1) * 1.6) / Math.tanh(1.6);
    limit.curve = curve;
    sfx.gain.value = 1.7;
    music.gain.value = 0;
    sfx.connect(master);
    music.connect(master);
    master.connect(squeeze);
    squeeze.connect(limit);
    limit.connect(ac.destination);

    // one second of white noise, reused by every hiss, pop and boom
    var noiseBuf = ac.createBuffer(1, ac.sampleRate, ac.sampleRate);
    (function (d) { for (var i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; })(noiseBuf.getChannelData(0));

    /** One note: type, frequency, optional slide target, length, volume, delay. */
    function tone(type, f, to, dur, vol, delay, bus) {
      var t = ac.currentTime + (delay || 0), o = ac.createOscillator(), g = ac.createGain();
      o.type = type;
      o.frequency.setValueAtTime(f, t);
      if (to) o.frequency.exponentialRampToValueAtTime(Math.max(25, to), t + dur);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(vol, t + 0.004);
      g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
      o.connect(g);
      g.connect(bus || sfx);
      o.start(t);
      o.stop(t + dur + 0.03);
    }
    function noise(kind, f, to, dur, vol, delay, bus, q) {
      var t = ac.currentTime + (delay || 0), s = ac.createBufferSource(), b = ac.createBiquadFilter(), g = ac.createGain();
      s.buffer = noiseBuf;
      s.loop = true;
      b.type = kind;
      b.Q.value = q || 0.8;
      b.frequency.setValueAtTime(f, t);
      if (to) b.frequency.exponentialRampToValueAtTime(Math.max(40, to), t + dur);
      g.gain.setValueAtTime(vol, t);
      g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
      s.connect(b);
      b.connect(g);
      g.connect(bus || sfx);
      s.start(t, Math.random() * 0.8);
      s.stop(t + dur + 0.03);
    }
    function chime(list, type, step, dur, vol) {
      for (var i = 0; i < list.length; i++) tone(type, list[i], 0, dur, vol, i * step);
    }

    var SCALE = [523.25, 587.33, 659.25, 783.99, 880, 1046.5, 1174.66, 1318.51, 1567.98, 1760, 2093]; // C major pentatonic

    var S = {
      shoot: function () {
        tone('square', 980, 170, 0.13, 0.13);
        tone('sine', 300, 70, 0.1, 0.3);
        noise('highpass', 2600, 0, 0.05, 0.12);
      },
      pop: function (combo) { // each pop of a combo is one note higher
        noise('bandpass', 1900, 700, 0.07, 0.95, 0, null, 0.9);
        tone('sine', 520, 130, 0.09, 0.4);
        tone('triangle', SCALE[Math.min(combo || 1, SCALE.length) - 1], 0, 0.2, 0.22, 0.015);
      },
      gold: function () { chime([1567.98, 2093, 2637.02, 3135.96], 'sine', 0.055, 0.34, 0.17); },
      heart: function () { chime([659.25, 880, 1318.51], 'sine', 0.09, 0.42, 0.24); },
      bomb: function () {
        noise('lowpass', 1500, 60, 0.95, 1);
        tone('sine', 135, 28, 0.8, 0.85);
        tone('sawtooth', 90, 30, 0.4, 0.25);
        noise('highpass', 3000, 900, 0.25, 0.25, 0.03);
      },
      combo: function (mult) { chime([SCALE[mult], SCALE[mult + 2], SCALE[mult + 4]], 'triangle', 0.05, 0.26, 0.2); },
      escape: function () { tone('sine', 720, 190, 0.38, 0.3); },
      lifeLost: function () { tone('sawtooth', 246, 98, 0.42, 0.24); tone('square', 233, 92, 0.42, 0.09, 0.02); },
      wave: function () {
        tone('sawtooth', 392, 0, 0.18, 0.17); tone('sawtooth', 395, 0, 0.18, 0.12);
        tone('sawtooth', 523.25, 0, 0.44, 0.19, 0.17); tone('sawtooth', 527, 0, 0.44, 0.13, 0.17);
      },
      clear: function () { chime([523.25, 659.25, 783.99, 1046.5], 'triangle', 0.08, 0.36, 0.24); },
      perfect: function () { chime([523.25, 659.25, 783.99, 1046.5, 1318.51, 1567.98], 'triangle', 0.075, 0.46, 0.24); },
      count: function (n) {
        if (n > 0) { tone('square', 440, 0, 0.14, 0.22); tone('triangle', 880, 0, 0.14, 0.2); }
        else { tone('square', 880, 0, 0.42, 0.17); tone('triangle', 1320, 0, 0.42, 0.13); }
      },
      over: function () { chime([392, 349.23, 311.13], 'triangle', 0.23, 0.34, 0.28); tone('triangle', 261.63, 246, 1, 0.3, 0.7); tone('sine', 130.8, 123, 1, 0.3, 0.7); },
      record: function () { chime([523.25, 523.25, 659.25, 783.99, 1046.5, 1318.51], 'square', 0.12, 0.3, 0.12); chime([1046.5, 1318.51, 1567.98, 2093], 'sine', 0.12, 0.6, 0.14); },
      join: function () { tone('sine', 587.33, 0, 0.1, 0.24); tone('sine', 880, 0, 0.18, 0.24, 0.09); },
      leave: function () { tone('sine', 587.33, 0, 0.1, 0.18); tone('sine', 392, 0, 0.2, 0.18, 0.09); },
      blip: function () { tone('sine', 700, 0, 0.07, 0.25); }
    };

    // ---------------------------------------------------------- music: Am F C G, light synth
    var STEP = 60 / 116 / 4;
    var ROOT = [220, 174.61, 261.63, 196];
    var CHORD = [[1, 1.1892, 1.4983], [1, 1.2599, 1.4983], [1, 1.2599, 1.4983], [1, 1.2599, 1.4983]];
    var ARP = [0, 1, 2, 1, 3, 2, 1, 2, 0, 1, 2, 3, 2, 1, 2, 1];
    var step = 0, nextAt = 0, scene = 'off', heat = 0;

    function musicStep(at) {
      var bar = Math.floor(step / 16) % 4, i = step % 16, root = ROOT[bar], ch = CHORD[bar], d = at - ac.currentTime;
      var n = ARP[i], f = n === 3 ? root * 2 : root * ch[n];
      if (scene === 'play') {
        tone('triangle', f * 2, 0, 0.17, 0.12, d, music);
        if (i % 2 === 0) tone('sawtooth', root / 4, 0, 0.16, i % 8 === 0 ? 0.2 : 0.13, d, music);
        if (i % 4 === 0) tone('sine', 120, 42, 0.14, 0.5, d, music);
        if (i % 4 === 2) noise('highpass', 7000, 0, 0.04, 0.1, d, music);
        if (heat > 3 && i % 8 === 4) noise('bandpass', 1800, 0, 0.12, 0.26, d, music);
      } else {
        if (i % 2 === 0) tone('sine', f * 2, 0, 0.5, 0.15, d, music);
        if (i === 0) { tone('triangle', root / 2, 0, STEP * 15, 0.14, d, music); tone('sine', root, 0, STEP * 15, 0.09, d, music); }
      }
      step++;
    }
    /** Call a few times a second; schedules the notes that are due soon. */
    S.pump = function () {
      if (scene === 'off') return;
      if (nextAt < ac.currentTime) nextAt = ac.currentTime + 0.05;
      while (nextAt < ac.currentTime + 0.3) { musicStep(nextAt); nextAt += STEP * (scene === 'play' ? 1 : 1.25); }
    };
    S.scene = function (name, level) {
      heat = level || 0;
      if (name === scene) return;
      scene = name;
      step = 0;
      music.gain.cancelScheduledValues(ac.currentTime);
      music.gain.setTargetAtTime(name === 'off' ? 0 : name === 'play' ? 0.42 : 0.5, ac.currentTime, 0.25);
    };
    S.volume = function (v) { master.gain.setTargetAtTime(v, ac.currentTime, 0.02); };
    return S;
  }

  // ------------------------------------------------------------ the live player used by the pages
  var ac = null, set = null, muted = false, musicOn = true, want = ['off', 0];

  function ready() {
    if (!set) {
      var A = w.AudioContext || w.webkitAudioContext;
      if (!A) return null;
      try { ac = new A(); set = create(ac); } catch (e) { return null; }
      set.volume(muted ? 0 : 1);
      setInterval(function () { if (!muted && ac.state === 'running') set.pump(); }, 90);
    }
    if (ac.state === 'suspended' && ac.resume) ac.resume();
    return set;
  }
  function apply() { if (set) set.scene(musicOn && !muted ? want[0] : 'off', want[1]); }

  w.BBAudio = {
    create: create,
    /** Browsers keep sound off until the first key press or tap; call this from one. */
    unlock: function () { if (ready()) apply(); },
    play: function (name, arg) {
      if (muted) return;
      var s = ready();
      if (s && ac.state === 'running' && s[name]) s[name](arg); // while locked, sounds would pile up and burst later
    },
    setMuted: function (m) { muted = m; if (set) set.volume(m ? 0 : 1); apply(); },
    setMusic: function (m) { musicOn = m; apply(); },
    /** 'lobby' | 'play' | 'off'; level makes the beat busier in later waves. */
    scene: function (name, level) { want = [name, level || 0]; if (name !== 'off') ready(); apply(); }
  };
})(window);
