/*
 * The first script of every page of the demo. Opened by itself, a page becomes the frame around the
 * demo (the line at the top and the panel under it). Inside that frame it is the panel's page, and
 * whatever it would ask a server is answered in this browser. Nothing here can reach a server either:
 * the site's own rules forbid the browser any connection.
 */
(function () {
  'use strict';
  var me = document.currentScript;

  if (window.top === window.self) {
    document.write(
      '<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex, nofollow"><meta name="theme-color" content="#0A0A0B">' +
        '<title>CIND3R3LLA Admin Panel, demo</title>__ICONS__<link rel="stylesheet" href="/demo/shell.css"></head><body class="shell">' +
        '<header class="bar"><p class="line" role="status"><span data-line></span></p>' +
        // Written here and not later: they open whether the demo ever starts or not. No other address outside opens.
        '<nav class="law" aria-label="Legal">' +
        '<a href="https://cind3r3lla.com/en/legal" target="_blank" rel="noopener">Legal notice</a>' +
        '<a href="https://cind3r3lla.com/en/legal/privacy" target="_blank" rel="noopener">Privacy</a>' +
        '<a href="https://cind3r3lla.com/en/legal#liability" target="_blank" rel="noopener">Disclaimer</a></nav>' +
        '<button type="button" class="again" data-again>Start again</button></header>' +
        '<script src="/demo/shell.js"></' + 'script></body></html><!--',
    );
    return;
  }

  var demo = null;
  // A page that is left while it is still coming in has no parent any more.
  for (var w = window.parent, i = 0; w && i < 6 && !demo; w = w.parent, i++) demo = w.demo || null;
  if (!demo) return;

  /* ── The page as it is now ──────────────────────────────────────────────── */

  // Which page this is. The browser's own address names only a file of this site, and never a word
  // somebody typed: the rest is handed on inside this browser, and kept with the entry in its history.
  var full = demo.arrival(window);
  var bare = function (url) {
    return url.split('#')[0];
  };
  var here = bare(full);

  var now = demo.take(here);
  if (now === null && (demo.ready() || demo.changed() || me.getAttribute('data-drawn') !== here)) {
    // What lies on the web server is not what this page is by now, or no such page lies there.
    document.write('<link rel="stylesheet" href="/demo/shell.css"></head><body class="wait"><p>One moment</p></body></html><!--');
    demo.prepare(full).then(function (a) {
      if (!a.url) document.querySelector('p').textContent = JSON.parse(a.body).error;
      else demo.load(window, a.url, bare(a.url) === here ? 'reload' : 'replace');
    });
    return;
  }

  var real = { open: window.open.bind(window), submit: HTMLFormElement.prototype.submit };
  demo.arrived(window, now !== null);

  try {
    Object.defineProperty(document, 'cookie', { configurable: true, get: function () { return 'panel_zone=' + demo.zone; }, set: function () {} });
  } catch (e) {
    /* then the page asks for its zone once more, and nothing is stored */
  }

  /* ── Where a script believes it is ──────────────────────────────────────── */

  var at = function () {
    return new URL(bare(full) + location.hash, location.origin);
  };
  function goTo(url, how) {
    var to = new URL(url, at());
    if (to.origin === location.origin && to.pathname + to.search === bare(full) && to.hash && how !== 'reload') location.hash = to.hash;
    else if (to.origin !== location.origin && to.origin !== demo.origin) demo.away();
    else if (demo.outside(to.pathname)) demo.away();
    else demo.go(window, to.pathname + to.search + to.hash, how);
  }
  // The scripts of the panel say "location" and "history". In the demo's copies of them (demo/build.ts) these two stand there.
  window.demoAt = {
    assign: function (url) {
      goTo(url, 'push');
    },
    replace: function (url) {
      goTo(url, 'replace');
    },
    reload: function () {
      demo.go(window, bare(full) + location.hash, 'reload');
    },
    toString: function () {
      return at().href;
    },
  };
  ['href', 'pathname', 'search', 'hash', 'origin', 'protocol', 'host', 'hostname'].forEach(function (name) {
    Object.defineProperty(window.demoAt, name, {
      get: function () {
        return at()[name];
      },
      set: function (v) {
        if (name === 'hash') location.hash = v;
        else goTo(v, 'push');
      },
    });
  });
  window.demoHistory = {
    get state() {
      return (history.state && history.state.own) || null;
    },
    get length() {
      return history.length;
    },
    get scrollRestoration() {
      return history.scrollRestoration;
    },
    set scrollRestoration(v) {
      history.scrollRestoration = v;
    },
    replaceState: function (own, _t, url) {
      var to = url === undefined || url === null ? at() : new URL(url, at());
      full = to.pathname + to.search + to.hash;
      history.replaceState({ demo: full, own: own }, '', location.pathname + location.search + to.hash);
      demo.moved(full);
    },
    pushState: function (own, t, url) {
      history.pushState(history.state, '');
      window.demoHistory.replaceState(own, t, url);
    },
    back: function () {
      history.back();
    },
    go: function (n) {
      history.go(n);
    },
  };

  /* ── What a script asks for ─────────────────────────────────────────────── */

  function pathOf(url) {
    var u = new URL(url, at());
    return u.origin === location.origin || u.origin === demo.origin ? u.pathname + u.search : null;
  }
  function textOf(body) {
    if (body === null || body === undefined) return undefined;
    if (typeof FormData !== 'undefined' && body instanceof FormData) return new URLSearchParams(body).toString();
    return String(body);
  }
  window.fetch = function (input, init) {
    var o = init || {};
    var asked = typeof input === 'object' && 'url' in input ? input : null;
    var url = pathOf(asked ? asked.url : String(input));
    if (url === null) return Promise.reject(new TypeError('Nothing leaves your browser in the demo.'));
    var headers = {};
    new Headers(o.headers || (asked ? asked.headers : {})).forEach(function (v, k) {
      headers[k] = v;
    });
    var body = textOf(o.body);
    if (body !== undefined && !headers['content-type'] && (o.body instanceof URLSearchParams || o.body instanceof FormData)) headers['content-type'] = 'application/x-www-form-urlencoded';
    return demo.ask({ method: (o.method || (asked && asked.method) || 'GET').toUpperCase(), url: url, headers: headers, body: body }, true).then(function (a) {
      var empty = a.status === 204 || a.status === 304;
      var r = new Response(empty ? null : a.body, { status: a.status, headers: a.headers });
      Object.defineProperty(r, 'url', { value: location.origin + (a.url || url) });
      Object.defineProperty(r, 'redirected', { value: Boolean(a.url && a.url !== url) });
      return r;
    });
  };

  /* htmx and nobody else speaks this older way. */
  window.XMLHttpRequest = function () {
    var x = this;
    var held = {};
    var got = {};
    var ears = {};
    var tell = function (name) {
      var e = { type: name, target: x, lengthComputable: false, loaded: 0, total: 0 };
      if (typeof x['on' + name] === 'function') x['on' + name](e);
      (ears[name] || []).forEach(function (f) {
        f.call(x, e);
      });
    };
    x.readyState = 0;
    x.status = 0;
    x.responseText = x.response = x.responseURL = '';
    x.upload = { addEventListener: function () {} };
    x.addEventListener = function (name, f) {
      (ears[name] = ears[name] || []).push(f);
    };
    x.open = function (method, url) {
      x.q = { method: method.toUpperCase(), url: pathOf(url) };
      x.readyState = 1;
    };
    x.setRequestHeader = function (k, v) {
      held[k.toLowerCase()] = v;
    };
    x.overrideMimeType = x.abort = function () {};
    x.getResponseHeader = function (k) {
      return got[k.toLowerCase()] || null;
    };
    x.getAllResponseHeaders = function () {
      return Object.keys(got)
        .map(function (k) {
          return k + ': ' + got[k];
        })
        .join('\r\n');
    };
    x.send = function (body) {
      demo.ask({ method: x.q.method, url: x.q.url, headers: held, body: textOf(body) }, true).then(function (a) {
        got = a.headers;
        x.status = a.status;
        x.readyState = 4;
        x.responseText = x.response = a.body;
        x.responseURL = location.origin + (a.url || x.q.url);
        tell('readystatechange');
        tell('load');
        tell('loadend');
      });
    };
  };
  navigator.sendBeacon = function () {
    return true;
  };

  /* ── Pictures and sound a script names ──────────────────────────────────── */

  var PLAIN = /^(?:blob:|data:|$)|^\/(?:assets|files|demo|embed\/fonts)\//;
  function put(el, value, set) {
    var url = value === null || value === undefined ? '' : String(value);
    var path = PLAIN.test(url) ? null : pathOf(url);
    if (path === null || PLAIN.test(path)) {
      set(url);
      return;
    }
    el.demoWants = path;
    demo.file(path).then(function (at) {
      if (el.demoWants === path) set(at || 'data:,');
    });
  }
  [HTMLImageElement, HTMLMediaElement, HTMLSourceElement].forEach(function (kind) {
    var own = Object.getOwnPropertyDescriptor(kind.prototype, 'src');
    Object.defineProperty(kind.prototype, 'src', {
      configurable: true,
      enumerable: true,
      get: function () {
        return own.get.call(this);
      },
      set: function (v) {
        var el = this;
        put(el, v, function (at) {
          own.set.call(el, at);
        });
      },
    });
  });
  var setAttribute = Element.prototype.setAttribute;
  Element.prototype.setAttribute = function (name, value) {
    var el = this;
    if (String(name).toLowerCase() === 'src' && (el instanceof HTMLImageElement || el instanceof HTMLMediaElement || el instanceof HTMLSourceElement)) {
      put(el, value, function (at) {
        setAttribute.call(el, 'src', at);
      });
    } else setAttribute.call(el, name, value);
  };
  // A sound is asked to play in the same breath as it gets its address, which takes a moment here.
  var play = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function () {
    var el = this;
    if (!el.demoWants || PLAIN.test(el.demoWants)) return play.call(el);
    return demo.file(el.demoWants).then(function () {
      return play.call(el);
    });
  };

  /* ── Forms ──────────────────────────────────────────────────────────────── */

  function send(form, button) {
    var data = new FormData(form);
    if (button && button.name) data.append(button.name, button.value);
    var action = (button && button.getAttribute('formaction')) || form.getAttribute('action') || bare(full);
    var words = new URLSearchParams(data).toString();
    if (form.method !== 'post') {
      goTo(action.split('?')[0] + (words ? '?' + words : ''), 'push');
      return;
    }
    demo.post(window, { method: 'POST', url: pathOf(action), headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'text/html' }, body: words });
  }
  window.addEventListener('submit', function (event) {
    if (event.defaultPrevented || !(event.target instanceof HTMLFormElement)) return;
    event.preventDefault();
    send(event.target, event.submitter);
  });
  HTMLFormElement.prototype.submit = function () {
    send(this, null);
  };

  /* ── Links ──────────────────────────────────────────────────────────────── */

  /** In a tab of its own, which gets what was changed here along. */
  function tab(url) {
    return demo.tab(url, real.open);
  }
  window.open = function (url) {
    if (!url) return null;
    var path = pathOf(String(url));
    if (path !== null) return tab(path);
    demo.away();
    return null;
  };
  function linkOf(event) {
    return event.target instanceof Element ? event.target.closest('a[href]') : null;
  }
  function follow(event) {
    var link = linkOf(event);
    if (event.defaultPrevented || !link || event.button > 1) return;
    var given = link.getAttribute('href');
    if (given.charAt(0) === '#') return;
    event.preventDefault();
    if (/^(?:blob:|\/files\/)/.test(given)) {
      demo.hand(given, link.getAttribute('download'));
      return;
    }
    var to = new URL(given, at());
    if ((to.origin !== location.origin && to.origin !== demo.origin) || demo.outside(to.pathname)) {
      demo.away();
      return;
    }
    var path = to.pathname + to.search;
    if (link.hasAttribute('download')) demo.save(path, link.getAttribute('download'));
    else if ((link.target && link.target !== '_self') || event.button === 1 || event.metaKey || event.ctrlKey || event.shiftKey) tab(path + to.hash);
    else goTo(to.href, 'push');
  }
  window.addEventListener('click', follow);
  window.addEventListener('auxclick', follow);
  // The browser's own menu, or a link that is dragged away, opens what the link says. That is a file of this site too.
  ['contextmenu', 'dragstart'].forEach(function (name) {
    window.addEventListener(name, function (event) {
      var link = linkOf(event);
      if (!link || link.getAttribute('href').charAt(0) !== '/') return;
      var given = link.getAttribute('href');
      link.setAttribute('href', demo.fileFor(given));
      setTimeout(function () {
        link.setAttribute('href', given);
      }, 4000);
    });
  });

  if (now !== null) document.write(now + '<!--');
})();
