/**
 * Prints the fingerprints of every persona text this tree ships (CCB-S6-024).
 *
 * WHY IT EXISTS. Until this briefing, saving the Voice page stored a copy of every text,
 * edited or not. A copy of a default looks exactly like an operator's own wording, so a
 * later change to the default never reached a deployment that had saved once: production
 * went on saying a search line that had been removed from the source months earlier.
 * `src/interaction/former-defaults.ts` lists the fingerprints of texts that WERE defaults,
 * and a stored text matching one is read as never edited.
 *
 * HOW TO USE IT. Run it BEFORE changing a default, and add what it prints for the changed
 * keys to that file:
 *
 *   npx tsx scripts/gen-former-defaults.ts            every key
 *   npx tsx scripts/gen-former-defaults.ts help price only these keys
 *
 * Since this briefing a text equal to its default is no longer stored at all, so the list
 * only matters for records written before it. It is not a check and changes nothing.
 */
import { DEFAULT_INTERACTION } from '../src/interaction/settings.js';
import { fingerprint } from '../src/interaction/former-defaults.js';

const only = new Set(process.argv.slice(2));
const lines: string[] = [];
for (const [lang, strings] of Object.entries(DEFAULT_INTERACTION.persona)) {
  for (const [key, text] of Object.entries(strings as Record<string, string>)) {
    if (only.size > 0 && !only.has(key)) continue;
    lines.push(`  '${lang}.${key}:${fingerprint(text)}',`);
  }
}
console.log(lines.sort().join('\n'));
