/**
 * Many of one kind, with the REAL model (CCB-S6-052): taste, life, greetings, praise, languages,
 * the clock, "and X?", talk about her, memory.
 *
 *   npx tsx scripts/measure-talk-series.ts --model qwen3:14b --series taste,life [--runs 1]
 *       [--out answers.jsonl] [--search-cache web.json] [--character other.json] [--by-itself] [--room 1500]
 *
 * `--character` puts another character in her place, from a file that is not in the repository:
 * { "name": "...", "personality": {...}, "laws": ["..."] }.
 *
 * It measures and does not judge: read the answers. Needs Ollama; not in the offline set.
 */

import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { SERIES } from './fixtures/talk-series.js';
import { HELP_DESK, PICKS_BOTH, PROMPT_WORDS } from './fixtures/talk-conversations.js';
import { hasMemoryNote, herWords, judge } from './lib/talk-judge.js';
import { openTalk, type Conversation, type World } from './lib/talk-live.js';
import { isEcho } from '../src/interaction/repetition.js';
import type { BotPersonality } from '../src/interaction/personality.js';

function option(name: string): string | undefined {
  const at = process.argv.indexOf(`--${name}`);
  return at < 0 ? undefined : process.argv[at + 1];
}

interface Other {
  name: string;
  personality: BotPersonality;
  laws: string[];
}

async function main(): Promise<void> {
  const model = option('model');
  const names = option('series')?.split(',') ?? [];
  if (model === undefined || names.length === 0 || names.some((n) => SERIES[n] === undefined)) throw new Error(`--model <model> --series ${Object.keys(SERIES).join(',')}`);
  const runs = Math.max(1, Number(option('runs') ?? '1'));
  const out = option('out');
  const cache = option('search-cache');
  const file = option('character');
  const other = file === undefined ? null : (JSON.parse(readFileSync(file, 'utf8')) as Other);
  const change = (w: World): World =>
    other === null
      ? w
      : {
          ...w,
          settings: { ...w.settings, wakeWord: other.name, nicknames: { ...w.settings.nicknames, words: [] } },
          personality: other.personality,
          rules: [...w.rules, ...other.laws.map((text, i) => ({ ...w.rules.find((r) => r.id === 'identity.swearing')!, id: `other.${String(i)}`, text, ord: 1100 + i }))],
        };
  const talk = await openTalk({ model, room: Number(option('room') ?? '0'), byItself: process.argv.includes('--by-itself'), ...(cache !== undefined ? { searchCache: cache } : {}), change });
  if (out !== undefined) writeFileSync(out, '');

  for (const name of names) {
    const tally: Record<string, number> = {};
    const note = (what: string): void => {
      tally[what] = (tally[what] ?? 0) + 1;
    };
    console.log(`\n== ${name}: ${model}`);
    for (const c of SERIES[name] ?? []) {
      const conversation: Conversation = other === null ? c : { ...c, turns: c.turns.map((t) => ({ ...t, text: t.text.replaceAll('Cinderella', other.name) })) };
      for (let run = 1; run <= runs; run++) {
        for (const a of await talk.run(conversation, run)) {
          const turn = conversation.turns[a.turn - 1];
          if (!turn) continue;
          const said = herWords(a.answer, talk.world.settings);
          const { verdict, why } = judge(a, turn, talk.world.settings);
          const written = a.calls.filter((x) => x.part === 'reply').map((x) => {
            try {
              return String((JSON.parse(x.raw) as { reply?: unknown }).reply ?? '');
            } catch {
              return x.raw;
            }
          });
          const first = said.split(/(?<=[.!?…])\s/u)[0] ?? '';
          const flags = [
            verdict,
            ...(HELP_DESK.test(said) ? ['help desk'] : []),
            ...(PROMPT_WORDS.test(said) ? ['prompt word'] : []),
            ...(PICKS_BOTH.test(said) ? ['depends or both'] : []),
            ...(hasMemoryNote(a.answer) ? ['memory note'] : []),
            ...(a.sent.some((s) => s.category === 'lookup') ? ['looked up'] : []),
            ...(written.some((w) => isEcho(w, [turn.text])) ? ['wrote an echo'] : []),
            ...(said !== '' && isEcho(said, [turn.text]) ? ['sent an echo'] : []),
            ...(a.kinds.filter((k) => k.startsWith('conversation')).length > 1 ? ['more than one try'] : []),
          ];
          for (const f of flags) note(f);
          note(`turn ${String(a.turn)}`);
          console.log(`  ${a.conversation}.${String(a.turn)} ${turn.text.slice(0, 60)} -> ${a.answer.replace(/\s+/g, ' ').slice(0, 330) || '(nothing)'}   [${flags.join(', ')}${why === '' ? '' : `: ${why.slice(0, 80)}`}]`);
          if (out !== undefined) appendFileSync(out, `${JSON.stringify({ model, series: name, flags, first, why, ...a })}\n`);
        }
      }
    }
    console.log(`== ${name}: ${JSON.stringify(tally)}`);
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
