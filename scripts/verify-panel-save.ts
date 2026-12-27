/**
 * Every page that saves does save, and into the right place (CCB-S6-035, D-300).
 *
 * The order: "One change saved and read back on every page that saves, for one bot and for
 * all bots." This does it on EVERY form the save bar would send, and it asks the question
 * that matters after a page was split into "this bot" and "all bots":
 *
 *   - a change in a section that says THIS BOT is read back from that bot's page, and the
 *     OTHER bot's page still shows what it showed;
 *   - a change in a section that says ALL BOTS is read back from the page, whichever bot is
 *     being edited.
 *
 * A form is sent the way the save bar and a browser send it: every field the page holds,
 * the changed one changed. So a section whose form forgot a field, or whose switch the
 * handler reads as "off" when the other half of a split section is saved, shows here as a
 * value that moved without being touched. That is asserted too: nothing but the changed
 * field may differ on the page afterwards, in any of the page's forms.
 *
 * Every change is put back, and the putting back is asserted as well, so the walk leaves
 * the panel as it found it and a later form is not judged against an earlier one's change.
 *
 * What it cannot see: that the bar itself counts and sends (a browser does, see
 * `verify:panel-browser`), and being asked for the passkey again, which needs a registered
 * passkey and is `verify:security`'s subject.
 *
 *   npx tsx scripts/verify-panel-save.ts [--only /system/settings]
 */

import type { FastifyInstance } from 'fastify';
import { previewCookie } from './lib/panel-crawl.js';
import { all, closest, first, hasClass, parse, text, type El } from './lib/mini-dom.js';
import { ALL_PAGES } from '../src/web/panel/structure.js';

let failures = 0;
function check(label: string, ok: boolean, detail = ''): void {
  if (!ok) failures++;
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${label}${detail ? `: ${detail}` : ''}`);
}

interface Session {
  cookie: string;
  csrf: string;
}

const isControl = (e: El): boolean => ['input', 'select', 'textarea'].includes(e.tag) && 'name' in e.attrs;

/** What a control holds, as a browser would send it. null: it sends nothing (an unticked box). */
function valueOf(el: El): string | null {
  if (el.tag === 'select') {
    const options = all(el, (e) => e.tag === 'option');
    const chosen = options.find((o) => 'selected' in o.attrs) ?? options[0];
    return chosen ? (chosen.attrs['value'] ?? text(chosen)) : '';
  }
  if (el.tag === 'textarea') {
    const raw = el.children.map((c) => (typeof c === 'string' ? c : '')).join('');
    return raw
      .replace(/^\r?\n/, '')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&amp;/g, '&');
  }
  const type = el.attrs['type'] ?? 'text';
  if (type === 'checkbox' || type === 'radio') return 'checked' in el.attrs ? (el.attrs['value'] ?? 'on') : null;
  return el.attrs['value'] ?? '';
}

interface Form {
  /** Stable across reloads: the section it stands in, and where it sends. */
  key: string;
  action: string;
  scope: string;
  /** The words beside the heading: "This bot: CIND3R3LLA". */
  scopeText: string;
  section: string;
  controls: El[];
}

function formsOf(root: El): Form[] {
  const main = first(root, (e) => e.tag === 'main');
  if (!main) return [];
  const out: Form[] = [];
  const seen = new Map<string, number>();
  for (const form of all(main, (e) => e.tag === 'form' && 'data-save' in e.attrs)) {
    const id = form.attrs['id'];
    const section = closest(form, (e) => e.tag === 'section' && 'data-section' in e.attrs);
    const scopeEl = section ? first(section, (e) => hasClass(e, 'sc')) : null;
    const inside = all(form, (e) => isControl(e) && (e.attrs['form'] === undefined || e.attrs['form'] === id));
    const outside = id ? all(root, (e) => isControl(e) && e.attrs['form'] === id && !inside.includes(e)) : [];
    const base = `${section?.attrs['id'] ?? '?'} -> ${form.attrs['action'] ?? ''}`;
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    out.push({
      key: n === 0 ? base : `${base} (${String(n + 1)})`,
      action: form.attrs['action'] ?? '',
      scope: scopeEl?.attrs['data-scope'] ?? 'none',
      scopeText: scopeEl ? text(scopeEl) : '',
      section: section?.attrs['data-section'] ?? '',
      controls: [...inside, ...outside],
    });
  }
  return out;
}

/** Every value on the page that a save could have moved, keyed by form and field. */
function snapshot(forms: Form[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const form of forms) {
    const counts = new Map<string, number>();
    for (const c of form.controls) {
      if ((c.attrs['type'] ?? '') === 'hidden') continue;
      const name = c.attrs['name'] ?? '';
      const type = c.attrs['type'] ?? c.tag;
      // Boxes that share a name are told apart by their value; other repeats by position.
      const n = counts.get(name) ?? 0;
      counts.set(name, n + 1);
      const id = type === 'checkbox' || type === 'radio' ? `${name}=${c.attrs['value'] ?? 'on'}` : n === 0 ? name : `${name}#${String(n)}`;
      out.set(`${form.key} | ${id}`, String(valueOf(c)));
    }
  }
  return out;
}

interface Change {
  control: El;
  describe: string;
  /** Applied to the body a browser would send. */
  apply: (body: URLSearchParams) => void;
}

/** The changes worth trying on a form, most harmless first. */
function candidates(form: Form): Change[] {
  const out: Change[] = [];
  const usable = form.controls.filter((c) => (c.attrs['type'] ?? '') !== 'hidden' && !('disabled' in c.attrs) && !('readonly' in c.attrs));
  const setOne = (name: string, index: number, value: string) => (body: URLSearchParams) => {
    const values = body.getAll(name);
    values[index] = value;
    body.delete(name);
    for (const v of values) body.append(name, v);
  };
  const indexOf = (c: El): number => form.controls.filter((x) => x.attrs['name'] === c.attrs['name'] && valueOf(x) !== null).indexOf(c);
  for (const c of usable) {
    const name = c.attrs['name'] ?? '';
    const type = c.attrs['type'] ?? c.tag;
    if (c.tag === 'input' && type === 'number') {
      const now = Number(c.attrs['value'] ?? '0');
      const step = Number(c.attrs['step'] ?? '1') || 1;
      const max = c.attrs['max'] !== undefined ? Number(c.attrs['max']) : Infinity;
      const next = now + step <= max ? now + step : now - step;
      if (Number.isFinite(next)) out.push({ control: c, describe: `${name}: ${String(now)} -> ${String(next)}`, apply: setOne(name, indexOf(c), String(next)) });
    }
  }
  for (const c of usable) {
    const name = c.attrs['name'] ?? '';
    if (c.tag === 'input' && c.attrs['type'] === 'checkbox') {
      const value = c.attrs['value'] ?? 'on';
      const on = 'checked' in c.attrs;
      out.push({
        control: c,
        describe: `${name}${value !== 'on' ? `=${value}` : ''}: ${on ? 'on -> off' : 'off -> on'}`,
        apply: (body) => {
          if (on) {
            const keep = body.getAll(name).filter((v) => v !== value);
            body.delete(name);
            for (const v of keep) body.append(name, v);
          } else body.append(name, value);
        },
      });
    }
  }
  for (const c of usable) {
    const name = c.attrs['name'] ?? '';
    if (c.tag === 'select') {
      const options = all(c, (e) => e.tag === 'option' && !('disabled' in e.attrs)).map((o) => o.attrs['value'] ?? text(o));
      const now = valueOf(c) ?? '';
      const next = options.find((o) => o !== now);
      if (next !== undefined) out.push({ control: c, describe: `${name}: ${now} -> ${next}`, apply: setOne(name, indexOf(c), next) });
    }
  }
  for (const c of usable) {
    const name = c.attrs['name'] ?? '';
    const type = c.attrs['type'] ?? c.tag;
    if ((c.tag === 'input' && (type === 'text' || type === 'search' || type === 'url')) || c.tag === 'textarea') {
      const now = valueOf(c) ?? '';
      if (type === 'url' || /url$/i.test(name)) {
        const to = now === 'https://example.org/check' ? 'https://example.org/other' : 'https://example.org/check';
        out.push({ control: c, describe: `${name}: "${now.slice(0, 24)}" -> "${to}"`, apply: setOne(name, indexOf(c), to) });
      }
      // A word added at the end: harmless for a sentence, and refused by a field that takes
      // a pattern, in which case the next candidate is tried.
      // The one text that has to be a colour (CCB-S6-042).
      const next = name === 'panelAccentOwn' ? '#7FE0A0' : now === '' ? 'check' : `${now} x`;
      const tied = name === 'panelAccentOwn' ? ' together with the choice "My own"' : '';
      out.push({ control: c, describe: `${name}: "${now.slice(0, 24)}" -> "${next.slice(0, 26)}"${tied}`, apply: setOne(name, indexOf(c), next) });
    }
  }
  // Some settings only make sense together: a room to play into needs a rhythm to play in.
  const pick = out.find((c) => c.control.tag === 'select');
  const number = out.find((c) => c.control.attrs['type'] === 'number');
  if (pick && number) {
    out.splice(Math.min(out.length, 4), 0, {
      control: pick.control,
      describe: `${pick.describe} together with ${number.describe}`,
      apply: (body) => {
        pick.apply(body);
        number.apply(body);
      },
    });
  }
  return out;
}

function bodyOf(form: Form, csrf: string): URLSearchParams {
  const body = new URLSearchParams();
  let hasCsrf = false;
  for (const c of form.controls) {
    if ('disabled' in c.attrs) continue;
    if (c.attrs['type'] === 'file' || c.attrs['type'] === 'submit' || c.attrs['type'] === 'button') continue;
    const v = valueOf(c);
    if (v === null) continue;
    if (c.attrs['name'] === '_csrf') hasCsrf = true;
    body.append(c.attrs['name'] ?? '', v);
  }
  if (!hasCsrf) body.append('_csrf', csrf);
  return body;
}

async function main(): Promise<void> {
  const only = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1] : undefined;
  const { buildPreviewApp } = await import('./lib/preview-app.js');
  const { app, botIds } = await buildPreviewApp(0, true);
  await (app as FastifyInstance).ready();

  const open = async (bot: number): Promise<Session> => {
    const cookie = await previewCookie(app);
    const home = await app.inject({ url: '/home', headers: { cookie } });
    const csrf = /data-csrf="([^"]+)"/.exec(home.body)?.[1] ?? '';
    const r = await app.inject({
      method: 'POST',
      url: '/console/select-bot',
      headers: { cookie, 'content-type': 'application/x-www-form-urlencoded' },
      payload: new URLSearchParams({ _csrf: csrf, botProfileId: String(bot), returnTo: '/home' }).toString(),
    });
    if (r.statusCode >= 400) throw new Error(`could not choose bot ${String(bot)}: ${String(r.statusCode)}`);
    return { cookie, csrf };
  };
  const mine = await open(botIds[0]);
  const other = await open(botIds[1]);
  const read = async (s: Session, url: string): Promise<{ status: number; forms: Form[]; body: string }> => {
    const r = await app.inject({ url, headers: { cookie: s.cookie } });
    return { status: r.statusCode, forms: r.statusCode === 200 ? formsOf(parse(r.body).root) : [], body: r.body };
  };

  // Every address of the structure, and the pages a list leads to (one stream, one law).
  const addresses = ALL_PAGES.flatMap((p) => (p.tabs ? p.tabs.map((t) => t.href) : [p.href]));
  const linked: string[] = [];
  for (const href of addresses) {
    const page = await app.inject({ url: href, headers: { cookie: mine.cookie } });
    for (const m of page.body.matchAll(/<a\b[^>]*\bdata-index="[^"]*"[^>]*>/g)) {
      const to = /\shref="([^"]+)"/.exec(m[0])?.[1];
      if (to && to.startsWith('/') && !linked.includes(to) && linked.length < 12) linked.push(to);
    }
  }
  const pages = [...addresses, ...linked].filter((href) => only === undefined || href === only);

  let saved = 0;
  let savedBot = 0;
  let savedAll = 0;
  let stepUp = 0;
  const pagesThatSave: string[] = [];
  const pagesSaved = new Set<string>();
  const blocked: string[] = [];

  for (const href of pages) {
    const before = await read(mine, href);
    if (before.forms.length === 0) continue;
    pagesThatSave.push(href);
    console.log(`\n${href}  (${String(before.forms.length)} form${before.forms.length === 1 ? '' : 's'})`);
    const otherBefore = snapshot((await read(other, href)).forms);

    for (const formKey of before.forms.map((f) => f.key)) {
      // Read the page again for every form: the one before may have changed it and put it back.
      const fresh = await read(mine, href);
      const form = fresh.forms.find((f) => f.key === formKey);
      if (!form) {
        check(`${formKey}: the form is still on the page`, false);
        continue;
      }
      const visible = form.controls.filter((c) => (c.attrs['type'] ?? '') !== 'hidden');
      if (visible.length > 0 && visible.every((c) => 'disabled' in c.attrs)) {
        // Nothing here can be changed in this preview (no model server, no running bot). Then
        // every control says why; saving it is driven where the thing it needs exists.
        const reasons = visible.every((c) => {
          const row = closest(c, (e) => hasClass(e, 'rw'));
          return (row && first(row, (e) => 'data-blocked' in e.attrs)) !== null || closest(c, (e) => 'data-blocked-by' in e.attrs) !== null;
        });
        blocked.push(`${href}: ${form.section}`);
        check(`${form.section} [${form.scope}]: cannot be used here, and every control says why`, reasons);
        continue;
      }
      if (visible.length > 0 && candidates(form).length === 0) {
        // A list with one entry: nobody else can be chosen until she runs.
        blocked.push(`${href}: ${form.section}`);
        check(`${form.section} [${form.scope}]: only one choice exists here, and the page says why`, /not running|no .* yet|none/i.test(fresh.body));
        continue;
      }
      const was = snapshot(fresh.forms);
      let done = false;
      let lastRefusal = '';
      for (const change of candidates(form).slice(0, 6)) {
        const body = bodyOf(form, mine.csrf);
        change.apply(body);
        const r = await app.inject({
          method: 'POST',
          url: form.action,
          headers: { cookie: mine.cookie, 'content-type': 'application/x-www-form-urlencoded', 'x-csrf-token': mine.csrf },
          payload: body.toString(),
        });
        if (r.statusCode === 403 && r.headers['x-step-up-required'] === '1') {
          stepUp++;
          check(`${form.section} [${form.scope}]: asks for the passkey again before it saves`, true);
          done = true;
          break;
        }
        const location = String(r.headers['location'] ?? '');
        if (r.statusCode >= 400 || /[?&]error=/.test(location)) {
          lastRefusal = `${change.describe} refused (${String(r.statusCode)} ${decodeURIComponent(location).slice(0, 90)})`;
          continue;
        }
        const after = snapshot((await read(mine, href)).forms);
        const moved = [...after.entries()].filter(([k, v]) => was.get(k) !== v).map(([k]) => k);
        const expectedKey = [...was.keys()].find((k) => {
          const name = change.control.attrs['name'] ?? '';
          const type = change.control.attrs['type'] ?? change.control.tag;
          const id = type === 'checkbox' ? `${name}=${change.control.attrs['value'] ?? 'on'}` : name;
          return k === `${form.key} | ${id}` || k.startsWith(`${form.key} | ${id}#`);
        });
        if (moved.length === 0) {
          // Accepted and nothing moved: a value the handler normalises back, or a field it
          // does not read. Try another before judging the form.
          lastRefusal = `${change.describe} was accepted and the page shows the old value`;
          continue;
        }
        const label = `${form.section} [${form.scope}]: ${change.describe}`;
        check(`${label}, read back`, expectedKey !== undefined && moved.includes(expectedKey), moved.slice(0, 3).join(', '));
        const collateral = moved.filter((k) => k !== expectedKey && !k.startsWith(`${form.key} | ${change.control.attrs['name'] ?? ''}`) && !(change.describe.includes(' together with ') && k.startsWith(`${form.key} | `)));
        check('  and nothing else on the page moved', collateral.length === 0, collateral.slice(0, 4).join(' ; '));
        const otherAfter = snapshot((await read(other, href)).forms);
        const otherMoved = [...otherAfter.entries()].filter(([k, v]) => otherBefore.get(k) !== v).map(([k]) => k);
        // A page may list the things of every bot, each naming the bot it belongs to (who plays
        // what). The other bot's page then shows this very thing, and rightly the new value.
        const theirs = (await read(other, href)).forms.find((x) => x.key === form.key);
        if (form.scope === 'bot' && theirs !== undefined && theirs.scopeText === form.scopeText) {
          check(`  and it says whose it is wherever it is seen (${form.scopeText})`, form.scopeText.length > 'This bot'.length);
          savedBot++;
        } else if (form.scope === 'bot') {
          check('  and the other bot\'s page shows what it showed', otherMoved.length === 0, otherMoved.slice(0, 3).join(' ; '));
          savedBot++;
        } else if (form.scope === 'all') {
          check('  and the other bot\'s page shows the new value too', expectedKey !== undefined && otherMoved.includes(expectedKey), otherMoved.slice(0, 3).join(' ; ') || 'unchanged there');
          savedAll++;
        }
        // Put it back, as the page held it.
        const undo = await app.inject({
          method: 'POST',
          url: form.action,
          headers: { cookie: mine.cookie, 'content-type': 'application/x-www-form-urlencoded', 'x-csrf-token': mine.csrf },
          payload: bodyOf(form, mine.csrf).toString(),
        });
        if (/[?&]error=/.test(String(undo.headers['location'] ?? '')) && change.describe.includes(' together with ')) {
          // Nothing at all is not a rhythm. Going back to none is a step of its own on the page.
          const back = /action="[^"]*\/onrequest"/.test((await read(mine, href)).body);
          check('  and going back to none is offered as a step of its own', back);
          saved++;
          pagesSaved.add(href);
          done = true;
          break;
        }
        const restored = snapshot((await read(mine, href)).forms);
        const still = [...restored.entries()].filter(([k, v]) => was.get(k) !== v).map(([k]) => k);
        check('  and saving the page as it was puts it back', undo.statusCode < 400 && still.length === 0, still.slice(0, 3).join(' ; '));
        saved++;
        pagesSaved.add(href);
        done = true;
        break;
      }
      if (!done) check(`${form.section} [${form.scope}] (${form.action}): one change could be saved`, false, lastRefusal || 'the form has no control that can be changed');
    }
  }

  console.log('\nIn all');
  check(`every page that saves had a change saved and read back (${String(pagesSaved.size)} of ${String(pagesThatSave.length)})`, only !== undefined || pagesThatSave.every((p) => pagesSaved.has(p) || blocked.some((b) => b.startsWith(`${p}: `))), pagesThatSave.filter((p) => !pagesSaved.has(p)).join(', '));
  if (only === undefined) {
    check(`for one bot (${String(savedBot)} sections that say "this bot")`, savedBot >= 10, String(savedBot));
    check(`and for all bots (${String(savedAll)} sections that say "all bots")`, savedAll >= 10, String(savedAll));
  }
  console.log(`  ${String(saved)} forms saved and read back.${blocked.length > 0 ? ` Not usable in the preview: ${blocked.join('; ')}.` : ''}`);

  await (app as FastifyInstance).close();
  console.log(failures === 0 ? '\nPanel save: PASSED\n' : `\nPanel save: ${String(failures)} FAILED\n`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
