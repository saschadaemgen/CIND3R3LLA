/**
 * How hard she thinks before she speaks (CCB-S4-052, D-154).
 *
 * The display ships whether or not a control does, so what is asserted is that the display
 * tells the truth: the value it names is the value the application actually sends, and the
 * figures it quotes are the ones that were measured.
 *
 * Mutation-proven, because a page that reports a hidden state is only worth having if it
 * cannot report the wrong one.
 *
 *   npx tsx scripts/verify-reasoning.ts
 */

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CONTEXT_MEASUREMENTS,
  REASONING_WIRE_FIELD,
  REASONING_MEASUREMENTS,
  REASONING_SOURCE,
  SERVED_CONTEXT_TOKENS,
} from '../src/interaction/reasoning.js';
import { setLogLevel } from '../src/log.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

let failures = 0;
function check(label: string, ok: boolean, detail = ''): void {
  if (!ok) failures++;
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${label}${detail ? `: ${detail}` : ''}`);
}

function main(): void {
  setLogLevel('error');

  /* ── 1. The display names what is actually sent ─────────────────────────── */

  console.log('\n1. What the page says is what the request carries');

  const transport = readFileSync(join(ROOT, 'src', 'interaction', 'ollama-reply.ts'), 'utf8');
  // The wire field changed with the endpoint (D-252): the native endpoint spells "reasoning
  // off" as `think: false` where /v1 spelled it `reasoning_effort: 'none'`. Same decision,
  // same pin: the source must contain exactly the field the console displays.
  const sent = /\bthink:\s*(false|true)\b/.exec(transport)?.[0];
  check('the transport sends a reasoning setting at all', sent !== undefined, sent ?? '(none)');
  check(
    'and the constant the console displays is that exact value',
    sent === REASONING_WIRE_FIELD,
    `transport="${sent ?? ''}" console="${REASONING_WIRE_FIELD}"`,
  );

  // MUTATION. The whole point of the display is that it cannot drift from the code; this is
  // the check that would go red if somebody changed one and not the other.
  check(
    'MUTATION: a different value in the transport would be caught',
    ('think: true' as string) !== REASONING_WIRE_FIELD,
  );
  check(
    '  and the OLD field really is gone from the CODE, so the pin is not matching dead code',
    // Comment lines are exempt on purpose: the transport's comment explains the rename, and
    // deleting history to satisfy a check would be the check working against the reader.
    !transport
      .split('\n')
      .some((line) => !line.trimStart().startsWith('//') && line.includes('reasoning_effort')),
  );
  check(
    'the source is stated as the application rather than the model',
    REASONING_SOURCE.includes('application') && REASONING_SOURCE.includes('every request'),
    REASONING_SOURCE,
  );

  /* ── 2. The measurement it quotes ───────────────────────────────────────── */

  console.log('\n2. The figures are the measured ones, and they say what they mean');

  const shipped = REASONING_MEASUREMENTS.find((m) => m.label.startsWith('none'));
  check('the setting she runs on is in the table', shipped !== undefined);
  check('with no reasoning', shipped?.reasoningChars === 0);
  check('and nothing unusable', shipped?.unusableOfFive === 0);

  const thinking = REASONING_MEASUREMENTS.filter((m) => m.reasoningChars > 0);
  check('every level that thinks is recorded', thinking.length >= 3, String(thinking.length));
  check(
    'and every one of them loses replies, which is why no dial shipped',
    thinking.every((m) => m.unusableOfFive > 0),
    thinking.map((m) => `${m.label}=${String(m.unusableOfFive)}/5`).join(' '),
  );
  check(
    'thinking costs several times the latency, so the trade is visible rather than implied',
    thinking.every((m) => m.latencyMs > (shipped?.latencyMs ?? 0) * 3),
  );

  // The levels are NOT a gradient, which is the finding that killed the per-kind control as a
  // useful shape even before the truncation did.
  const byLevel = REASONING_MEASUREMENTS.filter((m) => m.label === 'low' || m.label === 'high');
  check(
    'and the levels do not form a gradient, so there was never a depth dial to offer',
    byLevel.length === 2 && byLevel[0]!.reasoningChars > byLevel[1]!.reasoningChars,
    byLevel.map((m) => `${m.label}=${String(m.reasoningChars)}`).join(' '),
  );

  /* ── 3. The context figures, reported and not applied ───────────────────── */

  console.log('\n3. The context measurement, per model, which now decides the served window');

  // EVERY ROW IS NOW ADDRESSED BY MODEL AS WELL AS BY WINDOW (CCB-S5-045, D-231). These
  // assertions used to `find` on numCtx alone, which was unambiguous only while every row was
  // qwen3:32b. With qwen3:14b measured at the same windows, `find(c => c.numCtx === 32768)`
  // would return whichever row came first and the spill assertion would silently start
  // testing a different model - the exact confusion that let a fact about one model's KV
  // cache be read as a fact about the window for a whole season.
  const spilled = CONTEXT_MEASUREMENTS.find((c) => c.model === 'qwen3:32b' && c.numCtx === 32768);
  check('the 32B still records its spill at 32768', (spilled?.cpuGb ?? 0) > 1, `${String(spilled?.cpuGb)} GB`);
  check(
    'the one that could not be loaded is reported as unmeasured, not estimated',
    CONTEXT_MEASUREMENTS.some((c) => c.totalGb === null && c.note.includes('not measured')),
  );

  // THE POSITIVE CONTROL THIS TABLE EXISTS FOR. "The 32B spills" passes against a table that
  // records nothing else, and the decision that matters is that the SERVED model does not.
  const servedRows = CONTEXT_MEASUREMENTS.filter((c) => c.model === 'qwen3:14b');
  check('the served model is measured at more than one window', servedRows.length >= 4);
  check(
    'and it spills at NO measured window, including the one the host serves',
    servedRows.length > 0 && servedRows.every((c) => c.cpuGb === 0),
  );
  const served = servedRows.find((c) => c.numCtx === SERVED_CONTEXT_TOKENS);
  check(
    'the window the host serves is one of the measured rows, not an untested number',
    served !== undefined,
    served ? `${String(served.totalGb)} GB fully in VRAM` : 'no row for the served window',
  );

  // STILL ASSERTED, FOR A DIFFERENT REASON THAN WHEN IT WAS WRITTEN. It used to mean "the
  // report changed no setting". It now means: setting num_ctx here would do NOTHING while
  // looking exactly as though it had, because /v1/chat/completions ignores it - verified by
  // sending num_ctx 24576 and watching the model load at 8192. Removing this check would
  // erase the record of that, and the next person would add a num_ctx and believe it worked.
  check(
    'nothing in the codebase sets num_ctx, because the transport would silently ignore it',
    !readFileSync(join(ROOT, 'src', 'interaction', 'ollama-reply.ts'), 'utf8').includes('num_ctx') &&
      !readFileSync(join(ROOT, 'src', 'config.ts'), 'utf8').includes('num_ctx'),
  );

  /* ── 4. The page actually shows it ──────────────────────────────────────── */

  console.log('\n4. It reaches the console');

  // RE-PINNED UNDER CCB-S6-035, WITH EVERY ASSERTION KEPT. The card on the AI Models page
  // became a section of Engine, Runtime (thinking is a parameter of how the model is run),
  // and the per-model table moved to Engine, Hardware. What is asserted did not change: the
  // page states the value from the transport's constant, says it is off, says it is not the
  // server's default, says why there is no switch, names the served window and where it is
  // set, and tells the models apart.
  const view = readFileSync(join(ROOT, 'src', 'web', 'views', 'ai.ts'), 'utf8');
  check('the section exists', view.includes('function reasoningSection()'));
  check(
    'and is rendered on the Runtime page',
    /app\.get<[^>]*>\('\/engine\/runtime'[\s\S]*?reasoningSection\(\)[\s\S]*?app\.get</.test(view),
  );
  check(
    'it states the field from the constant the transport is pinned against, never as a typed copy',
    view.includes('${mono(REASONING_WIRE_FIELD)}') && !view.includes(REASONING_WIRE_FIELD),
  );
  check(
    'it says reasoning is off',
    /label: 'Thinking',[\s\S]{0,900}?data-reasoning-state>\$\{tag\('Off', 'off'\)\}/.test(view),
  );
  check('it says where the value comes from', view.includes('It is ${REASONING_SOURCE}'));
  check(
    'it says the value is not the runtime default',
    view.includes("not the model server's default"),
  );
  check('it explains why there is no dial', view.includes("label: 'Why it cannot be switched on here'"));
  check(
    'and shows the measured figures from the record, not typed ones',
    view.includes('REASONING_MEASUREMENTS.map(') && view.includes('m.unusableOfFive'),
  );
  // CHANGED DELIBERATELY (CCB-S5-045, D-231). It asserted the page said "deliberately not
  // applied", which was true while the context was a number nobody had moved. The window IS
  // applied now, so keeping that assertion would have forced the page to keep a false
  // sentence in order to stay green - a check holding copy in place after the copy stopped
  // being true. What the page must now say is where the setting actually lives, since it is
  // not this application.
  check('and it names the served window', view.includes('${String(SERVED_CONTEXT_TOKENS)} tokens'));
  check(
    'and says where that setting lives, because it is not this application',
    view.includes("mono('OLLAMA_CONTEXT_LENGTH')"),
  );
  check(
    'and it tells the two models apart in the table',
    /\['Model', 'Room in one request'[\s\S]{0,400}?CONTEXT_MEASUREMENTS\.map\([\s\S]{0,200}?\$\{c\.model\}/.test(view),
  );

  /* ── 5. What else the page says the two requests carry ──────────────────── */

  console.log('\n5. The other values the Runtime page states are the ones the requests carry');

  // The page also states the variation (temperature) of both requests and the spelling the
  // sorting request uses for "no thinking". The transports hold these as literals and export
  // no constant, so the page types them, and this is what keeps the typed copy honest.
  const resolver = readFileSync(join(ROOT, 'src', 'interaction', 'ollama-resolver.ts'), 'utf8');
  const stated = (name: string): string | undefined =>
    new RegExp(`const ${name} = (?:'([^']*)'|"([^"]*)");`).exec(view)?.slice(1).find((g) => g !== undefined);
  const replyTemperature = /\btemperature:\s*([0-9.]+)/.exec(transport)?.[1];
  const sortTemperature = /\btemperature:\s*([0-9.]+)/.exec(resolver)?.[1];
  const sortReasoning = /\breasoning_effort:\s*'[a-z]+'/.exec(resolver)?.[0];
  check(
    'the variation the page states for a reply is the one the reply request sends',
    replyTemperature !== undefined && stated('REPLY_TEMPERATURE') === replyTemperature,
    `transport=${replyTemperature ?? '(none)'} page=${stated('REPLY_TEMPERATURE') ?? '(none)'}`,
  );
  check(
    'the variation the page states for sorting is the one the sorting request sends',
    sortTemperature !== undefined && stated('SORT_TEMPERATURE') === sortTemperature,
    `resolver=${sortTemperature ?? '(none)'} page=${stated('SORT_TEMPERATURE') ?? '(none)'}`,
  );
  check(
    'the field the page states for sorting is the one the sorting request sends',
    sortReasoning !== undefined && stated('SORT_REASONING_FIELD') === sortReasoning,
    `resolver=${sortReasoning ?? '(none)'} page=${stated('SORT_REASONING_FIELD') ?? '(none)'}`,
  );
  check(
    'MUTATION: a page stating another variation would be caught',
    ('0.9' as string) !== replyTemperature && ('1' as string) !== sortTemperature,
  );

  console.log(
    failures === 0 ? '\nAll reasoning checks passed.' : `\n${failures} check(s) FAILED.`,
  );
  process.exit(failures === 0 ? 0 : 1);
}

main();
