/**
 * The help reply (rewritten under CCB-S6-024).
 *
 * ── WHY IT WAS WRITTEN AGAIN ────────────────────────────────────────────────
 *
 * The operator's rule: she is not built for commands but for normal interaction, one can
 * talk to her normally and she should understand it. The help she sent said the opposite.
 * It opened with a product label, was a list of command words, and said nothing about
 * music, web search or documents. So this one shows how to TALK to her, in sentences a
 * member can copy, and lists the slash forms last, as the quick way.
 *
 * ── THE ONE PROPERTY THAT MATTERS ───────────────────────────────────────────
 *
 * Help is the first thing anyone tries and the one message that has to be true about
 * what she can do right now. Every line is therefore CONDITIONAL on a fact the engine
 * holds about this bot:
 *
 *   · no music line unless the plugin is on for this bot and the library holds a track,
 *     and the example names a track it really holds;
 *   · no web clause unless web search is on for this bot;
 *   · no documents line unless this bot was given at least one document;
 *   · no "the operator approves first" unless this GROUP needs approval.
 *
 * And every quoted sentence is a contract: `verify:visitor` sends each one through the
 * real engine and it must end in the action the line promises.
 *
 * ── WHAT THE OPERATOR EDITS ─────────────────────────────────────────────────
 *
 * The first line (the `help` persona text) and the links (two settings). Not the body:
 * a body an operator could reword is a body that could name a feature that is off, and
 * the consent sentences in it must not be able to drift from what the code does
 * (CCB-S3-021 §3, unchanged).
 *
 * Single-delimiter markup only, no em-dashes (`verify:no-dashes`).
 */

import type { Features } from './self-facts.js';
import type { GoesOn } from './settings.js';

export type HelpLang = 'en' | 'de';
export type HelpTopic = 'consent' | 'prices';

/**
 * How to talk with her, in one sentence (CCB-S6-050). The application's own, in the help message
 * and under a greeting, so that an edited text cannot leave it out or say it wrong.
 */
const TALK: Record<HelpLang, Record<GoesOn, string>> = {
  en: {
    reply:
      'To talk with me, say my name once; after that just reply to my messages, so I know that you mean me and what you are answering.',
    window:
      'To talk with me, say my name or reply to one of my messages; for a short while after my answer you can also go on without either.',
  },
  de: {
    reply:
      'Um mit mir zu reden, sag einmal meinen Namen; danach antworte einfach auf meine Nachrichten, dann weiß ich, dass du mich meinst und worum es geht.',
    window:
      'Um mit mir zu reden, sag meinen Namen oder antworte auf eine meiner Nachrichten; kurz nach meiner Antwort geht es auch ohne beides weiter.',
  },
};

export function talkLine(goesOn: GoesOn, lang: string): string {
  return TALK[lang.toLowerCase().startsWith('de') ? 'de' : 'en'][goesOn];
}

export interface HelpContext {
  /** The operator's first line, `{wake}` not yet filled. Blank falls back to the default. */
  intro: string;
  /** Her name, as members type it. */
  wake: string;
  lang: HelpLang;
  /** How a conversation with this bot goes on. */
  goesOn: GoesOn;
  /** What is switched on for this bot. */
  features: Features;
  /** Whether a publish request in THIS group waits for the operator. */
  needsApproval: boolean;
  /** A track this bot really holds, for the music example. Null hides the line. */
  exampleTrack: string | null;
  /** https links for the foot. Blank ones are dropped. */
  links: readonly string[];
  /** The line with the privacy page, or '' when the operator named none (CCB-S6-056). */
  privacy: string;
}

export const DEFAULT_HELP_INTRO: Record<HelpLang, string> = {
  en: '🕯️ I am {wake}, an AI character for SimpleX groups.',
  de: '🕯️ {wake} hier, eine KI-Figur für SimpleX-Gruppen.',
};

/**
 * The sentences a member is shown. EXPORTED, because they are the contract the harness
 * drives: a line reworded here is a line the harness then sends, so the two cannot
 * disagree about what was promised.
 */
export const HELP_EXAMPLES: Record<
  HelpLang,
  {
    ask: string;
    play: (track: string) => string;
    price: string;
    documents: string;
    publish: string;
    single: string;
    takeBack: string;
    status: string;
  }
> = {
  en: {
    ask: '{wake}, what is TLS?',
    play: (track) => `{wake}, play ${track}`,
    price: "{wake}, what's the price of bitcoin?",
    documents: '{wake}, what do our documents say about ...?',
    publish: '{wake}, publish me',
    single: 'publish this',
    takeBack: '{wake}, take it back',
    status: '{wake}, what do you keep of mine?',
  },
  de: {
    ask: '{wake}, was ist TLS?',
    play: (track) => `{wake}, spiel ${track}`,
    price: '{wake}, was kostet Bitcoin?',
    documents: '{wake}, was steht in unseren Dokumenten über ...?',
    publish: '{wake}, veröffentliche mich',
    single: 'veröffentliche das',
    takeBack: '{wake}, nimm es zurück',
    status: '{wake}, was bewahrst du von mir?',
  },
};

const COPY: Record<
  HelpLang,
  {
    sayHeading: string;
    askWithWeb: string;
    askPlain: string;
    play: string;
    price: string;
    documents: string;
    publishHeading: string;
    nothingPublic: string;
    publish: string;
    approval: string;
    single: string;
    takeBack: string;
    status: string;
    quickHeading: string;
    consentTopic: (approval: boolean) => string;
    pricesTopic: string;
  }
> = {
  en: {
    sayHeading: '💬 Things you can say',
    askWithWeb: '"{ask}" - I answer, and look it up on the web if I need to.',
    askPlain: '"{ask}" - I answer from what I know.',
    play: '"{play}" - music from my library.',
    price: '"{price}" - current prices.',
    documents: '"{documents}" - answers from the documents I was given.',
    publishHeading: '🔑 Publishing, so there are no surprises',
    nothingPublic: 'Nothing you write is public unless you ask.',
    publish: '"{publish}" asks for your posts from now on to appear in the public stream.',
    approval: ' The operator approves first.',
    single: 'To release a single post, reply to it and say "{single}".',
    takeBack:
      '"{takeBack}" hides everything at once. Then you choose: keep it hidden, or delete it for good.',
    status: '"{status}" shows how much I hold and how much is public.',
    quickHeading: '⚡ Quick ways',
    consentTopic: (approval) =>
      '🔑 *Publishing, in full*\n' +
      'Nothing you write is public unless you ask. Say "{publish}" to ask.\n' +
      (approval
        ? '*Approved first.* The operator looks at every request before anything is public.\n'
        : '') +
      '*Forward only.* Only what you say after you asked is published, nothing from before, ' +
      'except a single post you release: reply to it and say "{single}".\n' +
      '*Public until you take it back.* Published words stay on the web, searchable, for as ' +
      'long as you leave them there.\n' +
      '*Taking it back is instant, and then you choose.* Say "{takeBack}" and everything of ' +
      'yours leaves public view at once. I then ask whether to *hide* your words, which keeps ' +
      'them safe and lets you bring them back whenever you like, or *delete* them, which ' +
      'destroys them for good. Until you answer, they stay hidden.\n' +
      '*When the terms change.* What is public stays, and nothing new of yours goes public until you ' +
      'write /republish. With that one word you agree to the new terms, and there is no second question.\n' +
      '*Your name.* If the name you use here is also known in public, you can propose it: "{wake}, release my name as the ' +
      'musician", or /publicname with what you are known for. The operator confirms it first. "{wake}, take my name back", or ' +
      '/privatename, ends it at once.\n' +
      'The quick ways are /publish and /unpublish.',
    pricesTopic:
      '💱 *Prices*\n' +
      'Ask me what a coin is worth: "{price}", or "{wake}, 0.5 eth in usd". I answer from live ' +
      'market data and say where the figure came from. It is a lookup only; nothing about it ' +
      'is kept. If I do not know a coin I say so, and if my providers are down I say that instead.',
  },
  de: {
    sayHeading: '💬 Das kannst du sagen',
    askWithWeb: '"{ask}" - ich antworte und schlage im Netz nach, wenn ich muss.',
    askPlain: '"{ask}" - ich antworte aus dem, was ich weiß.',
    play: '"{play}" - Musik aus meiner Sammlung.',
    price: '"{price}" - aktuelle Kurse.',
    documents: '"{documents}" - Antworten aus den Dokumenten, die ich bekommen habe.',
    publishHeading: '🔑 Veröffentlichen, damit es keine Überraschungen gibt',
    nothingPublic: 'Nichts von dir ist öffentlich, wenn du nicht darum bittest.',
    publish: '"{publish}" bittet darum, dass deine Beiträge ab jetzt im öffentlichen Stream erscheinen.',
    approval: ' Der Betreiber stimmt zuerst zu.',
    single: 'Für einen einzelnen Beitrag: antworte auf ihn und sag "{single}".',
    takeBack:
      '"{takeBack}" verbirgt alles auf einmal. Dann entscheidest du: verborgen aufbewahren oder endgültig löschen.',
    status: '"{status}" zeigt, wie viel ich bewahre und wie viel davon öffentlich ist.',
    quickHeading: '⚡ Abkürzungen',
    consentTopic: (approval) =>
      '🔑 *Veröffentlichen, ausführlich*\n' +
      'Nichts von dir ist öffentlich, wenn du nicht darum bittest. Sag "{publish}", um darum zu bitten.\n' +
      (approval
        ? '*Erst die Zustimmung.* Der Betreiber sieht sich jede Anfrage an, bevor etwas öffentlich wird.\n'
        : '') +
      '*Nur vorwärts.* Veröffentlicht wird nur, was du nach der Bitte sagst, nichts von vorher, ' +
      'außer einem einzelnen Beitrag, den du freigibst: antworte auf ihn und sag "{single}".\n' +
      '*Öffentlich, bis du es zurücknimmst.* Veröffentlichte Worte bleiben im Netz, durchsuchbar, ' +
      'solange du sie dort lässt.\n' +
      '*Das Zurücknehmen wirkt sofort, danach entscheidest du.* Sag "{takeBack}", und alles von ' +
      'dir verschwindet auf einmal aus der Öffentlichkeit. Dann frage ich, ob ich deine Worte ' +
      '*verbergen* soll, sicher aufbewahrt und jederzeit zurückholbar, oder *löschen*, also ' +
      'endgültig vernichten. Bis du antwortest, bleiben sie verborgen.\n' +
      '*Wenn sich die Bedingungen ändern.* Was öffentlich ist, bleibt, und nichts Neues von dir wird ' +
      'öffentlich, bis du /republish schreibst. Mit diesem einen Wort stimmst du den neuen Bedingungen zu, ' +
      'eine zweite Frage gibt es nicht.\n' +
      '*Dein Name.* Kennt man den Namen, den du hier trägst, auch öffentlich, kannst du ihn vorschlagen: "{wake}, gib meinen Namen ' +
      'frei als der Musiker", oder /publicname und dahinter, wofür man dich kennt. Der Betreiber bestätigt es zuerst. "{wake}, nimm ' +
      'meinen Namen zurück", oder /privatename, beendet es sofort.\n' +
      'Die Abkürzungen sind /publish und /unpublish.',
    pricesTopic:
      '💱 *Kurse*\n' +
      'Frag mich, was eine Münze wert ist: "{price}", oder "{wake}, 0,5 eth in usd". Ich antworte ' +
      'aus aktuellen Marktdaten und sage, woher die Zahl stammt. Es ist nur eine Abfrage; nichts ' +
      'daran wird aufbewahrt. Kenne ich eine Münze nicht, sage ich das, und sind meine Anbieter ' +
      'nicht erreichbar, sage ich stattdessen das.',
  },
};

function fillWake(text: string, wake: string): string {
  return text.split('{wake}').join(wake);
}

/**
 * A track title fit to stand inside a quoted example: short, and free of the characters
 * that would end the quotation or switch the formatting on. Returns null when it is not,
 * so the caller tries the next track rather than printing an example nobody can copy.
 */
export function usableExampleTitle(title: string): string | null {
  const t = title.trim();
  if (t.length < 2 || t.length > 40) return null;
  if (/["*_~`#\n]/.test(t)) return null;
  return t;
}

/** The quick ways that exist for this bot, in the order the help shows them. */
export function quickWays(features: Features): string[] {
  const ways: string[] = [];
  if (features.publishing) ways.push('/publish', '/unpublish', '/republish', '/status');
  if (features.archiveSearch) ways.push('/search ...');
  ways.push('/help');
  return ways;
}

/** Assemble the help reply from what is true for this bot in this group. */
export function buildHelpReply(ctx: HelpContext): string {
  const c = COPY[ctx.lang];
  const ex = HELP_EXAMPLES[ctx.lang];
  const f = ctx.features;
  const blocks: string[] = [];

  blocks.push(`${(ctx.intro.trim() || DEFAULT_HELP_INTRO[ctx.lang]).trim()} ${talkLine(ctx.goesOn, ctx.lang)}`);

  const say: string[] = [];
  if (f.conversation) {
    say.push((f.webSearch ? c.askWithWeb : c.askPlain).replace('{ask}', ex.ask));
  }
  const track = f.music && ctx.exampleTrack !== null ? usableExampleTitle(ctx.exampleTrack) : null;
  if (track !== null) say.push(c.play.replace('{play}', () => ex.play(track)));
  if (f.prices) say.push(c.price.replace('{price}', ex.price));
  if (f.documents) say.push(c.documents.replace('{documents}', ex.documents));
  if (say.length > 0) blocks.push([c.sayHeading, ...say].join('\n'));

  if (f.publishing) {
    blocks.push(
      [
        c.publishHeading,
        c.nothingPublic,
        c.publish.replace('{publish}', ex.publish) + (ctx.needsApproval ? c.approval : ''),
        c.single.replace('{single}', ex.single),
        c.takeBack.replace('{takeBack}', ex.takeBack),
        c.status.replace('{status}', ex.status),
        ...(ctx.privacy === '' ? [] : [ctx.privacy]),
      ].join('\n'),
    );
  } else if (ctx.privacy !== '') blocks.push(ctx.privacy);

  blocks.push(`${c.quickHeading}\n${quickWays(f).join(' · ')}`);

  const links = ctx.links.map((l) => l.trim()).filter((l) => l !== '');
  if (links.length > 0) blocks.push(`🔗 ${links.join(' · ')}`);

  return fillWake(blocks.join('\n\n'), ctx.wake).trim();
}

/** Detail for `help <topic>`. The same rule: plain words first, and only what is true here. */
export function buildHelpTopic(
  topic: HelpTopic,
  wake: string,
  lang: HelpLang,
  needsApproval = true,
  privacy = '',
): string {
  const c = COPY[lang];
  const ex = HELP_EXAMPLES[lang];
  const text =
    topic === 'consent'
      ? c
          .consentTopic(needsApproval)
          .replace('{publish}', ex.publish)
          .replace('{single}', ex.single)
          .replace('{takeBack}', ex.takeBack)
      : c.pricesTopic.replace('{price}', ex.price);
  return fillWake(topic === 'consent' && privacy !== '' ? `${text}\n${privacy}` : text, wake);
}

/**
 * Recognises an optional topic after "help", in either language. Returns null
 * when the trailing word is not a topic she has detail for; the caller then
 * sends the full help rather than guessing.
 */
export function parseHelpTopic(instruction: string): HelpTopic | null {
  const m = /\bhelp\b\s+(\w+)|\bhilfe\b\s+(\w+)/i.exec(instruction);
  const word = (m?.[1] ?? m?.[2] ?? '').toLowerCase();
  if (word === 'consent' || word === 'einwilligung' || word === 'publish' || word === 'publishing') {
    return 'consent';
  }
  if (word === 'prices' || word === 'price' || word === 'preise' || word === 'preis') {
    return 'prices';
  }
  return null;
}
