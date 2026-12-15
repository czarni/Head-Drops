'use strict';
/* Head Drop — tilt your phone to roll smiley heads down a scrolling maze.
   Drop through the gaps before the spiked ceiling catches you.            */
(function () {
  // ---------------------------------------------------------------- setup
  var W = 360;                  // logical width; height adapts to the screen
  var H = 640;
  var CEIL = 40;                // y of the bottom of the spiked ceiling bar
  var safeTop = 0;
  var scale = 1, pxScale = 1;
  var canvas = document.getElementById('game');
  var ctx = canvas.getContext('2d');

  var G = 900;                  // gravity px/s^2
  var MAX_FALL = 720;
  var ACCEL = 950;              // sideways acceleration at full tilt
  var MAX_VX = 215;
  var PLAT_T = 12;              // platform thickness
  var MAX_HEADS = 6;

  var SIZES = [14, 18, 24];     // head radii
  var COLORS = ['#ffd23f', '#ff7b54', '#5bd1d7', '#b6e35b', '#ff8fd1', '#a98bff', '#f4f4f4'];

  // Cat mode: the same seven "head" slots, drawn as different cats.
  var CATS = [
    { fur: '#f0a04b', mark: '#c8741f', eyes: '#7fd06a', kind: 'stripes', line: '#2a1f3d', whisk: 'rgba(40,30,60,0.55)' },   // orange tabby
    { fur: '#9aa3b2', mark: '#737d8f', eyes: '#ffc94a', kind: 'stripes', line: '#2a1f3d', whisk: 'rgba(40,30,60,0.55)' },   // grey tabby
    { fur: '#35303f', mark: '#35303f', eyes: '#ffd23f', kind: 'none',    line: '#e6dcf5', whisk: 'rgba(255,255,255,0.7)' },  // black
    { fur: '#f7efe4', mark: '#e08b3a', mark2: '#3a3340', eyes: '#8fd36a', kind: 'calico', line: '#2a1f3d', whisk: 'rgba(40,30,60,0.5)' },
    { fur: '#f7f5fa', mark: '#f7f5fa', eyes: '#5aa8ff', kind: 'none',    line: '#2a1f3d', whisk: 'rgba(40,30,60,0.45)' },   // white
    { fur: '#f1e2c8', mark: '#7a5a45', eyes: '#5aa8ff', kind: 'points',  line: '#2a1f3d', whisk: 'rgba(40,30,60,0.5)' },    // siamese
    { fur: '#2d2a36', mark: '#f7f5fa', eyes: '#7fd06a', kind: 'tux',     line: '#2a1f3d', whisk: 'rgba(255,255,255,0.7)' }  // tuxedo
  ];
  var catMode = load('hdrop.cat', '0') === '1';
  function headColor(h) { return catMode ? CATS[h.style].fur : h.color; }

  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function rand(a, b) { return a + Math.random() * (b - a); }
  function pick(arr) { return arr[(Math.random() * arr.length) | 0]; }

  function store(key, val) { try { localStorage.setItem(key, val); } catch (e) {} }
  function load(key, def) { try { var v = localStorage.getItem(key); return v === null ? def : v; } catch (e) { return def; } }

  // ---------------------------------------------------------------- leaderboard (Supabase REST)
  var CFG = window.HDROP_CONFIG || {};
  var LB_ON = !!(CFG.supabaseUrl && CFG.supabaseKey);
  var playerName = load('hdrop.name', '');
  var room = load('hdrop.room', 'GLOBAL');
  var LB = { tab: 'all', rows: [], loading: false, error: '', status: '', rank: 0, req: 0, err: '', scroll: 0, vel: 0, maxScroll: 0 };

  function cleanName(s) { return String(s || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 16); }
  function cleanRoom(s) { return String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12); }

  function lbFetch(path, opts) {
    opts = opts || {};
    var headers = { 'apikey': CFG.supabaseKey, 'Content-Type': 'application/json' };
    // Legacy anon keys are JWTs and also go in Authorization; new publishable keys must not.
    if (CFG.supabaseKey.indexOf('eyJ') === 0) headers['Authorization'] = 'Bearer ' + CFG.supabaseKey;
    for (var k in (opts.headers || {})) headers[k] = opts.headers[k];
    opts.headers = headers;
    var ctl = ('AbortController' in window) ? new AbortController() : null;
    if (ctl) opts.signal = ctl.signal;
    var timer = setTimeout(function () { if (ctl) ctl.abort(); }, 8000);
    return fetch(CFG.supabaseUrl.replace(/\/+$/, '') + '/rest/v1/' + path, opts).then(function (r) {
      clearTimeout(timer);
      if (!r.ok) {
        return r.text().then(function (t) {
          var msg = '';
          try { msg = JSON.parse(t).message || ''; } catch (x) { msg = String(t || '').slice(0, 80); }
          var e = new Error('HTTP ' + r.status); e.status = r.status; e.detail = msg;
          throw e;
        });
      }
      return r;
    }, function (e) { clearTimeout(timer); throw e; });
  }

  function loadBoard(cb) {
    if (!LB_ON) return;
    var my = ++LB.req;
    LB.loading = true; LB.error = '';
    var view = LB.tab === 'week' ? 'best_scores_week' : 'best_scores';
    lbFetch(view + '?select=name,score&room=eq.' + encodeURIComponent(room) + '&order=score.desc,name.asc&limit=50')
      .then(function (r) { return r.json(); })
      .then(function (rows) {
        if (my !== LB.req) return;
        LB.rows = rows; LB.loading = false;
        if (cb) cb(rows);
      })
      .catch(function () { if (my !== LB.req) return; LB.loading = false; LB.error = 'Could not load scores'; });
  }

  function pendingGet() { try { return JSON.parse(load('hdrop.pending', '[]')) || []; } catch (e) { return []; } }
  function pendingSet(a) { store('hdrop.pending', JSON.stringify(a.slice(-5))); }

  var flushing = null;
  // Resolves to 'ok', 'rejected' (server refused a score), or 'offline' (will retry later).
  function flushPending() {
    if (!LB_ON) return Promise.resolve('offline');
    if (flushing) return flushing;
    var rejected = false;
    function next() {
      var q = pendingGet();
      if (!q.length) return Promise.resolve(rejected ? 'rejected' : 'ok');
      return lbFetch('scores', { method: 'POST', headers: { 'Prefer': 'return=minimal' }, body: JSON.stringify(q[0]) })
        .then(function () { var r = pendingGet(); r.shift(); pendingSet(r); return next(); },
          function (err) {
            // A rejected score (bad data, rate limit) is dropped; network/server trouble is retried later.
            LB.err = err ? ((err.status ? 'HTTP ' + err.status + ' ' : '') + String(err.detail || err.message || 'network error').replace('new row violates check constraint', 'violates').replace('new row violates row-level security policy', 'blocked by security policy')) : 'unknown error';
            try { console.warn('Leaderboard save failed:', LB.err); } catch (x) {}
            if (err && err.status >= 400 && err.status < 500 && err.status !== 429) {
              rejected = true;
              var r = pendingGet(); r.shift(); pendingSet(r); return next();
            }
            return 'offline';
          });
    }
    flushing = next().then(function (res) { flushing = null; return res; }, function () { flushing = null; return 'offline'; });
    return flushing;
  }

  function submitScore(sc, dur) {
    if (!LB_ON || !playerName || sc <= 0) return Promise.resolve('offline');
    var q = pendingGet();
    q.push({ room: room, name: playerName, score: sc, duration: Math.max(1, Math.round(dur * 10) / 10) });
    pendingSet(q);
    return flushPending();
  }

  function rankOf(rows) {
    var me = playerName.toLowerCase();
    for (var i = 0; i < rows.length; i++) if (String(rows[i].name).toLowerCase() === me) return i + 1;
    return 0;
  }

  function doSubmit(sc) {
    LB.status = 'saving'; LB.rank = 0; LB.err = '';
    submitScore(sc, S.runTime).then(function (res) {
      LB.status = res === 'ok' ? 'saved' : (res === 'rejected' ? 'rejected' : 'queued');
      LB.tab = 'all';
      loadBoard(function (rows) { LB.rank = rankOf(rows); });
    });
  }

  function onGameOver(sc) {
    LB.status = ''; LB.rank = 0;
    if (!LB_ON || sc <= 0) return;
    if (!playerName) { LB.status = 'noname'; return; }
    doSubmit(sc);
  }

  function askName() {
    var v = window.prompt('Your name for the leaderboard (up to 16 characters):', playerName);
    if (v === null) return false;
    v = cleanName(v);
    if (!v) return false;
    playerName = v; store('hdrop.name', v);
    return true;
  }
  function askRoom() {
    var v = window.prompt('Room code (3-12 letters or numbers). Everyone who enters the same code shares a leaderboard. Use GLOBAL for the public board:', room);
    if (v === null) return false;
    v = cleanRoom(v);
    if (v.length < 3) return false;
    room = v; store('hdrop.room', v);
    return true;
  }

  // ---------------------------------------------------------------- sizing
  function measureSafeTop() {
    var probe = document.createElement('div');
    probe.style.cssText = 'position:fixed;top:0;left:0;visibility:hidden;padding-top:env(safe-area-inset-top)';
    document.body.appendChild(probe);
    var px = parseFloat(getComputedStyle(probe).paddingTop) || 0;
    document.body.removeChild(probe);
    return px;
  }

  function resize() {
    var vw = window.innerWidth, vh = window.innerHeight;
    var dpr = Math.min(window.devicePixelRatio || 1, 3);
    H = clamp(vh / vw * W, 560, 820);
    scale = Math.min(vw / W, vh / H);
    canvas.style.width = (W * scale) + 'px';
    canvas.style.height = (H * scale) + 'px';
    canvas.width = Math.round(W * scale * dpr);
    canvas.height = Math.round(H * scale * dpr);
    pxScale = canvas.width / W;
    safeTop = clamp(measureSafeTop() / scale, 0, 60);
    CEIL = 36 + safeTop;
  }
  window.addEventListener('resize', resize);
  window.addEventListener('orientationchange', function () { setTimeout(resize, 150); });

  // ---------------------------------------------------------------- audio
  var actx = null;
  var soundOn = load('hdrop.sound', '1') !== '0';
  function initAudio() {
    if (!actx) {
      try { actx = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { actx = null; }
    }
    if (actx && actx.state === 'suspended') { try { actx.resume(); } catch (e) {} }
  }
  function beep(freq, dur, type, vol, slideTo) {
    if (!soundOn || !actx) return;
    try {
      var t = actx.currentTime;
      var o = actx.createOscillator();
      var g = actx.createGain();
      o.type = type || 'sine';
      o.frequency.setValueAtTime(freq, t);
      if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
      g.gain.setValueAtTime(vol || 0.08, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g); g.connect(actx.destination);
      o.start(t); o.stop(t + dur + 0.02);
    } catch (e) {}
  }
  var sfx = {
    start: function () { beep(330, 0.09, 'triangle', 0.08, 660); },
    pop: function () { beep(420, 0.22, 'square', 0.07, 70); },
    item: function () { beep(520, 0.12, 'triangle', 0.09, 1040); },
    plus: function () { beep(600, 0.08, 'triangle', 0.09, 900); setTimeout(function () { beep(900, 0.12, 'triangle', 0.09, 1300); }, 80); },
    bomb: function () { beep(160, 0.45, 'sawtooth', 0.1, 40); },
    bad: function () { beep(300, 0.3, 'sawtooth', 0.07, 120); },
    over: function () { beep(380, 0.5, 'triangle', 0.09, 110); },
    meow: function () { beep(520, 0.16, 'sawtooth', 0.05, 900); setTimeout(function () { beep(900, 0.24, 'sawtooth', 0.05, 420); }, 110); }
  };

  // ---------------------------------------------------------------- input
  var keys = { left: false, right: false };
  var pointerDown = false, pointerX = W / 2;
  var tiltRaw = 0, tiltZero = 0, hasTilt = false, tiltDenied = false;

  window.addEventListener('keydown', function (e) {
    if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') keys.left = true;
    if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') keys.right = true;
    if (S.mode === 'board' && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) { LB.scroll += e.key === 'ArrowDown' ? 56 : -56; LB.vel = 0; e.preventDefault(); return; }
    if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) handleTap(W / 2, H / 2, true);
  });
  window.addEventListener('keyup', function (e) {
    if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') keys.left = false;
    if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') keys.right = false;
  });

  function toLogical(e) {
    var r = canvas.getBoundingClientRect();
    return { x: (e.clientX - r.left) / r.width * W, y: (e.clientY - r.top) / r.height * H };
  }
  // Tapping a power-up activates it (using the nearest head for "extra head").
  function tapItem(x, y) {
    if (S.mode !== 'playing' || !S.heads.length) return;
    var bestI = -1, bestD = 40 * 40;
    for (var i = 0; i < S.items.length; i++) {
      var dx = S.items[i].x - x, dy = S.items[i].y - y, d = dx * dx + dy * dy;
      if (d < bestD) { bestD = d; bestI = i; }
    }
    if (bestI < 0) return;
    var it = S.items.splice(bestI, 1)[0];
    var h = S.heads[0], hd = 1e9;
    for (var k = 0; k < S.heads.length; k++) {
      var ex = S.heads[k].x - it.x, ey = S.heads[k].y - it.y, ed = ex * ex + ey * ey;
      if (ed < hd) { hd = ed; h = S.heads[k]; }
    }
    collect(h, it);
  }
  // Leaderboard list: drag (touch or mouse) or mouse wheel to scroll, with a little momentum.
  var drag = null, boardDragged = false;
  canvas.addEventListener('pointerdown', function (e) {
    var p = toLogical(e); pointerDown = true; pointerX = p.x;
    if (S.mode === 'board') { drag = { y0: p.y, last: p.y, t: performance.now(), moved: false }; boardDragged = false; LB.vel = 0; }
    tapItem(p.x, p.y);
  });
  canvas.addEventListener('pointermove', function (e) {
    var p = toLogical(e);
    if (pointerDown) pointerX = p.x;
    if (drag && S.mode === 'board') {
      if (!drag.moved && Math.abs(p.y - drag.y0) > 6) { drag.moved = true; boardDragged = true; }
      if (drag.moved) {
        var now = performance.now(), dtm = Math.max(1, now - drag.t) / 1000, dy = p.y - drag.last;
        LB.scroll -= dy;
        LB.vel = LB.vel * 0.6 + (-dy / dtm) * 0.4;
        drag.last = p.y; drag.t = now;
      }
    }
  });
  canvas.addEventListener('wheel', function (e) {
    if (S.mode !== 'board') return;
    e.preventDefault();
    LB.scroll += e.deltaY * (e.deltaMode === 1 ? 24 : 1) / scale;
    LB.vel = 0;
  }, { passive: false });
  function pointerUp() {
    pointerDown = false;
    if (drag && drag.moved && performance.now() - drag.t > 120) LB.vel = 0;   // finger paused before lifting: no fling
    drag = null;
  }
  canvas.addEventListener('pointerup', pointerUp);
  canvas.addEventListener('pointercancel', pointerUp);
  canvas.addEventListener('pointerleave', pointerUp);
  canvas.addEventListener('click', function (e) {
    if (boardDragged) { boardDragged = false; return; }   // that was a scroll, not a tap
    var p = toLogical(e);
    handleTap(p.x, p.y, false);
  });

  function onOrient(e) {
    if (e.gamma === null || e.gamma === undefined) return;
    hasTilt = true;
    tiltRaw = e.gamma;
  }
  var orientBound = false;
  function bindOrientation() {
    if (orientBound) return;
    orientBound = true;
    window.addEventListener('deviceorientation', onOrient);
  }
  // Must be called synchronously from a tap handler so iOS shows its permission prompt.
  function requestTilt() {
    var DOE = window.DeviceOrientationEvent;
    if (DOE && typeof DOE.requestPermission === 'function') {
      return DOE.requestPermission().then(function (res) {
        if (res === 'granted') { bindOrientation(); tiltDenied = false; }
        else { tiltDenied = true; }
      }).catch(function () { tiltDenied = true; });
    }
    bindOrientation();
    return Promise.resolve();
  }

  function getTilt() {
    var k = (keys.right ? 1 : 0) - (keys.left ? 1 : 0);
    if (k) return k;
    if (hasTilt) {
      var d = tiltRaw - tiltZero;
      if (Math.abs(d) < 2) return 0;
      return clamp((d - Math.sign(d) * 2) / 22, -1, 1);
    }
    if (pointerDown) return pointerX < W / 2 ? -1 : 1;
    return 0;
  }

  // ---------------------------------------------------------------- state
  var tapTipSeen = load('hdrop.taptip', '0') === '1';
  var best = parseInt(load('hdrop.bestpts', '0'), 10) || 0;   // best score in points
  var S = {
    mode: 'menu',        // menu | playing | paused | gameover | board
    heads: [], plats: [], items: [], parts: [], debris: [], bgdots: [],
    depth: 0, bonus: 0, points: 0, floaters: [], boost: 1, time: 0, runTime: 0,
    slowT: 0, rushT: 0, nextY: 0, prevCenter: W / 2, platCount: 0,
    shake: 0, flash: 0, overT: 0, newBest: false, toast: '', toastT: 0
  };

  function dist() { return Math.floor(S.depth / 12); }                 // distance in meters
  function score() { return S.points + S.bonus; }                      // points from drops, plus pickups
  var LEVEL_M = 200;                                                   // meters per level
  function level() { return Math.floor(dist() / LEVEL_M); }
  function dropPoints() { return 3 + level(); }                        // per head per platform: 3 at first, +1 every level
  function difficulty() { return Math.min(1, S.depth / 9000); }
  // Keeps getting faster the longer you last (no hard ceiling until 300 px/s).
  function baseSpeed() { return Math.min(300, 48 + 112 * (1 - Math.exp(-S.depth / 5000)) + S.depth * 0.0035); }

  function makeHead(x, y, r) {
    var i = (Math.random() * 7) | 0;
    return {
      x: x, y: y, vx: 0, vy: 0,
      r: r || pick(SIZES), style: i, color: COLORS[i],
      standing: null, squash: 0, blink: rand(1, 4)
    };
  }

  function makePlatform(y) {
    var d = difficulty();
    var gapW = lerp(150, 94, d) + rand(-8, 8);
    var gaps = [];
    var twoGaps = S.platCount > 4 && Math.random() < 0.15 + 0.35 * d;
    var m = 10;
    var gw = twoGaps ? Math.max(86, gapW * 0.74) : gapW;
    var lo = Math.max(m + gw / 2, S.prevCenter - 190), hi = Math.min(W - m - gw / 2, S.prevCenter + 190);
    var ca = rand(lo, hi);
    if (twoGaps) {
      var w = gw;
      var cb = ca < W / 2 ? rand(W / 2 + 40, W - m - w / 2) : rand(m + w / 2, W / 2 - 40);
      if (Math.abs(ca - cb) > w + 36) {
        gaps = [[ca - w / 2, ca + w / 2], [cb - w / 2, cb + w / 2]];
        gaps.sort(function (a, b) { return a[0] - b[0]; });
      }
    }
    if (!gaps.length) gaps = [[ca - gapW / 2, ca + gapW / 2]];
    S.prevCenter = ca;
    S.platCount++;
    var p = { y: y, prevY: y, gaps: gaps, hue: (200 + S.depth / 35) % 360 };
    S.plats.push(p);

    // maybe drop a power-up on a solid stretch
    if (S.platCount > 3 && Math.random() < 0.3) {
      for (var tries = 0; tries < 12; tries++) {
        var ix = rand(28, W - 28), ok = true;
        for (var g = 0; g < gaps.length; g++) if (ix > gaps[g][0] - 18 && ix < gaps[g][1] + 18) ok = false;
        if (ok) {
          var roll = Math.random(), type;
          if (roll < 0.34) type = 'plus';
          else if (roll < 0.58) type = 'slow';
          else if (roll < 0.80) type = 'bomb';
          else type = 'rush';
          S.items.push({ x: ix, y: y - 18, type: type, t: rand(0, 6) });
          break;
        }
      }
    }
  }

  function spacing() { return lerp(132, 116, difficulty()); }

  function newGame() {
    S.heads = []; S.plats = []; S.items = []; S.parts = []; S.debris = [];
    S.depth = 0; S.lastLevel = 0; S.bonus = 0; S.points = 0; S.floaters = []; S.boost = 1; S.time = 0; S.runTime = 0; S.slowT = 0; S.rushT = 0;
    S.shake = 0; S.flash = 0; S.overT = 0; S.newBest = false; S.toast = ''; S.toastT = 0;
    S.prevCenter = W / 2; S.platCount = 0;
    S.heads.push(makeHead(W / 2 - 34, 110, 18));
    S.heads.push(makeHead(W / 2 + 34, 90, 14));
    S.nextY = 240;
    while (S.nextY <= H + 20) { makePlatform(S.nextY); S.nextY += spacing(); }
    if (!S.bgdots.length) {
      for (var i = 0; i < 36; i++) S.bgdots.push({ x: rand(0, W), y: rand(0, 900), s: rand(1, 3), z: rand(0.2, 0.7) });
    }
  }

  function toast(msg, secs) { S.toast = msg; S.toastT = secs || 1.4; }

  // ---------------------------------------------------------------- effects
  function burst(x, y, color, n, speed) {
    for (var i = 0; i < n; i++) {
      var a = rand(0, Math.PI * 2), s = rand(speed * 0.3, speed);
      S.parts.push({ x: x, y: y, vx: Math.cos(a) * s, vy: Math.sin(a) * s - 40, life: rand(0.4, 0.9), max: 0.9, c: color, s: rand(2, 5) });
    }
  }

  function popHead(h) {
    burst(h.x, h.y, headColor(h), 22, 260);
    burst(h.x, h.y, '#ffffff', 8, 180);
    S.shake = 0.35;
    if (catMode) sfx.meow(); else sfx.pop();
  }

  function blast() {
    sfx.bomb();
    S.flash = 1; S.shake = 0.5;
    var kept = [];
    for (var i = 0; i < S.plats.length; i++) {
      var p = S.plats[i];
      if (p.y > CEIL - 4 && p.y < H + 30) {
        // split into solid segments and let them tumble away
        var edges = [0];
        for (var g = 0; g < p.gaps.length; g++) { edges.push(p.gaps[g][0]); edges.push(p.gaps[g][1]); }
        edges.push(W);
        for (var e = 0; e < edges.length; e += 2) {
          var x0 = edges[e], x1 = edges[e + 1];
          if (x1 - x0 < 4) continue;
          S.debris.push({ x: x0, w: x1 - x0, y: p.y, vy: rand(-220, -60), vx: rand(-90, 90), rot: 0, rv: rand(-3, 3), hue: p.hue });
          burst((x0 + x1) / 2, p.y, 'hsl(' + p.hue + ',70%,60%)', 6, 200);
        }
      } else {
        kept.push(p);
      }
    }
    S.plats = kept;
    for (var k = 0; k < S.heads.length; k++) S.heads[k].standing = null;
    // the blast also takes a few heads with it (about a third), but never the last one
    var lose = Math.min(S.heads.length - 1, Math.ceil(S.heads.length / 3));
    for (var q = 0; q < lose; q++) {
      var vi = (Math.random() * S.heads.length) | 0;
      popHead(S.heads[vi]);
      S.heads.splice(vi, 1);
    }
    return lose;
  }

  function collect(h, it) {
    burst(it.x, it.y, '#ffffff', 10, 160);
    if (it.type === 'plus') {
      if (S.heads.length < MAX_HEADS) {
        // Appear where the power-up was, resting just above the platform it sat on,
        // and never inside the spike zone.
        var nr = pick(SIZES);
        var nh = makeHead(clamp(it.x, nr + 4, W - nr - 4), 0, nr);
        nh.y = Math.max(it.y + 18 - nr, CEIL + nr + 14);
        S.heads.push(nh);
        burst(nh.x, nh.y, headColor(nh), 14, 180);
        toast('Extra head!');
      } else { S.bonus += 25; toast('+25'); }
      sfx.plus();
    } else if (it.type === 'slow') {
      S.slowT = 6; toast('Slow motion'); sfx.item();
    } else if (it.type === 'bomb') {
      var lost = blast(); S.bonus += 10;
      toast(lost ? 'BOOM! Lost ' + lost + (lost === 1 ? ' head' : ' heads') : 'BOOM!', 1.8);
    } else if (it.type === 'rush') {
      S.rushT = 5; toast('Speed up!'); sfx.bad();
    }
  }

  // ---------------------------------------------------------------- simulation
  function inGap(p, x, r) {
    var rr = r * 0.85;
    for (var i = 0; i < p.gaps.length; i++) {
      if (x - rr >= p.gaps[i][0] && x + rr <= p.gaps[i][1]) return true;
    }
    return false;
  }
  function cornerPush(p, x) {   // head balanced over a gap edge: nudge it toward the gap centre
    for (var i = 0; i < p.gaps.length; i++) {
      if (x > p.gaps[i][0] && x < p.gaps[i][1]) return Math.sign((p.gaps[i][0] + p.gaps[i][1]) / 2 - x) || 1;
    }
    return 0;
  }

  function step(dt) {
    if (S.mode !== 'playing' && S.mode !== 'gameover') {
      return;
    }
    S.time += dt;
    if (S.mode === 'playing') S.runTime += dt;
    var mult = S.slowT > 0 ? 0.5 : (S.rushT > 0 ? 1.8 : 1);
    if (S.mode === 'gameover') mult = 0.3;
    var baseScroll = baseSpeed() * mult * dt;
    // Catch-up: when every head is airborne in the lower half of the screen (just dropped off the
    // last platform, or after a bomb), scroll faster so the next platform arrives without a long wait.
    var waiting = S.mode === 'playing' && S.heads.length > 0;
    if (waiting) {
      var topY = 1e9;
      for (var wi = 0; wi < S.heads.length; wi++) {
        if (S.heads[wi].standing) { waiting = false; break; }
        if (S.heads[wi].y < topY) topY = S.heads[wi].y;
      }
      if (waiting && topY < H * 0.5) waiting = false;
    }
    // How fast? Fast enough that the next platform a head can land on arrives in about a third of a second,
    // however far away it is (never slower than 520 px/s, never more than 800).
    var boostTarget = 1;
    if (waiting) {
      var basePxs = Math.max(1, baseSpeed() * mult), dMin = 1e9;
      for (var bi = 0; bi < S.heads.length; bi++) {
        var bh = S.heads[bi], bBottom = Math.min(bh.y + bh.r, H), cand = S.nextY;
        for (var bp = 0; bp < S.plats.length; bp++) {
          var pp = S.plats[bp];
          if (pp.y >= bBottom - 1 && pp.y < cand && !inGap(pp, bh.x, bh.r)) cand = pp.y;
        }
        if (cand - bBottom < dMin) dMin = cand - bBottom;
      }
      // a steady fast speed (not one that shrinks with distance, which would creep in and never arrive)
      if (dMin > 6) boostTarget = clamp(clamp(dMin / 0.25, 520, 800) / basePxs, 1, 20);
    }
    S.boost += (boostTarget - S.boost) * Math.min(1, dt * 14);
    var scroll = baseScroll * S.boost;
    if (S.mode === 'playing') S.depth += baseScroll;     // distance and difficulty ignore the catch-up
    if (S.mode === 'playing' && level() > S.lastLevel) {
      S.lastLevel = level();
      if (!S.toastT || S.toastT < 0.4) toast('Level ' + (S.lastLevel + 1) + ' – ' + dropPoints() + ' pts per head', 1.4);
    }
    var tilt = S.mode === 'playing' ? getTilt() : 0;
    var i, j;

    // world scroll
    for (i = 0; i < S.plats.length; i++) { S.plats[i].prevY = S.plats[i].y; S.plats[i].y -= scroll; }
    for (i = 0; i < S.items.length; i++) { S.items[i].y -= scroll; S.items[i].t += dt; }
    S.nextY -= scroll;
    while (S.nextY <= H + 20) { makePlatform(S.nextY); S.nextY += spacing(); }
    for (i = 0; i < S.bgdots.length; i++) {
      var b = S.bgdots[i]; b.y -= scroll * b.z;
      if (b.y < -10) { b.y = H + 10; b.x = rand(0, W); }
    }

    // heads
    var heads = S.heads;
    for (i = heads.length - 1; i >= 0; i--) {
      var h = heads[i];
      var onGround = !!h.standing;
      h.vx += tilt * ACCEL * dt;
      h.vx -= h.vx * (onGround ? 2.6 : 1.1) * dt;
      h.vx = clamp(h.vx, -MAX_VX, MAX_VX);
      h.x += h.vx * dt;
      if (h.x < h.r) { h.x = h.r; h.vx = Math.abs(h.vx) * 0.3; }
      if (h.x > W - h.r) { h.x = W - h.r; h.vx = -Math.abs(h.vx) * 0.3; }

      var prevBottom = h.y + h.r;
      var prevCy = h.y;
      h.vy = Math.min(h.vy + G * dt, MAX_FALL);
      h.y += h.vy * dt;
      var bottom = h.y + h.r;
      var landed = null;
      for (j = 0; j < S.plats.length; j++) {
        var p = S.plats[j];
        if (prevBottom <= p.prevY + 0.75 && bottom >= p.y && !inGap(p, h.x, h.r)) {
          if (!landed || p.y < landed.y) landed = p;
        }
      }
      if (!landed && h.y + h.r > H) {     // invisible floor: wait for the next platform to rise
        h.y = H - h.r; h.vy = 0;
      }
      if (landed) {
        if (h.vy > 260) { h.squash = 0.25; }
        h.y = landed.y - h.r;
        h.vy = 0;
        h.standing = landed;
        var push = cornerPush(landed, h.x);
        if (push) h.vx += push * 520 * dt;
      } else {
        h.standing = null;
      }
      // points every time a head drops through a platform (worth more each level)
      if (!h.standing) {
        for (j = 0; j < S.plats.length; j++) {
          var dp = S.plats[j];
          if (prevCy <= dp.prevY + PLAT_T / 2 && h.y > dp.y + PLAT_T / 2) {
            var gain = dropPoints();
            S.points += gain;
            S.floaters.push({ x: h.x, y: h.y - h.r, t: 0, txt: '+' + gain });
          }
        }
      }
      if (h.squash > 0) h.squash = Math.max(0, h.squash - dt * 2);
      h.blink -= dt; if (h.blink < -0.12) h.blink = rand(1.5, 4.5);

      // ceiling spikes
      if (h.y - h.r < CEIL - 4) {
        popHead(h);
        heads.splice(i, 1);
        continue;
      }
    }
    // soft head-vs-head separation (horizontal)
    for (i = 0; i < heads.length; i++) {
      for (j = i + 1; j < heads.length; j++) {
        var a = heads[i], c = heads[j];
        var ddx = c.x - a.x, ddy = c.y - a.y, min = (a.r + c.r) * 0.9;
        if (ddx * ddx + ddy * ddy < min * min) {
          var dir = ddx === 0 ? (Math.random() < 0.5 ? -1 : 1) : Math.sign(ddx);
          var overlap = min - Math.abs(ddx);
          if (overlap > 0) {
            a.x = clamp(a.x - dir * overlap * 0.25, a.r, W - a.r);
            c.x = clamp(c.x + dir * overlap * 0.25, c.r, W - c.r);
          }
        }
      }
    }

    // cleanup
    for (i = S.plats.length - 1; i >= 0; i--) if (S.plats[i].y < CEIL - 40) S.plats.splice(i, 1);
    for (i = S.items.length - 1; i >= 0; i--) if (S.items[i].y < CEIL - 30) S.items.splice(i, 1);
    for (i = S.debris.length - 1; i >= 0; i--) {
      var d = S.debris[i];
      d.vy += 900 * dt; d.y += d.vy * dt; d.x += d.vx * dt; d.rot += d.rv * dt;
      if (d.y > H + 120) S.debris.splice(i, 1);
    }
    for (i = S.floaters.length - 1; i >= 0; i--) {
      S.floaters[i].t += dt; S.floaters[i].y -= 38 * dt;
      if (S.floaters[i].t > 0.9) S.floaters.splice(i, 1);
    }
    for (i = S.parts.length - 1; i >= 0; i--) {
      var q = S.parts[i];
      q.vy += 500 * dt; q.x += q.vx * dt; q.y += q.vy * dt; q.life -= dt;
      if (q.life <= 0) S.parts.splice(i, 1);
    }

    // one-time hint, since power-ups only respond to taps
    if (!tapTipSeen && S.mode === 'playing') {
      for (i = 0; i < S.items.length; i++) {
        if (S.items[i].y < H - 50 && S.items[i].y > CEIL + 40) {
          tapTipSeen = true; store('hdrop.taptip', '1'); toast('Tap power-ups to use them!', 2.6);
          break;
        }
      }
    }

    // timers
    if (S.slowT > 0) S.slowT = Math.max(0, S.slowT - dt);
    if (S.rushT > 0) S.rushT = Math.max(0, S.rushT - dt);
    if (S.shake > 0) S.shake = Math.max(0, S.shake - dt);
    if (S.flash > 0) S.flash = Math.max(0, S.flash - dt * 2.5);
    if (S.toastT > 0) S.toastT -= dt;

    if (S.mode === 'playing' && S.heads.length === 0) {
      S.mode = 'gameover'; S.overT = 0;
      var sc = score();
      if (sc > best) { best = sc; S.newBest = true; store('hdrop.bestpts', String(best)); }
      sfx.over();
      onGameOver(sc);
    }
    if (S.mode === 'gameover') S.overT += dt;
  }

  // ---------------------------------------------------------------- flow
  function startGame() {
    if (hasTilt) tiltZero = tiltRaw;    // calibrate to however she's holding the phone
    newGame();
    S.mode = 'playing';
    sfx.start();
  }

  // Tap targets, refreshed each frame by the draw functions: {x, y, w, h}
  var UI = {};
  function hit(r, x, y) { return !!r && x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h; }
  function setRect(name, cx, cy, w, h) { UI[name] = { x: cx - w / 2, y: cy - h / 2, w: w, h: h }; }
  var boardReturn = 'menu';

  function openBoard(from) {
    boardReturn = from;
    S.mode = 'board';
    LB.tab = 'all'; LB.rows = [];
    loadBoard();
  }

  var starting = false;
  function beginRun() {
    starting = true;
    initAudio();
    requestTilt().then(function () { starting = false; startGame(); });
  }

  function handleTap(x, y, fromKey) {
    if (starting) return;
    if (S.mode === 'menu') {
      if (!fromKey) {
        if (hit(UI.sound, x, y)) {
          soundOn = !soundOn; store('hdrop.sound', soundOn ? '1' : '0');
          initAudio(); if (soundOn) sfx.item();
          return;
        }
        if (hit(UI.cat, x, y)) {
          catMode = !catMode; store('hdrop.cat', catMode ? '1' : '0');
          initAudio(); if (catMode) sfx.meow(); else sfx.item();
          return;
        }
        if (LB_ON) {
          if (hit(UI.name, x, y)) { askName(); return; }
          if (hit(UI.room, x, y)) { if (askRoom()) { LB.rows = []; } return; }
          if (hit(UI.board, x, y)) { openBoard('menu'); return; }
        }
      }
      beginRun();
    } else if (S.mode === 'gameover') {
      if (S.overT < 0.7) return;
      if (!fromKey && LB_ON) {
        if (LB.status === 'noname' && hit(UI.save, x, y)) {
          if (askName()) doSubmit(score());
          return;
        }
        if (hit(UI.board, x, y)) { openBoard('gameover'); return; }
      }
      beginRun();
    } else if (S.mode === 'board') {
      if (fromKey || hit(UI.back, x, y)) { S.mode = boardReturn; return; }
      if (hit(UI.tabAll, x, y) && LB.tab !== 'all') { LB.tab = 'all'; LB.rows = []; loadBoard(); }
      else if (hit(UI.tabWeek, x, y) && LB.tab !== 'week') { LB.tab = 'week'; LB.rows = []; loadBoard(); }
      else if (hit(UI.room, x, y)) { if (askRoom()) { LB.rows = []; loadBoard(); } }
    } else if (S.mode === 'paused') {
      if (hasTilt) tiltZero = tiltRaw;
      S.mode = 'playing';
    }
  }

  document.addEventListener('visibilitychange', function () {
    if (document.hidden && S.mode === 'playing') S.mode = 'paused';
  });
  window.addEventListener('blur', function () { if (S.mode === 'playing') S.mode = 'paused'; });

  // ---------------------------------------------------------------- drawing
  function rr(x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function drawFace(h, cx, cy, r, scared, lookX, blinking) {
    var eyeY = cy - r * 0.18, eyeDX = r * 0.36, er = r * 0.17;
    ctx.fillStyle = '#2a1f3d'; ctx.strokeStyle = '#2a1f3d';
    ctx.lineWidth = Math.max(1.5, r * 0.1); ctx.lineCap = 'round';
    var style = h.style;
    function eye(ex, big) {
      var rad = big ? er * 1.35 : er;
      if (blinking) { ctx.beginPath(); ctx.moveTo(ex - rad, eyeY); ctx.lineTo(ex + rad, eyeY); ctx.stroke(); return; }
      ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(ex, eyeY, rad * 1.25, 0, 6.2832); ctx.fill();
      ctx.fillStyle = '#2a1f3d'; ctx.beginPath(); ctx.arc(ex + lookX * rad * 0.5, eyeY, rad * 0.75, 0, 6.2832); ctx.fill();
    }
    if (style === 4 && !scared) {
      // sunglasses
      ctx.fillStyle = '#1b1530';
      rr(cx - r * 0.7, eyeY - r * 0.16, r * 1.4, r * 0.36, r * 0.12); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.35)';
      ctx.fillRect(cx - r * 0.5, eyeY - r * 0.1, r * 0.22, r * 0.08);
    } else if (style === 2 && !scared) {
      eye(cx + eyeDX, false);
      ctx.beginPath(); ctx.moveTo(cx - eyeDX - er, eyeY); ctx.lineTo(cx - eyeDX + er, eyeY); ctx.stroke();
    } else if (style === 6) {
      eye(cx - eyeDX, true); eye(cx + eyeDX, false);
    } else {
      eye(cx - eyeDX, scared); eye(cx + eyeDX, scared);
    }
    var my = cy + r * 0.32;
    ctx.fillStyle = '#2a1f3d'; ctx.strokeStyle = '#2a1f3d';
    if (scared) {
      ctx.beginPath(); ctx.ellipse(cx, my + r * 0.08, r * 0.16, r * 0.22, 0, 0, 6.2832); ctx.fill();
      return;
    }
    switch (style) {
      case 1: // big grin
        ctx.beginPath(); ctx.arc(cx, my - r * 0.12, r * 0.46, 0, Math.PI); ctx.closePath(); ctx.fill();
        ctx.fillStyle = '#fff'; ctx.fillRect(cx - r * 0.36, my - r * 0.12, r * 0.72, r * 0.1);
        break;
      case 3: // tongue
        ctx.beginPath(); ctx.arc(cx, my - r * 0.12, r * 0.4, 0.1, Math.PI - 0.1); ctx.stroke();
        ctx.fillStyle = '#ff5c7a'; rr(cx - r * 0.12, my + r * 0.2, r * 0.26, r * 0.3, r * 0.12); ctx.fill();
        break;
      case 5: // cat mouth
        ctx.beginPath();
        ctx.arc(cx - r * 0.16, my, r * 0.16, 0.1, Math.PI - 0.1);
        ctx.arc(cx + r * 0.16, my, r * 0.16, 0.1, Math.PI - 0.1);
        ctx.stroke();
        break;
      case 6: // derp
        ctx.beginPath(); ctx.moveTo(cx - r * 0.2, my + r * 0.05); ctx.lineTo(cx + r * 0.25, my - r * 0.02); ctx.stroke();
        break;
      default: // smile
        ctx.beginPath(); ctx.arc(cx, my - r * 0.14, r * 0.4, 0.15, Math.PI - 0.15); ctx.stroke();
    }
  }

  function drawCat(h) {
    var c = CATS[h.style], r = h.r;
    var scared = h.y - CEIL < 95 && S.mode === 'playing';
    var lookX = clamp(h.vx / 140, -1, 1), blinking = h.blink < 0;
    var s;
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    ctx.lineWidth = 2; ctx.strokeStyle = 'rgba(30,20,50,0.6)';
    // ears
    for (s = -1; s <= 1; s += 2) {
      ctx.fillStyle = c.kind === 'points' ? c.mark : c.fur;
      ctx.beginPath(); ctx.moveTo(s * r * 0.9, -r * 0.4); ctx.lineTo(s * r * 0.78, -r * 1.3); ctx.lineTo(s * r * 0.16, -r * 0.92); ctx.closePath();
      ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#ff9db5';
      ctx.beginPath(); ctx.moveTo(s * r * 0.74, -r * 0.56); ctx.lineTo(s * r * 0.7, -r * 1.05); ctx.lineTo(s * r * 0.34, -r * 0.84); ctx.closePath(); ctx.fill();
    }
    // head
    var g = ctx.createRadialGradient(-r * 0.35, -r * 0.4, r * 0.1, 0, 0, r);
    g.addColorStop(0, shade(c.fur, 0.3)); g.addColorStop(0.4, c.fur); g.addColorStop(1, shade(c.fur, -0.28));
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0, 0, r, 0, 6.2832); ctx.fill();
    // markings, clipped to the head
    ctx.save();
    ctx.beginPath(); ctx.arc(0, 0, r - 0.5, 0, 6.2832); ctx.clip();
    ctx.fillStyle = c.mark; ctx.strokeStyle = c.mark;
    if (c.kind === 'stripes') {
      for (var i = -1; i <= 1; i++) {
        ctx.beginPath(); ctx.moveTo(i * r * 0.22 - r * 0.07, -r); ctx.lineTo(i * r * 0.22 + r * 0.07, -r); ctx.lineTo(i * r * 0.16, -r * 0.5); ctx.closePath(); ctx.fill();
      }
      ctx.lineWidth = Math.max(1.5, r * 0.1);
      for (s = -1; s <= 1; s += 2) for (var k = 0; k < 2; k++) {
        ctx.beginPath(); ctx.moveTo(s * r * 1.02, r * (0.02 + k * 0.28)); ctx.lineTo(s * r * 0.7, r * (0.08 + k * 0.28)); ctx.stroke();
      }
    } else if (c.kind === 'calico') {
      ctx.beginPath(); ctx.arc(-r * 0.55, -r * 0.5, r * 0.58, 0, 6.2832); ctx.fill();
      ctx.fillStyle = c.mark2; ctx.beginPath(); ctx.arc(r * 0.62, -r * 0.32, r * 0.42, 0, 6.2832); ctx.fill();
    } else if (c.kind === 'points') {
      ctx.globalAlpha = 0.85; ctx.beginPath(); ctx.ellipse(0, r * 0.3, r * 0.56, r * 0.5, 0, 0, 6.2832); ctx.fill(); ctx.globalAlpha = 1;
    } else if (c.kind === 'tux') {
      ctx.beginPath(); ctx.ellipse(0, r * 0.52, r * 0.52, r * 0.44, 0, 0, 6.2832); ctx.fill();
    }
    ctx.restore();
    ctx.lineWidth = 2; ctx.strokeStyle = 'rgba(30,20,50,0.6)';
    ctx.beginPath(); ctx.arc(0, 0, r, 0, 6.2832); ctx.stroke();
    // eyes
    var ey = -r * 0.12, ex = r * 0.36, rx = r * (scared ? 0.25 : 0.2), ry = r * (scared ? 0.29 : 0.24);
    for (s = -1; s <= 1; s += 2) {
      if (blinking) {
        ctx.strokeStyle = c.line; ctx.lineWidth = Math.max(1.5, r * 0.09);
        ctx.beginPath(); ctx.moveTo(s * ex - rx, ey); ctx.lineTo(s * ex + rx, ey); ctx.stroke();
        continue;
      }
      ctx.fillStyle = c.eyes; ctx.beginPath(); ctx.ellipse(s * ex, ey, rx, ry, 0, 0, 6.2832); ctx.fill();
      ctx.lineWidth = 1.2; ctx.strokeStyle = 'rgba(20,10,40,0.7)'; ctx.stroke();
      ctx.fillStyle = '#1a1226';
      ctx.beginPath(); ctx.ellipse(s * ex + lookX * r * 0.05, ey, r * (scared ? 0.13 : 0.055), ry * 0.85, 0, 0, 6.2832); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.9)'; ctx.beginPath(); ctx.arc(s * ex - rx * 0.3, ey - ry * 0.4, r * 0.04, 0, 6.2832); ctx.fill();
    }
    // nose + mouth
    ctx.fillStyle = '#ff8fa8';
    ctx.beginPath(); ctx.moveTo(-r * 0.09, r * 0.1); ctx.lineTo(r * 0.09, r * 0.1); ctx.lineTo(0, r * 0.22); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = c.line; ctx.lineWidth = Math.max(1.3, r * 0.07);
    if (scared) {
      ctx.fillStyle = c.line; ctx.beginPath(); ctx.ellipse(0, r * 0.42, r * 0.09, r * 0.13, 0, 0, 6.2832); ctx.fill();
    } else {
      ctx.beginPath(); ctx.moveTo(0, r * 0.22); ctx.lineTo(0, r * 0.3); ctx.stroke();
      ctx.beginPath(); ctx.arc(-r * 0.11, r * 0.3, r * 0.11, 0.2, Math.PI - 0.2); ctx.stroke();
      ctx.beginPath(); ctx.arc(r * 0.11, r * 0.3, r * 0.11, 0.2, Math.PI - 0.2); ctx.stroke();
    }
    // whiskers
    ctx.strokeStyle = c.whisk; ctx.lineWidth = 1.2;
    for (s = -1; s <= 1; s += 2) for (var w = 0; w < 3; w++) {
      ctx.beginPath(); ctx.moveTo(s * r * 0.42, r * (0.2 + w * 0.06)); ctx.lineTo(s * r * 1.18, r * (0.02 + w * 0.17)); ctx.stroke();
    }
  }

  function drawHead(h) {
    var sq = h.squash;
    ctx.save();
    ctx.translate(h.x, h.y + h.r);
    ctx.scale(1 + sq * 0.5, 1 - sq * 0.4);
    ctx.translate(0, -h.r);
    if (catMode) { drawCat(h); ctx.restore(); return; }
    // body
    var g = ctx.createRadialGradient(-h.r * 0.35, -h.r * 0.4, h.r * 0.1, 0, 0, h.r);
    g.addColorStop(0, '#ffffff'); g.addColorStop(0.25, h.color); g.addColorStop(1, shade(h.color, -0.28));
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(0, 0, h.r, 0, 6.2832); ctx.fill();
    ctx.lineWidth = 2; ctx.strokeStyle = 'rgba(30,20,50,0.55)'; ctx.stroke();
    var scared = h.y - CEIL < 95 && S.mode === 'playing';
    drawFace(h, 0, 0, h.r, scared, clamp(h.vx / 140, -1, 1), h.blink < 0);
    ctx.restore();
  }

  function shade(hex, amt) {
    var n = parseInt(hex.slice(1), 16);
    var r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
    function f(c) { return clamp(Math.round(c + (amt < 0 ? c * amt : (255 - c) * amt)), 0, 255); }
    return 'rgb(' + f(r) + ',' + f(g) + ',' + f(b) + ')';
  }

  function drawPlatformSegments(x, w, y, hue) {
    var gr = ctx.createLinearGradient(0, y, 0, y + PLAT_T);
    gr.addColorStop(0, 'hsl(' + hue + ',75%,68%)');
    gr.addColorStop(1, 'hsl(' + hue + ',70%,42%)');
    ctx.fillStyle = gr;
    rr(x, y, w, PLAT_T, 5); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.35)';
    ctx.fillRect(x + 4, y + 1.5, Math.max(0, w - 8), 2);
  }

  function drawPlatform(p) {
    var x = 0;
    for (var i = 0; i <= p.gaps.length; i++) {
      var end = i < p.gaps.length ? p.gaps[i][0] : W;
      if (end - x > 2) drawPlatformSegments(x, end - x, p.y, p.hue);
      if (i < p.gaps.length) x = p.gaps[i][1];
    }
  }

  function drawItem(it) {
    var bob = Math.sin(it.t * 4) * 2;
    var cx = it.x, cy = it.y + bob;
    var col = { plus: '#46d37a', slow: '#4aa8ff', bomb: '#3a3350', rush: '#ff5252' }[it.type];
    ctx.save();
    ctx.shadowColor = col; ctx.shadowBlur = 12;
    ctx.fillStyle = col;
    ctx.beginPath(); ctx.arc(cx, cy, 14, 0, 6.2832); ctx.fill();
    ctx.restore();
    ctx.lineWidth = 2; ctx.strokeStyle = '#fff';
    ctx.beginPath(); ctx.arc(cx, cy, 14, 0, 6.2832); ctx.stroke();
    // pulsing ring: "tap me"
    var pulse = (it.t * 1.6) % 1;
    ctx.globalAlpha = 0.6 * (1 - pulse); ctx.lineWidth = 2; ctx.strokeStyle = '#fff';
    ctx.beginPath(); ctx.arc(cx, cy, 14 + pulse * 12, 0, 6.2832); ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.fillStyle = '#fff'; ctx.strokeStyle = '#fff';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    if (it.type === 'plus') {
      ctx.lineWidth = 3.5; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(cx - 6, cy); ctx.lineTo(cx + 6, cy); ctx.moveTo(cx, cy - 6); ctx.lineTo(cx, cy + 6); ctx.stroke();
    } else {
      ctx.font = '15px -apple-system, "Apple Color Emoji", sans-serif';
      ctx.fillText({ slow: '🐢', bomb: '💣', rush: '💀' }[it.type], cx, cy + 1);
    }
  }

  function drawCeiling() {
    var g = ctx.createLinearGradient(0, 0, 0, CEIL);
    g.addColorStop(0, '#2b0f1a'); g.addColorStop(1, '#6b1a2c');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, CEIL - 10);
    ctx.fillStyle = '#d9d9e6';
    var n = 12, sw = W / n;
    for (var i = 0; i < n; i++) {
      ctx.beginPath();
      ctx.moveTo(i * sw, CEIL - 12);
      ctx.lineTo(i * sw + sw / 2, CEIL + 4);
      ctx.lineTo((i + 1) * sw, CEIL - 12);
      ctx.closePath(); ctx.fill();
    }
    ctx.fillStyle = '#ff4d6d';
    ctx.fillRect(0, CEIL - 14, W, 3);
  }

  function text(str, x, y, size, color, align, weight) {
    ctx.font = (weight || '800') + ' ' + size + 'px -apple-system, "SF Pro Rounded", "Helvetica Neue", Arial, sans-serif';
    ctx.textAlign = align || 'center'; ctx.textBaseline = 'middle';
    ctx.fillStyle = color || '#fff';
    ctx.fillText(str, x, y);
  }
  function textStroke(str, x, y, size, color, align) {
    ctx.font = '900 ' + size + 'px -apple-system, "SF Pro Rounded", "Helvetica Neue", Arial, sans-serif';
    ctx.textAlign = align || 'center'; ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round'; ctx.lineWidth = size * 0.22; ctx.strokeStyle = 'rgba(20,10,40,0.85)';
    ctx.strokeText(str, x, y);
    ctx.fillStyle = color; ctx.fillText(str, x, y);
  }

  function drawBackground() {
    var hue = (232 + S.depth / 45) % 360;
    var g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, 'hsl(' + hue + ',45%,16%)');
    g.addColorStop(1, 'hsl(' + ((hue + 40) % 360) + ',50%,26%)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = 'rgba(255,255,255,0.12)';
    for (var i = 0; i < S.bgdots.length; i++) {
      var b = S.bgdots[i];
      ctx.beginPath(); ctx.arc(b.x, b.y, b.s, 0, 6.2832); ctx.fill();
    }
  }

  function drawHUD() {
    var ty = safeTop + 15;
    textStroke(score() + ' pts', 12, ty, 17, '#fff', 'left');
    text(dist() + ' m  ·  Level ' + (level() + 1), 12, CEIL + 16, 13, 'rgba(255,255,255,0.75)', 'left', '700');
    textStroke('Heads: ' + S.heads.length, W - 12, ty, 15, '#ffd23f', 'right');
    // power-up timers
    var bx = W / 2 - 38;
    if (S.slowT > 0) { ctx.fillStyle = 'rgba(74,168,255,0.9)'; ctx.fillRect(bx, ty - 5, 76 * (S.slowT / 6), 4); }
    if (S.rushT > 0) { ctx.fillStyle = 'rgba(255,82,82,0.95)'; ctx.fillRect(bx, ty + 1, 76 * (S.rushT / 5), 4); }
    if (S.toastT > 0) {
      ctx.globalAlpha = clamp(S.toastT / 0.4, 0, 1);
      textStroke(S.toast, W / 2, CEIL + 36, 22, '#fff');
      ctx.globalAlpha = 1;
    }
  }

  function overlay(alpha) { ctx.fillStyle = 'rgba(10,6,24,' + alpha + ')'; ctx.fillRect(0, 0, W, H); }

  function button(label, y, w) {
    var x = W / 2 - w / 2;
    var pulse = 1 + Math.sin(performance.now() / 260) * 0.03;
    ctx.save(); ctx.translate(W / 2, y); ctx.scale(pulse, pulse); ctx.translate(-W / 2, -y);
    var g = ctx.createLinearGradient(0, y - 24, 0, y + 24);
    g.addColorStop(0, '#ffd23f'); g.addColorStop(1, '#ff9f1c');
    ctx.fillStyle = g; rr(x, y - 24, w, 48, 24); ctx.fill();
    text(label, W / 2, y + 1, 21, '#3a2000');
    ctx.restore();
  }

  function pill(label, cx, cy, w, rectName, on) {
    ctx.fillStyle = on ? 'rgba(255,210,63,0.95)' : 'rgba(255,255,255,0.14)';
    rr(cx - w / 2, cy - 15, w, 30, 15); ctx.fill();
    if (!on) { ctx.lineWidth = 1.5; ctx.strokeStyle = 'rgba(255,255,255,0.45)'; rr(cx - w / 2, cy - 15, w, 30, 15); ctx.stroke(); }
    text(label, cx, cy + 1, 13, on ? '#3a2000' : '#fff', 'center', '700');
    if (rectName) setRect(rectName, cx, cy, w + 6, 44);
  }

  function button2(label, y, w, rectName) {
    var x = W / 2 - w / 2;
    ctx.fillStyle = 'rgba(255,255,255,0.16)'; rr(x, y - 19, w, 38, 19); ctx.fill();
    ctx.lineWidth = 2; ctx.strokeStyle = 'rgba(255,255,255,0.55)'; rr(x, y - 19, w, 38, 19); ctx.stroke();
    text(label, W / 2, y + 1, 16, '#fff');
    if (rectName) setRect(rectName, W / 2, y, w, 44);
  }

  function linkText(str, y, size, color, rectName) {
    text(str, W / 2, y, size, color, 'center', '700');
    var w = ctx.measureText(str).width;
    ctx.fillStyle = color; ctx.globalAlpha = 0.5; ctx.fillRect(W / 2 - w / 2, y + size * 0.62, w, 1); ctx.globalAlpha = 1;
    if (rectName) setRect(rectName, W / 2, y, Math.max(w + 24, 120), 24);
  }

  function drawMenu() {
    drawBackground();
    drawCeiling();
    var t = performance.now() / 1000;
    var top = CEIL;
    // Everything is stacked up from the bottom so the buttons can never overlap,
    // whatever the screen height. If space runs short, the tagline and then the
    // decorative heads are dropped.
    var pillY = H - 56;
    var roomY = pillY - 40, nameY = roomY - 24, lbY = nameY - 40;
    var playY = LB_ON ? lbY - 50 : pillY - 60;
    var bestY = playY - 50, hy = bestY - 54;
    var compact = H < 700;
    var titleSize = compact ? 46 : 58;
    var titleA = top + (compact ? 46 : 78), titleB = top + (compact ? 92 : 134);
    var showTag = true, tagEnd = top + (compact ? 158 : 222);
    if (hy - 38 < tagEnd) { showTag = false; tagEnd = titleB + 34; }
    var showHeads = hy - 38 >= tagEnd;

    if (showHeads) {
      for (var i = 0; i < 7; i++) {
        var hh = { x: 36 + i * 48, y: hy + Math.sin(t * 2.2 + i) * 14, r: [14, 18, 24][i % 3], style: i, color: COLORS[i], vx: Math.cos(t + i) * 80, squash: 0, blink: 1 };
        drawHead(hh);
      }
    }
    textStroke('HEAD', W / 2, titleA, titleSize, '#ffd23f');
    textStroke('DROP', W / 2, titleB, titleSize, '#ff7b54');
    if (showTag) {
      if (compact) {
        text('Tilt your phone to roll the heads.', W / 2, top + 128, 13, '#e8e6ff', 'center', '600');
        text('Drop through the gaps. Dodge the spikes!', W / 2, top + 146, 13, '#e8e6ff', 'center', '600');
      } else {
        text('Tilt your phone to roll the heads.', W / 2, top + 190, 15, '#e8e6ff', 'center', '600');
        text('Drop through the gaps. Dodge the spikes!', W / 2, top + 212, 15, '#e8e6ff', 'center', '600');
      }
    }
    text('Best: ' + best + ' pts', W / 2, bestY, 20, '#fff');
    button('TAP TO PLAY', playY, 220);
    UI = {};
    if (LB_ON) {
      button2('LEADERBOARD', lbY, 200, 'board');
      linkText(playerName ? 'Player: ' + playerName : 'Tap to set your name', nameY, 14, '#ffe28a', 'name');
      linkText('Room: ' + room, roomY, 14, '#a9e7ff', 'room');
    }
    pill(soundOn ? 'Sound: ON' : 'Sound: OFF', W / 2 - 108, pillY, 100, 'sound', false);
    pill((catMode ? '🐱 Disable cat mode' : '🐱 Enable cat mode'), W / 2 + 52, pillY, 196, 'cat', catMode);
    if (tiltDenied) text('Motion access was denied — touch left/right side to steer.', W / 2, H - 22, 11, '#ffb4a2', 'center', '600');
    else text('Tip: lock portrait orientation. Tilt is calibrated each game.', W / 2, H - 22, 11, 'rgba(255,255,255,0.5)', 'center', '600');
  }

  function drawBoard() {
    drawBackground();
    drawCeiling();
    UI = {};
    textStroke('LEADERBOARD', W / 2, CEIL + 34, 30, '#ffd23f');
    linkText('Room: ' + room + '  (change)', CEIL + 66, 14, '#a9e7ff', 'room');
    // tabs
    var ty = CEIL + 104;
    var tabs = [['All-time', 'all', 'tabAll', W / 2 - 62], ['This week', 'week', 'tabWeek', W / 2 + 62]];
    for (var i = 0; i < tabs.length; i++) {
      var on = LB.tab === tabs[i][1];
      ctx.fillStyle = on ? 'rgba(255,210,63,0.95)' : 'rgba(255,255,255,0.14)';
      rr(tabs[i][3] - 56, ty - 16, 112, 32, 16); ctx.fill();
      text(tabs[i][0], tabs[i][3], ty + 1, 14, on ? '#3a2000' : '#fff');
      setRect(tabs[i][2], tabs[i][3], ty, 112, 40);
    }
    var top = ty + 40, rowH = 28;
    var viewBottom = H - 84, viewH = viewBottom - top;
    if (!LB.rows.length) { LB.scroll = 0; LB.vel = 0; }
    LB.maxScroll = Math.max(0, LB.rows.length * rowH - viewH + 6);
    LB.scroll = clamp(LB.scroll, 0, LB.maxScroll);
    if (LB.loading && !LB.rows.length) {
      text('Loading\u2026', W / 2, top + 60, 18, '#e8e6ff', 'center', '600');
    } else if (LB.error && !LB.rows.length) {
      text(LB.error, W / 2, top + 60, 16, '#ffb4a2', 'center', '700');
      text('Check your connection and try again.', W / 2, top + 84, 13, '#e8e6ff', 'center', '600');
    } else if (!LB.rows.length) {
      text('No scores yet \u2014 be the first!', W / 2, top + 60, 17, '#e8e6ff', 'center', '700');
    } else {
      var me = playerName.toLowerCase();
      ctx.save();
      ctx.beginPath(); ctx.rect(0, top, W, viewH); ctx.clip();
      for (var r = 0; r < LB.rows.length; r++) {
        var y = top + r * rowH + rowH / 2 - LB.scroll;
        if (y < top - rowH || y > viewBottom + rowH) continue;
        var mine = String(LB.rows[r].name).toLowerCase() === me;
        if (mine) { ctx.fillStyle = 'rgba(255,210,63,0.22)'; rr(18, y - 13, W - 36, 26, 8); ctx.fill(); }
        var medal = r === 0 ? '#ffd23f' : (r === 1 ? '#d9dbe8' : (r === 2 ? '#e09b5b' : '#cfcaf5'));
        text(String(r + 1), 40, y, 15, medal, 'center', '800');
        text(String(LB.rows[r].name), 62, y, 16, mine ? '#ffe28a' : '#fff', 'left', '700');
        text(LB.rows[r].score + ' pts', W - 34, y, 16, '#fff', 'right', '800');
      }
      ctx.restore();
      if (LB.maxScroll > 0) {          // scrollbar
        var barH = Math.max(28, viewH * viewH / (LB.rows.length * rowH + 6));
        var barY = top + (viewH - barH) * (LB.scroll / LB.maxScroll);
        ctx.fillStyle = 'rgba(255,255,255,0.35)'; rr(W - 8, barY, 4, barH, 2); ctx.fill();
        if (LB.scroll < LB.maxScroll - 4) {        // soft fade hint at the bottom edge
          var fg = ctx.createLinearGradient(0, viewBottom - 26, 0, viewBottom);
          fg.addColorStop(0, 'rgba(30,20,60,0)'); fg.addColorStop(1, 'rgba(30,20,60,0.75)');
          ctx.fillStyle = fg; ctx.fillRect(0, viewBottom - 26, W, 26);
        }
      }
    }
    button('BACK', H - 44, 160);
    setRect('back', W / 2, H - 44, 180, 52);
  }

  function drawWorld() {
    drawBackground();
    var i;
    for (i = 0; i < S.plats.length; i++) drawPlatform(S.plats[i]);
    for (i = 0; i < S.debris.length; i++) {
      var d = S.debris[i];
      ctx.save(); ctx.translate(d.x + d.w / 2, d.y + PLAT_T / 2); ctx.rotate(d.rot); ctx.translate(-d.w / 2, -PLAT_T / 2);
      drawPlatformSegments(0, d.w, 0, d.hue);
      ctx.restore();
    }
    for (i = 0; i < S.items.length; i++) drawItem(S.items[i]);
    for (i = 0; i < S.heads.length; i++) drawHead(S.heads[i]);
    for (i = 0; i < S.parts.length; i++) {
      var q = S.parts[i];
      ctx.globalAlpha = clamp(q.life / q.max, 0, 1);
      ctx.fillStyle = q.c; ctx.fillRect(q.x - q.s / 2, q.y - q.s / 2, q.s, q.s);
    }
    ctx.globalAlpha = 1;
    for (i = 0; i < S.floaters.length; i++) {
      var fl = S.floaters[i];
      ctx.globalAlpha = clamp(1 - fl.t / 0.9, 0, 1);
      textStroke(fl.txt, fl.x, fl.y, 16, '#ffe28a');
    }
    ctx.globalAlpha = 1;
    drawCeiling();
    // warning glow when a head is close to the spikes
    var danger = 0;
    for (i = 0; i < S.heads.length; i++) danger = Math.max(danger, 1 - (S.heads[i].y - S.heads[i].r - CEIL) / 70);
    if (danger > 0 && S.mode === 'playing') {
      var wg = ctx.createLinearGradient(0, CEIL, 0, CEIL + 70);
      wg.addColorStop(0, 'rgba(255,60,90,' + (0.35 * clamp(danger, 0, 1)) + ')'); wg.addColorStop(1, 'rgba(255,60,90,0)');
      ctx.fillStyle = wg; ctx.fillRect(0, CEIL, W, 70);
    }
    if (S.flash > 0) { ctx.fillStyle = 'rgba(255,255,255,' + (S.flash * 0.6) + ')'; ctx.fillRect(0, 0, W, H); }
    drawHUD();
  }

  function render() {
    ctx.setTransform(pxScale, 0, 0, pxScale, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.save();
    if (S.shake > 0 && S.mode !== 'menu') {
      var m = S.shake * 14;
      ctx.translate(rand(-m, m), rand(-m, m));
    }
    if (S.mode === 'menu') {
      drawMenu();
    } else if (S.mode === 'board') {
      drawBoard();
    } else {
      drawWorld();
      if (S.mode === 'paused') {
        overlay(0.6);
        textStroke('PAUSED', W / 2, H / 2 - 20, 44, '#fff');
        button('TAP TO RESUME', H / 2 + 50, 230);
      } else if (S.mode === 'gameover') {
        overlay(clamp(S.overT * 0.9, 0, 0.7));
        if (S.overT > 0.3) {
          textStroke('POPPED!', W / 2, H / 2 - 90, 46, '#ff7b54');
          textStroke(score() + ' pts', W / 2, H / 2 - 30, 48, '#fff');
          text('Distance: ' + dist() + ' m', W / 2, H / 2 + 8, 16, '#cfcaf5', 'center', '700');
          text(S.newBest ? 'New best!' : 'Best: ' + best + ' pts', W / 2, H / 2 + 34, 18, S.newBest ? '#ffd23f' : '#cfcaf5');
          UI = {};
          if (S.overT > 0.7) {
            if (LB_ON) {
              if (LB.status === 'noname') linkText('Tap here to enter your name & save', H / 2 + 64, 15, '#ffe28a', 'save');
              else if (LB.status === 'saving') text('Saving score\u2026', W / 2, H / 2 + 64, 15, '#e8e6ff', 'center', '600');
              else if (LB.status === 'queued') text('Not saved yet \u2014 will retry: ' + String(LB.err || 'offline').slice(0, 34), W / 2, H / 2 + 64, 11, '#ffb4a2', 'center', '700');
              else if (LB.status === 'rejected') text('Not accepted: ' + String(LB.err || 'invalid').slice(0, 44), W / 2, H / 2 + 64, 11, '#ffb4a2', 'center', '700');
              else if (LB.status === 'saved') text(LB.rank ? 'Rank #' + LB.rank + ' in ' + room : 'Score saved in ' + room, W / 2, H / 2 + 64, 16, '#a9e7ff', 'center', '800');
            }
            button('PLAY AGAIN', H / 2 + 104, 220);
            if (LB_ON) button2('LEADERBOARD', H / 2 + 160, 200, 'board');
          }
        }
      }
    }
    ctx.restore();
  }

  // ---------------------------------------------------------------- main loop
  var last = 0, acc = 0, STEP = 1 / 60;
  function frame(ts) {
    var dt = (ts - last) / 1000; last = ts;
    if (!(dt > 0) || dt > 0.25) dt = STEP;
    acc += dt;
    while (acc >= STEP) { step(STEP); acc -= STEP; }
    if (S.mode === 'board' && !drag && Math.abs(LB.vel) > 8) {
      LB.scroll += LB.vel * dt;
      LB.vel *= Math.pow(0.04, dt);
      if (LB.scroll <= 0 || LB.scroll >= LB.maxScroll) LB.vel = 0;
    }
    render();
    requestAnimationFrame(frame);
  }

  resize();
  newGame();                    // gives the menu a populated world to draw from
  if (LB_ON && playerName) flushPending();   // retry any scores saved while offline
  S.mode = 'menu';
  requestAnimationFrame(function (ts) { last = ts; requestAnimationFrame(frame); });

  // test hook
  window.__hdrop = { openBoard: openBoard, getUI: function () { return UI; }, LB: LB, S: S, step: step, startGame: startGame, getTilt: getTilt, score: score, makePlatform: makePlatform, collect: collect, level: level, dropPoints: dropPoints, baseSpeed: baseSpeed };
})();
