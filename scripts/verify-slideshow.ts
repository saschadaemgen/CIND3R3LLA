/**
 * The slideshow of the full view (CCB-S6-027, D-289), without a browser.
 *
 * The TIMELINE is the code a visitor runs (`SHOW_CORE`), driven here with a clock of its own:
 * scale and blur at the four moments of the briefing's table, the cut only at full blur, a
 * picture that is not ready holding the cut back, a pause, a press, reduced motion. The SERVER
 * half runs on the real server over a real stream: what takes part and in which order, where
 * the show begins, that nothing which left the stream can be reached through it, that only a
 * released song is offered and served, and the settings through the real page.
 *
 * What only a browser can decide is in `verify-slideshow-browser.ts`. How the motion LOOKS is
 * seen by looking.
 */

import { execFile } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import ffmpegPath from 'ffmpeg-static';
import { signIn } from './lib/admin-form.js';
import { buildStage, releaseTrack } from './lib/full-view-stage.js';
import { DEFAULT_ARCHIVE } from '../src/archive/settings.js';
import { LIGHT_CORE } from '../src/web/front/light-client.js';
import { SHOW_CORE, SHOW_VIEW, BLUR_CORE } from '../src/web/front/slideshow-client.js';
import { getEmbedInstance, normalizeEmbedSettings, updateEmbedInstance, type EmbedSettings } from '../src/db/embeds.js';
import { viewToken, type ViewItem } from '../src/web/front/full-view.js';
import { addTrack } from '../src/plugins/music/library.js';
import { getTrack, listPlayableTracks } from '../src/plugins/music/store.js';

let failures = 0;
function check(label: string, ok: boolean, detail = ''): void {
  if (!ok) failures++;
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${label}${!ok && detail ? `: ${detail}` : ''}`);
}
const near = (a: number, b: number, by = 0.004): boolean => Math.abs(a - b) <= by;

interface Step {
  phase: string;
  scale: number;
  blur: number;
  still: boolean;
}
interface Show {
  state: Step & { paused: boolean; queue: number };
  step(dt: number): Step;
  go(d: number): void;
  pause(on: boolean): void;
  run(on: boolean): void;
}
interface Orders {
  seconds: number;
  still?: boolean;
  run?: boolean;
  words?: () => number;
  ready: (d: number) => boolean | null;
  cut: (d: number) => void;
  rush?: () => void;
  landed?: () => void;
}
type Make = (o: Orders) => Show;
// The visitor's own code, not a copy of it.
// eslint-disable-next-line @typescript-eslint/no-implied-eval
const made = new Function(`${SHOW_CORE};return createShow;`)() as Make;
const createShow: Make = (o) => made({ run: true, ...o });

function timeline(): void {
  console.log('\n1. The timeline, a thousandth of a second at a time');
  const MS = 0.001;
  let cuts: { at: number; scale: number; blur: number }[] = [];
  let t = 0;
  let last: Step = { phase: '', scale: 1, blur: 0, still: false };
  const show = createShow({
    seconds: 5,
    ready: () => true,
    cut: () => cuts.push({ at: t, scale: last.scale, blur: last.blur }),
  });
  const run = (seconds: number): void => {
    for (const end = t + seconds; t < end - 1e-9; ) {
      t += MS;
      last = { ...show.step(MS) };
    }
  };
  show.step(0);
  check('the first picture has no Arrive: it starts sharp and at its own size', show.state.phase === 'drift' && show.state.scale === 1 && show.state.blur === 0);
  run(4.35);
  check('CONTROL: until then nothing was cut', cuts.length === 0);
  while (cuts.length === 0) run(MS);
  check('the cut stands at scale 2.4 and full blur, on the side that leaves', near(cuts[0]?.scale ?? 0, 2.4) && near(cuts[0]?.blur ?? 0, 1), JSON.stringify(cuts[0]));
  check('and on the side that comes, in the same frame', near(last.scale, 2.4) && near(last.blur, 1) && last.phase === 'arrive', JSON.stringify(last));

  const from = t;
  const at = (s: number): Step => {
    run(from + s - t);
    return last;
  };
  let p = at(0.65);
  check('0.65 s: scale 1.0, no blur', near(p.scale, 1) && near(p.blur, 0), JSON.stringify(p));
  p = at(2.65);
  check('half of the drift: scale 1.03, no blur', near(p.scale, 1.03) && p.blur === 0, JSON.stringify(p));
  p = at(4.65);
  check('4.65 s: scale 1.06, no blur', near(p.scale, 1.06) && near(p.blur, 0), JSON.stringify(p));
  p = at(4.825);
  check('half of the rush: the fourth power has moved a sixteenth of the way', near(p.scale, 1.06 + (2.4 - 1.06) / 16, 0.01) && near(p.blur, 1 / 16, 0.01), JSON.stringify(p));
  p = at(4.999);
  check('5.0 s: scale 2.4, full blur', near(p.scale, 2.4, 0.03) && near(p.blur, 1, 0.03), JSON.stringify(p));
  run(0.004);
  check('and that is where the next cut came', cuts.length === 2 && near((cuts[1]?.at ?? 0) - from, 5, 0.005), String((cuts[1]?.at ?? 0) - from));
  const arrive = t;
  run(0.1625);
  check(`Arrive brakes: a quarter in, ${(1 - 0.75 ** 4).toFixed(2)} of the way is done`, near(last.blur, 0.75 ** 4, 0.02), `${String(last.blur)} at ${String(t - arrive)}`);

  console.log('\n2. At sixty frames a second, and at an uneven rate');
  for (const [name, step] of [['60 a second', (): number => 1 / 60], ['uneven, 8 to 90 ms', (i: number): number => 0.008 + ((i * 37) % 83) / 1000]] as [string, (i: number) => number][]) {
    cuts = [];
    let prev: Step | null = null;
    let peaks = true;
    let sharpCut = false;
    let time = 0;
    const s = createShow({ seconds: 5, ready: () => true, cut: () => {
      cuts.push({ at: time, scale: prev?.scale ?? 0, blur: prev?.blur ?? 0 });
      if ((prev?.blur ?? 0) !== 1 || (prev?.scale ?? 0) !== 2.4) peaks = false;
    } });
    for (let i = 0; cuts.length < 6; i++) {
      const d = step(i);
      time += d;
      const n = cuts.length;
      const now = { ...s.step(d) };
      if (cuts.length > n && (now.blur !== 1 || now.scale !== 2.4)) sharpCut = true;
      prev = now;
    }
    check(`${name}: every cut has a frame at exactly 2.4 and full blur on both sides`, peaks && !sharpCut);
    const each = ((cuts[5]?.at ?? 0) - (cuts[0]?.at ?? 0)) / 5;
    check(`${name}: a picture lasts five seconds`, near(each, 5, name.startsWith('60') ? 0.05 : 0.2), each.toFixed(3));
  }

  console.log('\n3. Waiting, pausing, pressing');
  let ready = false;
  let n = 0;
  const s = createShow({ seconds: 5, ready: () => ready, cut: () => { n++; } });
  const go = (x: Show, seconds: number): Step => {
    let r = x.state as Step;
    for (let i = 0; i < Math.round(seconds * 1000); i++) r = x.step(MS);
    return { ...r };
  };
  let r = go(s, 7);
  check('a picture that is not decoded delays the cut, and this one keeps drifting', n === 0 && r.phase === 'drift' && r.scale > 1.1 && r.blur === 0, JSON.stringify(r));
  const waited = r.scale;
  ready = true;
  r = go(s, 0.002);
  check('the rush then begins from where the drift stands', r.phase === 'rush' && near(r.scale, waited, 0.002), JSON.stringify(r));
  go(s, 0.36);
  check('and the cut comes', n === 1);
  go(s, 0.65 + 1.5);
  s.pause(true);
  const held = go(s, 0.001).scale;
  r = go(s, 9);
  check('a pause in the drift: the picture stands still where it is', r.still && r.scale === held && n === 1 && held > 1.01, JSON.stringify(r));
  s.pause(false);
  r = go(s, 1);
  check('continued, it goes on from there', near(r.scale, held + 0.06 / 4, 0.001) && n === 1, JSON.stringify(r));
  s.go(1);
  r = go(s, 0.34);
  check('a press on Next: the rush at once, 0.35 s', n === 1 && r.phase === 'rush' && r.blur > 0.8, JSON.stringify(r));
  go(s, 0.02);
  check('the same cut, and the show carries on', n === 2 && s.state.phase === 'arrive');
  go(s, 1);
  s.pause(true);
  s.go(1);
  go(s, 0.4);
  s.pause(false);
  s.pause(true);
  r = go(s, 2);
  check('a pause during a cut finishes the cut first, and then stands still and sharp', n === 3 && r.still && r.blur === 0 && r.scale === 1, JSON.stringify(r));
  s.go(-1);
  go(s, 2);
  check('Previous works while it is paused, and it stays paused', n === 4 && s.state.still);

  console.log('\n3b. By hand: the same cut, and every press counts (CCB-S6-030)');
  let took: number[] = [];
  let tops: string[] = [];
  let side: (d: number) => boolean | null = () => true;
  const told: string[] = [];
  const hand = made({
    seconds: 5,
    ready: (d) => side(d),
    cut: (d) => {
      took.push(d);
      tops.push(`${hand.state.scale.toFixed(3)}/${hand.state.blur.toFixed(3)}`);
    },
    rush: () => told.push('leaves'),
    landed: () => told.push('stands'),
  });
  r = go(hand, 8);
  check('outside the show nothing drifts and nothing is drawn anew', r.still && r.scale === 1 && took.length === 0);
  hand.go(1);
  r = go(hand, 0.351);
  check('a press: 0.35 s to scale 2.4 and full blur', near(r.scale, 2.4) && near(r.blur, 1), JSON.stringify(r));
  r = go(hand, 0.655);
  check('and 0.65 s later it stands at its own size, and stays there', r.phase === 'drift' && r.scale === 1 && r.blur === 0 && took.join() === '1' && go(hand, 3).scale === 1, JSON.stringify(r));
  check('the cut stood at the peak', tops.join() === '2.400/1.000', tops.join());
  check('the view is told when one leaves and when the next one stands', told.join() === 'leaves,stands', told.join());
  took = [];
  tops = [];
  for (let i = 0; i < 3; i++) hand.go(1);
  r = go(hand, 4);
  check('three quick presses go three on', took.join() === '1,1,1' && r.still, took.join());
  check('  and every one of them is cut at the peak', tops.every((p) => p === '2.400/1.000'), tops.join());
  took = [];
  hand.go(1);
  hand.go(1);
  let lowest = 9;
  go(hand, 0.351);
  for (let i = 0; i < 500 && took.length < 2; i++) lowest = Math.min(lowest, hand.step(MS).blur);
  check('  between them it does not stop: the smear stays full', lowest > 0.999 && took.length === 2, `${String(lowest)} ${String(took.length)}`);
  go(hand, 2);
  took = [];
  hand.go(1);
  go(hand, 0.35 + 0.002 + 0.2);
  const turned = { ...hand.state };
  hand.go(1);
  r = { ...hand.step(MS) };
  check('a press while it brakes turns it round where it stands', turned.phase === 'arrive' && r.phase === 'rush' && near(r.scale, turned.scale, 0.01) && near(r.blur, turned.blur, 0.01) && turned.blur > 0.01, JSON.stringify([turned, r]));
  go(hand, 3);
  hand.go(1);
  hand.go(1);
  hand.go(-1);
  took = [];
  go(hand, 3);
  check('one back and two on are one on', took.join() === '1', took.join());
  took = [];
  side = () => (took.length < 2 ? true : null);
  for (let i = 0; i < 6; i++) hand.go(1);
  r = go(hand, 4);
  check('presses beyond the last one are forgotten, and it stands', took.length === 2 && r.still && hand.state.queue === 0, took.join());
  side = () => false;
  took = [];
  hand.go(1);
  r = go(hand, 2);
  check('one that is not there yet: nothing moves, and the press is kept', took.length === 0 && r.scale === 1 && hand.state.queue === 1);
  side = () => true;
  go(hand, 0.4);
  check('  once it is there the cut comes', took.length === 1);

  console.log('\n3c. Words stay long enough to be read');
  let words = 0;
  let clock = 0;
  let when: number[] = [];
  const reader = createShow({ seconds: 5, words: () => words, ready: () => true, cut: () => when.push(clock) });
  const between = (w: number): number => {
    words = w;
    when = [];
    while (when.length < 2) {
      reader.step(MS);
      clock += MS;
    }
    return (when[1] ?? 0) - (when[0] ?? 0);
  };
  check('a slide that needs six seconds of drift gets them', near(between(6), 7, 0.01), String(between(6)));
  check('one that needs less keeps the operator\'s five seconds', near(between(2), 5, 0.01), String(between(2)));

  console.log('\n4. Reduced motion');
  let shown = 0;
  let moved = false;
  const calm = createShow({ seconds: 5, still: true, ready: () => true, cut: () => { shown++; } });
  let total = 0;
  while (shown < 3) {
    const x = calm.step(MS);
    total += MS;
    if (x.scale !== 1 || x.blur !== 0) moved = true;
  }
  check('no zoom and no blur, ever', !moved);
  let plain = 0;
  const swap = made({ seconds: 5, still: true, ready: () => true, cut: () => plain++ });
  swap.go(1);
  swap.go(1);
  const first = { ...swap.step(MS) };
  swap.step(MS);
  check('by hand it is a plain swap, at once, and both presses count', plain === 2 && first.phase === 'drift' && swap.step(MS).still);
  check('and one picture still lasts five seconds', near(total, 4.6 + 5 + 5, 0.02), String(total));
}

/** Two seconds of a low note, two of a high one. */
async function sound(file: string): Promise<void> {
  const binary: unknown = ffmpegPath;
  await promisify(execFile)(String(binary), ['-y', '-nostdin', '-f', 'lavfi', '-i', 'sine=frequency=60:duration=2', '-f', 'lavfi', '-i', 'sine=frequency=6000:duration=2', '-filter_complex', '[0][1]concat=n=2:v=0:a=1', file], { windowsHide: true });
}

async function server(): Promise<void> {
  const stage = await buildStage();
  const { app, db, ids } = stage;
  const json = async <T>(url: string): Promise<{ code: number; body: T }> => {
    const r = await app.inject({ url });
    return { code: r.statusCode, body: (r.headers['content-type'] ?? '').toString().includes('json') ? (r.json() as T) : (r.body as T) };
  };
  const set = async (id: string, change: (s: EmbedSettings) => EmbedSettings): Promise<void> => {
    const i = await getEmbedInstance(db, id);
    if (!i) throw new Error('no instance');
    await updateEmbedInstance(db, id, i.name, change(i.settings));
  };
  const item = async (id: string, t: string, q = ''): Promise<ViewItem | null> => {
    const r = await json<ViewItem>(`/embed/${id}/view/${t}?x=1${q}`);
    return r.code === 200 ? r.body : null;
  };
  const first = async (id: string, q = ''): Promise<string | null> => (await json<{ first: string | null }>(`/embed/${id}/slideshow${q}`)).body.first;
  const t = (n: keyof typeof ids): string => viewToken(ids[n]);

  console.log('\n5. What takes part, and in which order');
  // Newest to oldest, as Next walks: the pictures, without the videos and the song's cover.
  const withAnimated = [t('uncleaned'), t('animated'), t('square'), t('wide'), t('portrait')];
  const walk = async (id: string, start: string | null, q: string): Promise<string[]> => {
    const out: string[] = [];
    for (let at = start; at && out.length < 30; ) {
      out.push(at);
      at = (await item(id, at, q))?.next ?? null;
    }
    return out;
  };
  // The ordinary post of words is the oldest; one of hers with small print, one that is nothing
  // but small print, and one of the other group stand further up.
  const said = async (group: number, day: string, text: string, bot: { foot: number[] } | null): Promise<number> => {
    const r = await db.query<{ id: string }>(
      `INSERT INTO messages (group_id, group_msg_id, sender_member_id, sender_display_name, sent_at, type, text_body, raw_json, is_bot, bot_category, bot_lang, search_body, mentions_scanned, foot_lines)
       VALUES ($1, (SELECT 1 + max(group_msg_id) FROM messages), $2, $3, $4::timestamptz, 'text', $5, '{}', $6, $7, 'en', $8, $6, $9::int[]) RETURNING id`,
      [group, bot ? 'bot' : 'member-ada-00000000000000', bot ? 'CIND3R3LLA' : 'Ada', day, text, bot !== null, bot ? 'lookup' : null, bot ? text : null, bot?.foot ?? null],
    );
    return Number(r.rows[0]?.id);
  };
  await stage.archive.save({ ...DEFAULT_ARCHIVE, publishBotMessages: true, categories: { ...DEFAULT_ARCHIVE.categories, music: true, lookup: true } }, 'check');
  const hers = await said(10, '2026-08-05T15:00:00Z', 'It opens at nine.\n🔎 From the web: a.example [1](https://a.example/x)', { foot: [1] });
  const small = await said(10, '2026-08-06T15:00:00Z', '🔎 From the web: a.example [1](https://a.example/x)', { foot: [0] });
  const other = await said(4, '2026-08-05T16:00:00Z', 'Words of another group.', null);
  const start = await first(stage.limited);
  check('it begins with the newest picture', start === t('uncleaned'), String(start));
  const show = await walk(stage.limited, start, '&show=1');
  check('pictures and animated pictures, in the order Next walks them', show.join() === withAnimated.join(), show.join());
  const spoken = await walk(stage.limited, start, '&show=2');
  check('with texts, posts of words stand among them at their place in the stream', spoken.join() === [t('uncleaned'), t('animated'), t('square'), viewToken(hers), t('wide'), t('portrait'), t('text')].join(), spoken.join());
  check('a file, a link and a post that is nothing but small print do not', ![t('file'), t('link'), t('voice'), viewToken(small)].some((x) => spoken.includes(x)));
  check('and none of another group', !spoken.includes(viewToken(other)) && (await walk(stage.open, await first(stage.open), '&show=2')).includes(viewToken(other)));
  const slide = await item(stage.limited, viewToken(hers), '&show=2');
  check('one of her answers is a slide of its words, without the small print in them', slide?.kind === 'text' && slide.say.map((x) => x.t).join('') === 'It opens at nine.' && slide.foot.length === 1 && slide.src === '' && slide.bot, JSON.stringify(slide));
  check('it says who and when, and offers nothing to download', slide?.name === 'CIND3R3LLA' && slide.timeText !== '' && slide.download === null && !slide.cleaned && slide.show);
  check('opened by hand there is no such thing: words do not open', (await json(`/embed/${stage.limited}/view/${viewToken(hers)}`)).code === 404);
  check('and asked for from where the show ended, its neighbours are pictures and videos', (await item(stage.limited, viewToken(hers), '&show=0'))?.next === t('wide') && (await item(stage.limited, viewToken(hers), '&show=0'))?.prev === t('square'));
  check('words that only the visitor\'s own filter leaves out are left out', !(await walk(stage.limited, start, '&show=2&type=image')).includes(viewToken(hers)));
  await db.query('UPDATE messages SET deleted = TRUE WHERE id = $1', [hers]);
  check('taken back, it is gone from the walk and by itself', !(await walk(stage.limited, start, '&show=2')).includes(viewToken(hers)) && (await item(stage.limited, viewToken(hers), '&show=2')) === null);
  const plain = await walk(stage.limited, t('cover'), '');
  check('CONTROL: Next itself also stops at the videos and the cover', [t('video'), t('upright'), t('cover')].every((x) => plain.includes(x)), plain.join());
  check('a video and a cover never appear', ![t('video'), t('upright'), t('cover')].some((x) => show.includes(x)));
  check('nothing of another group, nothing of somebody who never agreed', !show.includes(t('foreign')) && !show.includes(t('silent')));
  check('CONTROL: the other group\'s picture takes part where that group is shown', (await walk(stage.open, await first(stage.open), '&show=1')).includes(t('foreign')));
  check('the visitor\'s filters hold: only one picture says "wide"', (await item(stage.limited, t('wide'), '&show=1&q=wide'))?.next === null && (await first(stage.limited, '?q=wide')) === null);
  check('CONTROL: a filter that leaves two pictures leaves a show', (await first(stage.limited, '?type=image')) === t('uncleaned'));
  check('filtered to videos there is none', (await first(stage.limited, '?type=video')) === null);

  // Twelve videos in a row: more than one read of neighbours holds.
  const cols = (await db.query<{ c: string }>(`SELECT string_agg(quote_ident(column_name), ',') AS c FROM information_schema.columns WHERE table_name = 'messages' AND is_generated = 'NEVER' AND is_identity = 'NO' AND column_name NOT IN ('id', 'group_msg_id', 'shared_msg_id', 'sent_at')`)).rows[0]?.c ?? '';
  await db.query(
    `INSERT INTO messages (group_msg_id, sent_at, ${cols}) SELECT 9000 + n, m.sent_at + n * interval '1 minute', ${cols.split(',').map((c) => `m.${c}`).join(',')} FROM messages m, generate_series(1, 12) n WHERE m.id = $1`,
    [ids.video],
  );
  check('CONTROL: twelve more videos stand between two pictures', (await db.query<{ n: string }>(`SELECT count(*) AS n FROM published_messages WHERE type = 'video' AND group_id = 10`)).rows[0]?.n?.toString() === '14');
  check('and the show steps over all of them', (await item(stage.limited, t('uncleaned'), '&show=1'))?.next === t('animated'));
  await db.query('DELETE FROM messages WHERE group_msg_id > 9000');

  console.log('\n6. Where it is offered');
  const offered = async (id: string, n: keyof typeof ids): Promise<boolean | undefined> => (await item(id, t(n)))?.show;
  check('on a picture and on an animated one', (await offered(stage.limited, 'portrait')) === true && (await offered(stage.limited, 'animated')) === true);
  check('not on a video and not on a cover', (await offered(stage.limited, 'video')) === false && (await offered(stage.limited, 'cover')) === false);
  const page = async (id: string, q = '?view=frame'): Promise<string> => (await app.inject({ url: `/embed/${id}${q}` })).body;
  const button = /<button type="button" class="show-start" data-on="([01])"/;
  check('a button above the stream, in the framed look and in the ordinary one', button.exec(await page(stage.limited))?.[1] === '1' && button.exec(await page(stage.plain, ''))?.[1] === '1');
  check('it says what it does: Start slideshow', /class="show-start"[^>]*>.*?Start slideshow</s.test(await page(stage.limited)));
  check('in German it is Diashow starten', /class="show-start"[^>]*>.*?Diashow starten/s.test(await page(stage.limited, '?view=frame&lang=de')));
  check('with one picture left by the filters it is there but not offered', button.exec(await page(stage.limited, '?view=frame&q=wide'))?.[1] === '0');
  check('the teaser has none', !button.test(await page(stage.limited, '?view=teaser')));
  await set(stage.limited, (s) => ({ ...s, filters: { byType: false, byTime: false, search: false, byRating: false } }));
  check('with every filter switched off the button stands by itself', /class="show-row"><button type="button" class="show-start" data-on="1"/.test(await page(stage.limited)));
  await set(stage.limited, (s) => ({ ...s, filters: { byType: true, byTime: true, search: true }, slideshow: { ...s.slideshow, enabled: false } }));
  check('switched off: no button, no control, nowhere to begin', !button.test(await page(stage.limited)) && (await offered(stage.limited, 'portrait')) === false && (await first(stage.limited)) === null);
  check('and the full view is as it was: Next stops at the videos again', (await item(stage.limited, t('cover'), '&show=1'))?.next === t('upright'));
  await set(stage.limited, (s) => ({ ...s, slideshow: { ...s.slideshow, enabled: true } }));

  console.log('\n7. What leaves the stream leaves the show');
  check('CONTROL: before', (await item(stage.limited, t('animated'), '&show=1'))?.next === t('square') && (await item(stage.limited, t('square'), '&show=1')) !== null);
  await db.query('UPDATE messages SET deleted = TRUE WHERE id = $1', [ids.square]);
  check('a deleted picture is no neighbour any more', (await item(stage.limited, t('animated'), '&show=1'))?.next === t('wide'));
  check('and asked for by itself it is a 404, which is what the show asks before each cut', (await item(stage.limited, t('square'), '&show=1')) === null);
  await db.query('UPDATE messages SET deleted = TRUE WHERE id = ANY($1)', [[ids.animated, ids.wide, ids.portrait]]);
  check('with one picture left there is no show', (await first(stage.limited)) === null && (await offered(stage.limited, 'uncleaned')) === false);
  await db.query('UPDATE messages SET deleted = FALSE WHERE id = $1', [ids.square]);
  check('CONTROL: with a second one there is', (await first(stage.limited)) === t('uncleaned'));
  const kept = (await db.query<{ p: string }>('SELECT media_derived_path AS p FROM messages WHERE id = $1', [ids.square])).rows[0]?.p;
  await db.query('UPDATE messages SET media_derived_path = NULL WHERE id = $1', [ids.square]);
  check('a picture that is still held back does not count as the second', (await first(stage.limited)) === null);
  await db.query('UPDATE messages SET media_derived_path = $2 WHERE id = $1', [ids.square, kept]);
  await db.query('UPDATE messages SET deleted = FALSE WHERE id = ANY($1)', [[ids.animated, ids.wide, ids.portrait]]);

  console.log('\n8. The song');
  const SONG = `/embed/${stage.limited}/slideshow/song`;
  const cfg = async (): Promise<{ seconds: number; song: boolean }> => (JSON.parse(/id="lb-cfg"[^>]*>\s*(\{.*?\})\s*<\/script>/s.exec(await page(stage.limited, '?view=lightbox'))?.[1] ?? '{}') as { show: { seconds: number; song: boolean } }).show;
  check('none chosen: the view knows of none, and there is nothing to fetch', (await cfg()).song === false && (await app.inject({ url: SONG })).statusCode === 404);
  check('a track in no assigned playlist is not on offer', (await listPlayableTracks(db)).length === 0);
  await set(stage.limited, (s) => ({ ...s, slideshow: { ...s.slideshow, trackId: stage.trackId } }));
  check('and is not played even when an instance names it', (await cfg()).song === false && (await app.inject({ url: SONG })).statusCode === 404);
  await releaseTrack(db, stage.trackId);
  check('in a playlist of an enabled bot it is', (await listPlayableTracks(db)).map((x) => x.id).join() === String(stage.trackId));
  await db.query('DELETE FROM cinderella_playlist_tracks');
  check('out of the playlist it is gone again', (await app.inject({ url: SONG })).statusCode === 404);
  // Marked for the slideshow and in no playlist: the operator's first song (addendum 1).
  const added = await addTrack(db, stage.musicRoot, { bytes: Buffer.concat([Buffer.from([0xff, 0xfb, 0x90, 0x00]), Buffer.alloc(3000, 7)]), fileName: 'noc.mp3', kind: 'music', title: 'noc', artist: '', album: '', genre: '', cover: null, publicPlay: true }, async () => { throw new Error('no cover, no encode'); });
  const row = await getTrack(db, added.trackId);
  check('a track goes in through the panel\'s own path, with its file in its place', row?.title === 'noc' && row.artist === null && row.publicPlay && row.mime === 'audio/mpeg' && existsSync(row.filePath) && !row.filePath.includes('.upload-tmp'), JSON.stringify(row));
  check('marked and in no playlist it is on offer, and it alone', (await listPlayableTracks(db)).map((x) => x.title).join() === 'noc');
  check('and she cannot play it in a group: it is in no playlist', (await db.query('SELECT 1 FROM cinderella_playlist_tracks WHERE track_id = $1', [added.trackId])).rows.length === 0);
  await set(stage.limited, (s) => ({ ...s, slideshow: { ...s.slideshow, trackId: added.trackId } }));
  check('chosen, it is served', (await cfg()).song && (await app.inject({ url: SONG })).statusCode === 200);
  const adminMusic = await signIn(app, 'operator', 'verify-full-view-password');
  const meta = async (extra: Record<string, string>): Promise<void> => {
    const csrf = /"csrf":"([a-f0-9]{64})"/.exec(await adminMusic.get('/abilities/music'))?.[1] ?? '';
    await adminMusic.send(`/music/tracks/${String(added.trackId)}/meta`, { _csrf: csrf, ajax: '1', title: 'Night', artist: '', album: '', genre: '', kind: 'music', ...extra });
  };
  await meta({});
  let now = await getTrack(db, added.trackId);
  check('renamed on the Music page; a caller that does not know the mark leaves it alone', now?.title === 'Night' && now.publicPlay, JSON.stringify(now));
  await meta({ publicPlay: '0' });
  now = await getTrack(db, added.trackId);
  check('the mark taken off there: not on offer, not served', now?.publicPlay === false && (await listPlayableTracks(db)).length === 0 && (await app.inject({ url: SONG })).statusCode === 404);
  await meta({ publicPlay: '1' });
  check('and put back', (await app.inject({ url: SONG })).statusCode === 200);
  check('the page tells the track editor of the mark', new RegExp(`"id":${String(added.trackId)},[^}]*"pub":true`).test(await adminMusic.get('/abilities/music')));
  await db.query('DELETE FROM cinderella_tracks WHERE id = $1', [added.trackId]);
  await set(stage.limited, (s) => ({ ...s, slideshow: { ...s.slideshow, trackId: stage.trackId } }));
  await releaseTrack(db, stage.trackId);
  const tagged = Buffer.concat([Buffer.from('ID3\x04\x00\x00\x00\x00\x00\x14', 'latin1'), Buffer.from('SECRET-TAG-CONTENT..'), Buffer.from([0xff, 0xfb, 0x90, 0x00]), Buffer.alloc(400, 7)]);
  writeFileSync(join(stage.musicRoot, 'song.mp3'), tagged);
  let song = await app.inject({ url: SONG });
  check('then the view has a song, and it is served as sound', (await cfg()).song && song.statusCode === 200 && song.headers['content-type'] === 'audio/mpeg');
  check('without the tags of the file', !song.rawPayload.includes('SECRET-TAG') && song.rawPayload.length === 404, String(song.rawPayload.length));
  const LEVELS = `/embed/${stage.limited}/slideshow/levels`;
  check('a file that is no song has no loudness, and nobody waits for it twice', (await app.inject({ url: LEVELS })).statusCode === 404 && (await app.inject({ url: LEVELS })).statusCode === 404);
  await sound(join(stage.musicRoot, 'beat.mp3'));
  await db.query(`UPDATE cinderella_tracks SET file_path = $2 WHERE id = $1`, [stage.trackId, join(stage.musicRoot, 'beat.mp3')]);
  const loud = await json<{ fps: number; bass: string; high: string }>(LEVELS);
  const bass = [...Buffer.from(loud.body.bass, 'base64')];
  const high = [...Buffer.from(loud.body.high, 'base64')];
  check('a real one is measured, sixty values a second', loud.code === 200 && loud.body.fps === 60 && near(bass.length, 240, 4) && bass.length === high.length, `${String(loud.code)} ${String(bass.length)}`);
  const mean = (x: number[], from: number, to: number): number => x.slice(from * 60, to * 60).reduce((q, v) => q + v, 0) / ((to - from) * 60);
  check('  bass where there is a low note, and treble where there is a high one', mean(bass, 0.1, 1.9) > 100 && mean(bass, 2.5, 3.9) < 25 && mean(high, 2.1, 3.9) > 100 && mean(high, 0.5, 1.9) < 25, JSON.stringify([mean(bass, 0.1, 1.9), mean(bass, 2.5, 3.9), mean(high, 2.1, 3.9), mean(high, 0.5, 1.9)]));
  const again = Date.now();
  await json(LEVELS);
  check('  and once: it is written down', (await db.query('SELECT 1 FROM cinderella_track_levels')).rows.length === 1 && Date.now() - again < 400);
  check('  another instance has none of it', (await app.inject({ url: `/embed/${stage.open}/slideshow/levels` })).statusCode === 404);
  await db.query(`UPDATE cinderella_tracks SET file_path = $2 WHERE id = $1`, [stage.trackId, join(stage.musicRoot, 'song.mp3')]);
  const part = await app.inject({ url: SONG, headers: { range: 'bytes=0-99' } });
  check('a part of it can be asked for, as a player does', part.statusCode === 206 && part.rawPayload.length === 100);
  check('another instance does not have it', (await app.inject({ url: `/embed/${stage.open}/slideshow/song` })).statusCode === 404);
  await db.query(`UPDATE cinderella_tracks SET kind = 'spot'`);
  check('a spot is not a song', (await app.inject({ url: SONG })).statusCode === 404);
  await db.query(`UPDATE cinderella_tracks SET kind = 'music'`);
  await db.query('UPDATE cinderella_bot_profiles SET enabled = FALSE');
  check('nor is anything of a bot that is switched off', (await app.inject({ url: SONG })).statusCode === 404);
  await db.query('UPDATE cinderella_bot_profiles SET enabled = TRUE');
  await set(stage.limited, (s) => ({ ...s, slideshow: { ...s.slideshow, enabled: false } }));
  song = await app.inject({ url: SONG });
  check('with the slideshow off its song is not public either, nor how loud it is', song.statusCode === 404 && (await app.inject({ url: LEVELS })).statusCode === 404);
  await set(stage.limited, (s) => ({ ...s, slideshow: { ...s.slideshow, enabled: true } }));

  console.log('\n9. The settings, through the Admin Panel');
  const d = normalizeEmbedSettings({}).slideshow;
  check('an instance stored before this has it on, five seconds, silent', d.enabled && d.seconds === 5 && d.trackId === null);
  const n = (v: unknown): number => normalizeEmbedSettings({ slideshow: { seconds: v } }).slideshow.seconds;
  check('seconds stay between 3 and 15, and nonsense is five', n('1') === 3 && n('99') === 15 && n('7') === 7 && n('abc') === 5 && n('') === 5 && n('4.5') === 5);
  const admin = await signIn(app, 'operator', 'verify-full-view-password');
  const form = await admin.get(`/publishing/streams/${stage.limited}`);
  // The section under its own heading: the page also names it in its contents list.
  const card = /Slideshow<\/h[23]>([\s\S]*?)<\/section>/.exec(form)?.[0] ?? '';
  check('the page has the switch, the seconds and the song', /name="show_enabled"/.test(card) && /name="show_seconds"[\s\S]*?value="5"/.test(card) && /name="show_track"/.test(card), card.slice(0, 200));
  check('the song is offered by name and is the chosen one', new RegExp(`value="${String(stage.trackId)}" selected>\\s*Midnight Carriage - cannatoshi`).test(card));
  await admin.save(`/embeds/${stage.limited}`, form, { show_seconds: '9', show_track: '' });
  let saved = (await getEmbedInstance(db, stage.limited))?.settings.slideshow;
  check('saved: nine seconds and no song', saved?.enabled === true && saved.seconds === 9 && saved.trackId === null, JSON.stringify(saved));
  check('and the view is told so', (await cfg()).seconds === 9 && !(await cfg()).song);
  await admin.save(`/embeds/${stage.limited}`, await admin.get(`/publishing/streams/${stage.limited}`), { show_track: String(stage.trackId), show_enabled: null });
  saved = (await getEmbedInstance(db, stage.limited))?.settings.slideshow;
  check('the switch goes off, the song is kept', saved?.enabled === false && saved.trackId === stage.trackId, JSON.stringify(saved));
  await db.query('DELETE FROM cinderella_playlist_tracks');
  const after = await admin.get(`/publishing/streams/${stage.limited}`);
  check('a chosen song that is no longer released says so on the page', /The chosen song is no longer released/.test(after) && /runs silent until you choose/.test(after));

  console.log('\n10. As strict as before');
  const head = (await app.inject({ url: `/embed/${stage.limited}?view=lightbox` })).headers['content-security-policy'];
  const policy = String(head).replace(/'nonce-[^']+'/g, "'nonce'");
  check(
    'the view\'s policy has not changed by a word',
    policy === "default-src 'none'; img-src 'self'; media-src 'self'; font-src 'self'; frame-src 'none'; style-src 'nonce'; script-src 'nonce'; frame-ancestors *; base-uri 'none'; form-action 'self'; connect-src 'self'",
    policy,
  );
  const code = SHOW_CORE + BLUR_CORE + LIGHT_CORE + SHOW_VIEW;
  check('nothing is read back from the graphics card', !/readPixels|toDataURL|toBlob/.test(code));
  check('and no style is written into the markup, which the policy forbids', !/setAttribute\('style'|style="|cssText/.test(code));
  check('nothing is stored', !/localStorage|sessionStorage|indexedDB|document\.cookie|D\.cookie|caches\b/.test(code));
  check('and nothing is said to the host that the contract does not know', [...code.matchAll(/say\('([^']+)'/g)].every((m) => m[1] === 'cinderellaLightboxShown'));
  await stage.close();
}

timeline();
await server();
console.log(failures === 0 ? '\nAll slideshow checks passed.' : `\n${String(failures)} slideshow check(s) FAILED.`);
process.exit(failures === 0 ? 0 : 1);
