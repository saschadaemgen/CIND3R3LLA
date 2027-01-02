/*
 * A page taken over in place (CCB-S6-059, D-323).
 *
 * The answer to a step brings the page as it is now. Instead of asking for that page again and
 * building it up anew, the page that is open becomes it: what is the same stays the very same part,
 * with the scripts that listen to it, the place it is scrolled to and the cursor in it. What was
 * typed or changed and not sent yet stays as well.
 *
 * What must be true afterwards: but for that, for what stands open and for the word about the step,
 * the page is the page a browser would have got. `verify:speed-browser` compares the two.
 */
(function () {
  'use strict';

  /** Parts a script put into the page that are no part of it: they are neither matched nor removed. */
  var APART = '[data-apart]';
  /** What a script writes on a part, and the server does not know. */
  var OURS = ['data-initial', 'data-stepup-done'];

  function all(selector, root) {
    return Array.prototype.slice.call((root || document).querySelectorAll(selector));
  }
  function isElement(node) {
    return node.nodeType === 1;
  }

  /** The name of a part, which is the same in the page before and after. Empty when it has none. */
  function nameOf(el) {
    if (el.id) return '#' + el.id;
    var tag = el.tagName;
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || tag === 'BUTTON') {
      if (!el.name) return '';
      var one = el.type === 'radio' || el.type === 'checkbox' || el.type === 'hidden' || tag === 'BUTTON';
      return tag + ' ' + el.name + (one && el.type !== 'hidden' ? ' ' + el.getAttribute('value') : '');
    }
    if (tag === 'FORM') {
      var held = '';
      Array.prototype.forEach.call(el.children, function (c) {
        if (c.tagName === 'INPUT' && c.type === 'hidden' && c.name !== '_csrf') held += ' ' + c.name + '=' + c.getAttribute('value');
      });
      return 'FORM ' + (el.getAttribute('action') || '') + held;
    }
    if (tag === 'A' && el.getAttribute('href')) return 'A ' + el.getAttribute('href');
    if (tag === 'OPTION') return 'OPTION ' + el.getAttribute('value');
    if (el.hasAttribute('data-item')) return 'item ' + el.getAttribute('data-item');
    return '';
  }

  /** What stands in a form's control, as text. The save bar keeps the same. */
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

  /** Changed by somebody and not sent: kept, whatever the new page says. */
  function isTyped(el, sent) {
    if (el.type === 'hidden' || (sent && el.form === sent)) return false;
    if (el.dataset.initial !== undefined) return valueOf(el) !== el.dataset.initial;
    if (el.type === 'file') return el.files.length > 0;
    if (el.type === 'checkbox' || el.type === 'radio') return el.checked !== el.defaultChecked;
    if (el.tagName === 'SELECT') {
      return Array.prototype.some.call(el.options, function (o) {
        return o.selected !== o.defaultSelected;
      }) && !(el.options.length > 0 && el.selectedIndex === 0 && !el.querySelector('option[selected]'));
    }
    return el.value !== el.defaultValue;
  }

  function takeAttributes(here, there) {
    Array.prototype.slice.call(here.attributes).forEach(function (a) {
      if (there.hasAttribute(a.name) || OURS.indexOf(a.name) !== -1) return;
      // What a reader opened stays open.
      if (here.tagName === 'DETAILS' && a.name === 'open') return;
      here.removeAttribute(a.name);
    });
    Array.prototype.forEach.call(there.attributes, function (a) {
      var value = a.value;
      if (here.tagName === 'DETAILS') {
        if (a.name === 'open' && !here.open) return;
        if (a.name === 'class') value = value.replace(/(?:^|\s)on(?=\s|$)/g, '') + (here.classList.contains('on') ? ' on' : '');
      }
      if (here.getAttribute(a.name) !== value) here.setAttribute(a.name, value);
    });
  }

  function takeControl(here, there, sent) {
    var typed = isTyped(here, sent);
    return function () {
      var now = valueOf(there);
      if (!typed) {
        if (here.type === 'file') {
          if (here.files.length > 0) here.value = '';
        } else if (here.type === 'checkbox' || here.type === 'radio') here.checked = there.checked;
        else if (here.tagName === 'SELECT') {
          Array.prototype.forEach.call(here.options, function (o, i) {
            var other = there.options[i];
            if (other && o.selected !== other.selected) o.selected = other.selected;
          });
        } else if (here.value !== now) here.value = now;
      }
      if (here.dataset.initial !== undefined) here.dataset.initial = now;
    };
  }

  var fresh = 0;

  function take(here, there, sent) {
    if (here.isEqualNode(there) && !here.querySelector('input, select, textarea') && !/^(?:INPUT|SELECT|TEXTAREA)$/.test(here.tagName)) return;
    var control = /^(?:INPUT|SELECT|TEXTAREA)$/.test(here.tagName) ? takeControl(here, there, sent) : null;
    takeAttributes(here, there);
    takeChildren(here, there, sent);
    if (control) control();
  }

  function takeChildren(here, there, sent) {
    var old = Array.prototype.filter.call(here.childNodes, function (n) {
      return !(isElement(n) && n.matches(APART));
    });
    var named = new Map();
    old.forEach(function (n) {
      var name = isElement(n) ? nameOf(n) : '';
      if (!name) return;
      var list = named.get(name);
      if (list) list.push(n);
      else named.set(name, [n]);
    });
    var used = new Set();
    var wanted = Array.prototype.slice.call(there.childNodes);
    var match = new Map();
    // First what has a name, then what is the same through and through, then the next of its kind.
    wanted.forEach(function (n) {
      var name = isElement(n) ? nameOf(n) : '';
      var list = name ? named.get(name) : null;
      var it = list ? list.shift() : null;
      if (it && it.nodeName === n.nodeName) {
        match.set(n, it);
        used.add(it);
      }
    });
    wanted.forEach(function (n) {
      if (match.has(n) || !isElement(n) || nameOf(n)) return;
      var it = old.find(function (o) {
        return !used.has(o) && o.nodeName === n.nodeName && o.isEqualNode(n);
      });
      if (it) {
        match.set(n, it);
        used.add(it);
      }
    });
    var from = 0;
    wanted.forEach(function (n) {
      if (match.has(n)) {
        from = Math.max(from, old.indexOf(match.get(n)) + 1);
        return;
      }
      if (isElement(n) && nameOf(n)) return;
      for (var i = from; i < old.length; i++) {
        if (used.has(old[i]) || old[i].nodeName !== n.nodeName || (isElement(old[i]) && nameOf(old[i]))) continue;
        match.set(n, old[i]);
        used.add(old[i]);
        from = i + 1;
        return;
      }
    });

    old.forEach(function (o) {
      if (!used.has(o)) o.remove();
    });
    var at = here.firstChild;
    var past = function () {
      while (at && isElement(at) && at.matches(APART)) at = at.nextSibling;
    };
    wanted.forEach(function (n) {
      past();
      var it = match.get(n);
      if (!it) {
        it = document.importNode(n, true);
        if (isElement(it)) fresh++;
        here.insertBefore(it, at);
        return;
      }
      // Moved only when it stands somewhere else: a part that is moved loses the cursor in it.
      if (it === at) at = at.nextSibling;
      else here.insertBefore(it, at);
      if (isElement(n)) take(it, n, sent);
      else if (it.nodeValue !== n.nodeValue) it.nodeValue = n.nodeValue;
    });
  }

  /** The frame around the page: the marks in the menu, what waits above the page, the bot's name. */
  function takeFrame(page) {
    all('[data-wd]').forEach(function (dot) {
      var there = page.querySelector('[data-wd="' + CSS.escape(dot.getAttribute('data-wd')) + '"]');
      if (there) dot.toggleAttribute('data-on', there.hasAttribute('data-on'));
    });
    var bots = document.querySelector('[data-bot-switcher]');
    var now = page.querySelector('[data-bot-switcher]');
    if (bots && now && bots.tagName === now.tagName) take(bots, now, null);
    else if (bots && now) bots.replaceWith(document.importNode(now, true));
    var colour = document.querySelector('link[data-accent]');
    var chosen = page.querySelector('link[data-accent]');
    if (colour && chosen && colour.getAttribute('href') !== chosen.getAttribute('href')) {
      colour.setAttribute('href', chosen.getAttribute('href'));
      // Shown by hand while it was being chosen; from here on it is the stylesheet's.
      colour.addEventListener('load', function () {
        document.documentElement.style.removeProperty('--ac');
        document.dispatchEvent(new Event('panel:accent'));
      }, { once: true });
    }
    if (page.title) document.title = page.title;
    document.body.dataset.csrf = page.body.dataset.csrf || document.body.dataset.csrf || '';
  }

  /**
   * The setup's steps are laid out by their own script from the beginning, so that page is loaded anew. A page
   * that only renews itself leaves them alone, where they stand on a screen of their own behind a button.
   */
  function can(renewing) {
    return (
      document.querySelector('[data-page-layer]') !== null &&
      all('[data-setup-form]').every(function (form) {
        return renewing && form.closest('[data-add-screen]') !== null;
      })
    );
  }

  /**
   * Makes the open page the one in `text`. `sent` is the form whose values went to the server: they
   * are stored, so the new page's hold. Gives false, and changes nothing, where that is no page of
   * the panel or needs a script this one does not have.
   */
  function takePage(text, sent, keepWords) {
    var page = new DOMParser().parseFromString(text, 'text/html');
    var here = document.querySelector('[data-page-layer]');
    var there = page.querySelector('[data-page-layer]');
    if (!here || !there || !can(keepWords)) return false;
    var has = all('script[src]').map(function (s) {
      return s.getAttribute('src').split('?')[0];
    });
    var missing = all('head script[src]', page).some(function (s) {
      var src = s.getAttribute('src').split('?')[0];
      return src.indexOf('/demo/') !== 0 && has.indexOf(src) === -1;
    });
    if (missing) return false;

    var focus = document.activeElement;
    fresh = 0;
    // The word about a step stays while it is read. One from a while ago has been.
    all('[data-apart].said, [data-apart].said-tr').forEach(function (line) {
      if (!keepWords && performance.now() - (line.saidAt || 0) > 5000) line.remove();
    });
    // The save bar belongs to the script. The screens that add something may stand at the end of
    // the document, where they were opened: each is taken over where it stands.
    var bar = here.querySelector('[data-savebar]');
    var newBar = there.querySelector('[data-savebar]');
    if (newBar) newBar.remove();
    if (bar) bar.setAttribute('data-apart', '');
    var setup = all('[data-add-screen]').filter(function (screen) {
      return screen.querySelector('[data-setup-form]') !== null;
    });
    setup.forEach(function (screen) {
      var same = there.querySelector('#' + CSS.escape(screen.id));
      if (same) same.remove();
      screen.setAttribute('data-apart', '');
    });
    all('[data-add-screen]', there).forEach(function (screen) {
      var open = document.getElementById(screen.id);
      if (!open || here.contains(open)) return;
      screen.remove();
      open.panelNext = screen;
      // Folded away already, it is taken over now; open, once it is.
      if (open.hidden) takeScreen(open);
    });
    takeChildren(here, there, sent || null);
    if (there.hasAttribute('data-renew')) here.setAttribute('data-renew', there.getAttribute('data-renew'));
    if (bar) bar.removeAttribute('data-apart');
    setup.forEach(function (screen) {
      screen.removeAttribute('data-apart');
    });
    takeFrame(page);
    if (fresh > 0) here.dispatchEvent(new Event('panel:new', { bubbles: true }));
    document.dispatchEvent(new Event('panel:taken'));
    if (focus && focus !== document.activeElement && focus.isConnected && focus !== document.body) focus.focus({ preventScroll: true });
    return true;
  }

  /** A screen that adds something, as the new page has it: empty, and with what can be chosen now. */
  function takeScreen(screen) {
    if (!screen.panelNext) return;
    var next = screen.panelNext;
    delete screen.panelNext;
    take(screen, next, screen.querySelector('form'));
    screen.dispatchEvent(new Event('panel:new', { bubbles: true }));
  }

  window.PanelTake = { can: can, page: takePage, screen: takeScreen, valueOf: valueOf };
})();
