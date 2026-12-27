/*
 * Runs before the page is drawn (CCB-S6-035). Two jobs, both of which must be settled before
 * the first frame:
 *
 *   1. say that scripts run, so what the stylesheet hides for a script is hidden from the
 *      first frame and never flashes;
 *   2. tell the page change which way it goes: a new page comes in from the right, going
 *      back is the reverse, and the same page reloading does not move at all.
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

  var carries = 'onpagereveal' in window;
  if (!carries) root.classList.add('no-vt');

  function samePath(url) {
    try {
      return new URL(url, location.href).pathname === location.pathname;
    } catch (e) {
      return false;
    }
  }

  if (carries) {
    window.addEventListener('pagereveal', function (event) {
      if (!event.viewTransition) return;
      var activation = window.navigation && window.navigation.activation;
      if (!activation) return;
      var from = activation.from;
      var entry = activation.entry;
      if (activation.navigationType === 'reload' || (from && from.url && samePath(from.url))) {
        event.viewTransition.skipTransition();
        return;
      }
      if (activation.navigationType === 'traverse' && from && entry && entry.index < from.index) {
        event.viewTransition.types.add('back');
      }
    });
    return;
  }

  // No carried page change in this browser: the new page slides in by itself.
  try {
    var nav = performance.getEntriesByType('navigation')[0];
    var last = sessionStorage.getItem('panel-last');
    if (nav && nav.type === 'back_forward') root.classList.add('nav-back');
    if ((nav && nav.type === 'reload') || last === location.pathname) root.classList.add('nav-same');
    window.addEventListener('pagehide', function () {
      sessionStorage.setItem('panel-last', location.pathname);
    });
  } catch (e) {
    /* private mode: the page simply slides in */
  }
})();
