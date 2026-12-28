/**
 * The stream as a conversation (CCB-S6-048, D-314), without a browser: the REAL server over an
 * in-process Postgres. What a page shows a second time (the question above an answer, "right now",
 * the best of a day) is public only while its post is; days are the stream's own; and the settings
 * do what the panel says.
 *
 * What it cannot show: the measures of the bubble and everything that moves. That is
 * `verify:talk-browser`, and how it looks is seen by looking.
 *
 *   npx tsx scripts/verify-talk.ts
 */

import { Script } from 'node:vm';
import { ADA, BOB, DEMO } from './lib/full-view-stage.js';
import { buildTalkStage } from './lib/talk-stage.js';
import { signIn } from './lib/admin-form.js';
import { recordOptOut } from '../src/db/consent.js';
import { createEmbedInstance, getEmbedInstance, normalizeEmbedSettings, updateEmbedInstance, type EmbedSettings } from '../src/db/embeds.js';
import { dayIn, daysBefore } from '../src/db/stream-days.js';
import { contrast, palette } from '../src/web/front/palette.js';
import { TALK_WORDS, talkWords } from '../src/web/front/talk-client.js';

let failures = 0;
function check(label: string, ok: boolean, detail = ''): void {
  if (!ok) failures++;
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${label}${!ok && detail ? `: ${detail}` : ''}`);
}

async function main(): Promise<void> {
  const stage = await buildTalkStage();
  const { app, db, posts } = stage;
  const get = async (url: string): Promise<{ status: number; body: string }> => {
    const r = await app.inject({ url });
    return { status: r.statusCode, body: r.body };
  };
  const json = async <T>(url: string): Promise<T> => JSON.parse((await get(url)).body) as T;
  const of = (path: string, id = stage.talk): string => `/embed/${id}${path}`;
  const page = async (q = '?view=frame', id = stage.talk): Promise<string> => (await get(of(q, id))).body;
  const li = (body: string, id: number): string => new RegExp(`<li class="item[^>]*id="msg-${String(id)}"[\\s\\S]*?\\n      </li>`).exec(body)?.[0] ?? '';
  const today = dayIn(new Date(), 'UTC');
  const yesterday = daysBefore(today, 1);
  const change = async (id: string, s: Partial<EmbedSettings>): Promise<void> => {
    const i = await getEmbedInstance(db, id);
    if (i) await updateEmbedInstance(db, id, i.name, normalizeEmbedSettings({ ...i.settings, ...s }));
  };

  console.log('\n1. A look, and only where it is chosen or asked for');
  const rows = await page('?view=frame', stage.rows);
  const asked = await page('?view=frame&look=new', stage.rows);
  check('a stream with rows keeps its rows', !rows.includes('st-m') && rows.includes('class="main"'));
  check('"look=new" shows the conversation', asked.includes('class="st-m') && !asked.includes('class="main"'));
  check('and carries on in every request the page makes', /name="look" value="new"/.test(asked) && /avatar\?size=mid&amp;look=new/.test(asked) && (await get(of(`/page?dir=older&view=frame&look=new`, stage.rows))).body.includes('st-m'));
  check('what was stored before has rows and UTC', (() => { const s = normalizeEmbedSettings({}); return s.look === 'rows' && s.timeZone === 'UTC'; })());
  check('a made-up look or zone is not kept', (() => { const s = normalizeEmbedSettings({ look: 'x', timeZone: 'Mars/Base' }); return s.look === 'rows' && s.timeZone === 'UTC'; })());
  const markup = asked.replace(/<(script|style)[\s\S]*?<\/\1>/g, '');
  check("no style attribute: the page's own policy would refuse it", !/\sstyle="/.test(markup), /.{60}\sstyle=".{30}/.exec(markup)?.[0] ?? '');

  console.log('\n2. The question above its answer, only when it is public itself');
  const frame = await page();
  const answered = li(frame, posts.answer);
  check('her answer carries the question as a bubble of its own', /class="st-m asked" data-of="\d+"/.test(answered) && answered.includes('Are you awake?') && answered.indexOf('Are you awake?') < answered.indexOf('Always. The ball'));
  check('the question has its own place in the list, for the page to pair them', li(frame, posts.question).includes('Are you awake?'));
  const light = await stage.say('A fine light it is.', posts.loner);
  const wordless = (await createEmbedInstance(db, 'No pictures', { ...((await getEmbedInstance(db, stage.talk))?.settings as EmbedSettings), media: { text: true, image: false, video: true, voice: true, file: true, link: true } })).id;
  const bare = li(await page('?view=frame', wordless), light);
  check('an answer to a post this stream does not show stands without a word of it', bare.includes('A fine light it is.') && !bare.includes('data-q=') && !bare.includes('asked') && !/in reply|↩|Look at this/.test(bare));
  check('CONTROL: where it is shown, it stands above the answer', li(await page(), light).includes('Look at this light.'));
  check('her answer to somebody who never agreed is not there either', !frame.includes('Ask me again tomorrow'));
  const places = ['?view=frame', '?view=teaser', '', '?lang=de', '/page?dir=older&view=frame', `/card/${String(posts.other)}?view=frame`, `/m/${String(posts.other)}`, '/feed.xml', '/state', `/view/m${String(posts.other)}?show=2`];
  const bodies = await Promise.all(places.map((p) => get(of(p))));
  check('its words are on none of the pages', bodies.every((b) => !b.body.includes('SECRET-QUESTION') && !b.body.includes('Nobody')));
  check('CONTROL: these pages do show the post', bodies.filter((b) => b.body.includes('the time in Tokyo')).length >= 8, String(bodies.filter((b) => b.body.includes('the time in Tokyo')).length));

  console.log('\n3. What is shown twice is asked about with every live check');
  type State = { ids: number[]; also?: Record<string, string> };
  const both = `${String(posts.question)},${String(posts.private)},${String(posts.other)}`;
  const state = await json<State>(of(`/state?view=frame&also=${both}`));
  check('a public post is there, with the mark of what it holds', /^[0-9a-f]{32}$/.test(state.also?.[String(posts.question)] ?? '') && answered.includes(`data-c="${state.also?.[String(posts.question)] ?? 'x'}"`));
  check('one that is not public is missing', state.also !== undefined && !(String(posts.private) in state.also));
  const limited = (await createEmbedInstance(db, 'One group', { ...((await getEmbedInstance(db, stage.talk))?.settings as EmbedSettings), groupIds: [DEMO] })).id;
  const there = await json<State>(of(`/state?view=frame&also=${both}`, limited));
  check('nor is one of a group this stream does not show', there.also !== undefined && !(String(posts.other) in there.also) && String(posts.question) in there.also);
  check('a request that asks for nothing gets nothing more', !('also' in (await json<State>(of('/state?view=frame')))));

  console.log('\n4. The days, in the time zone of the stream');
  type Days = { days: { day: string; posts: number }[] };
  const { days } = await json<Days>(of('/days?view=frame'));
  check('sixty of them, the last is today', days.length === 60 && days[59]?.day === today);
  const totals = await Promise.all(days.slice(-8).map(async (d) => (await json<{ total: number }>(of(`/page?dir=older&view=frame&since=${d.day}&until=${d.day}`))).total));
  check('each bar says how many posts pressing it shows', totals.join() === days.slice(-8).map((d) => d.posts).join() && totals.some((n) => n > 3), `${totals.join()} and ${days.slice(-8).map((d) => d.posts).join()}`);
  const own = (await json<Days>(of('/days?view=frame', limited))).days[59]?.posts ?? 0;
  check('a stream of fewer groups counts only its own', own > 0 && own === (days[59]?.posts ?? 0) - 1, `${String(own)} of ${String(days[59]?.posts)}`);
  const pictures = await json<Days>(of('/days?view=frame&type=image'));
  check('with a kind chosen, how many of that kind', pictures.days[59]?.posts === 3 && (days[59]?.posts ?? 0) > 3);
  check('the page has a link for each day, which works without a script', (frame.match(/<a href="[^"]*since=\d{4}-\d\d-\d\d&until=[^"]*" rel="nofollow" data-day=/g) ?? []).length === 60);
  check('and says its day and number to somebody who hears it', new RegExp(`aria-label="Today, ${String(days[59]?.posts)} posts"`).test(await page()));
  const late = await stage.ask(ADA, 'Ada', 'LATE-POST before midnight in London', Date.parse(`${daysBefore(today, 4)}T23:30:00Z`));
  await change(limited, { timeZone: 'Europe/Berlin' });
  const at = async (id: string, day: string): Promise<boolean> => (await get(of(`/page?dir=older&view=frame&since=${day}&until=${day}`, id))).body.includes('LATE-POST');
  check('half past eleven in London is the next day in Berlin', (await at(stage.talk, daysBefore(today, 4))) && !(await at(stage.talk, daysBefore(today, 3))) && (await at(limited, daysBefore(today, 3))) && !(await at(limited, daysBefore(today, 4))));
  const berlin = li((await json<{ html: string }>(of(`/page?dir=older&view=frame&q=LATE-POST`, limited))).html, late);
  check('and the bubble gives that time and that day', /<\/span>0[01]:30<\/time>/.test(berlin) && berlin.includes(`data-day="${daysBefore(today, 3)}"`), berlin.slice(-300));
  await change(stage.talk, { filters: { byType: true, byTime: false, search: true, byRating: true } });
  check('"Filter by time" off: no bars, and no numbers of the days', !(await page()).includes('id="bars"') && (await get(of('/days'))).status === 404);
  await change(stage.talk, { filters: { byType: true, byTime: true, search: true, byRating: true } });

  console.log('\n5. Midnight, and who was loved');
  const night = (body: string, day: string): string => new RegExp(`<template class="night" data-day="${day}">[\\s\\S]*?</template>`).exec(body)?.[0] ?? '';
  const last = night(frame, yesterday);
  const order = [...last.matchAll(/<figure class="(first)?"[^>]* data-of="(\d+)"/g)].map((m) => `${m[1] ?? ''}${m[2] ?? ''}`);
  check('the three best rated of yesterday, the first in the middle', order.join() === `${String(posts.loner)},first${String(posts.loved)},${String(posts.olderAnswer)}`, order.join());
  check('today is not over', night(frame, today) === '');
  const whole = night(await page(''), daysBefore(today, 2));
  check('a day nobody rated has the clock alone', whole.includes('is over.</p>') && !whole.includes('<figure'));
  await stage.react(posts.olderAnswer, '👎', 5);
  check('rated down is not loved', !night(await page(), yesterday).includes(`data-of="${String(posts.olderAnswer)}"`) && night(await page(), yesterday).includes('These two were loved the most'));
  check('something chosen: no midnight in what comes', !(await get(of('/page?dir=older&view=frame&type=text'))).body.includes('class=\\"night'));
  await change(stage.talk, { showReactions: false });
  check('"Show reactions" off: midnight ranks nobody', !(await page()).includes('<figure') && (await page()).includes('class="clock"'));
  await change(stage.talk, { showReactions: true });

  console.log('\n6. Right now');
  const talk = (body: string): string => /<div class="talk item in"[\s\S]*?<div class="ring">/.exec(body)?.[0] ?? '';
  check('the latest exchange that is public on both sides, not her song and not the answer to a secret', talk(frame).includes(`data-id="${String(posts.answer)}"`) && talk(frame).includes('Are you awake?'));
  const long = await stage.ask(BOB, 'Bob', 'Tell me everything.');
  await stage.say(`${'A long story. '.repeat(60)}THE-END`, long);
  const cut = talk(await page());
  check('a long answer shows its beginning there, and stays whole in the stream', cut.includes('data-whole="0"') && !cut.includes('THE-END') && (await page()).includes('THE-END'));
  const noted = await stage.say('A short answer.\nFrom search previews, which can be out of date. Check the page: site.example', posts.older);
  await db.query('UPDATE messages SET foot_lines = $2::int[], text_body = $3 WHERE id = $1', [noted, [1], `${'Eleven words that she really said about the question of yesterday. '.repeat(5)}\n${'Small print. '.repeat(20)}`]);
  const small = talk(await page());
  check('the small print does not count as her words, and stands small under them', small.includes(`data-id="${String(noted)}"`) && small.includes('data-whole="1"') && /<span class="foot">/.test(small));
  check('with something chosen it is not on the page to be seen', /<div id="stage" hidden>/.test(await page('?view=frame&type=image')));
  check('the teaser has neither this nor a bar', !(await page('?view=teaser')).includes('id="stage"') && !(await page('?view=teaser')).includes('class="st-bar"'));

  console.log('\n7. Withdrawn is withdrawn, everywhere at once');
  await recordOptOut(db, BOB, new Date().toISOString());
  const after = await page();
  check("Bob's questions are gone, with her answers to them", !after.includes('Are you awake?') && !after.includes('Always. The ball') && !after.includes('>Bob<'));
  check('the question of somebody else still stands above its answer', li(after, posts.olderAnswer).includes('When will summer start?'));
  check('right now shows an exchange that is still public', talk(after).includes('Eleven words') && !talk(after).includes('Bob'));
  check('and midnight does not name him', !night(after, yesterday).includes(`data-of="${String(posts.loved)}"`) && night(after, yesterday).includes(`data-of="${String(posts.loner)}"`));
  const gone = await json<State>(of(`/state?view=frame&also=${both}`));
  check('and an open page is told', !(String(posts.question) in (gone.also ?? {})));

  console.log('\n8. Colours: whatever the operator picks can be read');
  const accents = Array.from({ length: 72 }, (_, i) => {
    const h = (i % 24) * 15;
    const l = [0.25, 0.5, 0.8][Math.floor(i / 24)] ?? 0.5;
    const f = (n: number): number => { const k = (n + h / 30) % 12; return l - Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)); };
    return `#${[f(0), f(8), f(4)].map((v) => Math.round(v * 255).toString(16).padStart(2, '0')).join('')}`;
  });
  let worst = 99;
  let where = '';
  for (const colorAccent of accents) for (const [colorBackground, colorText] of [['#04050d', '#ffffff'], ['#ffffff', '#0f172a'], ['#1e293b', '#e2e8f0'], ['#fdf6e3', '#3b3024']] as const) {
    const v = palette({ colorAccent, colorBackground, colorText }).vars as Record<string, string>;
    for (const [a, b] of [['mark', 'bubble'], ['quiet', 'bubble'], ['fg', 'bubble'], ['hers-quiet', 'hers'], ['on-accent', 'accent']] as const) {
      const c = contrast(v[a] ?? '', v[b] ?? '');
      if (c < worst) { worst = c; where = `${a} on ${b}, accent ${colorAccent}, ground ${colorBackground}`; }
    }
    const w = contrast('#ffffff', v['hers'] ?? '');
    if (w < worst) { worst = w; where = `white on hers, accent ${colorAccent}`; }
  }
  check(`${String(accents.length)} accents on four grounds: never under 4.5 to 1`, worst >= 4.5, `${worst.toFixed(2)} for ${where}`);
  console.log(`        the least is ${worst.toFixed(2)}: ${where}`);

  console.log('\n9. A report of a fan names every picture');
  const report = (msg: string): Promise<unknown> => app.inject({ method: 'POST', url: of('/report'), headers: { 'content-type': 'application/x-www-form-urlencoded' }, payload: `${msg}&reason=spam` });
  const filed = async (): Promise<string> => (await db.query<{ id: string }>('SELECT message_id AS id FROM reports ORDER BY message_id')).rows.map((r) => String(r.id)).join();
  const three = [posts.album1, posts.album2, posts.album3];
  await report(three.map((m) => `msg=${String(m)}`).join('&'));
  check('three pictures, three reports', (await filed()) === [...three].sort((a, b) => a - b).join(), await filed());
  await report(`msg=${String(posts.loner)}&msg=${String(posts.private)}`);
  check('one that is not public is not among them, and nobody is told', (await filed()) === [...three, posts.loner].sort((a, b) => a - b).join(), await filed());

  console.log('\n10. The panel');
  const admin = await signIn(app, 'operator', 'verify-full-view-password');
  const address = `/publishing/streams/${stage.rows}`;
  let form = await admin.get(address);
  check('it offers the look, a way to see it first, and the time zone', /name="look"/.test(form) && form.includes(`/embed/${stage.rows}?look=new`) && /<option value="Europe\/Berlin"/.test(form));
  await change(stage.rows, { layout: 'grid' });
  await admin.save(`/embeds/${stage.rows}`, await admin.get(address), { look: 'conversation', timeZone: 'Europe/Berlin' });
  const saved = (await getEmbedInstance(db, stage.rows))?.settings;
  check('saved through its form and read back', saved?.look === 'conversation' && saved.timeZone === 'Europe/Berlin', JSON.stringify([saved?.look, saved?.timeZone]));
  check('visitors have it without asking', (await page('?view=frame', stage.rows)).includes('st-m'));
  form = await admin.get(address);
  check('the arrangement says why it cannot be chosen now', !/<select[^>]*name="layout"/.test(form) && form.includes('A conversation has one arrangement'));
  await admin.save(`/embeds/${stage.rows}`, form, {});
  check('and saving the page does not forget it', (await getEmbedInstance(db, stage.rows))?.settings.layout === 'grid');

  console.log('\n10b. What is sent');
  const scripts = [...(await page()).matchAll(/<script nonce="[^"]*">([\s\S]*?)<\/script>/g)].map((m) => m[1] ?? '');
  const broken = scripts.filter((code) => { try { new Script(code); return false; } catch { return true; } });
  check('every script is whole without its comments', scripts.length > 8 && broken.length === 0, broken[0]?.slice(0, 200) ?? '');
  check('and has none', scripts.every((code) => !/^\s*\/\/|\/\* /m.test(code)), scripts.map((code) => /.{0,30}(^\s*\/\/|\/\* ).{40}/m.exec(code)?.[0] ?? '').join(''));

  console.log('\n10c. Lines, signs and a channel in the middle (CCB-S6-053)');
  const look = await page('?view=frame');
  const firsts = [...look.matchAll(/<li class="item([^"]*)"[^>]*data-src="([^"]*)"/g)].map((m) => ({ cut: / cut\b/.test(m[1] ?? ''), src: m[2] ?? '' }));
  check('the server marks a line where the source changes, and before the first', firsts.length > 5 && firsts.every((x, i) => x.cut === (i === 0 || x.src !== firsts[i - 1]?.src)), JSON.stringify(firsts.slice(0, 6)));
  const crierCard = li(look, posts.crier);
  check("a channel's name stands on its line and once more only for those who hear the page", (crierCard.match(/>Town Crier</g) ?? []).length === 1 && /<h3 class="vh">Town Crier, Channel<\/h3>/.test(crierCard));
  check('its sign, two sounds that are the same, and its colour from the picture', crierCard.includes('class="sign"') && (crierCard.match(/<svg width="100%" height="44"/g) ?? []).length === 2 && /data-tc="#[0-9a-f]{6}\|#[0-9a-f]{6}"/.test(crierCard) && /li\.tc-[0-9a-f]{6}-[0-9a-f]{6}\{--td:/.test(look));
  check('the same words give the same wave', crierCard.match(/<rect[^>]*>/g)?.join() === li(await page(), posts.crier).match(/<rect[^>]*>/g)?.join());
  const songCard = li(look, posts.song);
  check('reactions are plain drawn signs, no emoji of the system, and a counter from two', /class="reactions rx"[^>]*><i data-r="❤" data-n="8" aria-hidden="true"><svg class="gl"/.test(songCard) && songCard.includes('<b>8</b></i>') && !/>❤️ </.test(look));
  const answerMarks = [...(/<span class="reactions rx"[\s\S]*?<\/span>/.exec(li(look, posts.olderAnswer))?.[0] ?? '').matchAll(/data-n="(\d+)"/g)].map((m) => Number(m[1]));
  check('the most frequent first', answerMarks.length > 1 && answerMarks.every((n, i) => i === 0 || (answerMarks[i - 1] ?? 0) >= n), answerMarks.join());
  check('the rows keep their own reactions', rows.includes('❤️') && !rows.includes('class="gl"'));
  const teaserPage = await page('?view=teaser');
  check('the teaser neither runs nor repeats: one list, no second window', !teaserPage.includes('class="mini"') && !teaserPage.includes('id="mini"'));
  check('"sky=1" draws no background in a frame, and never on the stream\'s own page', (await page('?view=frame&sky=1')).includes(' sky"') && !/class="v-page[^"]* sky/.test(await page('?sky=1')));

  console.log('\n10d. Other pictures of her (CCB-S6-053)');
  const picture = await (await import('sharp')).default({ create: { width: 300, height: 300, channels: 3, background: '#7733aa' } }).png().toBuffer();
  const portraitsAt = `/embeds/${stage.talk}`;
  const settingsPage = await admin.get(`/publishing/streams/${stage.talk}`);
  const token = /name="_csrf" value="([^"]+)"/.exec(settingsPage)?.[1] ?? '';
  const upload = (body: string): Promise<number> => admin.send(`${portraitsAt}/portraits`, { _csrf: token, imageData: body });
  check('the settings page offers it', settingsPage.includes('Other pictures of her') && settingsPage.includes('data-add="add-portrait"'));
  await upload(picture.toString('base64'));
  const stored = (await getEmbedInstance(db, stage.talk))?.settings.portraits ?? [];
  check('a picture is stored re-encoded, by a name of our own', stored.length === 1 && /^portrait-[0-9a-f]{16}\.jpg$/.test(stored[0] ?? ''), JSON.stringify(stored));
  await upload(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>x</script></svg>').toString('base64'));
  await upload(Buffer.from('nothing at all').toString('base64'));
  check('what is no picture is refused', ((await getEmbedInstance(db, stage.talk))?.settings.portraits.length ?? 0) === 1);
  check('the page shows it in her portrait', (await page()).includes(`${of('/portrait/1')}`) || /\/portrait\/1/.test(await page()));
  const served = await app.inject({ url: of('/portrait/1') });
  check('and serves it by its number', served.statusCode === 200 && served.headers['content-type'] === 'image/webp');
  check('no other number, and not on a stream with rows', (await get(of('/portrait/2'))).status === 404 && (await get(of('/portrait/1', stage.rows))).status === 404);
  await admin.save(`${portraitsAt}`, await admin.get(`/publishing/streams/${stage.talk}`), {});
  check('saving the stream keeps it', ((await getEmbedInstance(db, stage.talk))?.settings.portraits.length ?? 0) === 1);
  const { removeUnusedAssets } = await import('../src/media/assets.js');
  const { statSync } = await import('node:fs');
  const file = `${stage.musicRoot}/${stored[0] ?? ''}`;
  await removeUnusedAssets(db, stage.musicRoot, 0);
  check('the clean-up leaves it while a stream uses it', statSync(file).size > 0);
  await admin.send(`${portraitsAt}/portraits/remove`, { _csrf: token, name: stored[0] ?? '' });
  check('removing asks first', ((await getEmbedInstance(db, stage.talk))?.settings.portraits.length ?? 0) === 1);
  const removed = await admin.send(`${portraitsAt}/portraits/remove`, { _csrf: token, name: stored[0] ?? '', confirmed: 'yes' });
  await removeUnusedAssets(db, stage.musicRoot, 0);
  let fileGone = false;
  try { statSync(file); } catch { fileGone = true; }
  check('removed, its file goes with it', removed === 302 && ((await getEmbedInstance(db, stage.talk))?.settings.portraits.length ?? 1) === 0 && fileGone);

  console.log('\n11. Words');
  const said = JSON.stringify([TALK_WORDS, talkWords('en').over('27 December', 3), talkWords('de').over('27. Dezember', 1)]);
  check('no dash that a visitor could read', !/[—–―]/.test(said));
  check('both languages have the same words', Object.keys(TALK_WORDS.en).join() === Object.keys(TALK_WORDS.de).join());
  const de = await page('?view=frame&lang=de');
  check('a German page is German', de.includes('Mitternacht') && de.includes('Neueste zuerst') && de.includes('Der Ball vom') && /<html lang="de"/.test(de));
  check('CONTROL: an English one is not', !frame.includes('Mitternacht'));

  await stage.close();
  console.log(failures === 0 ? '\nAll checks passed.' : `\n${String(failures)} check(s) FAILED.`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err: unknown) => {
  console.error('verify-talk threw:', err);
  process.exit(1);
});
