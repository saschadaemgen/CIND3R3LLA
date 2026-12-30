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
  /** How long a change of page moves at the most: the last part begins at 90 ms and takes 220. */
  var MOVES_MS = 340;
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

  /* ── The menu under the pointer (CCB-S6-059) ─────────────────────────────

     A press can come at any moment, also while a page is still changing. What stands under the
     pointer must not move then: a hand presses the place it has seen. Five presses of two hundred
     hit the wrong line or none, every one because a group above it was sliding open or shut. */

  var mouse = null;
  document.addEventListener(
    'pointermove',
    function (event) {
      mouse = event.pointerType === 'mouse' ? { x: event.clientX, y: event.clientY } : null;
    },
    { passive: true, capture: true },
  );
  function inMenu(at) {
    var side = document.querySelector('[data-side]');
    if (!at || !side) return false;
    var box = side.getBoundingClientRect();
    return at.x >= box.left && at.x < box.right && at.y >= box.top && at.y < box.bottom;
  }

  /** Shuts the groups of the pages one was on, once the pointer has left the menu. */
  function shutLater(groups) {
    if (groups.length === 0) return;
    var look = function (event) {
      if (event.type === 'pointermove' && event.target instanceof Element && event.target.closest('[data-side]')) return;
      document.removeEventListener('pointermove', look, true);
      document.documentElement.removeEventListener('pointerleave', look);
      groups.forEach(function (d) {
        // Pressed meanwhile, it does what it was told.
        if (d.classList.contains('dz-stays')) shut(d);
      });
    };
    groups.forEach(function (d) {
      d.open = true;
      d.classList.add('on', 'dz-stays');
      d.addEventListener('click', function (event) {
        if (event.target instanceof Element && event.target.closest('summary')) d.classList.remove('dz-stays');
      });
    });
    document.addEventListener('pointermove', look, true);
    document.documentElement.addEventListener('pointerleave', look);
  }
  function shut(d) {
    d.classList.remove('on', 'dz-stays');
    d.classList.add('dz-out');
    d.open = true;
    setTimeout(function () {
      if (!d.classList.contains('on')) d.open = false;
      d.classList.remove('dz-out');
    }, 270);
  }

  /* ── A press is taken at once ────────────────────────────────────────────

     The line that was pressed is marked before the server has answered, and the line beside the menu
     sets off to it. Pressing it again does not begin the request anew. */

  var going = '';
  function arrives() {
    going = '';
    root.classList.remove('going');
    each('.at', function (link) {
      link.classList.remove('at');
      link.removeAttribute('aria-busy');
    });
  }
  document.addEventListener('click', function (event) {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    var link = event.target instanceof Element ? event.target.closest('a[href]') : null;
    if (!link || link.hasAttribute('download') || link.hasAttribute('data-add') || (link.target && link.target !== '_self')) return;
    var to = new URL(link.href, location.href);
    if (to.origin !== location.origin || (to.pathname === location.pathname && to.search === location.search)) return;
    var menu = link.matches('.nv, .gh-home, .tab');
    if (!menu && !link.matches('.bt, .tb, .lv')) return;
    if (menu && going === to.href) {
      event.preventDefault();
      return;
    }
    arrives();
    link.classList.add('at');
    link.setAttribute('aria-busy', 'true');
    if (!menu) return;
    going = to.href;
    root.classList.add('going');
    var rail = link.matches('.nv') ? link.closest('.grp').querySelector('.rail') : null;
    if (rail) rail.className = 'rail rail-' + Array.prototype.indexOf.call(link.parentElement.children, link);
    // A page that never comes leaves the line free to be pressed again.
    var mine = going;
    setTimeout(function () {
      if (going === mine) arrives();
    }, 15000);
  });
  window.addEventListener('pageshow', function (event) {
    if (event.persisted) arrives();
  });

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
          mouse: mouse,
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
    var pointed = Boolean(left) && inMenu(left.mouse);
    if (pointed) mouse = left.mouse;
    if (side) {
      if (left && left.side > 0) side.scrollTop = left.side;
      // The page one is on is in view, wherever the menu was left.
      var at = side.querySelector('.nv[aria-current=page]');
      if (at && at.offsetParent && !pointed) {
        var box = side.getBoundingClientRect();
        var row = at.getBoundingClientRect();
        if (row.bottom > box.bottom) side.scrollTop += row.bottom - box.bottom + 8;
        else if (row.top < box.top) side.scrollTop -= box.top - row.top + 60;
      }
    }
    if (!left || left.path === location.pathname) return;
    var stay = [];
    if (pointed) {
      each('.grp', function (d) {
        if (!d.classList.contains('grp-here') && left.open.indexOf(d.dataset.g) !== -1) stay.push(d);
      });
      shutLater(stay);
    }
    if (reduced) return;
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
        }, 280);
      } else if (d.dataset.g !== g && was && stay.indexOf(d) === -1) shut(d);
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
      }, MOVES_MS + 60);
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

  /** The browser calls a change that was skipped, or that a new press cut short, a failure. It is none. */
  function quietly(change) {
    [change.ready, change.finished, change.updateCallbackDone].forEach(function (done) {
      if (done) done.catch(function () {});
    });
  }
  window.addEventListener('unhandledrejection', function (event) {
    // One that was cut short before this page could take hold of it says so here.
    if (event.reason && event.reason.name === 'InvalidStateError' && /^Transition was/.test(event.reason.message)) event.preventDefault();
  });
  if (carries) {
    window.addEventListener('pageswap', function (event) {
      writeDown();
      if (event.viewTransition) {
        quietly(event.viewTransition);
        root.classList.add('leaving');
      }
    });
    window.addEventListener('pagereveal', function (event) {
      root.classList.remove('leaving');
      wentBack = wayBack();
      // A page kept whole by the browser comes back with its old marks.
      if (arrived && event.viewTransition) arrived = false;
      if (event.viewTransition) {
        quietly(event.viewTransition);
        var left = null;
        try {
          left = JSON.parse(sessionStorage.getItem(KEY) || 'null');
        } catch (e) {
          /* private mode */
        }
        if (!left || left.path === location.pathname) {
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
