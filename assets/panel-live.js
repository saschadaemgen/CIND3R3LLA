/*
 * The living part of the menu (CCB-S6-042, D-304): the pulse line under the name, the state beneath
 * it and the four lines at the foot. The page arrives with the values in it; this keeps them.
 *
 * One small request every four seconds, none while the tab is hidden, and none any more once the
 * session has ended: the request does not count as somebody being there, so the session of a person
 * who is away ends as it would have.
 *
 * The line is drawn a little behind the clock, by a bit more than the time between two requests. So
 * what happened comes in at its right end and runs to the left, instead of appearing in the middle.
 */
(function () {
  'use strict';
  var canvases = Array.prototype.slice.call(document.querySelectorAll('[data-pulse]'));
  var word = document.querySelector('[data-live-word]');
  var more = document.querySelector('[data-live-more]');
  if (canvases.length === 0 || !word || !more) return;

  var EVERY = 4000;
  var BEHIND = 4700;
  var SPEED = 26; // pixels in a second
  var FRAME = 1000 / 24;
  var still = window.matchMedia('(prefers-reduced-motion: reduce)');
  var live = { beats: [], spans: [], state: { trouble: false } };
  var ahead = 0; // the server's clock against this one
  var known = false;
  var over = false;
  var timer = 0;
  var colours = { ac: '', amber: '' };

  function readColours() {
    var s = getComputedStyle(document.documentElement);
    colours.ac = s.getPropertyValue('--ac').trim();
    colours.amber = s.getPropertyValue('--amber').trim();
  }

  /* A beat as a heart draws it: a small rise, a sharp peak, a dip and back. x in seconds. */
  function beat(x, kind) {
    if (x < -0.16 || x > 0.34) return 0;
    var top = kind === 'out' ? 15 : 12;
    if (x < -0.06) return Math.sin(((x + 0.16) / 0.1) * Math.PI) * 2;
    if (x < 0.02) return ((x + 0.06) / 0.08) * top;
    if (x < 0.1) return top - ((x - 0.02) / 0.08) * (top + 8);
    if (x < 0.17) return -8 + ((x - 0.1) / 0.07) * 8;
    return Math.sin(((x - 0.17) / 0.17) * Math.PI) * 2.5;
  }

  function height(t) {
    var s = t / 1000;
    var y = Math.sin(s * 1.3) * 1.2;
    for (var i = 0; i < live.beats.length; i++) y += beat((t - live.beats[i].at) / 1000, live.beats[i].kind);
    for (var j = 0; j < live.spans.length; j++) {
      var span = live.spans[j];
      if (t >= span.from && (span.to === null || t <= span.to)) {
        y += (Math.sin(s * 29) + Math.sin(s * 43 + 1)) * 1.5;
        break;
      }
    }
    return y;
  }

  function draw(canvas) {
    var w = canvas.clientWidth;
    var h = canvas.clientHeight;
    if (w === 0 || h === 0) return;
    var ratio = Math.min(2, window.devicePixelRatio || 1);
    if (canvas.width !== Math.round(w * ratio) || canvas.height !== Math.round(h * ratio)) {
      canvas.width = Math.round(w * ratio);
      canvas.height = Math.round(h * ratio);
    }
    var c = canvas.getContext('2d');
    c.setTransform(ratio, 0, 0, ratio, 0, 0);
    c.clearRect(0, 0, w, h);
    c.lineWidth = 2;
    c.lineJoin = 'round';
    c.strokeStyle = live.state.trouble ? colours.amber : colours.ac;
    c.setLineDash(live.state.trouble ? [6, 5] : []);
    c.beginPath();
    if (live.state.trouble) {
      c.moveTo(0, h / 2);
      c.lineTo(w, h / 2);
    } else {
      // Standing still it shows what has happened up to now; running, what it has reached.
      var right = Date.now() + ahead - (still.matches ? 0 : BEHIND);
      for (var x = 0; x <= w; x += 1) {
        var y = h / 2 - height(right - ((w - x) / SPEED) * 1000);
        if (x === 0) c.moveTo(x, y);
        else c.lineTo(x, y);
      }
    }
    c.stroke();
  }

  function drawAll() {
    readColours();
    canvases.forEach(draw);
  }

  var last = 0;
  var running = false;
  function frame(at) {
    if (still.matches || live.state.trouble || document.hidden || over) {
      running = false;
      drawAll();
      return;
    }
    if (at - last >= FRAME) {
      last = at;
      canvases.forEach(draw);
    }
    requestAnimationFrame(frame);
  }
  function run() {
    drawAll();
    if (running || still.matches || live.state.trouble || document.hidden || over) return;
    running = true;
    requestAnimationFrame(frame);
  }

  function set(node, text) {
    if (node && node.textContent !== text) node.textContent = text;
  }

  function show(data) {
    live = data;
    ahead = data.now - Date.now();
    set(word, data.state.word);
    set(more, data.state.more);
    document.querySelectorAll('[data-live]').forEach(function (box) {
      box.classList.toggle('pls-bad', data.state.trouble);
    });
    var header = document.querySelector('[data-live-header]');
    if (header) header.setAttribute('aria-label', data.state.word + ' ' + data.state.more);
    data.lines.forEach(function (l) {
      var row = document.querySelector('[data-live-line="' + l.id + '"]');
      if (!row) return;
      row.classList.toggle('lv-bad', l.trouble);
      row.setAttribute('href', l.href);
      set(row.querySelector('.lv-n'), l.name);
      set(row.querySelector('.lv-v'), l.value);
      var bar = row.querySelector('.lv-b');
      if (!bar) return;
      bar.classList.toggle('lv-busy', !!l.busy);
      bar.firstElementChild.setAttribute('width', l.share === undefined ? (l.busy ? '30%' : '0%') : (l.share * 100).toFixed(1) + '%');
    });
    run();
  }

  function next() {
    clearTimeout(timer);
    if (!over && !document.hidden) timer = setTimeout(ask, EVERY);
  }

  function ask() {
    clearTimeout(timer);
    if (over || document.hidden) return;
    fetch('/panel/live.json', { credentials: 'same-origin', cache: 'no-store' })
      .then(function (res) {
        if (res.status === 401) {
          // The session has ended. What stands there is not kept any more, so it says so.
          over = true;
          set(more, 'signed out');
          return null;
        }
        if (!res.ok) throw new Error(String(res.status));
        return res.json();
      })
      .then(function (data) {
        if (data) {
          known = true;
          show(data);
        }
      })
      .catch(function () {
        // The panel itself did not answer: nothing on it is current. Said once, asked again.
        live = { beats: [], spans: [], state: { trouble: true } };
        set(word, 'Not reachable');
        set(more, known ? 'trying again' : '');
        document.querySelectorAll('[data-live]').forEach(function (box) {
          box.classList.add('pls-bad');
        });
        run();
      })
      .then(next);
  }

  document.addEventListener('visibilitychange', function () {
    if (document.hidden) clearTimeout(timer);
    else ask();
  });
  if (still.addEventListener) still.addEventListener('change', run);
  window.addEventListener('resize', drawAll);
  document.addEventListener('panel:accent', drawAll);
  ask();
})();
