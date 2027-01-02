/*
 * A page renews itself (CCB-S6-079, D-366).
 *
 * The operator sat in front of a page that said "waiting" while it had been done for a while. So every page
 * asks for itself again, and it is the same way for all of them: the server answers with nothing where
 * nothing changed, and otherwise with the page, which is taken over in place (`panel-take.js`). What is the
 * same stays the very same part, with what is being typed in it and where it is scrolled to.
 *
 * Four small questions in a minute, twelve while something on the page is at work (`data-soon`), none in
 * a tab nobody looks at. They do not count as somebody being there, so a session ends as it would have.
 * Where the server does not answer, the page says from when it is.
 */
(function () {
  'use strict';
  var EVERY = 15000;
  var SOON = 5000;
  /** Something that stays at work for longer than this is looked at like everything else. */
  var SOON_FOR = 180000;
  /** In the middle of something the page is left alone, and looked at again shortly after. */
  var LATER = 1500;

  var layer = document.querySelector('[data-page-layer]');
  if (!layer || !layer.getAttribute('data-renew') || !window.PanelTake || !window.PanelTake.can(true)) return;

  var timer = 0;
  var over = false;
  var asking = false;
  var pressed = false;
  var good = new Date();
  var changed = performance.now();
  var line = null;

  function busy() {
    var at = document.activeElement;
    return (
      pressed ||
      (window.Panel && window.Panel.busy()) ||
      // An open list of a select would close.
      (at && at.tagName === 'SELECT') ||
      Array.prototype.some.call(document.querySelectorAll('input[type=file]'), function (el) {
        return el.files.length > 0;
      })
    );
  }

  function clock(at) {
    return at.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
  /** What stands here is old, and why. One line at the foot of the window, which moves nothing. */
  function say(words, link) {
    if (!line) {
      line = document.createElement('div');
      line.className = 'old';
      line.setAttribute('role', 'alert');
      line.setAttribute('data-apart', '');
      line.setAttribute('data-old', '');
      document.body.appendChild(line);
    }
    if (line.firstChild && line.firstChild.textContent === words) return;
    line.textContent = '';
    line.appendChild(document.createElement('span')).textContent = words;
    if (link) {
      var a = line.appendChild(document.createElement('a'));
      a.href = '/login';
      a.textContent = 'Sign in';
    }
  }
  function current() {
    good = new Date();
    if (line) line.remove();
    line = null;
  }

  /** Taken over without moving what is being looked at. */
  function takeOver(text) {
    var root = document.documentElement;
    var held = null;
    // By something with a name of its own: a part without one can be another part afterwards.
    Array.prototype.some.call(layer.querySelectorAll('.rw[id], tr[id], .sec[id]'), function (el) {
      var box = el.getBoundingClientRect();
      if (box.height === 0 || box.top < 0) return false;
      held = { el: el, top: box.top };
      return true;
    });
    var atWork = Array.prototype.map.call(layer.querySelectorAll('[data-soon]'), function (el) {
      return el.closest('[data-channel], .rw[id], tr[id], .nb');
    });
    root.style.overflowAnchor = 'none';
    var taken = window.PanelTake.page(text, null, true);
    // What was at work and is done lights up where it stands.
    atWork.forEach(function (row) {
      if (!row || !row.isConnected || row.matches('[data-soon]') || row.querySelector('[data-soon]')) return;
      if (window.PanelDid) window.PanelDid.light(row);
      if (window.Panel) window.Panel.announce(row.textContent.replace(/\s+/g, ' ').trim().slice(0, 160));
    });
    if (held && held.el.isConnected && window.scrollY > 0) {
      var by = held.el.getBoundingClientRect().top - held.top;
      if (by) window.scrollBy({ top: by, behavior: 'instant' });
    }
    requestAnimationFrame(function () {
      root.style.overflowAnchor = '';
    });
    return taken;
  }

  function next(ms) {
    clearTimeout(timer);
    if (over || document.hidden) return;
    var soon = layer.querySelector('[data-soon]') !== null && performance.now() - changed < SOON_FOR;
    timer = setTimeout(ask, ms || (soon ? SOON : EVERY));
  }

  async function ask() {
    clearTimeout(timer);
    if (over || asking || document.hidden) return;
    if (busy()) {
      next(LATER);
      return;
    }
    asking = true;
    var again = 0;
    try {
      var steps = window.Panel ? window.Panel.steps() : 0;
      var bot = document.querySelector('[data-bot-switcher]');
      var headers = { accept: 'text/html', 'x-panel-renew': layer.getAttribute('data-renew') };
      // The bot this page shows, whichever one another tab went on to.
      if (bot && bot.getAttribute('data-bot')) headers['x-panel-bot'] = bot.getAttribute('data-bot');
      var res = await fetch(location.pathname + location.search, { credentials: 'same-origin', cache: 'no-store', headers: headers });
      if (res.status === 204) current();
      else if (res.status === 401) {
        over = true;
        say('You are signed out. What stands here is from ' + clock(good) + '.', true);
      } else if (res.status === 404) {
        over = true;
        say('What this page was about is not there any more.');
      } else if (!res.ok) throw new Error(String(res.status));
      else {
        var text = await res.text();
        // A step was taken meanwhile: this is the page from before it.
        if (busy() || (window.Panel && window.Panel.steps() !== steps)) again = LATER;
        else {
          changed = performance.now();
          if (takeOver(text)) current();
        }
      }
    } catch (e) {
      say('No connection to the server. What stands here is from ' + clock(good) + '.');
    }
    asking = false;
    next(again);
  }

  addEventListener('pointerdown', function () {
    pressed = true;
  }, true);
  ['pointerup', 'pointercancel', 'dragend', 'blur'].forEach(function (name) {
    addEventListener(name, function () {
      pressed = false;
    }, true);
  });
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) clearTimeout(timer);
    else void ask();
  });
  addEventListener('pageshow', function (event) {
    if (event.persisted) void ask();
  });
  // After a step the page is new, and something may have begun to work.
  document.addEventListener('panel:taken', function () {
    changed = performance.now();
    next();
  });
  next();
})();
