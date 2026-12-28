/*
 * The list of channels (CCB-S6-046): a row that says "Connecting" changes by itself.
 *
 * It asks for the states of the channels every two seconds, and only while one is connecting. When
 * one has ended, the page is read once and that row takes over what the new one says; whether it is
 * open stays as it is. Without a script the row says to load the page again.
 */
(function () {
  'use strict';
  var STATE = '/abilities/channel-bridge/state.json';
  var EVERY = 2000;

  function connecting() {
    return Array.prototype.slice.call(document.querySelectorAll('[data-channel][data-state="connecting"]'));
  }

  /* What a row says and what it opens to. The <details> itself stays: it knows whether it is open. */
  function takeOver(row, fresh) {
    row.setAttribute('data-state', fresh.getAttribute('data-state'));
    [':scope > summary > .rl', ':scope > .dzc > div'].forEach(function (part) {
      var here = row.querySelector(part);
      var there = fresh.querySelector(part);
      if (here && there) here.replaceWith(document.importNode(there, true));
    });
    // The slide of what is new is panel.js's to give.
    row.dispatchEvent(new Event('panel:new', { bubbles: true }));
  }

  function dots(page) {
    document.querySelectorAll('[data-wd]').forEach(function (dot) {
      var there = page.querySelector('[data-wd="' + CSS.escape(dot.getAttribute('data-wd')) + '"]');
      if (there) dot.toggleAttribute('data-on', there.hasAttribute('data-on'));
    });
  }

  function look() {
    var rows = connecting();
    if (rows.length === 0) return;
    if (document.hidden) return again();
    fetch(STATE + location.search, { credentials: 'same-origin', headers: { accept: 'application/json' } })
      .then(function (res) {
        if (!res.ok) throw new Error(String(res.status));
        return res.json();
      })
      .then(function (now) {
        var ended = rows.filter(function (row) {
          return now.channels[row.getAttribute('data-channel')] !== 'connecting';
        });
        if (ended.length === 0) return null;
        return fetch(location.pathname + location.search, { credentials: 'same-origin' })
          .then(function (res) {
            return res.text();
          })
          .then(function (text) {
            var page = new DOMParser().parseFromString(text, 'text/html');
            ended.forEach(function (row) {
              var fresh = page.getElementById(row.id);
              if (fresh) takeOver(row, fresh);
              else location.reload();
            });
            dots(page);
            var said = document.querySelector('[data-connecting-note]');
            if (said && connecting().length === 0) said.remove();
          });
      })
      .catch(function () {
        /* The next look tries again. */
      })
      .then(again);
  }

  function again() {
    setTimeout(look, EVERY);
  }

  if (connecting().length > 0) again();
})();
