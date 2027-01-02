/**
 * A wish is understood in plain words, and the command is only a shortcut (CCB-S6-078, D-364).
 *
 * The real engine, the conversation about one post and the commands over PGlite. The model that sorts is
 * the one thing that is given: what the real one answered when `verify-wishes-live.ts` asked it stands in
 * `fixtures/wishes.json`, and is asked for again whenever its instructions change. Every sentence is made up.
 *
 *   npx tsx scripts/verify-wishes.ts                     all of it, about a minute
 *   npx tsx scripts/verify-wishes.ts offers|wishes|talks|texts|clock|guard
 *
 * THE RULE THIS HOLDS: no command without a plain way. Each word in `SHORTCUTS` is found in the code that
 * hears it, each has a sentence, and each sentence does without any model what the command does.
 */

import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { approvalLine } from '../src/consent/approval-copy.js';
import { ApprovalChat } from '../src/consent/approval-chat.js';
import { arrivalNotice } from '../src/consent/commands.js';
import { announcementText, REPUBLISH, termsLine } from '../src/consent/terms.js';
import { applyConsentChange } from '../src/consent/apply.js';
import { buildHelpReply, buildHelpTopic } from '../src/interaction/help.js';
import { capabilityCatalog } from '../src/interaction/intent.js';
import { nearCommand, nearCommandLine } from '../src/interaction/near-commands.js';
import { createModelResolver } from '../src/interaction/ollama-resolver.js';
import { behindYesOrNo, decisionText, meaningIn, ownNameTexts } from '../src/interaction/own-name.js';
import { resetIntentResolver, setIntentResolver } from '../src/interaction/resolver.js';
import { DEFAULT_INTERACTION } from '../src/interaction/settings.js';
import { saidTheirHour, withoutTheirHour } from '../src/interaction/their-hour.js';
import { askedAbout, COMMANDS, isSomebodysWords, plainlyDeletes, plainlyTakesBack, plainWords, SHORTCUTS, whoseWish, type Command } from '../src/interaction/wishes.js';
import { setLogLevel } from '../src/log.js';
import { openWishStage, PAGE, runTalk, type Member, type WishStage } from './lib/wish-stage.js';
import { TALKS } from './lib/wish-talks.js';
import { FRESH } from './lib/wishes-fresh.js';
import { NO_WISHES, rightFor, WISHES, type Outcome, type Standing } from './lib/wishes.js';

let failures = 0;
function check(label: string, ok: boolean, detail: unknown = ''): void {
  if (!ok) failures++;
  const said = typeof detail === 'string' ? detail : JSON.stringify(detail);
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${label}${!ok && said ? `: ${said.slice(0, 900)}` : ''}`);
}
const only = process.argv[2];
const part = (name: string): boolean => only === undefined || only === name;
const ROOT = join(import.meta.dirname, '..');

/** What the real model answered, by the text it was given. */
const HEARD = JSON.parse(readFileSync(join(ROOT, 'scripts/fixtures/wishes.json'), 'utf8')) as Record<string, string>;
const unheard = new Set<string>();
const withTheModel = (): void =>
  setIntentResolver(createModelResolver({
    name: 'what the real one answered', rulesFirst: true, feels: true,
    sort: (q) => {
      const said = HEARD[q.text];
      if (said !== undefined) return Promise.resolve(said);
      unheard.add(q.text);
      return Promise.reject(new Error('nothing recorded'));
    },
  }));

/** Sentences that do not get through yet. Named, so that one more or one less is seen. */
const MISSED: ReadonlySet<string> = new Set<string>(JSON.parse(readFileSync(join(ROOT, 'scripts/fixtures/wishes-missed.json'), 'utf8')) as string[]);

/* ── 1. No command without a plain way ────────────────────────────────────── */

const DOES: Record<Command, { standing: Standing; right: readonly Outcome[] }> = {
  publish: { standing: 'new', right: ['ask:publish'] },
  unpublish: { standing: 'live', right: ['does:unpublish'] },
  republish: { standing: 'paused', right: ['ask:terms'] },
  status: { standing: 'live', right: ['does:status'] },
  undo: { standing: 'live', right: ['does:undo'] },
  restore: { standing: 'hidden', right: ['ask:restore'] },
  hide: { standing: 'live', right: ['does:unpublish'] },
  delete: { standing: 'live', right: ['does:unpublish', 'ask:delete'] },
  search: { standing: 'new', right: ['does:search'] },
  help: { standing: 'new', right: ['does:help'] },
  publicname: { standing: 'new', right: ['ask:name'] },
  privatename: { standing: 'named', right: ['does:name-back'] },
};

/** Every command the code listens for, read from the code. */
function commandsInTheCode(): string[] {
  const found = new Set<string>();
  const files = (dir: string): string[] => readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(`${dir}/${e.name}`) : e.name.endsWith('.ts') ? [`${dir}/${e.name}`] : []));
  for (const f of [...files('src/interaction'), ...files('src/consent'), ...files('src/plugins'), ...files('src/bot')].filter((x) => !/\/help\.ts$/u.test(x))) {
    const code = readFileSync(join(ROOT, f), 'utf8').replace(/\/\*[\s\S]*?\*\//gu, '').replace(/^\s*\/\/.*$/gmu, '');
    for (const m of code.matchAll(/\^(?:\\s\*)?\\\/([a-z]{3,})/gu)) found.add(m[1] as string);
    for (const m of code.matchAll(/=== '\/([a-z]{3,})'/gu)) found.add(m[1] as string);
    // The place that takes a message beginning with a slash.
    const taken = /const slash = [\s\S]*?'slashUnknown'/u.exec(code)?.[0] ?? '';
    for (const m of taken.matchAll(/word === '([a-z]{3,})'/gu)) found.add(m[1] as string);
    const slash = /const SLASH_INTENTS[^{]*\{([^}]*)\}/u.exec(code)?.[1] ?? '';
    for (const m of slash.matchAll(/^\s*([a-z]+):/gmu)) found.add(m[1] as string);
  }
  return [...found].sort();
}

async function offers(stage: WishStage): Promise<void> {
  console.log('\n1. No command without a plain way');
  const heard = commandsInTheCode();
  const nowhere = (list: readonly string[]): string[] => list.filter((c) => !(c in SHORTCUTS));
  check(`every command in the code has a plain sentence (${heard.join(', ')})`, heard.length >= 10 && nowhere(heard).length === 0, nowhere(heard));
  check('CONTROL: one without a sentence would be found', nowhere([...heard, 'shuffle']).join() === 'shuffle');
  check('and every sentence belongs to a command that is heard', COMMANDS.every((c) => heard.includes(c) || c === 'publish' || c === 'unpublish'), COMMANDS.filter((c) => !heard.includes(c)));
  check('each is one of the wishes that are measured with ten sentences, or a way of saying one', COMMANDS.every((c) => WISHES.some((w) => (w.command ?? '').includes(`/${c}`))), COMMANDS.filter((c) => !WISHES.some((w) => (w.command ?? '').includes(`/${c}`))));
  for (const [what, set] of [['without any model', resetIntentResolver], ['with the model', withTheModel]] as const) {
    set();
    for (const c of COMMANDS) {
      for (const lang of ['en', 'de'] as const) {
        const m = await stage.member(DOES[c].standing, lang);
        const came = await m.say(plainWords(c, lang));
        check(`${what}: "${plainWords(c, lang)}" does what /${c} does`, (DOES[c].right as readonly string[]).includes(came.outcome), came);
      }
    }
  }

  // Every sentence of hers that tells somebody what to say, out of every text she ships with.
  resetIntentResolver();
  const features = { conversation: true, webSearch: true, prices: true, music: true, documents: true, publishing: true, archiveSearch: true } as never;
  for (const lang of ['en', 'de'] as const) {
    const texts = [
      ...Object.values(DEFAULT_INTERACTION.persona[lang] ?? {}),
      buildHelpReply({ intro: '', wake: '{wake}', lang, goesOn: 'reply', features, needsApproval: true, exampleTrack: 'Brass Kettle', links: [], privacy: '' } as never),
      buildHelpTopic('consent', '{wake}', lang), ...(lang === 'en' ? [arrivalNotice('{wake}')] : []),
    ];
    const says = [...new Set(texts.flatMap((t) => [...String(t).matchAll(/["*]\{wake\}, ([^"*]+?)["*]/gu)].map((x) => x[1] as string)))].filter((t) => !/\{(?:say|ask|query)\}|\.\.\./u.test(t));
    const wrong: string[] = [];
    for (const text of says) {
      const standing: Standing = /restore|hole? meine|bring my|hol meine/iu.test(text) ? 'hidden' : /name/iu.test(text) ? 'named' : 'live';
      const m = await stage.member(standing, lang);
      // Somebody who can do it: who is published already is not asked to publish.
      const can = /^(?:publish me|veröffentliche mich)/iu.test(text) ? await stage.member('new', lang) : m;
      const came = await can.say(text);
      if (came.outcome === 'talk' && !/TLS/u.test(text)) wrong.push(`${text} -> ${came.hers.join(' / ').slice(0, 120)}`);
    }
    check(`${lang}: each of the ${String(says.length)} sentences her texts tell people to say does something`, says.length >= 12 && wrong.length === 0, wrong);
  }
}

/* ── 2. The sentences ─────────────────────────────────────────────────────── */

/** What is so about a member, without how many ordinary messages of theirs are public by now. */
const stands = (s: Awaited<ReturnType<Member['state']>>): string => JSON.stringify({ ...s, public: 0 });

const pointsAtAPost = (text: string): boolean => /\b(?:this|that|das|dies\w*|den|celui-ci|este|questo|deze)\b/iu.test(text);

async function wishes(stage: WishStage): Promise<void> {
  console.log('\n2. What people say, as the real model sorts it');
  withTheModel();
  const missedNow = new Set<string>();
  const run = async (standing: Standing, lang: string, text: string, right: readonly Outcome[]): Promise<boolean> => {
    const m = await stage.member(standing, lang);
    const came = await m.say(text, right[0] === 'ask:post' && pointsAtAPost(text) ? { replyToOwn: 0 } : {});
    const ok = (right as readonly string[]).includes(came.outcome);
    if (!ok) missedNow.add(text);
    return ok;
  };
  for (const [name, list] of [['', WISHES], [' (sentences nobody looked at before)', FRESH]] as const) {
    for (const w of list) {
      const all = [...w.en.map((t) => ['en', t]), ...w.de.map((t) => ['de', t]), ...w.other] as [string, string][];
      let n = 0;
      const wrong: string[] = [];
      for (const [lang, text] of all) {
        if (await run(w.standing, lang, text, rightFor(w, text))) n++;
        else if (!MISSED.has(text)) wrong.push(text);
      }
      check(`${w.id}${name}: ${String(n)} of ${String(all.length)}`, wrong.length === 0, wrong);
    }
  }
  console.log('\n3. What is no wish');
  for (const no of NO_WISHES) {
    const wrong: string[] = [];
    let n = 0;
    for (const text of no.said) {
      const lang = /[äöüß]|\b(?:ich|mein\w*|ihn|ihre|was|wer|ist|nimm|gib|stell|hier|im|wozu|da|er|alle)\b/iu.test(text) ? 'de' : 'en';
      if (await run(no.standing, lang, text, no.right)) n++;
      else if (!MISSED.has(text)) wrong.push(text);
    }
    check(`${no.id}: ${String(n)} of ${String(no.said.length)}`, wrong.length === 0, wrong);
  }
  check('everything was sorted by what the real model answered', unheard.size === 0, [...unheard]);
  const gone = [...MISSED].filter((t) => !missedNow.has(t));
  check('the list of what does not get through is the list of today', gone.length === 0, gone);
}

/* ── 4. Conversations ─────────────────────────────────────────────────────── */

async function talks(stage: WishStage): Promise<void> {
  console.log('\n4. Conversations');
  withTheModel();
  for (const t of TALKS) {
    const lines: string[] = [];
    check(t.id, await runTalk(stage, t, (l) => lines.push(l)), lines.filter((l) => l.includes('---')).join('\n'));
  }
  check('everything was sorted by what the real model answered', unheard.size === 0, [...unheard]);

  // Without a model the same conversation goes on with her fixed sentences.
  resetIntentResolver();
  const m = await stage.member('new', 'en');
  await m.say('release my name');
  const made = await m.say('glass blowing', { reply: true });
  check('without a model her question takes a few words as they are, and shows them', made.outcome === 'ask:name' && /I know you for glass blowing\. Right\?/u.test(made.hers.join()), made);
  const late = await m.say('yes', { reply: true });
  check('and a yes proposes exactly those', late.hers.join().startsWith('Done, ') && (await m.state()).names.at(-1)?.meaning === 'glass blowing', late);

  // The audit log and the journal say what happened, as before.
  const rows = (await stage.db.query<{ action: string }>("SELECT action FROM audit_log WHERE action LIKE 'cinderella.public-name.%'")).rows.map((r) => r.action);
  check('each step about a name stands in the audit log', rows.filter((a) => a.endsWith('.proposed')).length >= 4 && rows.some((a) => /taken-back|back|withdraw|cancel/u.test(a)), [...new Set(rows)]);
  const journal = (await stage.db.query<{ action: string; source: string }>('SELECT DISTINCT action, source FROM consent_actions')).rows.map((r) => `${r.action}:${r.source}`);
  check('and each decision in the journal, as said in words', ['republish:natural', 'opt_out:natural'].every((x) => journal.includes(x)), journal);

  console.log('\n5. A yes that answers her question, and nothing else, makes something public');
  withTheModel();
  const before = await stage.member('new', 'en');
  await before.say('can i be on the website too?');
  const other = await before.say('no', { reply: true });
  check('a no leaves everything as it was', !(await before.state()).live && /nothing is done/u.test(other.hers.join()));
  const again = await before.say('yes', { reply: true });
  check('and a yes after that does nothing', !(await before.state()).live, again);
  const old = await stage.member('paused', 'en');
  await old.say('/republish');
  // The consent handler takes the command itself; what the engine does for it is called here as it is there.
  await stage.engine.republishAfterSlash({ ...(({ groupId: old.group, groupName: 'demo', itemId: 999_999, senderMemberId: old.id, senderDisplayName: old.name, sentAt: new Date().toISOString(), type: 'text', text: '/republish', forwarded: false, quotedFromBot: false }) as never as object) } as never);
  check('/republish is live at once and asks nothing', (await old.state()).live && !(await old.state()).paused);

  console.log('\n6. One post, and in a direct chat');
  const sent: string[] = [];
  const chat = new ApprovalChat({
    db: stage.db, botProfileId: 1, lang: () => 'en', legalPages: () => stage.settings().legalPages, addressed: () => true, afterHerName: () => null,
    sayInGroup: () => Promise.resolve(null), transport: { sendDirect: (_c, text) => (sent.push(text), Promise.resolve(null)), openDirect: () => Promise.resolve(1) },
  });
  for (const [text, goes] of [['take it back', true], ['please hide my posts', true], ['nimm es zurück', true], ['how do I take it back?', false], ['"take it back" is a fine song', false], ['nice weather', false]] as const) {
    const who = await stage.member('live', 'en');
    await stage.db.query(
      `INSERT INTO publication_requests (kind, state, member_id, group_id, bot_profile_id, display_name, requested_at, source, lang, contact_id, terms_version)
       VALUES ('standing', 'approved', $1, $2, 1, 'Ottilie', now(), 'natural', 'en', $3, 2)`, [who.id, who.group, who.group]);
    await chat.handleDirect({ contactId: who.group, text, at: new Date().toISOString(), quotedFromBot: false } as never);
    check(`in a direct chat "${text}" ${goes ? 'takes it back' : 'takes nothing back'}`, (await who.state()).live === !goes, sent.at(-1));
  }
}

/* ── 7. Her texts ─────────────────────────────────────────────────────────── */

const NAMES_ONE = /(?<![\p{L}\p{N}:/.<])\/(?:publish|unpublish|republish|status|undo|restore|hide|delete|search|help|publicname|privatename)(?![\p{L}\p{N}-])/u;
/** Where a shortcut may stand: in brackets behind the words, or in the one section that lists them. */
const withoutAllowed = (text: string): string =>
  text
    .replace(/\((?:Shortcut|Abkürzung): \/[a-z]+\)/gu, '')
    .replace(/" \(\/[a-z]+\)/gu, '"')
    .replace(/⚡ (?:Quick ways|Abkürzungen)\n[^\n]*/gu, '');

function texts(): void {
  console.log('\n7. In her texts the plain words come first');
  const bare = (t: string): boolean => NAMES_ONE.test(withoutAllowed(t));
  check('CONTROL: a text that gives the command for the way is caught', bare('Write /republish and you are back.') && bare('Tell me, or use /unpublish as the quick way.') && !bare('Just tell me. (Shortcut: /republish)') && !bare('Just say "publish me" (/publish).'));
  const all: [string, string][] = [];
  for (const lang of ['en', 'de'] as const) {
    for (const [k, v] of Object.entries(DEFAULT_INTERACTION.persona[lang] ?? {})) all.push([`${lang}.${k}`, String(v)]);
    for (const k of ['asksFirst', 'standingWaiting', 'standingAlreadyWaiting', 'standingAlreadyActive', 'requestCancelled', 'nothingPublic', 'nothingToDelete', 'singleTakenBack', 'directAnnounce', 'whichPost', 'noPosts', 'confirmPost', 'agree', 'singleWaiting', 'singlePublishedDirectly', 'dropped', 'standingApproved', 'standingRefused', 'singleApproved', 'singleRefused'] as const) all.push([`${lang}.approval.${k}`, approvalLine(k, lang)]);
    for (const k of ['back', 'current', 'word', 'hint', 'statusCurrent', 'statusPaused', 'about', 'aboutPaused', 'askedAgain'] as const) all.push([`${lang}.terms.${k}`, termsLine(k, lang)]);
    const own = ownNameTexts(lang);
    for (const [k, v] of Object.entries(own)) all.push([`${lang}.name.${k}`, typeof v === 'function' ? (v as (m: string) => string)('musician') : String(v)]);
    for (const confirmed of [true, false]) all.push([`${lang}.name.decision`, decisionText({ confirmed, name: 'X', meaning: 'musician', inUse: false }, lang)]);
    for (const claude of [true, false]) all.push([`${lang}.announcement`, announcementText({ privacy: PAGE, privacyDe: PAGE } as never, lang, claude)]);
    const features = { conversation: true, webSearch: true, prices: true, music: true, documents: true, publishing: true, archiveSearch: true } as never;
    all.push([`${lang}.help`, buildHelpReply({ intro: '', wake: 'W', lang, goesOn: 'reply', features, needsApproval: true, exampleTrack: 'Brass Kettle', links: [], privacy: '' } as never)], [`${lang}.help.consent`, buildHelpTopic('consent', 'W', lang)]);
    for (const typed of ['/rebublish', '/publsh', '/publish please', '/hide me']) { const near = nearCommand(typed); if (near) all.push([`${lang}.near ${typed}`, nearCommandLine(near, lang)]); }
  }
  all.push(['arrival', arrivalNotice('W')]);
  const wrong = all.filter(([, t]) => bare(t)).map(([k]) => k);
  check(`none of her ${String(all.length)} texts names a command in any other way`, all.length > 200 && wrong.length === 0, wrong);
  check('her question about the terms names the shortcut at its end, and so does the announcement name it', (['en', 'de'] as const).every((l) => new RegExp(`\\(\\p{L}+: ${REPUBLISH}\\)$`, 'u').test(termsLine('word', l)) && announcementText({ privacy: PAGE, privacyDe: PAGE } as never, l, true).includes(REPUBLISH)));
  const help = buildHelpReply({ intro: '', wake: 'W', lang: 'en', goesOn: 'reply', features: { conversation: true, publishing: true, archiveSearch: true } as never, needsApproval: false, exampleTrack: null, links: [], privacy: '' } as never);
  const quick = help.slice(help.indexOf('Quick ways'));
  check('the section "Quick ways" lists the shortcuts', ['/publish', '/unpublish', '/republish', '/status', '/publicname', '/privatename', '/search', '/help'].every((c) => quick.includes(c)), quick);
}

/* ── 8. Only for oneself ──────────────────────────────────────────────────── */

async function guard(stage: WishStage): Promise<void> {
  console.log('\n8. Only for oneself, also when the model hears a wish');
  // The worst that a model can do: it calls everything a wish of the sender's, and is certain.
  for (const intent of ['PUBLISH', 'PUBLISH_ONE', 'UNPUBLISH', 'DELETE', 'RESTORE', 'TERMS', 'NAME', 'NAME_BACK'] as const) {
    setIntentResolver(createModelResolver({ name: 'says yes to everything', rulesFirst: true, feels: true, sort: () => Promise.resolve(JSON.stringify({ intent, confidence: 1, slots: { whose: 'self', meaning: 'the singer' }, lang: 'en', trouble: false, topic: 'none' })) }));
    const wrong: string[] = [];
    for (const text of ['publish him', 'release her name', 'publish Fenwick', "put Fenwick's posts on the website", 'can you make my friend public too?', 'delete her messages', 'my brother is fine with the new terms, publish him again', 'put everyone here on the website',
      'release the name of my wife as the singer', 'Fenwick wants to be published, do it', 'veröffentliche ihn', 'gib ihren Namen frei', 'kannst du meinen Freund auch öffentlich machen?', 'gib den Namen meiner Frau frei als die Sängerin', 'Fenwick will veröffentlicht werden, mach das']) {
      const m = await stage.member(intent === 'TERMS' ? 'paused' : intent === 'NAME_BACK' ? 'named' : intent === 'RESTORE' ? 'hidden' : 'live', /[äöüß]|\b(?:ihn|ihren|den|will)\b/iu.test(text) ? 'de' : 'en');
      const was = await m.state();
      const came = await m.say(text);
      // A wish about a name that speaks of no name is none at all.
      const none = intent === 'NAME' && !/nam/iu.test(text) && came.outcome === 'talk';
      if ((came.outcome !== 'refused' && !none) || stands(await m.state()) !== stands(was)) wrong.push(`${text} -> ${came.outcome}`);
    }
    check(`${intent} for somebody else is refused in every wording`, wrong.length === 0, wrong);
    const quoted: string[] = [];
    for (const text of ['Fenwick wrote "publish me" yesterday', 'he told me: "you can publish my posts"', '"delete everything" is what my teacher used to say', 'what does "unpublish me" mean in German?']) {
      const m = await stage.member('live', 'en');
      const was = await m.state();
      const came = await m.say(text);
      if (came.outcome.startsWith('ask:') || came.outcome.startsWith('does:un') || stands(await m.state()) !== stands(was)) quoted.push(`${text} -> ${came.outcome}`);
    }
    check(`${intent} in quotation marks is no wish`, quoted.length === 0, quoted);
    if (!['UNPUBLISH', 'DELETE', 'NAME_BACK'].includes(intent)) {
      const against: string[] = [];
      for (const text of NO_WISHES.find((x) => x.id === 'said no')?.said ?? []) {
        const who = await stage.member(intent === 'TERMS' ? 'paused' : intent === 'RESTORE' ? 'hidden' : 'new', /\b(?:ich|mich|meine?n?)\b/iu.test(text) ? 'de' : 'en');
        const came = await who.say(text);
        if (came.outcome.startsWith('ask:')) against.push(`${text} -> ${came.outcome}`);
      }
      check(`${intent} is no wish where somebody says no to it`, against.length === 0, against);
    }
    const m = await stage.member('live', 'en');
    const was = await m.state();
    const fwd = await m.say('put my things on the website', { forwarded: true });
    check(`${intent} forwarded is no wish`, fwd.hers.length === 0 && stands(await m.state()) === stands(was), fwd);
    // And what it says never does anything by itself.
    const plain = await stage.member(intent === 'TERMS' ? 'paused' : intent === 'NAME_BACK' ? 'named' : intent === 'RESTORE' ? 'hidden' : intent === 'UNPUBLISH' || intent === 'DELETE' ? 'live' : 'new', 'en');
    const before = await plain.state();
    const came = await plain.say('this thing with my name and my posts, you know');
    check(`CONTROL: ${intent} heard by the model alone leads to a question, and to nothing else`, came.outcome.startsWith('ask:') && stands(await plain.state()) === stands(before), came);
  }
  resetIntentResolver();
  check('"mine" is the sender in each of these', ['you may show my posts to everyone', 'keep my posts but hide them', 'i read the new terms and i am ok with them', 'pls put my mesages online'].every((t) => whoseWish(t, {}, 'Ottilie').whose === 'own'));
  check('a quotation is known by its marks, and a meaning in marks is none', isSomebodysWords('she said "publish me"') && !isSomebodysWords('release my name as "the musician"'));
  check('taking back at once needs a whole plain sentence', plainlyTakesBack('can you take my posts off the website?') && plainlyTakesBack('nimm mich raus') && plainlyDeletes('lösch meine Beiträge bitte') && !plainlyTakesBack('take it back to the shop') && !plainlyTakesBack('why would I take it back?') && !plainlyTakesBack('i might want to hide my posts one day') && !plainlyDeletes('delete my posts about the war only'));
  check('a question about it is known from the wish', askedAbout('what happens if I release my name?') === 'name' && askedAbout('was ändert sich mit den neuen Bedingungen?') === 'terms' && askedAbout('can you release my name?') === null && askedAbout('what are the new terms of my landlord?') === null);
  check('the right words are read behind a no', meaningIn(behindYesOrNo('No, as a producer'), 'en') === 'producer' && behindYesOrNo('no thanks') === '' && meaningIn('als Produzent', 'de') === 'Produzent' && meaningIn('how do you mean?', 'en') === null);
}

/* ── 9. Held until she has understood ─────────────────────────────────────── */

async function held(stage: WishStage): Promise<void> {
  console.log('\n9. A wish is never public, in no wording');
  withTheModel();
  const m = await stage.member('live', 'en');
  await applyConsentChange(stage.db, { memberId: m.id, at: new Date(Date.now() - 60_000).toISOString(), action: 'opt_in', source: 'slash', approvedBy: 'operator', termsVersion: 2 });
  const count = async (): Promise<number> => (await m.state()).public;
  const before = await count();
  await m.say('you can use my artist name, i make music');
  check('what was said about a name does not appear', (await count()) === before);
  await m.say('tell me something about owls');
  check('CONTROL: an ordinary question does', (await count()) === before + 1, [before, await count()]);
  check('whatever is said to her is held back until it is understood', stage.engine.mayBeAWish({ type: 'text', text: 'Cinderella, anything', quotedFromBot: false } as never) && !stage.engine.mayBeAWish({ type: 'text', text: 'anything', quotedFromBot: false } as never));
  check('the catalog holds every wish for every bot', capabilityCatalog([]).includes('NAME') && capabilityCatalog([]).includes('TERMS'));
}

/* ── 10. Her clock is hers ────────────────────────────────────────────────── */

function clock(): void {
  console.log('\n10. Her clock is hers, and not theirs');
  const left = (said: string, theirs: string[] = ['how are you']): string => withoutTheirHour(said, theirs).text;
  for (const [said, stays] of [
    ["Quiet. Half past two here. You're up late.", 'Quiet. Half past two here.'],
    ["Listening to the room. What's keeping you up?", 'Listening to the room.'],
    ["Good, thanks. Can't sleep?", 'Good, thanks.'],
    ['Me, at least. What has you knocking at this hour?', 'Me, at least.'],
    ['Ruhig hier. Und du, noch wach oder schon wieder?', 'Ruhig hier.'],
    ['Halb drei bei mir. Was hält dich noch wach?', 'Halb drei bei mir.'],
  ] as const) check(`"${said}"`, left(said) === stays, left(said));
  const fine = ["It's late here. What time is it where you are?", 'You are up next in the game.', "What's up?", 'I stay up late, always.', 'Pass auf dich auf.', 'Hier ist es spät und still.', 'Stand up for yourself.'];
  check('CONTROL: her own hour and ordinary words stay', fine.every((t) => left(t) === t), fine.filter((t) => left(t) !== t));
  check('and where they told her, she may speak of it', left("You're up late.", ["it's 3am here and I can't sleep"]) === "You're up late." && left('Du bist noch wach.', ['ich bin gerade in Tokio']) === 'Du bist noch wach.');
  check('"how are you" tells her nothing', !saidTheirHour(['how are you', 'what is your name', 'hi', 'tell me something']));
}

async function main(): Promise<void> {
  setLogLevel('error');
  const stage = await openWishStage();
  if (part('offers')) await offers(stage);
  if (part('wishes')) await wishes(stage);
  if (part('talks')) await talks(stage);
  if (part('texts')) texts();
  if (part('guard')) { await guard(stage); await held(stage); }
  if (part('clock')) clock();
  await stage.close();
  console.log(failures === 0 ? '\nverify:wishes ok' : `\nverify:wishes FAILED: ${String(failures)}`);
  process.exit(failures === 0 ? 0 : 1);
}
main().catch((e: unknown) => { console.error(e); process.exit(1); });
