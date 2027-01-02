/**
 * Her clock is hers, and not theirs (CCB-S6-078, D-364).
 *
 * THE DEFECT. Her clock stands where the operator lives and the group is everywhere. In her late mood she
 * told somebody twice that they were up late and asked what kept them awake. Where they were it may have
 * been noon.
 *
 * She may speak of her own hour as she likes. What she says about the hour of somebody else goes, unless
 * they said in this talk what time it is for them, where they are, or something about sleeping. A law tells
 * her so (`clock.theirs-is-unknown`); this is what holds where the law does not.
 *
 * PURE.
 */

const w = (...parts: string[]): RegExp => new RegExp(parts.map((p) => `(?<![\\p{L}\\p{N}])(?:${p})(?![\\p{L}\\p{N}])`).join('|'), 'iu');

const THEIR_HOUR = w(
  "(?:you(?:'re| are|r)|u r|ur) (?:\\p{L}+ ){0,3}?(?:awake|up(?: (?:so |this |pretty |rather |very |too )?(?:late|early)|(?=\\s*(?:[.,!?]|$| too| again| as well| with me))))",
  '(?:up|awake) (?:so |this |rather |pretty )?(?:late|early)(?:,? (?:too|as well|again|huh|are (?:you|we)))?(?=\\s*\\?)',
  "what(?:'s| is|s| has)? (?:\\p{L}+ )?(?:keep(?:s|ing)?|kept|got|has) (?:you|u) (?:up|awake|out of bed)",
  "(?:can'?t|cannot|couldn'?t|can (?:you|u) not|could (?:you|u) not|are (?:you|u) not able to) (?:you |u )?sleep",
  "(?:trouble|problems|difficulty|no luck) (?:with )?(?:sleeping|falling asleep)(?=[^.!]*\\?)",
  "(?:shouldn'?t|should) (?:you|u) (?:\\p{L}+ )?(?:be )?(?:in bed|asleep|sleeping|sleep)",
  "why (?:are|aren'?t|r) (?:you|u) (?:\\p{L}+ )?(?:up|awake|asleep|in bed|sleeping)",
  '(?:go|get) (?:back )?to (?:bed|sleep)|get some sleep',
  "(?:another|fellow|a) (?:night owl|insomniac)|night owls?(?=[^.!]*\\?)",
  "(?:it(?:'s| is)|must be) (?:\\p{L}+ )?(?:late|early) (?:for|where) (?:you|u)",
  "(?:still|also|already) (?:up|awake)(?=[^.!]*\\?)|up again(?=\\s*\\?)",
  "(?:you|u) (?:\\p{L}+ ){0,4}(?:at this hour|this late|so late|at such an hour)|(?:dich|du) (?:\\p{L}+ ){0,4}(?:um diese (?:uhr)?zeit|zu dieser (?:stunde|zeit)|so sp(?:ä|ae)t)|(?:um diese (?:uhr)?zeit|zu dieser stunde|so sp(?:ä|ae)t) (?:\\p{L}+ ){0,3}(?:dich|du)|(?:with|mit) (?:such a|a|so einer|dieser|this) (?:night|nacht)(?=\\s*\\?)",
  "(?:your|ur) (?:late|sleepless) (?:night|hour)|burning the midnight oil|(?:you|u) (?:\\p{L}+ )?(?:at this hour|this late)|(?:at this hour|this late)(?=\\s*\\?)",
  'du (?:bist|warst) (?:\\p{L}+ ){0,3}?(?:wach|auf|munter)(?! (?:dem|der|den))',
  'bist du (?:\\p{L}+ ){0,3}?(?:wach|auf|munter)(?! (?:dem|der|den))',
  'was (?:h(?:ä|ae)lt|hat) dich (?:\\p{L}+ ){0,3}?(?:wach|auf|munter|aus dem bett)',
  '(?:kannst|konntest) du (?:\\p{L}+ ){0,3}?nicht (?:ein)?schlafen|nicht (?:ein)?schlafen k(?:ö|oe)nnen|kannst nicht schlafen',
  '(?:so sp(?:ä|ae)t|um diese (?:uhr)?zeit|so fr(?:ü|ue)h|noch) (?:noch |schon |auch )?(?:wach|auf|unterwegs|munter)(?=[^.!]*\\?)',
  '(?:geh|gehst du|ab) (?:\\p{L}+ ){0,2}?(?:ins|zu) bett|(?:solltest|musst) du nicht (?:\\p{L}+ )?(?:schlafen|ins bett|im bett)|warum schl(?:ä|ae)fst du',
  '(?:noch|auch) (?:so )?eine? nachteule|nachteule(?=[^.!]*\\?)',
  'bei dir ist es (?:\\p{L}+ )?(?:sp(?:ä|ae)t|fr(?:ü|ue)h|nacht)',
);

/** What makes their hour known: a time or a place of their own, or a word about sleeping and the night. */
const TOLD = w(
  "(?:here|for me|my (?:time|clock)|bei mir|bei uns|hier)(?=[^.!?]*(?:\\d|morning|noon|evening|night|late|early|morgen|mittag|abend|nacht|sp(?:ä|ae)t|fr(?:ü|ue)h))",
  '\\d{1,2}(?::\\d\\d)? ?(?:am|pm|a\\.m\\.|p\\.m\\.|uhr|o\'?clock)',
  "(?:sleep\\p{L}*|asleep|awake|insomnia|bed|bedtime|tired|late|midnight|night\\p{L}*|tonight|nightshift|good (?:morning|evening)|woke|wake|waking|schlaf\\p{L}*|geschlafen|wach|bett|m(?:ü|ue)de|sp(?:ä|ae)t|nacht\\p{L}*|nachts|mitternacht|guten (?:morgen|abend)|aufgewacht|aufgestanden)",
);
const WHERE = /(?<!\p{L})(?:i'?m|i am|i live|we'?re|we are|greetings|hello|hi|ich bin|ich wohne|ich lebe|wir sind|gr(?:ü|ue)(?:ß|ss)e|hallo|i sit|ich sitze|writing|calling) (?:\p{L}+ ){0,2}?(?:in|from|aus|at|near|bei)\s+(?:the )?\p{Lu}/u;

/** Did they say what time it is for them, or where they are? `theirs`: what this member wrote in this talk. */
export const saidTheirHour = (theirs: readonly string[]): boolean => theirs.some((t) => TOLD.test(t) || WHERE.test(t));

/** What somebody else is asked about it is fine: "What time is it where you are?" */
const ASKS_IT = /(?:what time|how late|which time|wie sp(?:ä|ae)t|wie viel uhr)[^.!?]*\?/iu;
const SENTENCE = /[^.!?…\n]+(?:[.!?…]+["'”“»«)]*|(?=\n)|$)\s*/gu;

/** The answer without a sentence about their hour. `only`: nothing else was in it. */
export function withoutTheirHour(reply: string, theirs: readonly string[]): { text: string; removed: boolean; only: boolean } {
  const same = { text: reply, removed: false, only: false };
  if (!THEIR_HOUR.test(reply) || saidTheirHour(theirs)) return same;
  const text = reply.replace(SENTENCE, (s) => (THEIR_HOUR.test(s) && !ASKS_IT.test(s) ? '' : s)).replace(/[ \t]{2,}/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
  if (text === reply.trim()) return same;
  const only = (text.match(/[\p{L}\p{N}]/gu) ?? []).length < 2;
  return { text: only ? '' : text, removed: true, only };
}
