/**
 * How she talks: the 40 fixed conversations with the REAL model (CCB-S6-052).
 *
 *   npx tsx scripts/verify-talk-live.ts --model qwen3:14b [--runs 3] [--only thread-en,argue-de] [--part 1/4]
 *       [--out answers.jsonl] [--search-cache web.json] [--prompts] [--shape fewer|turns|new] [--room 1500]
 *
 * THE MODEL IS NAMED HERE, for this check alone. The model of a running bot is the choice in the
 * panel and this changes nothing about it. On a deployment run it with
 * `PGOPTIONS='-c default_transaction_read_only=on'` and her own character, laws and documents
 * are used; without a `DATABASE_URL` it runs with what ships.
 *
 * READ THE ANSWERS. The count is a pattern's opinion: it finds an echo, a wrong language, a help
 * desk, a missing fact. Whether an answer is any good it does not know. An answer that comes
 * after what production waits for counts as none.
 *
 * Claude is asked from the deployment only, with `--model claude-fable-5-2 --most 6 [--form turns|list]`: at most so many US
 * dollars, held by the same budget as in production. Say before what it will cost.
 *
 * Needs a model; not in the offline set.
 */

import { appendFileSync, writeFileSync } from 'node:fs';
import { CONVERSATIONS as FORTY } from './fixtures/talk-conversations.js';
import { SOMEBODY } from './fixtures/talk-somebody.js';
import { figures } from './lib/talk-figures.js';
import { judge, VERDICTS, type Verdict } from './lib/talk-judge.js';
import { openTalk } from './lib/talk-live.js';
import { SHAPES, type Shape } from './lib/talk-shapes.js';

function option(name: string): string | undefined {
  const at = process.argv.indexOf(`--${name}`);
  return at < 0 ? undefined : process.argv[at + 1];
}

async function main(): Promise<void> {
  // The 40 of CCB-S6-052, the 20 of CCB-S6-070 with `--set somebody`, or both with `--set all`.
  const set = option('set') ?? 'forty';
  const CONVERSATIONS = set === 'somebody' ? SOMEBODY : set === 'all' ? [...FORTY, ...SOMEBODY] : FORTY;
  const model = option('model');
  if (model === undefined) throw new Error('--model <name of the model>');
  const runs = Math.max(1, Number(option('runs') ?? '3'));
  const only = option('only')?.split(',');
  const out = option('out');
  const cache = option('search-cache');
  const shape = SHAPES.find((s) => s === (option('shape') ?? 'today')) satisfies Shape | undefined;
  if (shape === undefined) throw new Error(`--shape: ${SHAPES.join(' ')}`);
  // "2/4": the second quarter, so that a long run can be made in pieces that are each kept.
  const [piece, pieces] = (option('part') ?? '1/1').split('/').map(Number);
  const chosen = CONVERSATIONS.filter((c) => only === undefined || only.includes(c.id)).filter((_, i, all) => Math.floor((i * (pieces ?? 1)) / all.length) + 1 === piece);
  if (chosen.length === 0) throw new Error(`--only: ${CONVERSATIONS.map((c) => c.id).join(' ')}`);

  const talk = await openTalk({
    model,
    shape,
    room: Number(option('room') ?? '0'),
    mostDollars: Number(option('most') ?? '0'),
    ...(option('form') === 'turns' || option('form') === 'list' ? { form: option('form') as 'turns' | 'list' } : {}),
    ...(cache !== undefined ? { searchCache: cache } : {}),
    keepPrompts: process.argv.includes('--prompts'),
  });
  console.log(`${model}, ${talk.world.live ? 'her own settings' : 'the settings that ship'}, ${String(chosen.length)} conversations, ${String(runs)} times each, shape: ${shape}`);
  if (out !== undefined) writeFileSync(out, '');

  const total = new Map<Verdict, number>();
  const times: number[] = [];
  const said: Parameters<typeof figures>[0] = [];
  for (const conversation of chosen) {
    console.log(`\n${conversation.id} - ${conversation.wanted}`);
    for (let run = 1; run <= runs; run++) {
      for (const answer of await talk.run(conversation, run)) {
        const turn = conversation.turns[answer.turn - 1];
        if (!turn) continue;
        const { verdict, why } = judge(answer, turn, talk.world.settings);
        total.set(verdict, (total.get(verdict) ?? 0) + 1);
        times.push(answer.ms);
        said.push({ conversation: `${conversation.id}#${String(run)}`, kind: conversation.kind, asked: turn.text, answer: answer.answer });
        console.log(`  ${verdict.padEnd(9)} ${String(answer.ms).padStart(6)} ms  ${answer.text.slice(0, 40)} -> ${answer.answer.replace(/\s+/g, ' ').slice(0, 400) || '(nothing)'}${why === '' ? '' : `   [${why}]`}`);
        if (answer.offScript !== undefined) console.log(`            off the script at ${answer.offScript.slice(0, 160)}`);
        if (out !== undefined) appendFileSync(out, `${JSON.stringify({ model, verdict, why, wanted: conversation.wanted, ...answer })}\n`);
      }
    }
  }
  const count = [...total.values()].reduce((a, b) => a + b, 0);
  times.sort((a, b) => a - b);
  console.log(`\n${model}: ${VERDICTS.map((v) => `${v} ${String(total.get(v) ?? 0)}`).join(', ')} of ${String(count)}; half within ${String(times[Math.floor(count / 2)] ?? 0)} ms, the slowest ${String(times.at(-1) ?? 0)} ms`);
  for (const line of figures(said)) console.log(line);
  const spent = await talk.spent();
  if (spent.answers > 0) console.log(`${model}: ${spent.dollars.toFixed(3)} US dollars for ${String(spent.answers)} paid answers, ${((spent.dollars / spent.answers) * 1000).toFixed(1)} for 1000`);
  await talk.close();
}

main().then(
  () => process.exit(0),
  (err: unknown) => {
    console.error(err);
    process.exit(1);
  },
);
