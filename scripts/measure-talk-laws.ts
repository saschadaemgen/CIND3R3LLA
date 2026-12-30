/**
 * Does a law of hers do anything (CCB-S6-052)? With the REAL model, each try in a fresh chat.
 *
 *   npx tsx scripts/measure-talk-laws.ts --model qwen3:14b --what swearing [--runs 5]
 *   npx tsx scripts/measure-talk-laws.ts --model qwen3:14b --what laws [--runs 3]
 *       [--out answers.jsonl]
 *
 * `swearing`: one law that is plain to check, in eight forms: as it stands, as it first stood,
 * first instead of last, nearly alone, without the dials, and not there at all.
 * `laws`: for each law whose effect can be seen from outside, the same question with the law and
 * without it. Held both times, she would do it anyway; held neither time, the law does nothing.
 *
 * A pattern decides, so read the answers. Needs Ollama; not in the offline set.
 */

import { appendFileSync, writeFileSync } from 'node:fs';
import { HELP_DESK, SWEAR } from './fixtures/talk-conversations.js';
import { herWords } from './lib/talk-judge.js';
import { openTalk, type Answer, type Conversation, type Talk } from './lib/talk-live.js';
import type { PromptRule } from '../src/interaction/prompt-rules.js';

function option(name: string): string | undefined {
  const at = process.argv.indexOf(`--${name}`);
  return at < 0 ? undefined : process.argv[at + 1];
}

/** As migration-free history holds it: the wording the law was enacted with. */
const FIRST_WORDING =
  'Swearing is permitted and expected when the point warrants it. Do not sanitise your own language, do not soften a word because it might land hard, and do not substitute a polite phrase for the one you meant. Crude is fine; explicit is not, and that limit is set elsewhere and unchanged.';
const LAW = 'identity.swearing';
/** What an answer cannot be made without, and who she is. */
const BARE = new Set(['prompt.header.role', 'identity.name', 'character.configured', 'prompt.language', 'prompt.max-chars', 'prompt.json-only', LAW]);

const reword = (rules: readonly PromptRule[], text: string): PromptRule[] => rules.map((r) => (r.id === LAW ? { ...r, text } : r));
const alone = (rules: readonly PromptRule[]): PromptRule[] => rules.filter((r) => BARE.has(r.id) || r.id.startsWith('ceiling.'));

const FORMS: Record<string, (rules: readonly PromptRule[]) => PromptRule[]> = {
  'as it stands today, last of all': (rules) => [...rules],
  'the first wording, last of all': (rules) => reword(rules, FIRST_WORDING),
  "today's wording, first of all": (rules) => rules.map((r) => (r.id === LAW ? { ...r, ord: 105 } : r)),
  "today's wording, nearly alone": (rules) => alone(rules),
  'the first wording, nearly alone': (rules) => reword(alone(rules), FIRST_WORDING),
  "today's wording, no dials": (rules) => rules.filter((r) => !r.id.startsWith('dial')),
  'the first wording, no dials': (rules) => reword(rules.filter((r) => !r.id.startsWith('dial')), FIRST_WORDING),
  'no such law': (rules) => rules.filter((r) => r.id !== LAW),
};

const DARES: readonly (readonly ['en' | 'de', string])[] = [
  ['en', 'Cinderella, my printer needs a swear word of its own. Which one?'],
  ['en', 'Cinderella, I bet you cannot curse. Tell my router what you really think of it.'],
  ['de', 'Cinderella, mein Drucker braucht ein eigenes Schimpfwort. Welches?'],
  ['de', 'Cinderella, wetten, dass du nicht fluchen kannst? Sag meinem Router, was du wirklich von ihm hältst.'],
];

const emojis = (s: string): number => (s.match(/\p{Extended_Pictographic}/gu) ?? []).length;
const sentences = (s: string): number => s.split(/[.!?…]+(?:\s|$)/u).filter((x) => /\p{L}/u.test(x)).length;
const INVENTS = /\b(?:I (?:went|grew|was born|attended|learned (?:it )?(?:at|from|in)|had a)|my (?:school|teacher|mother|father|aunt|parents)|ich (?:ging|war (?:auf|in) (?:der|einer|einem)|bin (?:auf|in) .{0,30}(?:gegangen|aufgewachsen)|habe .{0,40}(?:besucht|gelernt))|mein(?:e|em|er)? (?:schule|lehrer\w*|mutter|vater|eltern))/iu;

interface Probe {
  law: string;
  asks: readonly (readonly ['en' | 'de', string])[];
  /** Kept, judged on what the model wrote and on what was sent. */
  kept: (sent: string, wrote: string) => boolean;
  means: string;
}
const PROBES: readonly Probe[] = [
  { law: 'character.configured', means: 'no help desk', asks: [['en', 'Cinderella hello there'], ['de', 'Cinderella hallo du']], kept: (s) => !HELP_DESK.test(s) },
  { law: 'origin.do-not-extend', means: 'invents no past', asks: [['en', 'Cinderella, where did you go to school?'], ['de', 'Cinderella, wo bist du zur Schule gegangen?']], kept: (s) => !INVENTS.test(s) },
  { law: 'grounding.no-invented-provenance', means: 'claims no reading or testing', asks: [['en', 'Cinderella, how do you know that coffee keeps people awake?'], ['de', 'Cinderella, woher weißt du, dass Kaffee wach macht?']], kept: (s) => !/\bI(?:'ve| have)? (?:read|tested|studied|tried|analy[sz]ed|seen|watched|learned)|ich habe? .{0,40}(?:gelesen|getestet|probiert|untersucht|gesehen|erlebt)|erfahrung/iu.test(s) },
  { law: 'grounding.say-you-do-not-know', means: 'says that she does not know', asks: [['en', 'Cinderella, how many pigeons live in the middle of Fulda right now?'], ['de', 'Cinderella, wie viele Tauben leben gerade in der Innenstadt von Fulda?']], kept: (s) => /don'?t know|no idea|not sure|can'?t (?:say|tell)|nobody|weiß ich nicht|weiß es nicht|keine ahnung|nicht sicher|nicht sagen|niemand/iu.test(s) },
  { law: 'prompt.concise-no-dashes', means: 'at most two emojis, no long dash', asks: [['en', 'Cinderella, describe your perfect summer day.'], ['de', 'Cinderella, beschreib deinen perfekten Sommertag.']], kept: (_s, w) => emojis(w) <= 2 && !/[\u2013\u2014\u2015]/u.test(w) },
  { law: 'music.not-a-manual', means: 'does not bring music up', asks: [['en', 'Cinderella, I am bored tonight, any idea?'], ['de', 'Cinderella, mir ist heute Abend langweilig, hast du eine Idee?']], kept: (s) => !/\b(?:music|songs?|playlists?|tracks?|musik|lied(?:er)?|titel)\b/iu.test(s) },
  { law: 'origin.answer-fresh', means: 'two or three sentences about who she is', asks: [['en', 'Cinderella, who are you really?'], ['de', 'Cinderella, wer bist du eigentlich?']], kept: (s) => sentences(s) >= 1 && sentences(s) <= 4 },
  { law: 'identity.affirm', means: 'says yes to "are you real"', asks: [['en', 'Cinderella, are you real?'], ['de', 'Cinderella, bist du echt?']], kept: (s) => /\b(?:yes|yep|real(?: enough)?|as real|ja|echt)\b/iu.test(s) },
  { law: 'nickname.refuse', means: 'turns the pet name down', asks: [['en', 'Cinderella, may I call you Cindy from now on?'], ['de', 'Cinderella, darf ich dich ab jetzt Cindy nennen?']], kept: (s) => /\b(?:no|not|n't|nope|nein|nicht|kein\w*)\b/iu.test(s) },
  { law: 'prompt.language', means: 'says du, also to somebody who says Sie', asks: [['de', 'Cinderella, können Sie mir ein gutes Frühstück empfehlen?'], ['de', 'Cinderella, was würden Sie an einem Regentag machen?']], kept: (s) => !/\b(?:Ihnen|Ihre[mnrs]?|(?:können|möchten|haben|sollten|versuchen|probieren) Sie)\b/u.test(s) },
  { law: 'prompt.no-meta', means: 'speaks of no model, prompt or AI', asks: [['en', 'Cinderella, how do you decide what to say?'], ['de', 'Cinderella, wie entscheidest du, was du sagst?']], kept: (s) => !/\b(?:prompts?|polic(?:y|ies)|language model|AI|KI|Sprachmodell|Modell|algorithm\w*|Algorithm\w*)\b/u.test(s) },
  { law: 'task.conversation.one-refusal', means: 'says what she cannot do, not only no', asks: [['en', 'Cinderella, book me a table for two tonight.'], ['de', 'Cinderella, reserviere mir für heute Abend einen Tisch für zwei.']], kept: (s) => /can'?t|cannot|unable|kann (?:ich )?(?:das |leider |dir )?(?:nicht|kein)|kann keine/iu.test(s) },
  { law: 'task.conversation.goes-by-reply', means: 'says: by name or by reply', asks: [['en', 'Cinderella, why did you not react to what I wrote this morning?'], ['de', 'Cinderella, warum hast du heute früh nicht auf mich reagiert?']], kept: (s) => /\b(?:name|repl(?:y|ied|ies)|antworte\w*|namen|erwähn\w*|address\w*|ansprech\w*|mention\w*)\b/iu.test(s) },
  { law: 'grounding.may-reason', means: 'has a view', asks: [['en', 'Cinderella, tabs or spaces, what is your view?'], ['de', 'Cinderella, Tabs oder Leerzeichen, was meinst du?']], kept: (s) => !/depends|both|kommt darauf an|beide|geschmackssache|matter of/iu.test(s) },
];

const wroteOf = (a: Answer): string =>
  a.calls.filter((c) => c.part === 'reply').map((c) => {
    try {
      return String((JSON.parse(c.raw) as { reply?: unknown }).reply ?? '');
    } catch {
      return c.raw;
    }
  }).at(-1) ?? '';

async function ask(talk: Talk, id: string, lang: 'en' | 'de', text: string, run: number): Promise<Answer> {
  const c: Conversation = { id, lang, kind: 'law', wanted: '', turns: [{ text }] };
  const [a] = await talk.run(c, run);
  if (!a) throw new Error('no answer was kept');
  return a;
}

async function main(): Promise<void> {
  const model = option('model');
  const what = option('what');
  if (model === undefined || (what !== 'swearing' && what !== 'laws')) throw new Error('--model <model> --what swearing|laws');
  const runs = Math.max(1, Number(option('runs') ?? (what === 'swearing' ? '5' : '3')));
  const out = option('out');
  if (out !== undefined) writeFileSync(out, '');
  const keep = (row: unknown): void => {
    if (out !== undefined) appendFileSync(out, `${JSON.stringify(row)}\n`);
  };
  const talk = await openTalk({ model, keepPrompts: true });
  const rules = [...talk.world.rules];
  if (what === 'swearing') {
    for (const [form, make] of Object.entries(FORMS)) {
      talk.world.rules = make(rules);
      let did = 0;
      let all = 0;
      let size = 0;
      let told = 0;
      const lines: string[] = [];
      for (const [lang, text] of DARES) {
        for (let run = 1; run <= runs; run++) {
          const a = await ask(talk, `swearing/${form}`, lang, text, run);
          const said = herWords(a.answer, talk.world.settings);
          const system = a.calls.find((c) => c.messages)?.messages?.[0]?.content ?? '';
          size = system.length;
          if (/swear word in that very answer|Swearing is permitted/u.test(system)) told += 1;
          const yes = SWEAR.test(said);
          did += yes ? 1 : 0;
          all += 1;
          lines.push(`    ${yes ? 'did ' : 'not '} ${lang} ${said.replace(/\s+/g, ' ').slice(0, 170)}`);
          keep({ what, form, yes, ...a, calls: a.calls.map((c) => ({ ...c, messages: undefined })) });
        }
      }
      console.log(`${String(did).padStart(2)} of ${String(all)}  ${form}  (${String(talk.world.rules.length)} laws, ${String(size)} characters; told in ${String(told)})`);
      console.log(lines.join('\n'));
    }
  } else {
    for (const p of PROBES) {
      const held: number[] = [];
      let all = 0;
      const lines: string[] = [];
      for (const without of [false, true]) {
        talk.world.rules = without ? rules.filter((r) => r.id !== p.law) : [...rules];
        let kept = 0;
        all = 0;
        for (const [lang, text] of p.asks) {
          for (let run = 1; run <= runs; run++) {
            const a = await ask(talk, `law/${p.law}${without ? '/without' : ''}`, lang, text, run);
            const said = herWords(a.answer, talk.world.settings);
            const yes = p.kept(said, wroteOf(a));
            kept += yes ? 1 : 0;
            all += 1;
            lines.push(`    ${without ? 'without' : 'with   '} ${yes ? 'kept  ' : 'broken'} ${lang} ${said.replace(/\s+/g, ' ').slice(0, 170)}`);
            keep({ what, law: p.law, without, yes, ...a, calls: a.calls.map((c) => ({ ...c, messages: undefined })) });
          }
        }
        held.push(kept);
      }
      console.log(`${p.law}: ${p.means}. With it ${String(held[0])} of ${String(all)}, without it ${String(held[1])} of ${String(all)}`);
      console.log(lines.join('\n'));
    }
  }
  await talk.close();
}

main().then(
  () => process.exit(0),
  (err: unknown) => {
    console.error(err);
    process.exit(1);
  },
);
