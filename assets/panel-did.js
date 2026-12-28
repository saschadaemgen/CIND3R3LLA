/*
 * What was just done, shown where it was done (CCB-S6-049, D-313).
 *
 * After a step the page is read again, so that everything on it is true. A page that is read again
 * begins at its top and says nothing of what is new, which is how two channels were set up and
 * nobody saw it. So the page that is left writes down where it stood, what stood on it and what was
 * pressed; the one that comes puts itself back in the same place, finds what was not there before,
 * lets it slide in, lights it up once, and writes the word about it beside it.
 *
 * It runs before the page is drawn, so nothing new is seen at its full height first.
 */
(function () {
  'use strict';
  var KEY = 'panel-did';
  var THINGS = 'main :is(.rw[id], .sec[id], details[id], [data-item], tr)';
  var NOT = '[data-add-screen], .ask-tr, .said-tr, thead, .tabs, .sv';
  var EASE = 'cubic-bezier(.32,.72,0,1)';
  var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function hash(text) {
    var h = 5381;
    for (var i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) | 0;
    return h;
  }

  /** What a thing says, without its numbers: a time that went on is no change somebody made. */
  function saysOf(el) {
    var boxes = '';
    el.querySelectorAll('input, select').forEach(function (c) {
      if (c.type === 'hidden') return;
      boxes += c.type === 'checkbox' || c.type === 'radio' ? (c.defaultChecked ? '1' : '0') : c.tagName === 'SELECT' ? c.selectedIndex : '';
    });
    return hash((el.textContent || '').replace(/[\d\s]+/g, '') + '|' + boxes);
  }

  /** Every thing on the page by a name that is the same after it was read again. */
  function things() {
    var out = new Map();
    document.querySelectorAll(THINGS).forEach(function (el) {
      if (el.closest(NOT)) return;
      var key = el.id ? '#' + el.id : 't' + hash((el.textContent || '').replace(/[\d\s]+/g, ''));
      while (out.has(key)) key += '+';
      out.set(key, el);
    });
    return out;
  }

  function here() {
    var q = new URLSearchParams(location.search);
    // The page of another bot, or of a form alone, has other things on it: nothing there is "new".
    return location.pathname + (q.has('add') ? '?add' : '') + (q.get('profile') ? '?of=' + q.get('profile') : '');
  }

  /**
   * Writes down how the page stands before it is read again.
   * `at`: what was pressed. `say`: the word about it. `kept`: ids of rows whose setting was saved.
   */
  function remember(o) {
    try {
      var ids = [];
      var tops = [];
      for (var el = o.at || null; el && el !== document.body; el = el.parentElement) {
        if (!el.id || el.closest('[data-add-screen]')) continue;
        ids.push(el.id);
        tops.push(el.getBoundingClientRect().top);
      }
      // A wide table is scrolled by itself, and stands where it stood as well.
      var aside = [];
      document.querySelectorAll('main .tw').forEach(function (tw, i) {
        if (tw.scrollLeft > 0) aside.push([i, tw.scrollLeft]);
      });
      var before = [];
      things().forEach(function (el, key) {
        before.push([key, saysOf(el)]);
      });
      sessionStorage.setItem(
        KEY,
        JSON.stringify({ at: Date.now(), page: here(), y: window.scrollY, aside: aside, ids: ids, tops: tops, say: o.say || '', bad: o.bad === true, kept: o.kept || [], before: before }),
      );
      history.scrollRestoration = 'manual';
    } catch (e) {
      /* private mode, or too much to write down: the page is read again and says it at its top */
    }
  }

  /* ── showing it ────────────────────────────────────────────────────────── */

  /** It takes its place by growing, and what stands below moves down with it. */
  function slideIn(el, then) {
    if (reduced || !el.animate) return then();
    var how = { duration: 900, easing: EASE };
    if (el.tagName === 'TR') {
      Array.prototype.forEach.call(el.cells, function (cell) {
        var inner = document.createElement('div');
        while (cell.firstChild) inner.appendChild(cell.firstChild);
        cell.appendChild(inner);
        inner.style.overflow = 'hidden';
        cell.animate([{ paddingTop: '0px', paddingBottom: '0px' }, {}], how);
        inner.animate([{ height: '0px', opacity: 0 }, { height: inner.offsetHeight + 'px', opacity: 1 }], how).onfinish = function () {
          while (inner.firstChild) cell.insertBefore(inner.firstChild, inner);
          inner.remove();
        };
      });
    } else {
      var before = el.style.overflow;
      el.style.overflow = 'hidden';
      el.animate(
        [
          { height: '0px', minHeight: '0px', opacity: 0, paddingTop: '0px', paddingBottom: '0px', marginTop: '0px' },
          { height: el.offsetHeight + 'px', opacity: 1 },
        ],
        how,
      ).onfinish = function () {
        el.style.overflow = before;
      };
    }
    setTimeout(then, 900);
  }

  function light(el) {
    var it = el.matches('.chw') ? el.querySelector('.ch') || el : el;
    it.classList.remove('lit');
    void it.offsetWidth;
    it.classList.add('lit');
    it.addEventListener('animationend', function gone(event) {
      if (event.animationName !== 'lit') return;
      it.classList.remove('lit');
      it.removeEventListener('animationend', gone);
    });
  }

  /** The word about something, beside it: in its own lines, under a row of a table, or under a form. */
  function word(el, text, bad) {
    var line = document.createElement('span');
    line.className = 'said' + (bad ? ' said-bad' : '');
    line.setAttribute('role', bad ? 'alert' : 'status');
    line.textContent = text;
    var tr = el.closest('tr');
    if (tr) {
      if (tr.nextElementSibling && tr.nextElementSibling.classList.contains('said-tr')) tr.nextElementSibling.remove();
      var under = document.createElement('tr');
      under.className = 'said-tr';
      var cell = document.createElement('td');
      cell.colSpan = tr.cells.length;
      cell.appendChild(line);
      under.appendChild(cell);
      tr.after(under);
      return line;
    }
    var row = el.closest('.gr, .rw');
    var lines = row ? row.querySelector('.gt, .rl') : null;
    var thing = lines ? null : el.closest('.chw') || el.closest('.sec, details');
    if (!lines && thing && (el === thing || thing.matches('.chw'))) lines = thing.querySelector('.ch-t, .bnm, .rl');
    if (lines) {
      lines.querySelectorAll(':scope > .said').forEach(function (old) {
        old.remove();
      });
      lines.appendChild(line);
      return line;
    }
    var holder = el.closest('.sa, .pb-acts, .pb-inline, form') || el;
    var before = holder.previousElementSibling;
    if (before && before.classList.contains('said')) before.remove();
    line.classList.add('said-free');
    holder.before(line);
    return line;
  }

  /** Scrolls only when it has to, and no further than the middle. */
  function bringIntoSight(el, height) {
    var r = el.getBoundingClientRect();
    var top = 72;
    var low = window.innerHeight - 24;
    var h = Math.min(height || r.height, low - top);
    if (r.top >= top && r.top + h <= low) return;
    var to = Math.max(0, window.scrollY + r.top - top - (low - top - h) / 2);
    // From far away it would still be on its way when the thing lights up: the last stretch is seen.
    var far = to - window.scrollY;
    if (Math.abs(far) > window.innerHeight) window.scrollTo(0, to - (far > 0 ? 1 : -1) * window.innerHeight * 0.4);
    window.scrollTo({ top: to, behavior: reduced ? 'auto' : 'smooth' });
  }

  function outermost(list) {
    return list.filter(function (el) {
      return !list.some(function (other) {
        return other !== el && other.contains(el);
      });
    });
  }
  function innermost(list) {
    return list.filter(function (el) {
      return !list.some(function (other) {
        return other !== el && el.contains(other);
      });
    });
  }

  var shown = false;
  function show() {
    if (shown) return;
    shown = true;
    var did = null;
    try {
      did = JSON.parse(sessionStorage.getItem(KEY) || 'null');
      sessionStorage.removeItem(KEY);
    } catch (e) {
      /* private mode */
    }
    if (!did || Date.now() - did.at > 30000) return;
    var same = did.page === here();
    if (!same) {
      // It leads to what was made: the page begins at its top, and says it where it is seen.
      if (did.page.split('?')[0] !== location.pathname) return;
      window.PanelDid.left = did.say;
      var head = document.querySelector('main .sec, main .chw');
      if (head) light(head);
      return;
    }
    history.scrollRestoration = 'manual';

    // The page stands where it stood: what was pressed is as far down the window as it was.
    var pressed = null;
    var top = 0;
    did.ids.some(function (id, i) {
      pressed = document.getElementById(id);
      top = did.tops[i];
      return pressed;
    });
    window.scrollTo(0, pressed ? window.scrollY + pressed.getBoundingClientRect().top - top : did.y);

    var tables = document.querySelectorAll('main .tw');
    did.aside.forEach(function (a) {
      if (tables[a[0]]) tables[a[0]].scrollLeft = a[1];
    });

    var fresh = [];
    var other = [];
    if (did.before) {
      var before = new Map(did.before);
      things().forEach(function (el, key) {
        if (!before.has(key)) {
          // In a closed group it could not be seen: its group opens for it.
          for (var d = el.parentElement && el.parentElement.closest('details[data-dz]'); d; d = d.parentElement.closest('details[data-dz]')) {
            // What is new as a whole comes as it is drawn, closed.
            if (!d.id || !before.has('#' + d.id)) break;
            d.open = true;
            d.classList.add('on', 'now');
          }
        }
        // The browser gives a size to what stands in a closed group as well, so the group is asked.
        if (el.getClientRects().length === 0 || (el.parentElement && el.parentElement.closest('details:not([open])'))) return;
        if (!before.has(key)) fresh.push(el);
        else if (before.get(key) !== saysOf(el)) other.push(el);
      });
      fresh = outermost(fresh);
      other = innermost(other).filter(function (el) {
        return !fresh.some(function (f) {
          return f.contains(el) || el.contains(f);
        });
      });
      // A whole list that turned round is no single thing that is new.
      if (fresh.length > 12) fresh = [];
    }

    var place = fresh[0] || (pressed && pressed.closest('.gr, .rw, tr, .chw')) || other[0] || pressed;
    if (did.say && place) word(place, did.say, did.bad);
    did.kept.forEach(function (id) {
      var row = document.getElementById(id);
      if (!row) return;
      light(row);
      var mark = row.querySelector('.chg');
      if (!mark) return;
      mark.textContent = 'saved';
      mark.classList.add('on', 'kept');
      setTimeout(function () {
        mark.classList.remove('on', 'kept');
        mark.textContent = 'unsaved';
      }, 6000);
    });
    if (fresh.length > 0) {
      bringIntoSight(fresh[0], fresh[0].offsetHeight);
      fresh.forEach(function (el) {
        slideIn(el, function () {
          light(el);
        });
      });
    } else {
      var lit = other.slice(0, 6);
      if (lit.length === 0 && did.say && place && place.matches('.gr, .rw, tr, .chw')) lit = [place];
      lit.forEach(light);
      if (lit[0] && !(pressed && pressed.contains(lit[0]))) bringIntoSight(lit[0]);
    }
    // For whoever has nothing beside which the word could stand.
    if (did.say && !place) window.PanelDid.left = did.say;
    setTimeout(function () {
      history.scrollRestoration = 'auto';
    }, 400);
  }

  window.PanelDid = { remember: remember, light: light, word: word, slideIn: slideIn, bringIntoSight: bringIntoSight, left: '' };
  if (document.readyState !== 'loading') show();
  else {
    document.addEventListener('readystatechange', function () {
      if (document.readyState !== 'loading') show();
    });
  }
})();
