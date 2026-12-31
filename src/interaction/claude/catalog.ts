/**
 * The models of Anthropic she can be connected to, and what is known about them (CCB-S6-066, D-334).
 *
 * READ AT THE SOURCE on {@link READ_ON}, each fact with the page it stands on. Nothing in here is
 * measured by us and nothing is guessed. Prices are US dollars for a million tokens, which is the same
 * number as millionths of a dollar for one token, so a cost is a product and never a rounding.
 */

export const READ_ON = '2026-12-31';

export const CLAUDE_MODELS = ['claude-fable-5-2', 'claude-opus-5-6', 'claude-sonnet-5-6', 'claude-haiku-5-5'] as const;
export type ClaudeModel = (typeof CLAUDE_MODELS)[number];

export interface Price {
  input: number;
  output: number;
  /** Writing to the prompt cache for five minutes, and reading from it. */
  write: number;
  read: number;
}

export interface ClaudeModelFacts {
  name: string;
  price: Price;
  /** Prices for a prompt above this many tokens, where there are any. */
  long?: { above: number; price: Price };
  /** Thinking can be switched off. Where it cannot, the answer needs room for it. */
  thinkingOff: boolean;
  /** Anthropic keeps text of this model for 30 days whatever an account has agreed ("Covered Model"). */
  keptAlways: boolean;
}

export const CLAUDE: Readonly<Record<ClaudeModel, ClaudeModelFacts>> = {
  'claude-fable-5-2': {
    name: 'Claude Fable 5.2',
    price: { input: 8, output: 40, write: 10, read: 0.2 },
    thinkingOff: false,
    keptAlways: true,
  },
  'claude-opus-5-6': {
    name: 'Claude Opus 5.6',
    price: { input: 4, output: 20, write: 5, read: 0.2 },
    thinkingOff: false,
    keptAlways: true,
  },
  'claude-sonnet-5-6': {
    name: 'Claude Sonnet 5.6',
    price: { input: 2, output: 10, write: 2.5, read: 0.1 },
    thinkingOff: false,
    keptAlways: false,
  },
  'claude-haiku-5-5': {
    name: 'Claude Haiku 5.5',
    price: { input: 0.1, output: 0.5, write: 0.125, read: 0.01 },
    long: { above: 100_000, price: { input: 0.5, output: 2.5, write: 0.625, read: 0.05 } },
    thinkingOff: true,
    keptAlways: false,
  },
};

export const isClaudeModel = (value: unknown): value is ClaudeModel =>
  typeof value === 'string' && (CLAUDE_MODELS as readonly string[]).includes(value);

/** What she says, and what stands in the panel. */
export const claudeName = (model: ClaudeModel): string => CLAUDE[model].name;

/** The cheaper one that takes over when most of the month's budget is used. */
export const TAKES_OVER: ClaudeModel = 'claude-opus-5-6';
export const SORTS: ClaudeModel = 'claude-haiku-5-5';

/** What one answer used, as the API counts it. */
export interface Used {
  /** Tokens at the full price: neither read from the cache nor written to it. */
  input: number;
  written: number;
  read: number;
  output: number;
}

/** In millionths of a US dollar, rounded up. */
export function costOf(model: ClaudeModel, used: Used): number {
  const facts = CLAUDE[model];
  const whole = used.input + used.written + used.read;
  const p = facts.long && whole > facts.long.above ? facts.long.price : facts.price;
  return Math.ceil(used.input * p.input + used.written * p.write + used.read * p.read + used.output * p.output);
}

/**
 * The most a request can cost, before it is sent.
 *
 * No tokenizer runs here. Our own instructions are Latin letters, two bytes or more to a token by a
 * wide margin; anything else counts one token for each byte, which no text can exceed. All of it is
 * priced as written to the cache, the dearest way in.
 */
export function mostItCanCost(model: ClaudeModel, o: { ownBytes: number; otherBytes: number; maxTokens: number }): number {
  return costOf(model, { input: 0, written: Math.ceil(o.ownBytes / 2) + o.otherBytes, read: 0, output: o.maxTokens });
}

/**
 * What an ordinary answer uses, for a price in the panel before there is a figure of its own. MEASURED on
 * 2026-12-31 over 123 answers (CCB-S6-070): 6850 tokens in, 5300 of them the laws, the character and the
 * examples, 85 out. The cache holds those for five minutes: half of the answers find them there and half
 * write them anew. A little more out than measured, because a harder question is thought about.
 */
export const ORDINARY: Used = { input: 1650, written: 2650, read: 2650, output: 150 };

export const dollars = (micro: number): number => micro / 1_000_000;

/** The card in the panel. The same order for whoever is added later. */
export const CLAUDE_CARD: readonly { label: string; id: string; text: string; source: string }[] = [
  {
    label: 'Who runs it',
    id: 'who',
    text: 'Anthropic, a company in the United States.',
    source: 'https://www.anthropic.com/legal/commercial-terms',
  },
  {
    label: 'Where the text is processed',
    id: 'where',
    text: 'Anywhere Anthropic has computers. It is stored in the United States. Processing in the United States only can be had for a tenth more; a place in Europe is not offered on this way.',
    source: 'https://platform.claude.com/docs/en/manage-claude/data-residency',
  },
  {
    label: 'How long it is kept',
    id: 'kept',
    text: 'Up to 30 days, then it is deleted. For Fable 5.2 and Opus 5.6 the 30 days are a condition of using them. Text that their automatic check flags as a breach of their rules can be kept for up to 2 years, and the result of that check for up to 7. The law can require longer.',
    source: 'https://privacy.claude.com/en/articles/7996866-how-long-do-you-store-my-organization-s-data',
  },
  {
    label: 'Used to train models',
    id: 'training',
    text: 'No, unless the owner of the account allows it or sends Anthropic feedback about an answer. This program does neither.',
    source: 'https://privacy.claude.com/en/articles/7996868-is-my-data-used-for-model-training',
  },
  {
    label: 'Price',
    id: 'price',
    text: 'By the amount of text read and written. The prices for 1000 answers stand beside the models.',
    source: 'https://platform.claude.com/docs/en/about-claude/pricing',
  },
];
