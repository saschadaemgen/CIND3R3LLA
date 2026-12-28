/*
 * The Admin Panel's script (CCB-S6-035, D-300). Served static under the strict page policy:
 * no inline script anywhere.
 *
 * Everything here ADDS to a page that already works without it:
 *
 *   - what opens is a <details> and opens by itself; this adds the slide and the second
 *     press that closes it;
 *   - every settings form has its own Save button; this gathers the changed settings of the
 *     page into one bar that counts them and saves them together, and asks before the page
 *     is left with changes unsaved;
 *   - the search is a form that leads to a results page; this shows the results under the
 *     top bar while typing.
 */
(function () {
  'use strict';

  var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var MOVE = 560;

  function all(selector, root) {
    return Array.prototype.slice.call((root || document).querySelectorAll(selector));
  }

  /* ── What opens and closes ─────────────────────────────────────────────── */

  function openDz(d) {
    if (d.open && d.classList.contains('on')) return;
    d.open = true;
    // One frame with `open` and without `on`, so the row has a height of 0 to slide from.
    void d.offsetHeight;
    requestAnimationFrame(function () {
      d.classList.add('on');
    });
  }

  function closeDz(d) {
    if (!d.open) return;
    d.classList.remove('on');
    var body = null;
    for (var i = 0; i < d.children.length; i++) {
      if (d.children[i].classList.contains('dzc')) body = d.children[i];
    }
    if (reduced || !body) {
      d.open = false;
      return;
    }
    var finished = false;
    var finish = function () {
      if (finished) return;
      finished = true;
      body.removeEventListener('transitionend', onEnd);
      if (!d.classList.contains('on')) d.open = false;
    };
    var onEnd = function (event) {
      if (event.target === body) finish();
    };
    body.addEventListener('transitionend', onEnd);
    setTimeout(finish, MOVE + 80);
  }

  function toggleDz(d) {
    if (d.open && d.classList.contains('on')) closeDz(d);
    else openDz(d);
  }

  function bindDz(d) {
    if (d.dzBound) return;
    d.dzBound = true;
    if (d.open) d.classList.add('on');
    var summary = d.querySelector('summary');
    if (summary) {
      summary.addEventListener('click', function (event) {
        event.preventDefault();
        toggleDz(d);
      });
    }
    // The browser opens a closed <details> by itself when a search in the page or an
    // address with a #fragment leads into it. It then needs its slide state too.
    d.addEventListener('toggle', function () {
      if (d.open && !d.classList.contains('on')) d.classList.add('on');
    });
  }
  all('details[data-dz]').forEach(bindDz);
  // A page's own script that puts new parts into it says so on the part around them.
  document.addEventListener('panel:new', function (event) {
    event.target.querySelectorAll('details[data-dz]').forEach(bindDz);
  });

  // A menu that hangs over the page closes when anything else is pressed.
  document.addEventListener('click', function (event) {
    all('details.bs[data-dz]').forEach(function (d) {
      if (d.open && !d.contains(event.target)) closeDz(d);
    });
  });

  /* ── A #fragment opens what it leads into ──────────────────────────────── */

  function reveal() {
    var id = decodeURIComponent(location.hash.replace(/^#/, ''));
    if (!id || id === 'menu') return;
    var target = document.getElementById(id);
    if (!target) {
      // Something that stood here and has moved: the page says where to.
      var moved = document.querySelector('a[data-moved="' + CSS.escape(id) + '"]');
      if (moved) location.replace(moved.href);
      return;
    }
    // What is on the way opens at once and does not slide: a long part still growing would push
    // the thing that was looked for off the screen again while the page scrolls to it.
    var node = target.parentElement;
    while (node) {
      if (node.tagName === 'DETAILS' && node.hasAttribute('data-dz') && !(node.open && node.classList.contains('on'))) {
        node.classList.add('now');
        openDz(node);
        setTimeout(
          function (d) {
            d.classList.remove('now');
          },
          MOVE,
          node,
        );
      }
      node = node.parentElement;
    }
    all('.rw.sel').forEach(function (row) {
      row.classList.remove('sel');
    });
    setTimeout(
      function () {
        target.scrollIntoView({ block: 'center', behavior: reduced ? 'auto' : 'smooth' });
        if (target.classList.contains('rw')) target.classList.add('sel');
        var control = target.querySelector('input:not([type=hidden]), select, textarea, button');
        if (control && target.classList.contains('rw')) control.focus({ preventScroll: true });
      },
      reduced ? 0 : 60,
    );
  }
  window.addEventListener('hashchange', reveal);
  // The same link pressed again changes no address, and what it leads to may be closed by now.
  document.addEventListener('click', function (event) {
    var link = event.target.closest ? event.target.closest('a[href*="#"]') : null;
    if (link && link.hash.length > 1 && link.href === location.href) reveal();
  });
  if (location.hash) reveal();

  /* ── The menu on a narrow screen ───────────────────────────────────────── */

  var app = document.querySelector('[data-app]');
  var menuOpen = document.querySelector('[data-menu-open]');
  var menuClose = document.querySelector('[data-menu-close]');
  function setMenu(on) {
    if (!app) return;
    app.classList.toggle('menu', on);
    if (menuOpen) menuOpen.setAttribute('aria-expanded', on ? 'true' : 'false');
  }
  if (menuOpen) {
    menuOpen.setAttribute('role', 'button');
    menuOpen.addEventListener('click', function (event) {
      event.preventDefault();
      setMenu(!app.classList.contains('menu'));
      if (app.classList.contains('menu')) {
        var first = document.querySelector('.side a, .side summary');
        if (first) first.focus();
      }
    });
  }
  if (menuClose) {
    menuClose.addEventListener('click', function (event) {
      event.preventDefault();
      setMenu(false);
    });
  }

  // Where the sidebar was scrolled to, so it does not jump back up on every page.
  var sideScroll = document.querySelector('[data-side-scroll]');
  if (sideScroll) {
    try {
      var kept = Number(sessionStorage.getItem('panel-side-scroll') || '0');
      if (kept > 0) sideScroll.scrollTop = kept;
      // The page one is on is in view, wherever the menu was left.
      var at = sideScroll.querySelector('.nv[aria-current=page]');
      if (at && at.offsetParent) {
        var box = sideScroll.getBoundingClientRect();
        var row = at.getBoundingClientRect();
        if (row.bottom > box.bottom) sideScroll.scrollTop += row.bottom - box.bottom + 8;
        else if (row.top < box.top) sideScroll.scrollTop -= box.top - row.top + 60;
      }
      window.addEventListener('pagehide', function () {
        sessionStorage.setItem('panel-side-scroll', String(sideScroll.scrollTop));
      });
    } catch (e) {
      /* private mode */
    }
  }

  // The line in the menu: the browser carries it from one page to the next. One that cannot do
  // that gets the same movement here, from the length the line had on the page before.
  var rail = document.querySelector('.rail');
  try {
    var before = JSON.parse(sessionStorage.getItem('panel-rail') || 'null');
    if (rail) {
      var length = rail.offsetHeight;
      var g = rail.parentElement.dataset.g;
      if (document.documentElement.classList.contains('no-vt') && !reduced && rail.animate) {
        var from = before && before.g === g ? before.h : 0;
        if (from !== length) {
          rail.animate([{ height: from + 'px' }, { height: length + 'px' }], { duration: MOVE, easing: 'cubic-bezier(.32,.72,0,1)' });
        }
      }
      sessionStorage.setItem('panel-rail', JSON.stringify({ g: g, h: length }));
    } else sessionStorage.removeItem('panel-rail');
  } catch (e) {
    /* private mode: the line is simply there */
  }

  /* ── A box that needs another one ticked first: data-needs="its name" ──── */

  all('input[data-needs]').forEach(function (box) {
    var first = box.form && box.form.elements.namedItem(box.dataset.needs);
    if (!(first instanceof HTMLInputElement)) return;
    var follow = function () {
      box.disabled = !first.checked;
    };
    first.addEventListener('change', follow);
    follow();
  });

  /* ── A step that asks first: data-confirm="the question" ───────────────── */

  document.addEventListener(
    'click',
    function (event) {
      var button = event.target instanceof Element ? event.target.closest('[data-confirm]') : null;
      if (!button) return;
      if (!window.confirm(button.getAttribute('data-confirm') || 'Are you sure?')) {
        event.preventDefault();
        event.stopPropagation();
      }
    },
    true,
  );

  /* ── The save bar ──────────────────────────────────────────────────────── */

  var bar = document.querySelector('[data-savebar]');
  var forms = all('form[data-save]');
  var saving = false;

  function csrf() {
    return document.body.dataset.csrf || '';
  }

  function controlsOf(form) {
    return Array.prototype.filter.call(form.elements, function (el) {
      if (!el.name || el.disabled) return false;
      if (el.type === 'hidden' || el.type === 'submit' || el.type === 'button' || el.type === 'file') return false;
      return true;
    });
  }

  function valueOf(el) {
    if (el.type === 'checkbox' || el.type === 'radio') return el.checked ? '1' : '0';
    if (el.tagName === 'SELECT' && el.multiple) {
      return Array.prototype.filter
        .call(el.options, function (o) {
          return o.selected;
        })
        .map(function (o) {
          return o.value;
        })
        .join('\n');
    }
    return el.value;
  }

  function rowOf(el) {
    return el.closest ? el.closest('.rw') : null;
  }

  // What the panel ships with, when the row knows it: the control carries data-default.
  function noteDefault(el) {
    if (!el.hasAttribute('data-default')) return;
    var row = rowOf(el);
    var note = row ? row.querySelector('.df') : null;
    if (!note) return;
    var def = el.getAttribute('data-default');
    var now = el.type === 'checkbox' ? (el.checked ? '1' : '0') : el.value;
    note.classList.toggle('on', now !== def);
  }

  function dirtyControls() {
    var list = [];
    forms.forEach(function (form) {
      var seenRadio = {};
      controlsOf(form).forEach(function (el) {
        if (el.dataset.initial === undefined) return;
        if (valueOf(el) === el.dataset.initial) return;
        if (el.type === 'radio') {
          if (seenRadio[el.name]) return;
          seenRadio[el.name] = true;
        }
        list.push(el);
      });
    });
    return list;
  }

  function showBar(text, error) {
    if (!bar) return;
    var label = bar.querySelector('[data-save-text]');
    var err = bar.querySelector('[data-save-error]');
    if (label) label.textContent = text;
    if (err) {
      err.textContent = error || '';
      err.hidden = !error;
    }
    bar.classList.add('on');
  }

  function refresh() {
    if (!bar) return;
    all('.chg.on').forEach(function (mark) {
      mark.classList.remove('on');
    });
    var dirty = dirtyControls();
    dirty.forEach(function (el) {
      var row = rowOf(el);
      var mark = row ? row.querySelector('.chg') : null;
      if (mark) mark.classList.add('on');
    });
    bar.dataset.dirty = String(dirty.length);
    if (dirty.length === 0) {
      if (!saving && !bar.dataset.note) bar.classList.remove('on');
      return;
    }
    delete bar.dataset.note;
    bar.classList.remove('sv-note');
    showBar(dirty.length === 1 ? '1 unsaved change' : dirty.length + ' unsaved changes', '');
  }

  function sectionName(form) {
    var section = form.closest('.sec');
    var heading = section ? section.querySelector('.bh') : null;
    return heading ? heading.textContent.trim() : 'this section';
  }

  async function stepUpIfNeeded(force) {
    if (!force && document.body.dataset.stepupRequired !== '1') return;
    if (!window.CinderellaAuth || !window.CinderellaAuth.stepUp) {
      throw new Error('This change needs your passkey again, and the passkey script did not load.');
    }
    await window.CinderellaAuth.stepUp();
  }

  async function postForm(form) {
    var send = function () {
      return fetch(form.getAttribute('action') || location.pathname, {
        method: 'POST',
        headers: { 'x-csrf-token': csrf(), 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams(new FormData(form)).toString(),
        credentials: 'same-origin',
        redirect: 'follow',
      });
    };
    var res = await send();
    if (res.status === 403 && res.headers.get('x-step-up-required') === '1') {
      await stepUpIfNeeded(true);
      res = await send();
    }
    if (!res.ok) {
      var why = '';
      try {
        var text = await res.text();
        var parsed = text.charAt(0) === '{' ? JSON.parse(text) : null;
        if (parsed && parsed.error) why = String(parsed.error);
        else {
          var doc = new DOMParser().parseFromString(text, 'text/html');
          var said = doc.querySelector('[data-error], .nb-warn .nbt, .nt');
          if (said) why = said.textContent.trim();
        }
      } catch (e) {
        /* the status says enough */
      }
      throw new Error(sectionName(form) + ': ' + (why || 'the server answered ' + res.status));
    }
    // A handler that refuses a value sends the page back, and the reason with it.
    var refused = res.headers.get('x-not-done');
    if (refused) throw new Error(sectionName(form) + ': ' + decodeURIComponent(refused));
  }

  async function saveAll() {
    if (saving) return;
    var dirty = dirtyControls();
    if (dirty.length === 0) return;
    var dirtyForms = [];
    dirty.forEach(function (el) {
      if (el.form && dirtyForms.indexOf(el.form) === -1) dirtyForms.push(el.form);
    });
    saving = true;
    var go = bar ? bar.querySelector('[data-save-go]') : null;
    if (go) go.disabled = true;
    showBar('Saving ' + dirty.length + (dirty.length === 1 ? ' change' : ' changes'), '');
    var saved = 0;
    try {
      await stepUpIfNeeded(false);
      for (var i = 0; i < dirtyForms.length; i++) {
        await postForm(dirtyForms[i]);
        // What was sent is what is stored now, so it is no longer a change.
        controlsOf(dirtyForms[i]).forEach(function (el) {
          if (el.dataset.initial !== undefined && valueOf(el) !== el.dataset.initial) saved++;
          el.dataset.initial = valueOf(el);
        });
      }
      try {
        sessionStorage.setItem('panel-saved', String(saved));
      } catch (e) {
        /* private mode: the page reloads without the line */
      }
      location.reload();
    } catch (err) {
      saving = false;
      if (go) go.disabled = false;
      var left = dirtyControls().length;
      showBar(
        left === 1 ? '1 unsaved change' : left + ' unsaved changes',
        'Not saved. ' + (err && err.message ? err.message : 'The request failed.') + (saved > 0 ? ' ' + saved + ' other change(s) were saved.' : ''),
      );
    }
  }

  if (bar && forms.length > 0) {
    forms.forEach(function (form) {
      controlsOf(form).forEach(function (el) {
        el.dataset.initial = valueOf(el);
      });
      // Enter in a field saves the page's changes, through the same path as the bar.
      form.dataset.stepupDone = '1';
      form.addEventListener('submit', function (event) {
        event.preventDefault();
        if (dirtyControls().length === 0) {
          showBar('Nothing changed', '');
          bar.dataset.note = '1';
          setTimeout(function () {
            delete bar.dataset.note;
            refresh();
          }, 1800);
          return;
        }
        void saveAll();
      });
    });

    document.addEventListener('input', function (event) {
      var el = event.target;
      if (el && el.form && el.form.hasAttribute('data-save')) {
        noteDefault(el);
        refresh();
      }
    });
    document.addEventListener('change', function (event) {
      var el = event.target;
      if (el && el.form && el.form.hasAttribute('data-save')) {
        noteDefault(el);
        refresh();
      }
    });

    var goButton = bar.querySelector('[data-save-go]');
    if (goButton) goButton.addEventListener('click', saveAll);
    var discard = bar.querySelector('[data-save-discard]');
    if (discard) {
      discard.addEventListener('click', function () {
        dirtyControls().forEach(function (el) {
          if (el.type === 'checkbox' || el.type === 'radio') el.checked = el.dataset.initial === '1';
          else if (el.tagName === 'SELECT' && el.multiple) {
            var want = el.dataset.initial.split('\n');
            Array.prototype.forEach.call(el.options, function (o) {
              o.selected = want.indexOf(o.value) !== -1;
            });
          } else el.value = el.dataset.initial;
          noteDefault(el);
          el.dispatchEvent(new Event('panel:reset', { bubbles: true }));
        });
        // A radio group is reset through the one that was checked.
        forms.forEach(function (form) {
          controlsOf(form).forEach(function (el) {
            if (el.type === 'radio') el.checked = el.dataset.initial === '1';
          });
        });
        refresh();
      });
    }

    window.addEventListener('beforeunload', function (event) {
      if (saving || dirtyControls().length === 0) return;
      event.preventDefault();
      event.returnValue = '';
    });
  }

  /* ── The accent colour, shown while it is being chosen (System, Settings, Look) ── */

  var accents = document.querySelector('[data-accent-choice]');
  if (accents) {
    var root = document.documentElement;
    var own = document.querySelector('input[name=panelAccentOwn]');
    var picker = document.querySelector('[data-accent-pick]');
    var why = document.querySelector('[data-accent-why]');
    var asked = 0;
    var chosen = function () {
      var box = accents.querySelector('input:checked');
      return box ? (box.value === 'own' ? own.value.trim() : box.value) : '';
    };
    // Whether a colour can be used is the server's to say, so the rule exists once.
    var showAccent = function () {
      var value = chosen();
      var mine = ++asked;
      var whole = /^#[0-9a-f]{6}$/i.test(own.value.trim());
      if (whole) {
        accents.style.setProperty('--own', own.value.trim());
        picker.value = own.value.trim().toLowerCase();
      }
      if (value === '' || (value === own.value.trim() && !whole && value.length < 7)) {
        why.textContent = '';
        return;
      }
      fetch('/system/settings/accent?c=' + encodeURIComponent(value), { credentials: 'same-origin' })
        .then(function (res) {
          return res.json();
        })
        .then(function (said) {
          if (mine !== asked) return;
          why.textContent = said.why || '';
          if (!said.why) {
            root.style.setProperty('--ac', value);
            document.dispatchEvent(new Event('panel:accent'));
          }
        })
        .catch(function () {
          if (mine === asked) why.textContent = 'This colour could not be checked just now. Saving checks it again.';
        });
    };
    var takeOwn = function () {
      var box = accents.querySelector('input[value=own]');
      if (!box.checked) {
        box.checked = true;
        box.dispatchEvent(new Event('change', { bubbles: true }));
      } else showAccent();
    };
    accents.addEventListener('change', showAccent);
    own.addEventListener('input', takeOwn);
    picker.addEventListener('input', function () {
      own.value = picker.value.toUpperCase();
      own.dispatchEvent(new Event('input', { bubbles: true }));
    });
    // "Discard" puts the boxes back first; then the colour follows them.
    var back = document.querySelector('[data-save-discard]');
    if (back) back.addEventListener('click', showAccent);
    showAccent();
  }

  // "Saved" and "Not saved" in the address belong to the request that led here. Taken out of it
  // once shown, or the next save would reload the page with the old answer beside the new one.
  try {
    var here = new URL(location.href);
    if (here.searchParams.has('saved') || here.searchParams.has('error')) {
      here.searchParams.delete('saved');
      here.searchParams.delete('error');
      history.replaceState(history.state, '', here.pathname + here.search + here.hash);
    }
  } catch (e) {
    /* the address stays as it is */
  }

  // The line after a save: said once, then it slides away.
  if (bar) {
    try {
      var n = sessionStorage.getItem('panel-saved');
      if (n !== null) {
        sessionStorage.removeItem('panel-saved');
        bar.dataset.note = '1';
        bar.classList.add('sv-note');
        showBar(n === '1' ? '1 change saved' : n + ' changes saved', '');
        setTimeout(function () {
          delete bar.dataset.note;
          bar.classList.remove('sv-note');
          if (dirtyControls().length === 0) bar.classList.remove('on');
          else refresh();
        }, 2600);
      }
    } catch (e) {
      /* private mode */
    }
  }

  /* ── The search ────────────────────────────────────────────────────────── */

  var search = document.querySelector('[data-search]');
  if (search) {
    var input = search.querySelector('.qi');
    var sheet = document.querySelector('[data-search-sheet]');
    var results = document.querySelector('[data-search-results]');
    var scrim = document.querySelector('[data-search-close]');
    var index = null;
    var loading = null;
    var picked = -1;

    var load = function () {
      if (index) return Promise.resolve(index);
      if (!loading) {
        loading = fetch('/search/index.json', { credentials: 'same-origin' })
          .then(function (res) {
            if (!res.ok) throw new Error('search index ' + res.status);
            return res.json();
          })
          .then(function (data) {
            index = data;
            return data;
          })
          .catch(function () {
            loading = null;
            return null;
          });
      }
      return loading;
    };

    var score = function (entry, words) {
      var label = entry.label.toLowerCase();
      var hint = (entry.hint || '').toLowerCase();
      var path = entry.path.toLowerCase();
      var total = 0;
      for (var i = 0; i < words.length; i++) {
        var w = words[i];
        if (label.indexOf(w) === 0) total += 12;
        else if (label.indexOf(' ' + w) !== -1) total += 9;
        else if (label.indexOf(w) !== -1) total += 7;
        else if (hint.indexOf(w) !== -1) total += 3;
        else if (path.indexOf(w) !== -1) total += 2;
        else return 0;
      }
      if (entry.kind === 'Page') total += 2;
      return total;
    };

    var closeSheet = function () {
      sheet.classList.remove('on');
      scrim.classList.remove('on');
      picked = -1;
    };

    var line = function (text) {
      results.textContent = '';
      var none = document.createElement('span');
      none.className = 'sr mut';
      none.textContent = text;
      results.appendChild(none);
    };

    var render = function () {
      var q = input.value.trim().toLowerCase();
      if (q === '') {
        closeSheet();
        return;
      }
      sheet.classList.add('on');
      scrim.classList.add('on');
      if (!index) {
        line('Reading the pages');
        return;
      }
      var words = q.split(/\s+/);
      var hits = [];
      index.entries.forEach(function (entry) {
        var s = score(entry, words);
        if (s > 0) hits.push({ entry: entry, s: s });
      });
      hits.sort(function (a, b) {
        return b.s - a.s;
      });
      hits = hits.slice(0, 12);
      picked = -1;
      if (hits.length === 0) {
        line('Nothing is called that. Try another word.');
        return;
      }
      results.textContent = '';
      hits.forEach(function (hit, i) {
        var a = document.createElement('a');
        a.className = 'sr';
        a.href = hit.entry.href;
        a.setAttribute('role', 'option');
        a.id = 'search-hit-' + i;
        var name = document.createElement('span');
        name.className = 'srn';
        name.textContent = hit.entry.label;
        var kind = document.createElement('span');
        kind.className = 'srk';
        kind.textContent = hit.entry.kind;
        var path = document.createElement('span');
        path.className = 'srp';
        path.textContent = hit.entry.path + (hit.entry.hint ? '. ' + hit.entry.hint : '');
        a.appendChild(name);
        a.appendChild(kind);
        a.appendChild(path);
        a.addEventListener('click', function () {
          // A hit on this very page only changes the #fragment; the sheet has to go by itself.
          closeSheet();
          input.blur();
        });
        results.appendChild(a);
      });
    };

    var pick = function (step) {
      var items = all('a.sr', results);
      if (items.length === 0) return;
      picked = (picked + step + items.length) % items.length;
      items.forEach(function (item, i) {
        item.setAttribute('aria-selected', i === picked ? 'true' : 'false');
      });
      items[picked].scrollIntoView({ block: 'nearest' });
      input.setAttribute('aria-activedescendant', items[picked].id);
    };

    input.setAttribute('role', 'combobox');
    input.setAttribute('aria-autocomplete', 'list');
    input.addEventListener('focus', function () {
      void load().then(function () {
        if (document.activeElement === input) render();
      });
    });
    input.addEventListener('input', function () {
      render();
      void load().then(render);
    });
    input.addEventListener('keydown', function (event) {
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        pick(1);
      } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        pick(-1);
      } else if (event.key === 'Escape') {
        input.value = '';
        closeSheet();
      } else if (event.key === 'Enter') {
        var items = all('a.sr', results);
        if (sheet.classList.contains('on') && items.length > 0) {
          event.preventDefault();
          items[picked === -1 ? 0 : picked].click();
        }
      }
    });
    scrim.addEventListener('click', function () {
      input.value = '';
      closeSheet();
    });
    document.addEventListener('keydown', function (event) {
      if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey) return;
      var el = document.activeElement;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable)) return;
      event.preventDefault();
      input.focus();
    });
  }

  document.addEventListener('keydown', function (event) {
    if (event.key !== 'Escape') return;
    setMenu(false);
    all('details.bs[data-dz]').forEach(closeDz);
  });
})();
