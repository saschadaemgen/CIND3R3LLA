/*
 * What the Music pages gain from a script (CCB-S5-044, rewritten under CCB-S6-035).
 *
 * The pages themselves are written out by the server with real forms and real links: every
 * setting, every action and every list works with this file missing. It adds three things.
 *
 *   1. The play buttons. They hand a track, or a playlist as a queue, to the panel's own
 *      player (assets/admin-player.js), which only the operator hears.
 *   2. Adding files. The panel has no multipart reader, so a file is read here and sent as
 *      base64 in an ordinary field. Several files are sent one after the other, each as its
 *      own request, and the page says where it is.
 *   3. "Tick all shown" in the library.
 *
 * No inline script and no inline handler: the page policy forbids both.
 */
(function () {
  'use strict';

  /* ── 1. The play buttons ─────────────────────────────────────────────── */

  function player() {
    return window.CinPlayer || null;
  }

  function markPlaying() {
    var p = player();
    var now = p ? p.state() : null;
    document.querySelectorAll('[data-play-track]').forEach(function (b) {
      var mine = now !== null && now.on && String(now.tid) === b.getAttribute('data-play-track');
      if (mine) b.setAttribute('data-on', '');
      else b.removeAttribute('data-on');
    });
  }

  document.addEventListener('click', function (e) {
    var target = e.target instanceof Element ? e.target : null;
    if (!target) return;
    var p = player();

    var one = target.closest('[data-play-track]');
    if (one && p) {
      p.play({
        id: Number(one.getAttribute('data-play-track')),
        title: one.getAttribute('data-title') || 'Untitled',
        artist: one.getAttribute('data-artist') || '',
      });
      return;
    }

    var queue = target.closest('[data-play-queue]');
    if (queue && p) {
      var tracks = [];
      try { tracks = JSON.parse(queue.getAttribute('data-tracks') || '[]'); } catch (err) { tracks = []; }
      p.playQueue(queue.getAttribute('data-play-queue') || '', tracks);
      return;
    }

    var all = target.closest('[data-mus-tick-all]');
    if (all) {
      var boxes = document.querySelectorAll('input[type="checkbox"][name="trackIds"][form="mus-bulk"]');
      var everyOne = boxes.length > 0 && Array.prototype.every.call(boxes, function (b) { return b.checked; });
      boxes.forEach(function (b) { b.checked = !everyOne; });
      all.textContent = everyOne ? 'Tick all shown' : 'Untick all';
    }
  });

  if (player()) player().onChange(markPlaying);
  markPlaying();
  document.addEventListener('panel:taken', markPlaying);

  /* ── 2. Adding files ─────────────────────────────────────────────────── */

  var form = document.getElementById('mus-upload');
  if (!form) return;

  var files = form.querySelector('[data-mus-files]');
  var coverInput = form.querySelector('[data-mus-cover]');
  var statusLine = form.querySelector('[data-mus-status]');
  var submit = form.querySelector('button[type="submit"]');
  if (!files || !submit) return;

  /** `refusal` is something that did not happen: it stands in the panel's warning colour. */
  function say(text, refusal) {
    if (!statusLine) return;
    statusLine.textContent = text;
    statusLine.className = refusal ? 'rwn' : 'rh';
  }
  function value(name) {
    var el = form.querySelector('[name="' + name + '"]:not([type="hidden"]):not([type="checkbox"])');
    return el ? el.value : '';
  }
  function megabytes(bytes) {
    return Math.round(bytes / (1024 * 1024)) + ' MB';
  }

  /** The file as base64, without the `data:...;base64,` in front. */
  function read(file) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onerror = function () { reject(new Error('could not be read')); };
      reader.onload = function () {
        var result = String(reader.result || '');
        var comma = result.indexOf(',');
        if (comma < 0) reject(new Error('could not be read'));
        else resolve(result.slice(comma + 1));
      };
      reader.readAsDataURL(file);
    });
  }

  /** `more` is what the form added since the request was first written: the public mark. */
  function post(url, fields, more) {
    var body = new URLSearchParams();
    body.set('_csrf', form.querySelector('input[name="_csrf"]').value);
    body.set('ajax', '1');
    Object.keys(fields).forEach(function (k) { body.set(k, fields[k]); });
    Object.keys(more || {}).forEach(function (k) { body.set(k, more[k]); });
    return fetch(url, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-csrf-token': body.get('_csrf') },
      body: body.toString(),
    }).then(function (res) {
      return res.json().catch(function () { return { ok: false, error: 'answer code ' + res.status }; });
    });
  }

  var maxBytes = Number(files.getAttribute('data-max-bytes')) || 0;

  files.addEventListener('change', function () {
    var chosen = Array.prototype.slice.call(files.files || []);
    if (chosen.length === 0) { say(''); return; }
    var tooBig = chosen.filter(function (f) { return maxBytes > 0 && f.size > maxBytes; });
    say(
      chosen.length + (chosen.length === 1 ? ' file chosen.' : ' files chosen.') +
      (tooBig.length > 0
        ? ' Over the limit of ' + megabytes(maxBytes) + ' and left out: ' + tooBig.map(function (f) { return f.name; }).join(', ') + '.'
        : ''),
      tooBig.length > 0,
    );
  });

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    var chosen = Array.prototype.slice.call(files.files || []).filter(function (f) {
      return !(maxBytes > 0 && f.size > maxBytes);
    });
    if (chosen.length === 0) {
      say('Choose at least one file first.', true);
      return;
    }
    submit.disabled = true;

    var cover = coverInput && coverInput.files && coverInput.files[0] ? coverInput.files[0] : null;
    var coverMax = coverInput ? Number(coverInput.getAttribute('data-max-bytes')) || 0 : 0;
    var isPublic = form.querySelector('input[type="checkbox"][name="publicPlay"]');
    var released = { publicPlay: isPublic && isPublic.checked ? '1' : '0' };
    var added = 0;
    var failed = [];

    var coverReady = cover === null
      ? Promise.resolve('')
      : cover.size > coverMax && coverMax > 0
        ? Promise.reject(new Error('The cover picture is over the limit of ' + megabytes(coverMax) + '.'))
        : read(cover);

    coverReady.then(function (coverData) {
      var chain = Promise.resolve();
      chosen.forEach(function (file, i) {
        chain = chain.then(function () {
          say('Sending ' + (i + 1) + ' of ' + chosen.length + ': ' + file.name);
          return read(file).then(function (imageData) {
            return post('/music/tracks/upload', {
              imageData: imageData,
              fileName: file.name,
              kind: value('kind') || 'music',
              // A title typed here names one file; several files keep their own.
              title: chosen.length === 1 ? value('title') : '',
              artist: value('artist'),
              album: value('album'),
              genre: value('genre'),
              coverData: coverData,
            }, released);
          }).then(function (answer) {
            if (answer && answer.ok) added += 1;
            else failed.push(file.name + ': ' + ((answer && answer.error) || 'not added'));
          }).catch(function (err) {
            failed.push(file.name + ': ' + (err && err.message ? err.message : 'not added'));
          });
        });
      });
      return chain;
    }).then(function () {
      if (failed.length === 0) {
        // The page says what is still to do: a track in the library is not played yet.
        submit.disabled = false;
        say('');
        var said = added === 1 ? 'Added' : added + ' tracks added';
        var to = '/abilities/music?added=' + added + '#tracks';
        if (!window.Panel) window.location.assign(to);
        else {
          window.Panel.closeScreen().then(function () {
            window.Panel.readAgain(to, { say: said }, form);
          });
        }
        return;
      }
      submit.disabled = false;
      say(added + ' added. Not added: ' + failed.join('; ') + (added > 0 ? '. What arrived is in the list behind this.' : '.'), true);
    }).catch(function (err) {
      submit.disabled = false;
      say(err && err.message ? err.message : 'Nothing was sent.', true);
    });
  });
})();
