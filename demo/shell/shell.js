/*
 * The frame around the demo: the line at the top, and the one that asks the engine. The engine is
 * the real panel in a worker of this browser (demo/engine). Its answers and everything a visitor
 * changes stay in this tab: a list of the changes is kept in the tab's own storage, so that loading
 * the page anew finds them again, and it is gone with the tab.
 */
(function () {
  'use strict';
  /* __BUILT__ */
  var LINE = 'Demo. Sample data, nothing leaves your browser.';
  var LOG = 'demo-changes';
  var line = document.querySelector('[data-line]');
  var frame = function () {
    return document.querySelector('iframe');
  };
  line.textContent = LINE;

  /* ── which page, and which file ─────────────────────────────────────────── */
  var OPENED = 'demo-opened';
  var drawn = {};
  BUILT.drawn.forEach(function (p) {
    drawn[p] = true;
  });
  /** The file a page is fetched as: one of the pages that lie on the web server, or the empty one. */
  function fileFor(url) {
    var path = url.split(/[?#]/)[0];
    return drawn[path] ? path : '/page';
  }
  var next = null;
  try {
    next = sessionStorage.getItem(OPENED);
    sessionStorage.removeItem(OPENED);
  } catch (e) {
    /* no storage */
  }
  if (!next) next = history.state && history.state.demo ? history.state.demo : (location.pathname === '/' || location.pathname === '/page' ? '/home' : location.pathname) + location.search + location.hash;
  var count = 0;

  /* ── the line ───────────────────────────────────────────────────────────── */
  var back = 0;
  function say(words) {
    clearTimeout(back);
    line.textContent = words;
    line.parentElement.classList.add('told');
    back = setTimeout(function () {
      line.textContent = LINE;
      line.parentElement.classList.remove('told');
    }, 7000);
  }

  /* ── what this tab changed ──────────────────────────────────────────────── */
  var log = { seed: 0, list: [] };
  try {
    log = JSON.parse(sessionStorage.getItem(LOG) || 'null') || log;
  } catch (e) {
    /* no storage: the changes hold until the page is loaded anew */
  }
  if (!log.seed) log.seed = 1 + Math.floor(Math.random() * 1e9);
  function keep(q) {
    // A chosen file stays in this browser's memory and is not written down.
    if (q.body && q.body.length > 200000) return;
    log.list.push(q);
    try {
      sessionStorage.setItem(LOG, JSON.stringify(log));
    } catch (e) {
      /* full */
    }
  }

  /* ── the engine ─────────────────────────────────────────────────────────── */
  var worker = null;
  var state = 'idle';
  var waiting = {};
  var number = 0;
  var turn = log.list.length;
  var opened;
  var isOpen;
  function gate() {
    isOpen = new Promise(function (done) {
      opened = done;
    });
  }
  gate();
  var zone = 'UTC';
  try {
    zone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch (e) {
    /* UTC then */
  }
  var broken = { status: 503, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ error: 'This browser cannot answer in the demo. The pages can still be read.' }) };

  function start() {
    if (state !== 'idle') gate();
    state = 'loading';
    if (typeof Worker === 'undefined' || typeof WebAssembly === 'undefined' || typeof DecompressionStream === 'undefined') {
      state = 'broken';
      opened();
      return;
    }
    var mine = (worker = new Worker(BUILT.engine));
    var over = function (why) {
      if (worker !== mine) return;
      state = 'broken';
      console.error('The demo could not start: ' + why);
      say('This browser cannot answer in the demo. The pages can still be read.');
      opened();
    };
    worker.onerror = function (e) {
      over(e.message);
    };
    worker.onmessage = function (e) {
      if (worker !== mine) return;
      if (e.data.is === 'broken') over(e.data.why);
      else if (e.data.is === 'ready') {
        state = 'ready';
        opened();
        freshen();
      } else {
        if (e.data.why) console.error(e.data.why);
        var f = waiting[e.data.id];
        delete waiting[e.data.id];
        if (f) f(e.data.a);
      }
    };
    worker.postMessage({ do: 'start', files: BUILT.files, zone: zone, seed: log.seed, log: log.list });
  }
  function tell(m) {
    return isOpen.then(function () {
      if (state !== 'ready') return broken;
      return new Promise(function (done) {
        m.id = ++number;
        waiting[m.id] = done;
        worker.postMessage(m);
      });
    });
  }

  /* ── pages ──────────────────────────────────────────────────────────────── */
  var pages = {};
  /** The page that is on its way into the frame. A change that ends meanwhile does not take it away. */
  var carried = null;
  var current = null;
  var before = null;
  var plain = function (url) {
    var u = new URL(url, location.href);
    return u.pathname + u.search;
  };
  function put(a) {
    var type = a.headers['content-type'] || '';
    var body = a.body;
    if (type.indexOf('text/html') === -1) body = '<head><title>' + plain(a.url) + '</title></head><body><pre>' + body.replace(/&/g, '&amp;').replace(/</g, '&lt;') + '</pre></body>';
    // Everything from the head on: the start of the document is there already, with this very script.
    pages[plain(a.url)] = body.replace(/^[\s\S]*?<head[^>]*>(?:<script src="\/demo\/boot\.js"[^>]*><\/script>)?/, '');
    return a;
  }
  function page(url) {
    return tell({ do: 'page', url: url }).then(function (a) {
      return a.url ? put(a) : a;
    });
  }
  /** The page before this one, made ready: going back asks nobody. */
  function freshen() {
    if (state !== 'ready') return;
    var w = frame().contentWindow;
    // The page that came with the site was drawn when the demo was built. As it is now, in the same place.
    if (current && !current.live) {
      var at = plain(current.url);
      page(at).then(function () {
        if (plain(current.url) !== at || !pages[at]) return;
        // Not over something that was typed meanwhile.
        if (w.Panel && w.Panel.unsent && w.Panel.unsent()) return;
        window.demo.load(w, current.url, 'reload');
      });
    }
  }
  function ready(url) {
    var was = before;
    setTimeout(function () {
      if (was && was !== url && state === 'ready') page(was);
    }, 500);
  }

  function changed(q, a) {
    // Any page may show what was changed.
    pages = {};
    BUILT.notes.some(function (n) {
      if (a.status >= 400 || !new RegExp(n[0]).test(q.method + ' ' + q.url + ' ' + (q.body || '').slice(0, 2000))) return false;
      window.demo.say(n[1]);
      return true;
    });
    return a;
  }

  window.demo = {
    origin: BUILT.origin,
    zone: zone,
    ready: function () {
      return state === 'ready';
    },
    changed: function () {
      return log.list.length > 0 && state !== 'broken';
    },
    take: function (url) {
      if (carried && carried.url === url) {
        var c = carried.page;
        carried = null;
        return c;
      }
      var p = pages[url];
      if (p === undefined) return null;
      delete pages[url];
      return p;
    },
    has: function (url) {
      return pages[url] !== undefined;
    },
    prepare: page,
    fileFor: function (url) {
      return fileFor(url) + (/#.*/.exec(url) || [''])[0];
    },
    /** Which page a document is that has just begun: the one that was asked for, or the one its place in the history holds. */
    arrival: function (w) {
      var kept = w.history.state && w.history.state.demo;
      var own = w.location.pathname + w.location.search + w.location.hash;
      var full = w.parent !== window ? own : next || kept || own;
      if (w.parent === window) next = null;
      w.history.replaceState({ demo: full, own: (w.history.state && w.history.state.own) || null }, '', w.location.pathname + w.location.search + (/#.*/.exec(full) || [''])[0]);
      return full;
    },
    arrived: function (w, live) {
      if (w.parent !== window) return;
      var url = w.history.state.demo;
      if (current && plain(current.url) !== plain(url)) before = plain(current.url);
      current = { url: url, live: live };
      window.demo.moved(url);
      w.addEventListener('DOMContentLoaded', function () {
        document.title = w.document.title + ' (demo)';
        ready(plain(url));
      });
    },
    moved: function (url) {
      if (current) current.url = url;
      history.replaceState({ demo: url }, '', window.demo.fileFor(url));
    },
    /** Loads a page into the frame. What is fetched is a file of this site; which page it becomes is told in here. */
    load: function (w, url, how) {
      var file = fileFor(url);
      carried = pages[plain(url)] === undefined ? null : { url: plain(url), page: pages[plain(url)] };
      delete pages[plain(url)];
      var hash = (/#.*/.exec(url) || [''])[0];
      next = url;
      if (how === 'reload') {
        w.history.replaceState({ demo: url, own: null }, '', w.location.pathname + w.location.search + hash);
        w.location.reload();
        return;
      }
      // The same file for another page: a number makes it a place of its own in the history.
      if (file === w.location.pathname) file += '?' + ++count;
      if (how === 'replace') w.location.replace(file + hash);
      else w.location.assign(file + hash);
    },
    tab: function (url, open) {
      sessionStorage.setItem(OPENED, url);
      var opened = open(window.demo.fileFor(url));
      sessionStorage.removeItem(OPENED);
      return opened;
    },
    ask: function (q, follow) {
      var change = q.method !== 'GET';
      // A page asks for its live numbers every few seconds. Until the engine is there it waits its turn.
      return isOpen.then(function () {
        if (change) {
          q.turn = ++turn;
          if (!/^\/bridge\/look/.test(q.url)) keep(q);
        }
        return tell({ do: 'ask', q: q }).then(function (a) {
          if (change) changed(q, a);
          var to = a.headers.location;
          if (!follow || !to || a.status < 300 || a.status > 399) return a;
          return tell({ do: 'page', url: plain(to) });
        });
      });
    },
    post: function (w, q) {
      window.demo.ask(q, false).then(function (a) {
        if (a.headers.location) window.demo.go(w, plain(a.headers.location) + (/#.*/.exec(a.headers.location) || [''])[0], 'push');
        else {
          a.url = q.url;
          if ((a.headers['content-type'] || '').indexOf('text/html') === -1 && a.status >= 400) {
            say(JSON.parse(a.body).error || 'That did not work in the demo.');
            return;
          }
          put(a);
          window.demo.load(w, q.url, 'push');
        }
      });
    },
    go: function (w, href, how) {
      var hash = (/#.*/.exec(href) || [''])[0];
      page(href).then(function (a) {
        if (!a.url) {
          say(JSON.parse(a.body).error);
          return;
        }
        if (a.headers['x-demo-file']) {
          save(a.headers['x-demo-file'], '');
          return;
        }
        var url = a.url.indexOf('#') === -1 ? a.url + hash : a.url;
        // Between two pages the frame has no entry of its own yet.
        var same = plain(url) === plain((w.history.state && w.history.state.demo) || '');
        window.demo.load(w, url, same ? 'reload' : how === 'replace' ? 'replace' : 'push');
      });
    },
    file: function (path) {
      return tell({ do: 'ask', q: { method: 'GET', url: path } }).then(function (a) {
        return a.headers['x-demo-file'] || '';
      });
    },
    save: function (path, name) {
      window.demo.file(path).then(function (at) {
        save(at, name);
      });
    },
    hand: save,
    /** Addresses of the real site that are no page of the panel. */
    outside: function (path) {
      return /^\/(?:en|de)(?:\/|$)/.test(path);
    },
    away: function () {
      say('This link leads to another site. The demo stays here.');
    },
    say: say,
  };
  function save(at, name) {
    if (!at) return;
    var a = document.createElement('a');
    a.href = at;
    a.download = name || at.split('/').pop();
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  document.querySelector('[data-again]').addEventListener('click', function () {
    if (worker) worker.terminate();
    waiting = {};
    pages = {};
    carried = null;
    before = current = null;
    next = '/home';
    sessionStorage.clear();
    log = { seed: 1 + Math.floor(Math.random() * 1e9), list: [] };
    turn = 0;
    start();
    say('Everything is as it was at the beginning.');
    frame().contentWindow.location.replace('/home?' + ++count);
  });

  // First the page, then the engine: on a slow line the page has the line to itself.
  function begin() {
    if (state === 'idle') start();
  }
  document.write('<iframe name="panel" title="The Admin Panel" src="' + window.demo.fileFor(next).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;') + '" allow="clipboard-write; fullscreen"></iframe>');
  window.addEventListener('load', begin);
  setTimeout(begin, log.list.length > 0 ? 0 : 2500);
})();
