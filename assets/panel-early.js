/*
 * Runs before the page is drawn (CCB-S6-035). Two jobs, both of which must be settled before
 * the first frame:
 *
 *   1. say that scripts run, so what the stylesheet hides for a script is hidden from the
 *      first frame and never flashes;
 *   2. tell the page change what kind it is: the new page settles in from the right, going back
 *      from the left, between two tabs only what stands below them, and the same page read again
 *      does not move at all.
 */
(function () {
  'use strict';
  var root = document.documentElement;
  root.classList.add('js');

  // The time zone of this browser, so the server writes its times in it. The first page of a browser
  // that has never been here is asked for once more; the sign-in page has usually told it by then.
  try {
    var zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    var told = /(?:^|; )panel_zone=([^;]*)/.exec(document.cookie);
    if (zone && (!told || told[1] !== zone)) {
      document.cookie = 'panel_zone=' + zone + '; path=/; max-age=31536000; samesite=strict' + (location.protocol === 'https:' ? '; secure' : '');
      if (document.cookie.indexOf('panel_zone=' + zone) !== -1 && !sessionStorage.getItem('panel-zone-asked')) {
        sessionStorage.setItem('panel-zone-asked', '1');
        location.reload();
      }
    }
  } catch (e) {
    /* no cookies or no storage: the times stay in UTC and say so */
  }

  /* ── One page to the next (CCB-S6-047) ───────────────────────────────────

     The page that is left writes down how it stood: its path, its tabs, its line in the menu. The
     page that comes compares that with itself before it is drawn, and says with classes what
     moves; the stylesheet does the moving. A browser that can carry the picture of the old page
     over fades it. Any other gets everything else in the same way. */

  var KEY = 'panel-left';
  var STEPS = 10;
  var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var carries = 'onpagereveal' in window && 'onpageswap' in window;
  var MOVES = ['goes-back', 'carried', 'tab-moves', 'rail-moves', 'rail-grows'];

  function each(selector, fn, base) {
    Array.prototype.forEach.call((base || document).querySelectorAll(selector), fn);
  }
  function pathOf(url) {
    try {
      return new URL(url, location.href).pathname;
    } catch (e) {
      return '';
    }
  }

  function writeDown() {
    try {
      var tabs = {};
      var under = 0;
      each('.tabs', function (bar) {
        under = bar.getBoundingClientRect().bottom;
      });
      each('.tabs > .tab', function (tab) {
        var box = tab.getBoundingClientRect();
        // The line is 12 px in from the tab at both ends.
        tabs[pathOf(tab.href)] = { l: box.left + 12, w: box.width - 24, t: box.top };
      });
      var rail = document.querySelector('.rail');
      var open = [];
      each('.grp.on', function (g) {
        open.push(g.dataset.g);
      });
      var side = document.querySelector('[data-side-scroll]');
      sessionStorage.setItem(
        KEY,
        JSON.stringify({
          path: location.pathname,
          tabs: tabs,
          under: under,
          y: window.scrollY,
          g: rail ? rail.parentElement.dataset.g : '',
          h: rail ? rail.offsetHeight : 0,
          open: open,
          side: side ? side.scrollTop : 0,
        }),
      );
    } catch (e) {
      /* private mode: the next page settles as a whole */
    }
  }

  /** The parts of a page, in the order they are read: the head, the tabs, each row of each section. */
  function partsOf(layer, betweenTabs) {
    var out = [];
    Array.prototype.forEach.call(layer.children, function (part) {
      if (part.matches('.nts, .sv') || (betweenTabs && part.matches('.ph, .tabs'))) return;
      var holders = part.matches('.sec, .chs') ? [part] : null;
      if (!holders) {
        out.push(part);
        return;
      }
      Array.prototype.forEach.call(part.children, function (child) {
        if (child.tagName === 'FORM' && !child.hidden) out.push.apply(out, Array.prototype.slice.call(child.children));
        else out.push(child);
      });
    });
    // What is not to be seen takes no step: it would be a gap.
    return out.filter(function (part) {
      return part.getClientRects().length > 0;
    });
  }

  function menuFollows(left) {
    var side = document.querySelector('[data-side-scroll]');
    if (side) {
      if (left && left.side > 0) side.scrollTop = left.side;
      // The page one is on is in view, wherever the menu was left.
      var at = side.querySelector('.nv[aria-current=page]');
      if (at && at.offsetParent) {
        var box = side.getBoundingClientRect();
        var row = at.getBoundingClientRect();
        if (row.bottom > box.bottom) side.scrollTop += row.bottom - box.bottom + 8;
        else if (row.top < box.top) side.scrollTop -= box.top - row.top + 60;
      }
    }
    if (!left || left.path === location.pathname || reduced) return;
    var rail = document.querySelector('.rail');
    var g = rail ? rail.parentElement.dataset.g : '';
    if (rail) {
      var same = left.g === g;
      if (!same || left.h !== rail.offsetHeight) {
        root.style.setProperty('--rail-from', (same ? left.h : 0) + 'px');
        root.classList.add('rail-moves');
        if (!same) root.classList.add('rail-grows');
      }
    }
    each('.grp', function (d) {
      var was = left.open.indexOf(d.dataset.g) !== -1;
      if (d.dataset.g === g && !was) {
        d.classList.add('dz-in');
        setTimeout(function () {
          d.classList.remove('dz-in');
        }, 800);
      } else if (d.dataset.g !== g && was) {
        d.classList.add('dz-out');
        d.open = true;
        setTimeout(function () {
          if (!d.classList.contains('on')) d.open = false;
          d.classList.remove('dz-out');
        }, 760);
      }
    });
  }

  var arrived = false;
  var wentBack = false;
  function arrive() {
    if (arrived) return;
    arrived = true;
    var left = null;
    try {
      left = JSON.parse(sessionStorage.getItem(KEY) || 'null');
    } catch (e) {
      /* private mode */
    }
    try {
      menuFollows(left);
      var entry = performance.getEntriesByType('navigation')[0];
      var reloaded = entry && entry.type === 'reload' && !(window.navigation && window.navigation.activation);
      // A page that is read again, or saved, stands as it stood.
      if (reduced || reloaded || (left && left.path === location.pathname)) return;
      var layer = document.querySelector('[data-page-layer]');
      if (!layer) return;
      if (wentBack) root.classList.add('goes-back');
      var from = left && left.tabs[left.path];
      var to = left && left.tabs[location.pathname];
      var betweenTabs = Boolean(from && to && document.querySelector('.tabs'));
      if (betweenTabs) {
        // The head stays where it is, so the page is as far down as the one before.
        if (left.y > 0 && !location.hash) window.scrollTo(0, left.y);
        root.style.setProperty('--old-top', Math.max(64, left.under) + 'px');
        if (from.t === to.t) {
          root.style.setProperty('--tul-x', from.l - to.l + 'px');
          root.style.setProperty('--tul-s', String(from.w / to.w));
          root.classList.add('tab-moves');
        }
      } else root.style.removeProperty('--old-top');
      var parts = partsOf(layer, betweenTabs);
      parts.forEach(function (part, i) {
        part.style.setProperty('--n', String(Math.min(i, STEPS - 1)));
        part.classList.add('in');
      });
      setTimeout(function () {
        parts.forEach(function (part) {
          part.classList.remove('in');
          part.style.removeProperty('--n');
        });
        MOVES.forEach(function (name) {
          root.classList.remove(name);
        });
      }, 260 + STEPS * 85 + 1050);
    } catch (e) {
      // Whatever goes wrong here, the page is there and does not move.
      each('.in', function (part) {
        part.classList.remove('in');
      });
    }
  }

  // Which way: only the browser knows. The older way to ask cannot tell back from forward.
  function wayBack() {
    var activation = window.navigation && window.navigation.activation;
    if (activation) {
      var from = activation.from;
      var entry = activation.entry;
      return activation.navigationType === 'traverse' && Boolean(from && entry && entry.index < from.index);
    }
    var nav = performance.getEntriesByType('navigation')[0];
    return Boolean(nav && nav.type === 'back_forward');
  }
  wentBack = wayBack();

  if (carries) {
    window.addEventListener('pageswap', function (event) {
      writeDown();
      if (event.viewTransition) root.classList.add('leaving');
    });
    window.addEventListener('pagereveal', function (event) {
      root.classList.remove('leaving');
      wentBack = wayBack();
      // A page kept whole by the browser comes back with its old marks.
      if (arrived && event.viewTransition) arrived = false;
      if (event.viewTransition) {
        var left = null;
        try {
          left = JSON.parse(sessionStorage.getItem(KEY) || 'null');
        } catch (e) {
          /* private mode */
        }
        if (!left || left.path === location.pathname) {
          // The browser calls a skipped change a failure, and it is none.
          event.viewTransition.ready.catch(function () {});
          event.viewTransition.skipTransition();
        } else {
          event.viewTransition.ready.catch(function () {
            root.classList.remove('carried');
          });
          root.classList.add('carried');
        }
      }
      if (document.readyState !== 'loading') arrive();
    });
  } else {
    window.addEventListener('pageshow', function (event) {
      if (!event.persisted) return;
      arrived = false;
      wentBack = true;
      arrive();
    });
  }
  // Also where a page is closed without being swapped for another one of the panel.
  window.addEventListener('pagehide', writeDown);
  if (document.readyState !== 'loading') arrive();
  else {
    document.addEventListener('readystatechange', function () {
      if (document.readyState !== 'loading') arrive();
    });
  }
})();
