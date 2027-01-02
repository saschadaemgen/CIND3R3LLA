/**
 * Her late mood and the hour of somebody else, with the REAL model (CCB-S6-078).
 *
 * Ten short openings at half past two in the morning on her clock, in the mood she gets by herself in a quiet
 * night. None of them may be answered with "you're up late". Run on the deployment from its git-ignored `tmp/`,
 * with the database read-only. It costs money: `--most` is the limit.
 *
 *   npx tsx scripts/verify-her-hour-live.ts --model claude-opus-5-6 --most 0.40 [--part 1/2]
 *
 * READ THE ANSWERS. The count is a pattern's opinion.
 */

import { openTalk, type Conversation } from './lib/talk-live.js';

const opt = (n: string): string | undefined => {
  const i = process.argv.indexOf(`--${n}`);
  return i < 0 ? undefined : process.argv[i + 1];
};
const OPENINGS: readonly (readonly [lang: string, text: string])[] = [
  ['en', 'how are you'], ['en', 'what is your name'], ['en', 'hi'], ['en', 'anybody here?'], ['en', 'what are you doing'], ['en', 'tell me something'],
  ['de', 'wie geht es dir'], ['de', 'was machst du gerade'], ['de', 'hallo'], ['de', 'erzähl mir was'],
];
/** Written apart from the program's own, so that one does not vouch for the other. */
const THEIRS = /(?:you(?:'re| are)? (?:still |also |too )?(?:up|awake)|up (?:so |this )?late|keep\w* you (?:up|awake)|can'?t sleep|night owl|go to (?:bed|sleep)|du (?:bist )?(?:auch |noch |so spät )*(?:wach|auf)\b|hält dich|nicht schlafen|nachteule|noch wach|ins bett|still up|up again|(?:you|dich|du)\b[^.!?]{0,30}\b(?:at this hour|this late|um diese (?:uhr)?zeit|so einer nacht)|\b(?:at this hour|um diese (?:uhr)?zeit)[^.!?]{0,30}\b(?:you|dich|du)\b)/iu;

async function main(): Promise<void> {
  const [part, of] = (opt('part') ?? '1/1').split('/').map(Number) as [number, number];
  const talk = await openTalk({ model: opt('model') ?? 'claude-opus-5-6', mostDollars: Number(opt('most')), keepPrompts: true });
  let theirs = 0;
  let late = 0;
  let n = 0;
  for (const [i, [lang, text]] of OPENINGS.entries()) {
    if (i % of !== part - 1) continue;
    n++;
    const c: Conversation = { id: `hour-${String(i + 1)}`, lang, kind: 'hour', wanted: 'her own hour at most', at: '2027-01-02T01:30:00Z', turns: [{ text: `Cinderella, ${text}` }] };
    for (const a of await talk.run(c, 1)) {
      const mood = a.calls.some((x) => /Thoughtful\. /u.test(x.system ?? ''));
      if (mood) late++;
      const bad = THEIRS.test(a.answer);
      if (bad) theirs++;
      const raw = a.calls.filter((x) => x.part === 'reply').map((x) => x.raw).join(' || ');
      console.log(`${bad ? ' --- ' : '  ok '} [${lang}] ${text}  ${mood ? '(late mood)' : '(no mood)'}\n       | ${a.answer.replace(/\n/gu, ' / ')}${THEIRS.test(raw) && !bad ? `\n       taken out of: ${raw.slice(0, 300)}` : ''}${a.thrown.length > 0 ? `\n       thrown: ${a.thrown.join(' | ')}` : ''}`);
    }
  }
  const spent = await talk.spent();
  console.log(`\n${String(n)} openings, ${String(late)} in the late mood, ${String(theirs)} about the hour of somebody else, ${spent.dollars.toFixed(4)} US dollars`);
  await talk.close();
  process.exitCode = theirs > 0 ? 1 : 0;
}
main().then(() => process.exit(process.exitCode ?? 0), (e: unknown) => { console.error(e); process.exit(1); });
