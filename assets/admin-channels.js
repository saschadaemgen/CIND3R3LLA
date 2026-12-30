/*
 * The Channel Bridge page (CCB-S6-046, CCB-S6-049): what its forms gain from a script.
 *
 *   1. A switch between a channel and a group works at once. Its row says what now happens, the line
 *      to it lights up, and the channel's own words follow, all without the page moving.
 *   2. "Add a channel" reads the pasted link and shows the channel's name and picture before anything
 *      is joined, then stays with the joining until it is through or says why it is not.
 *   3. A channel that says "Connecting" changes by itself.
 *
 * Without it every switch has a Save button, adding is a form, and a row says to load the page again.
 */
(function () {
  'use strict';
  var STATE = '/abilities/channel-bridge/state.json';
  var EVERY = 2000;
  var Panel = window.Panel;
  var Did = window.PanelDid;
  if (!Panel || !Did) return;
  var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function all(selector, root) {
    return Array.prototype.slice.call((root || document).querySelectorAll(selector));
  }
  function wait(ms) {
    return new Promise(function (ok) {
      setTimeout(ok, ms);
    });
  }
  function text(value) {
    return [document.createTextNode(value)];
  }
  /** Says something else in a line, and moves only when it is something else. */
  function say(line, value) {
    if (line && line.textContent.trim() !== value.trim()) Panel.words(line, text(value), '');
  }

  /* ── The page as it is now, taken over part by part ────────────────────── */

  function readPage() {
    return fetch(location.pathname + location.search, { credentials: 'same-origin' })
      .then(function (res) {
        if (!res.ok) throw new Error(String(res.status));
        return res.text();
      })
      .then(function (body) {
        return new DOMParser().parseFromString(body, 'text/html');
      });
  }

  function replace(root, fresh, selector) {
    var here = root.querySelector(selector);
    var there = fresh.querySelector(selector);
    if (!here || !there || here.innerHTML === there.innerHTML) return;
    here.replaceWith(document.importNode(there, true));
  }

  /** One channel as the server draws it now. The switches stay what they are: they are pressed. */
  function takeOver(ch, fresh, but) {
    ch.className = fresh.className;
    ch.setAttribute('data-state', fresh.getAttribute('data-state'));
    say(ch.querySelector('.ch-w'), fresh.querySelector('.ch-w').textContent);
    replace(ch, fresh, '.ch-h > .face');
    if (!ch.querySelector('.ask')) replace(ch, fresh, '.ch-x');
    all('form.gr', fresh).forEach(function (there) {
      var here = document.getElementById(there.id);
      if (!here) {
        ch.querySelector('.go').appendChild(document.importNode(there, true));
        return;
      }
      if (here === but || here.dataset.at) return;
      var line = here.querySelector('[data-line]');
      var now = there.querySelector('[data-line]');
      line.className = now.className;
      say(line, now.textContent);
      replace(here, there, '[data-now]');
      here.querySelector('input[name=on]').checked = there.querySelector('input[name=on]').defaultChecked;
    });
    // What stands under Details is left alone while something in it is changed and not saved.
    if (!Panel.unsent()) replace(ch, fresh, '.ch-d > .dzc');
    ch.dispatchEvent(new Event('panel:new', { bubbles: true }));
  }

  function dots(page) {
    all('[data-wd]').forEach(function (dot) {
      var there = page.querySelector('[data-wd="' + CSS.escape(dot.getAttribute('data-wd')) + '"]');
      if (there) dot.toggleAttribute('data-on', there.hasAttribute('data-on'));
    });
  }

  /** `text` is the page an answer brought along. Without it the page is asked for. */
  function refresh(id, but, text) {
    return (text ? Promise.resolve(new DOMParser().parseFromString(text, 'text/html')) : readPage()).then(function (page) {
      var here = document.getElementById(id);
      var there = page.getElementById(id);
      if (here && there) takeOver(here, there, but);
      dots(page);
      return there;
    });
  }

  /* ── 1. The switches ───────────────────────────────────────────────────── */

  /** Posts from before would go out: how many, and what to do with them, in the group's own row. */
  function askOlder(row, ask) {
    var line = row.querySelector('[data-line]');
    var place = row.querySelector('[data-now]');
    Panel.words(line, text(ask.words), 'q');
    row.classList.add('gr-asks');
    place.textContent = '';
    return new Promise(function (ok) {
      function button(label, answer, cls) {
        var b = document.createElement('button');
        b.type = 'button';
        b.className = 'bt bt-s ' + cls;
        b.textContent = label;
        b.addEventListener('click', function () {
          done(answer);
        });
        place.appendChild(b);
        return b;
      }
      function done(answer) {
        row.removeEventListener('keydown', key);
        row.classList.remove('gr-asks');
        place.textContent = '';
        row.querySelector('input[name=on]').focus({ preventScroll: true });
        ok(answer);
      }
      function key(event) {
        if (event.key !== 'Escape') return;
        event.stopPropagation();
        done(null);
      }
      row.addEventListener('keydown', key);
      button(ask.bring, 'bring', 'b1');
      var leave = button(ask.leave, 'leave', 'b2');
      button(ask.keep, null, 'b2');
      Panel.settleIn(place.children);
      leave.focus({ preventScroll: true });
      Did.bringIntoSight(row);
    });
  }

  async function turn(row) {
    // A second press while the first is on its way is done after it.
    if (row.dataset.at) {
      row.dataset.again = '1';
      return;
    }
    row.dataset.at = '1';
    var box = row.querySelector('input[name=on]');
    var line = row.querySelector('[data-line]');
    var before = line.textContent;
    var wanted = box.checked;
    var failed = null;
    all('.said', row).forEach(function (old) {
      old.remove();
    });
    try {
      var data = new URLSearchParams(new FormData(row));
      var answer = await Panel.send(row.getAttribute('action'), data.toString(), true);
      while (answer.ask) {
        var choice = await askOlder(row, answer.ask);
        if (choice === null) {
          box.checked = false;
          break;
        }
        data.set('older', choice);
        answer = await Panel.send(row.getAttribute('action'), data.toString(), true);
      }
    } catch (err) {
      failed = err && err.message ? err.message : 'It could not be switched.';
      box.checked = !wanted;
    }
    delete row.dataset.at;
    if (row.dataset.again) {
      delete row.dataset.again;
      if (failed === null && box.checked !== wanted) return turn(row);
    }
    if (failed !== null) {
      line.classList.add('ch-warn');
      Panel.words(line, text(failed), 'bad');
      Panel.announce(failed);
      return;
    }
    try {
      var ch = row.closest('.ch');
      await refresh(ch.id, null, answer && answer.page);
      if (line.textContent === before && !box.checked) return;
      Panel.announce(row.querySelector('[data-line]').textContent);
    } catch (err) {
      location.reload();
    }
  }

  document.addEventListener('change', function (event) {
    var row = event.target instanceof Element && event.target.name === 'on' ? event.target.closest('form[data-switch]') : null;
    if (row) void turn(row);
  });
  // Enter in the switch would send the form the plain way.
  document.addEventListener(
    'submit',
    function (event) {
      if (!event.target.matches('form[data-switch]')) return;
      event.preventDefault();
      event.stopPropagation();
    },
    true,
  );

  /* ── 2. Adding a channel ───────────────────────────────────────────────── */

  var screen = document.querySelector('[data-add-screen]#add');
  var form = screen && screen.querySelector('form');
  if (form) adding();

  function adding() {
    var link = form.querySelector('[data-link]');
    var saidOfLink = form.querySelector('[data-link-said]');
    var parts = all('[data-found]', form);
    var first = all('input[name=into]', form).map(function (box) {
      return box.checked;
    });
    var lead = screen.querySelector('[data-add-step=form] .lead');
    var usual = lead ? lead.textContent : '';
    var step = screen.querySelector('[data-add-step=connecting]');
    var title = step.querySelector('[data-step-title]');
    var told = step.querySelector('[data-step-said]');
    var wrong = step.querySelector('[data-step-error]');
    var again = step.querySelector('[data-step-again]');
    var wire = step.querySelector('[data-wire]');
    var bot = told.getAttribute('data-bot');
    var found = null;
    var asked = 0;
    var timer = 0;
    /** The channel that is being joined, and a number that changes with every new try. */
    var joining = null;
    var run = 0;

    function show(on) {
      parts.forEach(function (part) {
        part.classList.toggle('on', on);
        part.inert = !on;
      });
    }
    function note(value, calm) {
      saidOfLink.textContent = value;
      saidOfLink.classList.toggle('err-calm', calm === true);
    }
    function face(name) {
      var el;
      if (found.picture) {
        el = document.createElement('img');
        el.src = found.picture;
        el.alt = '';
        el.addEventListener('error', function () {
          found.picture = null;
          el.replaceWith(face(name));
        });
      } else {
        el = document.createElement('span');
        el.textContent = found.letter;
        el.setAttribute('aria-hidden', 'true');
      }
      el.className = 'face';
      el.setAttribute(name, '');
      return el;
    }

    async function look() {
      var mine = ++asked;
      var value = link.value.trim();
      found = null;
      if (value === '') {
        note('');
        show(false);
        return;
      }
      // Only when it takes longer than a moment, so that a wrong link answers without a flicker.
      var slow = setTimeout(function () {
        if (mine === asked) note('Reading the link', true);
      }, 300);
      var answer;
      try {
        var res = await fetch('/bridge/look', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-csrf-token': document.body.dataset.csrf || '' },
          body: new URLSearchParams({ link: value, botProfileId: form.elements.namedItem('botProfileId').value }).toString(),
        });
        answer = await res.json();
        if (!res.ok) answer = { why: answer.error || 'The server answered ' + res.status + '.' };
      } catch (e) {
        answer = { why: 'The link could not be read just now. Try again.' };
      }
      clearTimeout(slow);
      if (mine !== asked) return;
      if (answer.why !== undefined) {
        note(answer.why);
        show(false);
        return;
      }
      found = answer;
      note('');
      form.querySelector('[data-found-name]').textContent = answer.name;
      var old = form.querySelector('[data-found-face]');
      if (old) old.replaceWith(face('data-found-face'));
      all('input[name=into]', form).forEach(function (box, i) {
        box.checked = answer.before ? answer.before.indexOf(Number(box.value)) !== -1 : first[i];
      });
      show(true);
      Panel.announce(answer.name + '. Where should its posts go?');
    }
    link.addEventListener('input', function () {
      clearTimeout(timer);
      asked++;
      timer = setTimeout(look, 200);
    });

    function groups() {
      return all('input[name=into]:checked', form).map(function (box) {
        return box.getAttribute('data-name');
      });
    }
    function listOf(names) {
      return names.length < 2 ? names.join('') : names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1];
    }

    /** From one step of the screen to the next: the old one goes, the new one settles in. */
    async function go(to) {
      var from = screen.querySelector('.pg.on');
      if (from === to) return;
      if (from.animate && !reduced) {
        await from.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 340, fill: 'forwards' }).finished;
      }
      from.classList.remove('on');
      from.getAnimations().forEach(function (a) {
        a.cancel();
      });
      to.classList.add('on');
      screen.scrollTop = 0;
      Panel.settleIn(to.children);
    }

    function failed(why) {
      wire.classList.remove('ok');
      wire.classList.add('off');
      title.textContent = 'Not connected';
      told.textContent = '';
      wrong.textContent = why;
      again.classList.add('on');
      again.inert = false;
      again.querySelector('[data-try-again]').focus({ preventScroll: true });
      Panel.announce('Not connected. ' + why);
    }

    async function follow() {
      var mine = ++run;
      while (mine === run) {
        await wait(1000);
        if (mine !== run) return;
        var now;
        try {
          var res = await fetch(STATE + location.search, { credentials: 'same-origin', headers: { accept: 'application/json' } });
          if (!res.ok) continue;
          now = await res.json();
        } catch (e) {
          continue;
        }
        if (mine !== run) return;
        var state = now.channels[joining];
        if (state === 'connecting') continue;
        if (state !== 'in') {
          failed(now.why[joining] || 'It did not get through. Most often a SimpleX server did not answer.');
          return;
        }
        wire.classList.add('ok');
        title.textContent = 'Connected';
        var to = groups();
        told.textContent = to.length > 0 ? 'New posts of ' + found.name + ' go into ' + listOf(to) + '.' : 'It goes nowhere yet. Switch a group on in the list.';
        Panel.settleIn([title, told]);
        await wait(1900);
        if (mine === run) void Panel.closeScreen();
        return;
      }
    }

    function connecting() {
      wire.classList.remove('ok', 'off');
      title.textContent = 'Connecting';
      told.textContent = bot + ' is joining ' + found.name + '. This takes up to two minutes.';
      wrong.textContent = '';
      again.classList.remove('on');
      again.inert = true;
    }

    form.addEventListener('submit', async function (event) {
      event.preventDefault();
      if (!found) {
        clearTimeout(timer);
        void look();
        return;
      }
      if (form.dataset.busy) return;
      form.dataset.busy = '1';
      var mine = ++run;
      step.querySelector('[data-wire-face]').replaceWith(face('data-wire-face'));
      connecting();
      try {
        var sent = Panel.send(form.getAttribute('action'), new URLSearchParams(new FormData(form)).toString());
        await go(step);
        title.focus({ preventScroll: true });
        var answer = await sent;
        joining = String(answer.groupId);
        // Closed before the answer was there: the list is read once it is.
        if (!screen.classList.contains('on')) Panel.readAgain(location.pathname + location.search);
        else if (mine === run) void follow();
      } catch (err) {
        if (screen.classList.contains('on')) failed(err && err.message ? err.message : 'It could not be done.');
      } finally {
        delete form.dataset.busy;
      }
    });

    again.querySelector('[data-try-again]').addEventListener('click', async function () {
      if (joining === null) {
        // Nothing was begun: the same link once more.
        form.requestSubmit();
        return;
      }
      connecting();
      try {
        var answer = await Panel.send('/bridge/channel/connect', new URLSearchParams({ botProfileId: form.elements.namedItem('botProfileId').value, groupId: joining }).toString());
        joining = new URL(answer.to, location.href).searchParams.get('open') || joining;
        void follow();
      } catch (err) {
        failed(err && err.message ? err.message : 'It could not be done.');
      }
    });

    screen.addEventListener('panel:open', function (event) {
      show(found !== null);
      again.inert = !again.classList.contains('on');
      var from = event.detail && event.detail.from;
      var name = from ? from.getAttribute('data-again') : null;
      if (lead) lead.textContent = name ? 'The chat program holds no link of ' + name + ' any more, so its link is needed once. Paste it here.' : usual;
    });
    screen.addEventListener('panel:close', function () {
      run++;
      if (joining === null) {
        // Nothing was begun: next time it starts with the link again.
        setTimeout(function () {
          step.classList.remove('on');
          form.closest('.pg').classList.add('on');
        }, 400);
        return;
      }
      setTimeout(
        function () {
          Panel.readAgain(location.pathname + location.search, {}, form).then(function () {
            // The next one begins with its own link.
            joining = null;
            found = null;
            show(false);
          });
        },
        reduced ? 0 : 400,
      );
    });
  }

  /* ── 3. A row that is connecting ───────────────────────────────────────── */

  function connectingRows() {
    return all('[data-channel][data-state="connecting"]');
  }

  function lookAgain() {
    setTimeout(async function () {
      var rows = connectingRows();
      if (rows.length === 0) {
        looking = false;
        return;
      }
      try {
        if (!document.hidden) {
          var res = await fetch(STATE + location.search, { credentials: 'same-origin', headers: { accept: 'application/json' } });
          var now = await res.json();
          for (var i = 0; i < rows.length; i++) {
            if (now.channels[rows[i].getAttribute('data-channel')] === 'connecting') continue;
            if (!(await refresh(rows[i].id, null))) location.reload();
            else {
              Did.light(rows[i]);
              Panel.announce(rows[i].querySelector('.ch-n').textContent + ': ' + rows[i].querySelector('.ch-w').textContent);
            }
          }
        }
      } catch (e) {
        /* The next look tries again. */
      }
      lookAgain();
    }, EVERY);
  }
  // One look at a time, also after the page was taken over with a new row in it.
  var looking = false;
  function look() {
    if (looking || connectingRows().length === 0) return;
    looking = true;
    lookAgain();
  }
  look();
  document.addEventListener('panel:taken', look);
})();
