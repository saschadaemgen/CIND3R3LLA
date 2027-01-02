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
  var MOVE = 260;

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
    // A group of the menu that is just closing is still open and no longer on.
    if (d.open && !d.classList.contains('dz-out')) d.classList.add('on');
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
      if (d.open && !d.classList.contains('on') && !d.classList.contains('dz-out')) d.classList.add('on');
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
    var screen = target && target.closest('[data-add-screen]');
    if (screen) {
      openScreen(screen);
      return;
    }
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

  /* ── A box that needs another one ticked first: data-needs="its name" ──── */

  function needs() {
    all('input[data-needs]').forEach(function (box) {
      var first = box.form && box.form.elements.namedItem(box.dataset.needs);
      if (first instanceof HTMLInputElement) box.disabled = !first.checked;
    });
  }
  document.addEventListener('change', needs);
  needs();

  /* ── A picker shows the picture of what is chosen in it ────────────────── */

  function showFace(select) {
    var holder = select.closest('.fw');
    if (!holder || !select.querySelector('option[data-letter]')) return;
    var old = holder.querySelector('.face');
    if (old) old.remove();
    var option = select.selectedOptions[0];
    if (!option || !option.hasAttribute('data-letter')) return;
    var src = option.getAttribute('data-face');
    var face = document.createElement(src ? 'img' : 'span');
    face.className = 'face face-s';
    if (src) {
      face.src = src;
      face.alt = '';
    } else {
      face.textContent = option.getAttribute('data-letter');
      face.setAttribute('aria-hidden', 'true');
    }
    holder.appendChild(face);
  }
  ['change', 'panel:reset'].forEach(function (type) {
    document.addEventListener(type, function (event) {
      if (event.target instanceof HTMLSelectElement) showFace(event.target);
    });
  });
  all('select').forEach(showFace);

  /* ── A step that asks first (CCB-S6-047) ───────────────────────────────────

     The button slides aside in its place and turns into the answer; the question slides into the
     row's own line. What the button carries is written by src/web/panel/ask.ts. */

  var ANSWER = 9000;
  // The second press of a double click says so itself (its detail is 2). This is for a key held down.
  var TOO_SOON = 300;
  var SLIDE = 280;
  var asking = null;
  var said = null;

  function later(ms, fn) {
    return setTimeout(fn, reduced ? Math.min(ms, 60) : ms);
  }

  /**
   * The slide between a button and its answers. The view is as wide as what stands in it, and stays
   * so when that gets another width: a narrower window lays the answers out anew (CCB-S6-062).
   */
  function slider(view, track, a, b) {
    var open = false;
    var wide = 0;
    function lay() {
      wide = (open ? b : a).offsetWidth;
      view.style.width = wide + 'px';
      track.style.transform = open ? 'translateX(' + (a.offsetLeft - b.offsetLeft) + 'px)' : '';
    }
    var sizes = new ResizeObserver(function () {
      if ((open ? b : a).offsetWidth === wide) return;
      // It follows the window at once and does not slide after it.
      view.style.transition = track.style.transition = 'none';
      lay();
      void view.offsetWidth;
      view.style.transition = track.style.transition = '';
    });
    sizes.observe(a);
    sizes.observe(b);
    return {
      show: function (answers) {
        open = answers;
        lay();
      },
      end: function () {
        sizes.disconnect();
      },
    };
  }

  /**
   * Questions that are sliding shut. Their buttons go back to their place when that is over. A new
   * question about one of these buttons ends it at once and completely, or it would be built inside
   * the old one and go with it.
   */
  var shutting = [];
  function shutSoon(holds, finish) {
    var it = {
      holds: holds,
      end: function () {
        if (shutting.indexOf(it) === -1) return;
        shutting.splice(shutting.indexOf(it), 1);
        clearTimeout(it.timer);
        finish();
      },
    };
    shutting.push(it);
    it.timer = later(SLIDE, it.end);
  }
  function endShutting(what) {
    shutting.slice().forEach(function (it) {
      if (!what || it.holds(what)) it.end();
    });
  }

  /** For somebody who does not see the row change. */
  function announce(text) {
    if (!said) {
      said = document.createElement('div');
      said.className = 'vh';
      said.setAttribute('role', 'status');
      document.body.appendChild(said);
    }
    said.textContent = '';
    setTimeout(function () {
      said.textContent = text;
    }, 60);
  }

  /** The line the question goes into: the row's own, one under a table's row, or one above the buttons. */
  function lineFor(button) {
    var line = document.createElement('span');
    var tr = button.closest('tr');
    if (tr) {
      if (tr.nextElementSibling && tr.nextElementSibling.classList.contains('ask-tr')) tr.nextElementSibling.remove();
      var under = document.createElement('tr');
      under.className = 'ask-tr';
      var cell = document.createElement('td');
      cell.colSpan = tr.cells.length;
      line.className = 'ask-l';
      cell.appendChild(line);
      under.appendChild(cell);
      tr.after(under);
      return { el: line, row: tr, own: under };
    }
    var row = button.closest('.rw');
    var channel = row ? null : button.closest('.ch');
    if (channel) return { el: channel.querySelector('.ch-w'), row: channel, own: null };
    var text = row ? row.querySelector('.rl') : null;
    if (text) {
      var own = null;
      var hint = text.querySelector('.rh');
      if (!hint) {
        hint = line;
        hint.className = 'rh';
        text.appendChild(hint);
        own = hint;
      }
      return { el: hint, row: row, own: own };
    }
    var holder = button.closest('.sa, .pb-acts, .pb-inline') || button.form || button;
    var before = holder.previousElementSibling;
    if (before && before.classList.contains('ask-l')) before.remove();
    line.className = 'ask-l ask-free';
    holder.before(line);
    return { el: line, row: line, own: line };
  }

  /** Changes what a line says; the row grows or shrinks with it. */
  function words(line, nodes, kind) {
    var before = line.offsetHeight;
    var span = document.createElement('span');
    span.className = 'ask-w' + (kind ? ' ask-' + kind : '');
    nodes.forEach(function (node) {
      span.appendChild(node);
    });
    line.textContent = '';
    line.appendChild(span);
    if (reduced || !line.animate) return;
    var after = line.offsetHeight;
    line.classList.add('ask-grows');
    line.animate([{ height: before + 'px' }, { height: after + 'px' }], { duration: 260, easing: 'cubic-bezier(.32,.72,0,1)' }).onfinish = function () {
      line.classList.remove('ask-grows');
    };
    span.animate([{ opacity: 0.5, transform: 'translateX(12px)' }, { opacity: 1, transform: 'none' }], {
      duration: 260,
      easing: 'cubic-bezier(.2,.75,.2,1)',
    });
  }

  function textNode(text) {
    return [document.createTextNode(text)];
  }

  /** What is gone closes, so that what stood below it moves up instead of jumping. */
  function closeAway(el, then) {
    if (!el || reduced || !el.animate) {
      if (el) el.hidden = true;
      then();
      return;
    }
    var how = { duration: 260, easing: 'cubic-bezier(.32,.72,0,1)', fill: 'forwards' };
    if (el.tagName === 'TR') {
      var rows = [el];
      if (el.nextElementSibling && el.nextElementSibling.classList.contains('ask-tr')) rows.push(el.nextElementSibling);
      rows.forEach(function (tr) {
        Array.prototype.forEach.call(tr.cells, function (cell) {
          var inner = document.createElement('div');
          while (cell.firstChild) inner.appendChild(cell.firstChild);
          cell.appendChild(inner);
          inner.style.overflow = 'hidden';
          inner.animate([{ height: inner.offsetHeight + 'px', opacity: 1 }, { height: '0px', opacity: 0 }], how);
          cell.animate([{}, { paddingTop: '0px', paddingBottom: '0px' }], how);
        });
      });
    } else {
      el.style.overflow = 'hidden';
      el.style.minHeight = '0';
      el.animate(
        [
          { height: el.offsetHeight + 'px', opacity: 1 },
          { height: '0px', opacity: 0, paddingTop: '0px', paddingBottom: '0px', marginTop: '0px', borderWidth: '0px' },
        ],
        how,
      );
    }
    setTimeout(then, 280);
  }

  /** Something typed or changed and not sent yet. */
  function unsent(except) {
    if (dirtyControls().length > 0) return true;
    return all('main form:not([data-save], [data-switch]) :is(input, textarea)').some(function (el) {
      if (el.type === 'hidden' || el.disabled || (except && el.form === except) || el.closest('[data-add-screen]')) return false;
      return el.type === 'checkbox' || el.type === 'radio' ? el.checked !== el.defaultChecked : el.type === 'file' ? el.files.length > 0 : el.value !== el.defaultValue;
    });
  }

  /** What the server says about a step goes beside it. In the address it would be said a second time. */
  function plainAddress(to) {
    var url = new URL(to || location.href, location.href);
    ['saved', 'ok', 'notice', 'note', 'error', 'problem'].forEach(function (name) {
      url.searchParams.delete(name);
    });
    return url;
  }

  /** The open page becomes the one in `text`, where it stands. False when it cannot. */
  function takeIn(text, url, did, sent) {
    if (!window.PanelTake || !window.PanelDid) return false;
    if (asking) asking.drop();
    endShutting();
    var noted = window.PanelDid.note(did || {});
    if (!window.PanelTake.page(text, sent)) return false;
    history.replaceState(history.state, '', url.pathname + url.search);
    window.PanelDid.left = '';
    window.PanelDid.tell(noted);
    // Nothing on the page beside which the word could stand: the bar says it.
    if (window.PanelDid.left) sayInBar(window.PanelDid.left, 4000);
    return true;
  }

  /** It leads to another page, which says what was done in its own bar. */
  function leadTo(url, say) {
    leaveFor(function () {
      if (say && window.PanelDid) window.PanelDid.remember({ say: say, to: url.pathname });
      location.assign(url.href);
    });
  }

  /**
   * What an answer means for the open page: the page came with it and is taken over, or the step
   * leads somewhere else. Only when neither can be is the page asked for.
   */
  function follow(answer, did, sent) {
    var url = new URL(answer.to || location.href, location.href);
    if (url.pathname !== location.pathname) {
      leadTo(url, did && did.say);
      return Promise.resolve();
    }
    if (answer.page && takeIn(answer.page, plainAddress(url.href), did, sent)) return Promise.resolve();
    return readAgain(url.href, did, sent);
  }

  /** The page as it is now, asked for once and taken over. */
  async function readAgain(to, did, sent) {
    var url = plainAddress(to);
    if (url.pathname !== location.pathname) {
      leadTo(url, did && did.say);
      return;
    }
    try {
      var res = window.PanelTake.can() && await fetch(url.pathname + url.search, { credentials: 'same-origin', headers: { accept: 'text/html' } });
      if (res && res.ok && takeIn(await res.text(), url, did, sent)) return;
    } catch (e) {
      /* then the browser asks for it */
    }
    // Loading it anew would lose what is not saved. The step is done and says so beside itself.
    if (unsent(sent)) return;
    if (window.PanelDid) window.PanelDid.remember(did || {});
    history.replaceState(history.state, '', url.pathname + url.search);
    location.reload();
  }

  /** Why a page that is no answer to a script says no. */
  function whyOf(text) {
    var doc = new DOMParser().parseFromString(text, 'text/html');
    var line = doc.querySelector('[data-error], .nb-warn .nbt, .nt');
    return line ? line.textContent.trim() : '';
  }

  /** Sends a step. With `whole` the answer brings the page as it is afterwards. */
  async function sendAsked(action, body, whole) {
    onTheWay++;
    steps++;
    try {
      return await sendOne(action, body, whole);
    } finally {
      onTheWay--;
    }
  }
  var onTheWay = 0;
  var steps = 0;
  /** Something is asked, sent or being added right now: the page is not renewed under it. */
  function busy() {
    return onTheWay > 0 || saving || asking !== null || screen !== null || document.querySelector('.gr-asks, form[data-busy], .ask.q') !== null;
  }
  async function sendOne(action, body, whole) {
    var send = function () {
      return fetch(action, {
        method: 'POST',
        headers: { 'x-csrf-token': csrf(), 'content-type': 'application/x-www-form-urlencoded', 'x-panel-ask': whole && window.PanelTake.can() ? location.pathname : '1' },
        body: body,
        credentials: 'same-origin',
      });
    };
    await stepUpIfNeeded(false);
    var res = await send();
    if (res.status === 403 && res.headers.get('x-step-up-required') === '1') {
      await stepUpIfNeeded(true);
      res = await send();
    }
    var text = await res.text();
    var head = res.headers.get('x-panel-answer');
    var answer = null;
    try {
      answer = JSON.parse(head ? decodeURIComponent(head) : text);
      if (head) answer.page = text;
    } catch (e) {
      /* a page of its own: the step was done and has nothing to add, or it says why not */
    }
    if (!res.ok) throw new Error((answer && answer.error) || whyOf(text) || 'The server answered ' + res.status + '.');
    if (answer && answer.refused) throw new Error(answer.refused);
    return answer || {};
  }

  function ask(button) {
    var form = button.form;
    if (!form || !form.reportValidity()) return;
    if (asking) asking.back(false);
    endShutting(button);

    var question = button.getAttribute('data-ask').replace(/\{(\w+)\}/g, function (whole, name) {
      var el = form.elements.namedItem(name);
      if (!el) return whole;
      return (el.selectedOptions ? el.selectedOptions[0].textContent : el.value).replace(/\s+/g, ' ').trim();
    });
    var place = lineFor(button);
    var line = place.el;
    var kept = Array.prototype.slice.call(line.childNodes);
    if (line.askKept) kept = line.askKept;
    line.askKept = kept;

    var box = document.createElement('span');
    box.className = 'ask';
    var view = document.createElement('span');
    view.className = 'ask-v';
    var track = document.createElement('span');
    track.className = 'ask-t';
    var a = document.createElement('span');
    a.className = 'ask-a';
    var b = document.createElement('span');
    b.className = 'ask-b';
    b.setAttribute('role', 'group');
    b.setAttribute('aria-label', question);
    var small = button.classList.contains('bt-s') ? ' bt-s' : '';
    var yes = document.createElement('button');
    yes.type = 'button';
    yes.className = 'bt yes' + small;
    var run = document.createElement('span');
    run.className = 'run';
    yes.appendChild(run);
    yes.appendChild(document.createTextNode(button.getAttribute('data-yes')));
    var no = document.createElement('button');
    no.type = 'button';
    no.className = 'bt b2 no' + small;
    no.textContent = 'Keep it';
    var left = document.createElement('span');
    left.className = 'left';
    no.appendChild(left);
    b.appendChild(yes);
    b.appendChild(no);
    button.before(box);
    a.appendChild(button);
    track.appendChild(a);
    track.appendChild(b);
    view.appendChild(track);
    box.appendChild(view);

    var began = performance.now();
    var working = false;
    var over = false;
    var timer = 0;

    var slide = slider(view, track, a, b);
    function unwrap() {
      slide.end();
      if (!box.isConnected) return;
      box.before(button);
      box.remove();
    }
    /** The button again. `say` is left standing where the question stood; without it the old line is. */
    function back(focus, say, kind) {
      if (over) return;
      over = true;
      clearTimeout(timer);
      if (asking === self) asking = null;
      box.classList.remove('q');
      place.row.classList.remove('asking');
      button.inert = false;
      slide.show(false);
      if (say) words(line, textNode(say), kind);
      else if (!place.own) {
        words(line, kept, '');
        line.askKept = null;
      } else words(line, [], '');
      // The row, or what is in it: another step of the same row uses the same line.
      shutSoon(
        function (other) {
          return other === button || place.row.contains(other);
        },
        function () {
          var had = focus || box.contains(document.activeElement);
          unwrap();
          if (!say && place.own) place.own.remove();
          if (had) button.focus({ preventScroll: true });
        },
      );
      if (focus) button.focus({ preventScroll: true });
    }
    /** Gone at once: the page is about to become another one, and this is no part of it. */
    function drop() {
      over = true;
      clearTimeout(timer);
      if (asking === self) asking = null;
      place.row.classList.remove('asking');
      button.inert = false;
      unwrap();
      if (place.own) place.own.remove();
      else {
        line.textContent = '';
        kept.forEach(function (node) {
          line.appendChild(node);
        });
        line.askKept = null;
      }
    }
    var self = { back: back, drop: drop, working: function () { return working; } };
    asking = self;

    view.style.width = a.offsetWidth + 'px';
    void view.offsetWidth;
    box.classList.add('q');
    place.row.classList.add('asking');
    button.inert = true;
    slide.show(true);
    words(line, textNode(question), 'q');
    if (!line.id) line.id = 'ask-line-' + Math.round(began);
    no.setAttribute('aria-describedby', line.id);
    no.focus({ preventScroll: true });
    box.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    timer = setTimeout(function () {
      back(box.contains(document.activeElement));
    }, ANSWER);

    // The second press of a double click, and a key held down, are not an answer.
    function tooSoon() {
      return performance.now() - began < TOO_SOON;
    }
    no.addEventListener('click', function (event) {
      if (!tooSoon() && event.detail < 2 && !working) back(true);
    });
    yes.addEventListener('click', async function (event) {
      if (tooSoon() || event.detail > 1 || working || over) return;
      working = true;
      clearTimeout(timer);
      box.classList.add('works');
      no.disabled = true;
      yes.setAttribute('aria-busy', 'true');
      var data = new FormData(form);
      data.delete('_ask');
      data.set('confirmed', 'yes');
      try {
        done(await sendAsked(button.getAttribute('formaction') || form.getAttribute('action') || location.pathname, new URLSearchParams(data).toString(), true));
      } catch (err) {
        var why = err && err.message ? err.message : 'It could not be done.';
        working = false;
        back(true, why, 'bad');
        announce(why);
      }
    });

    /** The page goes on at once. Only the word about it stays, for as long as it takes to read. */
    function done(answer) {
      var word = button.getAttribute('data-done');
      var say = answer.said || word + '.';
      announce(say);
      var gone = button.getAttribute('data-gone');
      var thing = gone && button.closest(gone);
      drop();
      if (new URL(answer.to || location.href, location.href).pathname !== location.pathname || !thing || !window.PanelDid) {
        void follow(answer, { at: button, say: say }, form).then(function () {
          if (button.isConnected && document.activeElement === document.body) button.focus({ preventScroll: true });
        });
        return;
      }
      // What is gone closes where it stood, and the word stands in its place until it was read.
      var around = [];
      for (var up = thing.parentElement; up && up !== document.body; up = up.parentElement) around.push(up);
      var line = window.PanelDid.inPlaceOf(thing, say);
      thing.setAttribute('data-apart', '');
      thing.removeAttribute('id');
      thing.inert = true;
      closeAway(thing, function () {
        thing.remove();
      });
      setTimeout(
        function () {
          closeAway(line, function () {
            line.remove();
          });
        },
        Math.min(6000, Math.max(3000, say.length * 60)),
      );
      void follow(answer, {}, form).then(function () {
        if (line.isConnected) return;
        // What it stood in is gone as well: beside the next thing around it that is still there.
        var there = around.find(function (el) {
          return el.isConnected;
        });
        var word = there && !there.matches('[data-page-layer], main') ? window.PanelDid.word(there, say) : null;
        var r = word && word.getBoundingClientRect();
        // Where it cannot be seen from here, the bar at the foot of the window says it.
        if (!r || r.top < 64 || r.bottom > innerHeight) sayInBar(say, 4000);
      });
    }
  }

  document.addEventListener(
    'click',
    function (event) {
      var button = event.target instanceof Element ? event.target.closest('button[data-ask]') : null;
      if (!button || button.disabled) return;
      var unless = (button.getAttribute('data-ask-unless') || '').split('=');
      var field = unless[0] && button.form ? button.form.elements.namedItem(unless[0]) : null;
      if (field && field.value === unless[1]) {
        // Nothing changes, so there is nothing to ask, and the form says that it was not skipped.
        button.removeAttribute('name');
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      if (!asking || !asking.working()) ask(button);
    },
    true,
  );
  // Enter in a field of such a form is a press on its button.
  document.addEventListener(
    'submit',
    function (event) {
      var button = event.submitter;
      if (!button || !button.hasAttribute('data-ask') || button.name !== '_ask') return;
      event.preventDefault();
      event.stopPropagation();
      if (!asking || !asking.working()) ask(button);
    },
    true,
  );
  document.addEventListener('keydown', function (event) {
    if (event.key === 'Escape' && asking && !asking.working()) asking.back(true);
  });

  /* ── The save bar ──────────────────────────────────────────────────────── */

  var bar = document.querySelector('[data-savebar]');
  var forms = [];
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

  var valueOf = window.PanelTake.valueOf;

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
    all('.chg.on:not(.kept)').forEach(function (mark) {
      mark.classList.remove('on');
    });
    var dirty = dirtyControls();
    dirty.forEach(function (el) {
      var row = rowOf(el);
      var mark = row ? row.querySelector('.chg') : null;
      if (mark) {
        mark.textContent = 'unsaved';
        mark.classList.remove('kept');
        mark.classList.add('on');
      }
    });
    bar.dataset.dirty = String(dirty.length);
    if (leaving) {
      leaving.count(dirty.length);
      return;
    }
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
    // It holds for a while. When it no longer does, the server says so and it is asked again.
    document.body.dataset.stepupRequired = '0';
  }

  async function saveAll(then) {
    if (saving) return;
    var dirty = dirtyControls();
    if (dirty.length === 0) return;
    var dirtyForms = [];
    dirty.forEach(function (el) {
      if (el.form && dirtyForms.indexOf(el.form) === -1) dirtyForms.push(el.form);
    });
    var rows = [];
    dirty.forEach(function (el) {
      var row = rowOf(el);
      if (row && row.id && rows.indexOf(row.id) === -1) rows.push(row.id);
      // "Not saved" from the last time is about that time.
      if (row)
        all('.said-bad', row).forEach(function (line) {
          line.remove();
        });
    });
    saving = true;
    var go = bar ? bar.querySelector('[data-save-go]') : null;
    if (go) go.disabled = true;
    showBar('Saving ' + dirty.length + (dirty.length === 1 ? ' change' : ' changes'), '');
    var saved = 0;
    try {
      var answer = {};
      for (var i = 0; i < dirtyForms.length; i++) {
        var form = dirtyForms[i];
        var sent = controlsOf(form).map(function (el) {
          return [el, valueOf(el)];
        });
        try {
          // Only the last one brings the page along: it is the page after all of them.
          answer = await sendAsked(form.getAttribute('action') || location.pathname, new URLSearchParams(new FormData(form)).toString(), i === dirtyForms.length - 1 && typeof then !== 'function');
        } catch (err) {
          throw new Error(sectionName(form) + ': ' + (err && err.message ? err.message : 'the request failed'));
        }
        // What was sent is what is stored now. What was changed meanwhile is a new change.
        sent.forEach(function (pair) {
          if (pair[0].dataset.initial !== undefined && pair[1] !== pair[0].dataset.initial) saved++;
          pair[0].dataset.initial = pair[1];
        });
      }
      saving = false;
      if (go) go.disabled = false;
      if (typeof then === 'function') {
        then();
        return;
      }
      sayInBar(saved === 1 ? '1 change saved' : saved + ' changes saved', 2600);
      void follow(answer, { kept: rows }, null);
    } catch (err) {
      saving = false;
      if (go) go.disabled = false;
      // What was saved before it is stored, and the page says so. What was not stays as it was typed.
      if (saved > 0) await readAgain(location.href, {}, null);
      var left = dirtyControls().length;
      // Beside the first setting that is still not kept, and not only in the bar.
      var first = dirtyControls()[0];
      if (first && window.PanelDid && rowOf(first)) window.PanelDid.word(rowOf(first), 'Not saved. ' + (err && err.message ? err.message : 'The request failed.'), true);
      showBar(
        left === 1 ? '1 unsaved change' : left + ' unsaved changes',
        'Not saved. ' + (err && err.message ? err.message : 'The request failed.') + (saved > 0 ? ' ' + saved + ' other change(s) were saved.' : ''),
      );
    }
  }

  /** A line in the bar that goes by itself. A change made meanwhile takes its place. */
  function sayInBar(text, ms) {
    // A question that stands there is not talked over.
    if (!bar || leaving) return;
    bar.dataset.note = '1';
    bar.classList.add('sv-note');
    showBar(text, '');
    clearTimeout(bar.noteTimer);
    bar.noteTimer = setTimeout(function () {
      delete bar.dataset.note;
      bar.classList.remove('sv-note');
      refresh();
    }, ms);
  }

  /** What the settings forms of the page hold is what is stored, until somebody changes it. */
  function readForms() {
    forms = all('form[data-save]');
    forms.forEach(function (form) {
      controlsOf(form).forEach(function (el) {
        if (el.dataset.initial === undefined) el.dataset.initial = valueOf(el);
      });
      form.dataset.stepupDone = '1';
    });
  }
  if (bar) {
    readForms();
    // Enter in a field saves the page's changes, through the same path as the bar.
    document.addEventListener('submit', function (event) {
      if (!(event.target instanceof HTMLFormElement) || !event.target.hasAttribute('data-save')) return;
      event.preventDefault();
      if (dirtyControls().length === 0) sayInBar('Nothing changed', 1800);
      else void saveAll();
    });
    document.addEventListener('panel:taken', function () {
      readForms();
      needs();
      all('select').forEach(showFace);
      dirtyControls().forEach(noteDefault);
      if (dirtyControls().length > 0 || !bar.dataset.note) refresh();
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
    if (goButton) {
      goButton.addEventListener('click', function () {
        void saveAll();
      });
    }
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
      if (saving || goingAnyway || dirtyControls().length === 0) return;
      event.preventDefault();
      event.returnValue = '';
    });
  }

  /* ── Leaving with something unsaved (CCB-S6-049) ───────────────────────────

     The bar asks, in the place of its two buttons. Closing the tab is the browser's to ask about:
     no page can put a question of its own in the place of that one. */

  var goingAnyway = false;
  var leaving = null;

  function leaveFor(go) {
    if (!bar || saving || goingAnyway || dirtyControls().length === 0) {
      go();
      return;
    }
    // It is asked already: only where it leads is another place now, and nothing is built anew.
    if (leaving) {
      leaving.to(go);
      return;
    }
    endShutting(bar);
    var label = bar.querySelector('[data-save-text]');
    var buttons = [bar.querySelector('[data-save-discard]'), bar.querySelector('[data-save-go]')];
    var before = document.activeElement;
    var box = document.createElement('span');
    box.className = 'ask';
    box.innerHTML = '<span class="ask-v"><span class="ask-t"><span class="ask-a"></span><span class="ask-b" role="group"></span></span></span>';
    var view = box.firstChild;
    var track = view.firstChild;
    var a = track.children[0];
    var b = track.children[1];
    buttons[0].before(box);
    buttons.forEach(function (x) {
      a.appendChild(x);
    });
    var make = function (text, cls, run) {
      var x = document.createElement('button');
      x.type = 'button';
      x.className = 'bt ' + cls;
      x.textContent = text;
      x.addEventListener('click', run);
      b.appendChild(x);
      return x;
    };
    var over = false;
    var slide = slider(view, track, a, b);
    var n = dirtyControls().length;
    var asks = function () {
      words(label, textNode((n === 1 ? '1 change is' : n + ' changes are') + ' not saved. Leave this page?'), 'q');
    };
    var stay = function (focus) {
      if (over) return;
      over = true;
      leaving = null;
      box.classList.remove('q');
      slide.show(false);
      words(label, [document.createTextNode('')], '');
      refresh();
      shutSoon(
        function (what) {
          return what === bar;
        },
        function () {
          slide.end();
          buttons.forEach(function (x) {
            box.before(x);
          });
          box.remove();
        },
      );
      if (focus && before && before.isConnected) before.focus({ preventScroll: true });
    };
    leaving = {
      stay: stay,
      /** Another entry was pressed. The words move once, so that it is seen that the press was heard. */
      to: function (elsewhere) {
        go = elsewhere;
        if (!b.contains(document.activeElement)) before = document.activeElement;
        asks();
        no.focus({ preventScroll: true });
      },
      /** Something else was changed meanwhile, or put back. */
      count: function (now) {
        if (now === n) return;
        n = now;
        if (n === 0) stay(false);
        else asks();
      },
    };
    make('Save and go', 'b1', function () {
      stay(false);
      void saveAll(go);
    });
    make('Leave without saving', 'b2', function () {
      goingAnyway = true;
      go();
    });
    var no = make('Stay', 'b2', function () {
      stay(true);
    });
    b.setAttribute('aria-label', 'Leave this page?');
    showBar('', '');
    view.style.width = a.offsetWidth + 'px';
    void view.offsetWidth;
    box.classList.add('q');
    slide.show(true);
    asks();
    if (!label.id) label.id = 'leave-line';
    no.setAttribute('aria-describedby', label.id);
    no.focus({ preventScroll: true });
  }

  document.addEventListener('keydown', function (event) {
    if (event.key === 'Escape' && leaving) leaving.stay(true);
  });
  document.addEventListener(
    'click',
    function (event) {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      var link = event.target instanceof Element ? event.target.closest('a[href]') : null;
      if (!link || link.hasAttribute('data-add') || (link.target && link.target !== '_self') || link.hasAttribute('download')) return;
      var url = new URL(link.href, location.href);
      if (url.origin !== location.origin || (url.pathname === location.pathname && url.search === location.search)) return;
      if (dirtyControls().length === 0) return;
      event.preventDefault();
      event.stopPropagation();
      leaveFor(function () {
        location.assign(url.href);
      });
    },
    true,
  );

  /* ── The full screen that adds something (CCB-S6-049) ──────────────────────

     The markup is src/web/panel/add.ts. It unfolds from its button and folds back into it. */

  var screen = null;
  var FOLD = 380;

  function screenOf(id) {
    return document.querySelector('[data-add-screen]#' + CSS.escape(id));
  }
  function unfoldFrom(el, button) {
    var r = button ? button.getBoundingClientRect() : null;
    // A button that was scrolled out of the window folds into the window's edge.
    var box = r && r.bottom > 0 && r.top < innerHeight ? [r.top, innerWidth - r.right, innerHeight - r.bottom, r.left] : [0, 0, innerHeight, 0];
    el.style.setProperty('--unfold', 'inset(' + box.map(function (n) { return Math.max(0, n) + 'px'; }).join(' ') + ')');
  }
  function settleIn(parts) {
    if (reduced) return;
    Array.prototype.forEach.call(parts, function (part, i) {
      part.style.setProperty('--n', String(Math.min(i, 9)));
      part.classList.remove('in');
      void part.offsetWidth;
      part.classList.add('in');
      part.addEventListener('animationend', function done(event) {
        if (event.target !== part) return;
        part.classList.remove('in');
        part.removeEventListener('animationend', done);
      });
    });
  }

  function openScreen(el, button) {
    if (screen) return;
    var from = button || document.querySelector('[data-add="' + CSS.escape(el.id) + '"]');
    document.body.appendChild(el);
    el.hidden = false;
    unfoldFrom(el, from);
    var app = document.querySelector('[data-app]');
    void el.offsetWidth;
    el.classList.add('on');
    if (app) app.inert = true;
    // The page keeps room for its scrollbar. That room goes, or the middle would not be the window's,
    // and the page behind gets it back so that it does not move.
    var room = innerWidth - document.documentElement.clientWidth;
    document.documentElement.classList.add('fs-open');
    document.body.style.paddingRight = room + 'px';
    screen = { el: el, from: from, app: app };
    el.dispatchEvent(new CustomEvent('panel:open', { bubbles: true, detail: { from: from } }));
    var page = el.querySelector('.pg.on');
    var form = page && page.querySelector('form');
    settleIn(form ? Array.prototype.slice.call(page.children, 0, -1).concat(Array.prototype.slice.call(form.children)) : page ? page.children : []);
    var first = el.querySelector('.pg.on :is(input:not([type=hidden], [type=checkbox]), select, textarea)') || el.querySelector('.fs-x');
    setTimeout(
      function () {
        if (screen && screen.el === el && !el.contains(document.activeElement)) first.focus({ preventScroll: true });
      },
      reduced ? 0 : 200,
    );
  }

  /** Folds it back. Resolves when it is gone. */
  function closeScreen() {
    if (!screen) return Promise.resolve();
    var was = screen;
    screen = null;
    unfoldFrom(was.el, was.from);
    was.el.classList.remove('on');
    if (was.app) was.app.inert = false;
    document.documentElement.classList.remove('fs-open');
    document.body.style.paddingRight = '';
    if (was.from) was.from.focus({ preventScroll: true });
    was.el.dispatchEvent(new Event('panel:close', { bubbles: true }));
    return new Promise(function (ok) {
      setTimeout(
        function () {
          was.el.hidden = true;
          window.PanelTake.screen(was.el);
          ok();
        },
        reduced ? 0 : FOLD,
      );
    });
  }

  document.addEventListener('click', function (event) {
    var target = event.target instanceof Element ? event.target : null;
    var opener = target && target.closest('[data-add]');
    if (opener) {
      var el = screenOf(opener.getAttribute('data-add'));
      if (!el || event.metaKey || event.ctrlKey || event.shiftKey) return;
      event.preventDefault();
      openScreen(el, opener);
      return;
    }
    if (target && target.closest('[data-add-close]') && screen) {
      event.preventDefault();
      void closeScreen();
    }
  });
  document.addEventListener('keydown', function (event) {
    if (!screen) return;
    if (event.key === 'Escape' && !event.defaultPrevented) {
      void closeScreen();
      return;
    }
    if (event.key !== 'Tab') return;
    var stops = all('a[href], button, input:not([type=hidden]), select, textarea, summary', screen.el).filter(function (x) {
      return !x.disabled && !x.closest('[inert]') && x.getClientRects().length > 0 && getComputedStyle(x).visibility !== 'hidden';
    });
    if (stops.length === 0) return;
    var edge = event.shiftKey ? stops[0] : stops[stops.length - 1];
    if (document.activeElement === edge || !screen.el.contains(document.activeElement)) {
      event.preventDefault();
      (event.shiftKey ? stops[stops.length - 1] : stops[0]).focus();
    }
  });

  /* ── Any other step: sent from where it stands (CCB-S6-049) ────────────────

     A plain form used to lead to a new page, which began at its top. It is sent from here now, its
     answer stands beside it, and brings the page as it is afterwards (assets/panel-take.js). */

  function atWork(button, on) {
    if (!button) return;
    button.classList.toggle('works', on);
    if (on) {
      if (!button.querySelector('.run')) {
        var run = document.createElement('span');
        run.className = 'run';
        button.appendChild(run);
        void run.offsetWidth;
      }
      button.setAttribute('aria-busy', 'true');
    } else button.removeAttribute('aria-busy');
  }

  /** What a refusal is said in: the screen's own line, or beside what was pressed. */
  function refuse(form, button, why) {
    var line = form.querySelector('[data-add-error]');
    if (line) line.textContent = why;
    else if (window.PanelDid) window.PanelDid.bringIntoSight(window.PanelDid.word(button || form, why, true));
    announce(why);
  }

  async function press(form, button) {
    if (form.dataset.busy) return;
    form.dataset.busy = '1';
    var data = new FormData(form);
    if (button && button.name) data.append(button.name, button.value);
    var line = form.querySelector('[data-add-error]');
    if (line) line.textContent = '';
    atWork(button, true);
    var waits = form.dataset.waits && window.PanelDid ? window.PanelDid.word(button || form, form.dataset.waits) : null;
    if (waits) waits.className = 'said said-waits'; // Nothing is done yet, so no tick.
    var answer;
    try {
      answer = await sendAsked((button && button.getAttribute('formaction')) || form.getAttribute('action') || location.pathname, new URLSearchParams(data).toString(), true);
    } catch (err) {
      refuse(form, button, err && err.message ? err.message : 'It could not be done.');
      return;
    } finally {
      delete form.dataset.busy;
      atWork(button, false);
      if (waits) waits.remove();
    }
    if (!answer.to) {
      // Nothing was said about it: the page as it is now says the most.
      await readAgain(location.href, {}, form);
      return;
    }
    var say = answer.said || form.getAttribute('data-done') || 'Done';
    announce(say);
    var inScreen = screen && screen.el.contains(form);
    // It folds away while the page behind it goes on.
    if (inScreen) void closeScreen();
    void follow(answer, { at: inScreen ? null : button || form, say: say }, form);
  }

  document.addEventListener('submit', function (event) {
    var form = event.target;
    var button = event.submitter;
    if (event.defaultPrevented || !(form instanceof HTMLFormElement) || form.target) return;
    if (form.hasAttribute('data-save')) return;
    if (form.hasAttribute('data-plain') || (button && button.hasAttribute('data-plain'))) {
      if (document.body.dataset.stepupRequired !== '1') return;
      // Sent with the button that was pressed, or a preview would arrive as something else.
      event.preventDefault();
      stepUpIfNeeded(false).then(
        function () {
          form.requestSubmit(button || undefined);
        },
        function (err) {
          refuse(form, button, (err && err.message ? err.message : 'The passkey was not given') + '. Nothing was sent.');
        },
      );
      return;
    }
    if (form.method === 'post' && form.closest('main, [data-add-screen]')) {
      event.preventDefault();
      void press(form, button);
      return;
    }
    // Another bot, a search, a filter: it leaves the page.
    if (dirtyControls().length > 0) {
      event.preventDefault();
      leaveFor(function () {
        goingAnyway = true;
        form.requestSubmit(button || undefined);
      });
    }
  });
  /** auth.js asks for the passkey before a form is sent; what is sent from here asks for itself. */
  function mine(root) {
    all('form[method=post]', root).forEach(function (form) {
      if (form.closest('main, [data-add-screen]')) form.dataset.stepupDone = '1';
    });
  }
  mine(document);
  document.addEventListener('panel:new', function (event) {
    mine(event.target);
  });

  /** For the pages' own scripts. */
  window.Panel = {
    busy: busy,
    steps: function () {
      return steps;
    },
    send: sendAsked,
    words: words,
    readAgain: readAgain,
    openScreen: openScreen,
    closeScreen: closeScreen,
    settleIn: settleIn,
    announce: announce,
    leaveFor: leaveFor,
    unsent: unsent,
  };
  if (window.PanelDid && window.PanelDid.left) {
    announce(window.PanelDid.left);
    sayInBar(window.PanelDid.left, 4000);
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

  // Last, because it may open a full screen.
  if (location.hash) reveal();
})();
