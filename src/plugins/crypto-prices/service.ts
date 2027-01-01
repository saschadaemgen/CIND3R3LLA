/**
 * The Crypto Prices service (CCB-S3-004 §1, §4, §5).
 *
 * The operating principle, in one place:
 *
 *  - **Prices are always fetched on request.** Never preloaded, never pre-warmed.
 *    A price is only useful when it is current. The only thing between a question
 *    and the provider is a short TTL cache, which exists to stop a busy group
 *    burning the provider's rate limit, not to make prices last longer.
 *  - **Mappings are resolved lazily and then pinned forever.** The first time a
 *    symbol is asked for it is resolved; from then on the pinned mapping is used
 *    and the provider is never asked "what is HEX" again. Re-resolving each time
 *    would mean the same question could quietly return a different token's price
 *    once search rankings moved.
 *  - **Ambiguity is a question, never a guess.** When more than one asset claims
 *    the ticker, the member is asked, and their answer is pinned globally so
 *    nobody is ever asked again.
 *  - **No ordinary word becomes a coin by itself** (CCB-S6-026). There is a token for almost
 *    every word, so being the only match is no evidence, and neither is dwarfing other small
 *    ones. A lookup pins on its own only an asset whose listed market capitalisation reaches
 *    the operator's floor. Anything else waits for a member to say it is what they meant.
 */

import { log } from '../../log.js';
import { status } from '../../web/status.js';
import type { Queryable } from '../../db/pool.js';
import {
  findMapping,
  listMappings,
  touchMapping,
  upsertMapping,
  type AssetMapping,
} from '../../db/asset-mappings.js';
import { decryptSecret } from '../secrets.js';
import { formatCompact } from '../../price/format.js';
import {
  CoinGeckoProvider,
  CoinMarketCapProvider,
  DexscreenerProvider,
  type AdapterOptions,
} from './providers/adapters.js';
import { ProviderError, type AssetCandidate, type PriceProvider } from './providers/types.js';
import {
  classifyFailure,
  recentAttempts,
  recordAttempt,
  type AttemptOutcome,
} from './attempts.js';
import type { CryptoPricesSettings } from './settings.js';

export interface PriceServiceDeps {
  db: Queryable;
  settings: () => CryptoPricesSettings;
  now?: () => number;
  fetchImpl?: typeof fetch;
  /** Override the adapter set (harness). */
  providers?: PriceProvider[];
}

export interface QuoteResult {
  price: number;
  vs: string;
  at: number;
  provider: string;
  /** Licence-required credit for the provider that actually answered. */
  attribution: string;
}

export type PriceOutcome =
  | {
      kind: 'price' | 'conversion';
      amount: number;
      base: AssetMapping;
      quote: AssetMapping | FiatAsset;
      value: number;
      at: number;
      provider: string;
      attribution: string;
      /**
       * The fiat a conversion crossed through: the CONFIGURED base currency, set where
       * the cross actually runs (CCB-S5-063). The reply used to hardcode "USD" in a
       * ternary whose two branches were identical, which named the wrong currency on any
       * non-USD deployment.
       */
      via?: string;
    }
  | { kind: 'ambiguous'; symbol: string; options: AssetCandidate[]; provider: string }
  /** Exactly one match, and not plainly real: she asks whether it is meant (CCB-S6-026). */
  | { kind: 'only-small'; symbol: string; option: AssetCandidate; provider: string }
  | { kind: 'unknown-asset'; symbol: string }
  /** The word is the name of a member and of no coin known here or among the largest. Nobody was asked. */
  | { kind: 'withheld'; symbol: string }
  /**
   * Nothing could answer. `reason` exists so the member is told the right thing
   * (§3): being throttled is temporary and worth saying so, while a rejected
   * credential is the operator's problem and must not be dressed up as a quiet
   * market. It never carries any detail beyond the class.
   */
  // `no-market` (CCB-S6-024): the providers answered and none lists the thing. `symbol`
  // is what was asked for, so the reply can name it instead of blaming a provider.
  | { kind: 'unavailable'; reason?: 'throttled' | 'unreachable' | 'no-market'; symbol?: string };

/** One pinned asset's serviceability (CCB-S3-008 §2). */
export interface PinCheck {
  symbol: string;
  displayName: string;
  locked: boolean;
  /** Enabled providers in the chain that hold an id (or chain+contract) for it. */
  servedBy: string[];
  ok: boolean;
  /** Set when `ok` is false, or when a probe failed. */
  reason?: string;
  /** Which provider actually answered, when probed. */
  provider?: string;
}

/** Fiat currencies are not resolved at a provider; they are the quote side. */
export interface FiatAsset {
  symbol: string;
  displayName: string;
  decimals: number;
  kind: 'fiat';
}

const FIATS: Record<string, FiatAsset> = {
  USD: { symbol: 'USD', displayName: 'US Dollar', decimals: 4, kind: 'fiat' },
  EUR: { symbol: 'EUR', displayName: 'Euro', decimals: 4, kind: 'fiat' },
  GBP: { symbol: 'GBP', displayName: 'British Pound', decimals: 4, kind: 'fiat' },
};

/** Common ways members name a currency, mapped to its code. */
const FIAT_ALIASES: Record<string, string> = {
  usd: 'USD',
  dollar: 'USD',
  dollars: 'USD',
  'us dollar': 'USD',
  'us dollars': 'USD',
  $: 'USD',
  eur: 'EUR',
  euro: 'EUR',
  euros: 'EUR',
  '€': 'EUR',
  gbp: 'GBP',
  pound: 'GBP',
  pounds: 'GBP',
  '£': 'GBP',
};

export function asFiat(text: string): FiatAsset | undefined {
  const k = text.trim().toLowerCase();
  const code = FIAT_ALIASES[k] ?? (k.toUpperCase() in FIATS ? k.toUpperCase() : undefined);
  return code ? FIATS[code] : undefined;
}

interface CacheEntry {
  quote: QuoteResult;
  storedAt: number;
}

/**
 * The figure a candidate is ranked by (§4): market capitalisation where the
 * provider offers it, pool liquidity for DEX results, and otherwise an inverse
 * of the popularity rank. Market-cap rank is null for exactly the micro caps
 * that need separating, so it is the last resort, not the first.
 */
function weightOf(c: AssetCandidate | undefined): number {
  if (!c) return 0;
  if (c.marketCap !== undefined && c.marketCap > 0) return c.marketCap;
  if (c.liquidity !== undefined && c.liquidity > 0) return c.liquidity;
  if (c.volume24h !== undefined && c.volume24h > 0) return c.volume24h;
  if (c.rank !== undefined && c.rank > 0) return 1 / c.rank;
  return 0;
}

/** Is this asset plainly real, by the one figure that says so (see `minMarketCapUsd`)? */
export function plainlyReal(c: AssetCandidate, floorUsd: number): boolean {
  return c.sizeError === undefined && c.marketCap !== undefined && c.marketCap >= floorUsd;
}

const DAY_MS = 24 * 60 * 60_000;
/** The assets of a list that go by this word, by their ticker or by their name. */
function inList(list: readonly AssetCandidate[], word: string): AssetCandidate[] {
  const want = word.trim().replace(/^\$/, '').toLowerCase();
  const byTicker = list.filter((c) => c.symbol.toLowerCase() === want);
  return (byTicker.length > 0 ? byTicker : list.filter((c) => c.name.toLowerCase() === want)).map((c) => ({ ...c }));
}

/** What the member's own question already settled (CCB-S6-026). */
export interface AskedAs {
  /** Words the member called a coin, upper case. */
  declared?: readonly string[];
  /** A contract address in the question: it says which token, not only that it is one. */
  contract?: string;
  /**
   * What she offered and the member said yes to, or picked from the list (addendum 1). It is
   * priced first and pinned only when there was a price.
   */
  meant?: MeantAsset;
  /**
   * Is this word the name of a member (CCB-S6-074, D-363)? Then it is sent to no provider. It is a coin
   * where this instance knows it already, or where it stands in the list of the largest ones, which is
   * fetched as a whole.
   */
  isMember?: (word: string) => boolean;
}

/** An asset a word was agreed to mean, before anything is written about it. */
export interface MeantAsset {
  symbol: string;
  option: AssetCandidate;
  provider: string;
}

/** Human figure shown beside a candidate, so the member can tell them apart. */
export function candidateMetric(c: AssetCandidate): string {
  if (c.marketCap !== undefined && c.marketCap > 0) return formatCompact(c.marketCap);
  if (c.liquidity !== undefined && c.liquidity > 0) return `${formatCompact(c.liquidity)} liq`;
  if (c.rank !== undefined && c.rank > 0) return `#${c.rank}`;
  return '';
}

export class CryptoPriceService {
  private readonly cache = new Map<string, CacheEntry>();
  private readonly now: () => number;
  private readonly adapters: PriceProvider[];
  /** Per-provider call timestamps, for the per-provider rate limit. */
  private readonly calls = new Map<string, number[]>();
  /** Last error per provider, surfaced as health in the console. */
  readonly health = new Map<string, { ok: boolean; at: number; detail: string }>();

  constructor(private readonly deps: PriceServiceDeps) {
    this.now = deps.now ?? ((): number => Date.now());
    this.adapters = deps.providers ?? this.buildAdapters();
  }

  private buildAdapters(): PriceProvider[] {
    const opts = (name: string): AdapterOptions => ({
      enabled: () => this.deps.settings().providers[name]?.enabled ?? false,
      // Decrypted only here, at the moment a request is built. Never logged.
      apiKey: () => decryptSecret(this.deps.settings().providers[name]?.apiKey ?? ''),
      timeoutMs: () => this.deps.settings().providers[name]?.timeoutMs ?? 8000,
      minLiquidityUsd: () => this.deps.settings().providers[name]?.minLiquidityUsd ?? 25_000,
      ...(this.deps.fetchImpl ? { fetchImpl: this.deps.fetchImpl } : {}),
    });
    return [
      new CoinMarketCapProvider(opts('coinmarketcap')),
      new CoinGeckoProvider(opts('coingecko')),
      new DexscreenerProvider(opts('dexscreener')),
    ];
  }

  /** Adapters in the operator's configured order, skipping unusable ones. */
  private chain(): PriceProvider[] {
    const order = this.deps.settings().chain;
    const byName = new Map(this.adapters.map((a) => [a.name, a]));
    const out: PriceProvider[] = [];
    for (const name of order) {
      const a = byName.get(name);
      if (a?.isConfigured()) out.push(a);
    }
    return out;
  }

  /** Per-provider rate limit, so one adapter cannot burn another's budget. */
  private allowCall(name: string): boolean {
    const limit = this.deps.settings().providers[name]?.rateLimitPerMinute ?? 30;
    const now = this.now();
    const times = (this.calls.get(name) ?? []).filter((t) => t > now - 60_000);
    if (times.length >= limit) return false;
    times.push(now);
    this.calls.set(name, times);
    return true;
  }

  private noteHealth(name: string, ok: boolean, detail: string): void {
    this.health.set(name, { ok, at: this.now(), detail });
  }

  /* ── Resolution ──────────────────────────────────────────────────────── */

  /**
   * Resolves a symbol to a pinned mapping, asking the chain only when there is
   * no pin yet.
   *
   * A LOCKED mapping short-circuits everything: contested tickers are pinned by
   * the operator and automatic resolution never touches them.
   */
  async resolve(
    symbol: string,
    scope = '*',
    /** The member said this word is a coin, so a single match needs no question. */
    declared = false,
    /** It is a member's name: looked for in the lists here, and sent to nobody. */
    withheld = false,
  ): Promise<
    | { kind: 'mapping'; mapping: AssetMapping; autoResolved?: boolean }
    | { kind: 'ambiguous'; options: AssetCandidate[]; provider: string }
    | { kind: 'only-small'; option: AssetCandidate; provider: string }
    | { kind: 'unknown' }
    | { kind: 'withheld' }
    | { kind: 'unavailable' }
  > {
    const pinned = await findMapping(this.deps.db, symbol, scope);
    if (pinned) {
      void touchMapping(this.deps.db, pinned.id).catch(() => undefined);
      return { kind: 'mapping', mapping: pinned };
    }

    const chain = this.chain();
    if (chain.length === 0) return { kind: 'unavailable' };

    let sawProvider = false;
    for (const provider of chain) {
      if (!provider.capabilities.canResolve) continue;
      const list = withheld ? this.largestOf(provider) : undefined;
      if (withheld && list === undefined) continue;
      if (!withheld && !this.allowCall(provider.name)) {
        this.note('resolve', provider.name, symbol, 'skipped-rate-limit', 0);
        continue;
      }
      try {
        const listed = list === undefined ? await provider.resolveSymbol(symbol) : inList(await list, symbol);
        sawProvider = true;
        this.noteHealth(provider.name, true, 'resolved');
        // ONLY WHAT CAN BE PRICED IS A COIN HERE (CCB-S6-026 addendum 1). She asked whether
        // Weather Finance was meant, was told yes, and then had no price for it: the name was
        // still listed and the token had been dropped.
        const candidates = listed.filter((c) => c.noPrice !== true);
        if (listed.length > 0 && candidates.length === 0) {
          this.note('resolve', provider.name, symbol, 'not-found', 0, 'listed by name, and no price for it');
        }
        if (candidates.length === 0) continue;
        const settings = this.deps.settings();
        if (candidates.length === 1) {
          const only = candidates[0] as AssetCandidate;
          if (plainlyReal(only, settings.minMarketCapUsd)) {
            const mapping = await this.pin(symbol, only, provider.name, 'resolved', scope);
            return { kind: 'mapping', mapping };
          }
          if (declared) {
            const mapping = await this.pin(symbol, only, provider.name, 'member-choice', scope);
            log.info(`Price: "${symbol}" pinned to ${only.name}; the member called it a coin.`);
            return { kind: 'mapping', mapping };
          }
          if (only.sizeError !== undefined) {
            // The size could not be read. "A small token" would be a guess about Kaspa, and a
            // thinner source further down the chain knows less, not more. Say it failed.
            const cls = classifyFailure(only.sizeError);
            this.note('resolve', provider.name, symbol, cls.outcome, 0, only.sizeError, cls.status);
            return { kind: 'unavailable' };
          }
          this.note('resolve', provider.name, symbol, 'ok', 0);
          return { kind: 'only-small', option: only, provider: provider.name };
        }

        // §4 — rank by the figure that actually separates a real asset from a
        // clone: market capitalisation, or pool liquidity for DEX results.
        const ranked = [...candidates].sort((a, b) => weightOf(b) - weightOf(a));

        // Auto-resolve on dominance. Asking whether someone means Bitcoin or
        // "Bitcoin AI" is not a real question, and putting it to a member who
        // cannot be expected to know is worse than deciding. Dominance among small tokens is
        // no evidence of anything, so the leader has to be plainly real as well.
        const top = ranked[0] as AssetCandidate;
        const runnerUp = ranked[1];
        const factor = settings.dominanceFactor;
        if (
          factor > 0 &&
          plainlyReal(top, settings.minMarketCapUsd) &&
          weightOf(top) >= weightOf(runnerUp) * factor
        ) {
          const mapping = await this.pin(symbol, top, provider.name, 'resolved', scope);
          log.info(`Price: "${symbol}" auto-resolved to ${top.name} (dominant by ${factor}x).`);
          this.note('resolve', provider.name, symbol, 'ok', 0);
          return { kind: 'mapping', mapping, autoResolved: true };
        }

        candidates.length = 0;
        candidates.push(...ranked.slice(0, settings.maxCandidates));
        // More than one asset claims the ticker — ask, never choose.
        // The provider is carried along: ids belong to ONE provider's
        // namespace, so the member's pick must be pinned under the same one.
        this.note('resolve', provider.name, symbol, 'ok', 0);
        return { kind: 'ambiguous', options: candidates, provider: provider.name };
      } catch (err) {
        const detail = err instanceof Error ? err.message : String(err);
        this.noteHealth(provider.name, false, detail);
        const notFound = err instanceof ProviderError && err.notFound;
        const cls = notFound ? { outcome: 'not-found' as AttemptOutcome } : classifyFailure(detail);
        this.note(
          'resolve',
          provider.name,
          symbol,
          cls.outcome,
          0,
          detail,
          'status' in cls ? cls.status : undefined,
        );
        log.warn(
          `Price: ${provider.name} failed to resolve "${symbol}" ` +
            `(${cls.outcome}${'status' in cls && cls.status ? ` HTTP ${cls.status}` : ''}).`,
        );
      }
    }
    // "Every provider answered and none knows it" is a DIFFERENT thing from
    // "nothing answered", and the member is told a different thing (§3).
    return !sawProvider ? { kind: 'unavailable' } : withheld ? { kind: 'withheld' } : { kind: 'unknown' };
  }

  private readonly largest = new Map<string, { at: number; list: Promise<AssetCandidate[]> }>();
  /**
   * A provider's largest assets, read once a day and only when somebody asks for a word that is a name
   * here. The request says nothing about the word.
   */
  private largestOf(provider: PriceProvider): Promise<AssetCandidate[]> | undefined {
    if (provider.listLargest === undefined) return undefined;
    const had = this.largest.get(provider.name);
    if (had !== undefined && this.now() - had.at < DAY_MS) return had.list;
    if (!this.allowCall(provider.name)) return Promise.reject(new ProviderError(provider.name, 'HTTP 429'));
    const list = provider.listLargest();
    this.largest.set(provider.name, { at: this.now(), list });
    // One that failed is asked for again with the next question.
    list.catch(() => this.largest.delete(provider.name));
    return list;
  }

  /**
   * The asset at a contract address (CCB-S6-026). An address names one token on one chain, so
   * the member has said both that it is a coin and which.
   *
   * It is pinned under the word they used when that word IS the token's ticker and is free,
   * and under the address otherwise. Never over a pin that exists: a ticker somebody chose
   * for their token must not reach the row of the coin it imitates.
   */
  private async resolveContract(
    contract: string,
    word: string | undefined,
    scope: string,
  ): Promise<Awaited<ReturnType<CryptoPriceService['resolve']>>> {
    const same = (m: AssetMapping | null): m is AssetMapping =>
      m !== null && (m.contract ?? '').toLowerCase() === contract.toLowerCase();
    for (const key of [word, contract]) {
      const known = key ? await findMapping(this.deps.db, key, scope) : null;
      if (same(known)) {
        void touchMapping(this.deps.db, known.id).catch(() => undefined);
        return { kind: 'mapping', mapping: known };
      }
    }
    let answered = false;
    let unpriced = false;
    for (const provider of this.chain()) {
      if (!provider.resolveContract) continue;
      if (!this.allowCall(provider.name)) {
        this.note('resolve', provider.name, contract, 'skipped-rate-limit', 0);
        continue;
      }
      try {
        const listed = await provider.resolveContract(contract);
        answered = true;
        this.noteHealth(provider.name, true, 'resolved');
        const found = listed.filter((c) => c.noPrice !== true);
        if (listed.length > 0 && found.length === 0) {
          unpriced = true;
          this.note('resolve', provider.name, contract, 'not-found', 0, 'found, and no pool above the floor');
        }
        if (found.length === 0) continue;
        this.note('resolve', provider.name, contract, 'ok', 0);
        if (found.length > 1) {
          return {
            kind: 'ambiguous',
            options: found.slice(0, this.deps.settings().maxCandidates),
            provider: provider.name,
          };
        }
        const only = found[0] as AssetCandidate;
        const free =
          word !== undefined &&
          word.toUpperCase() === only.symbol.trim().toUpperCase() &&
          !asFiat(word) &&
          (await findMapping(this.deps.db, word, scope)) === null;
        const mapping = await this.pin(
          free ? word : contract,
          only,
          provider.name,
          'member-choice',
          scope,
        );
        return { kind: 'mapping', mapping };
      } catch (err) {
        const detail = err instanceof Error ? err.message : String(err);
        const cls = classifyFailure(detail);
        this.noteHealth(provider.name, false, detail);
        this.note('resolve', provider.name, contract, cls.outcome, 0, detail, cls.status);
        log.warn(`Price: ${provider.name} failed to resolve a contract address (${cls.outcome}).`);
      }
    }
    // The token exists and no market prices it: the attempts say so, and "I do not know it"
    // would not be true.
    return answered && !unpriced ? { kind: 'unknown' } : { kind: 'unavailable' };
  }

  /** What a word was agreed to mean, in the shape of a pin and not written anywhere. */
  private agreed(meant: MeantAsset): AssetMapping {
    const at = new Date(this.now()).toISOString();
    return {
      id: 0,
      symbol: meant.symbol,
      scope: '*',
      displayName: meant.option.name || meant.option.symbol,
      kind: 'crypto',
      chain: meant.option.chain ?? null,
      contract: meant.option.contract ?? null,
      decimals: 8,
      providerIds: { [meant.provider]: meant.option.id },
      source: 'member-choice',
      locked: false,
      resolvedBy: meant.provider,
      lastUsedAt: null,
      createdAt: at,
      updatedAt: at,
    };
  }

  /**
   * Has this symbol already been resolved on this instance (CCB-S3-008 §1)?
   *
   * Reads ONLY the pin table. That is the whole point: the interaction layer uses
   * this to decide whether an inferred follow-up may become a price lookup, and
   * answering it by asking a provider would be the very resolution the rule
   * forbids — a fresh resolution is a deliberate act that follows an explicit
   * question.
   */
  async isPinned(symbol: string, scope = '*'): Promise<boolean> {
    const clean = symbol.trim();
    if (!clean) return false;
    // A fiat code is knowledge we ship, not something a member's noise created.
    if (asFiat(clean)) return true;
    return (await findMapping(this.deps.db, clean, scope)) !== null;
  }

  /**
   * How well this instance knows a word as an asset (CCB-S6-024).
   *
   *   fiat     a currency this code ships
   *   given    a coin that shipped with the deployment, or that the operator set or locked
   *   pinned   a pin a lookup wrote by itself, or a member chose from a list
   *   unknown  nothing
   *
   * The distinction between the middle two is the whole point. `isPinned` answered yes
   * for both, and production had pinned "WEATHER", "EVERY", "PUBLISH", "SHOW" and
   * "IPHONE" out of ordinary sentences: each of those then vouched for the next sentence
   * that happened to contain the word. A pin that conversation created must not be able
   * to make conversation into a price question.
   */
  async standing(symbol: string, scope = '*'): Promise<'fiat' | 'given' | 'pinned' | 'unknown'> {
    const clean = symbol.trim();
    if (!clean) return 'unknown';
    if (asFiat(clean)) return 'fiat';
    const mapping = await findMapping(this.deps.db, clean, scope);
    if (mapping === null) return 'unknown';
    return mapping.locked || mapping.source === 'seed' || mapping.source === 'manual'
      ? 'given'
      : 'pinned';
  }

  /**
   * Checks that every pinned asset can actually be served (CCB-S3-008 §2).
   *
   * A pin pointing at a provider that is disabled, keyless, or simply has no id
   * for it is WORSE than no pin at all: an unpinned symbol gets resolved and
   * answered, while a bad pin fails silently and forever. That is exactly what
   * migration 012 had to repair, and it is what happened again here — a
   * CoinGecko-only pin behind a chain whose first provider was rejecting the
   * credential.
   *
   * Read-only and cheap: it asks whether SOME enabled provider in the chain could
   * serve each pin, and only makes a network call when `probe` is set.
   */
  async checkPins(opts: { probe?: boolean; limit?: number } = {}): Promise<PinCheck[]> {
    const chain = this.chain();
    const mappings = await listMappings(this.deps.db, opts.limit ?? 200);
    const out: PinCheck[] = [];
    for (const m of mappings) {
      // A pin with chain+contract is only servable by a provider that PRICES by
      // chain+contract. Counting every provider gave a green all-clear to exactly
      // the silent-bad-pin class this check exists to find: a Dexscreener-shaped
      // pin with Dexscreener disabled would report "all pins can be served" while
      // every lookup of it failed forever.
      const servedBy = chain
        .filter((p) =>
          m.providerIds[p.name]
            ? true
            : Boolean(m.chain && m.contract && p.capabilities.pricesByContract),
        )
        .map((p) => p.name);
      const check: PinCheck = {
        symbol: m.symbol,
        displayName: m.displayName,
        locked: m.locked,
        servedBy,
        ok: servedBy.length > 0,
      };
      if (check.ok && opts.probe) {
        const q = await this.quote(m, this.deps.settings().baseCurrency);
        check.ok = q !== null;
        if (q) check.provider = q.provider;
        else check.reason = 'no enabled provider answered';
      } else if (!check.ok) {
        check.reason =
          chain.length === 0
            ? 'no provider is enabled'
            : 'no enabled provider holds an id for this pin';
      }
      out.push(check);
    }
    return out;
  }

  /** Pins a candidate, learning the id under the provider that produced it. */
  async pin(
    symbol: string,
    candidate: AssetCandidate,
    providerName: string,
    source: 'resolved' | 'member-choice' | 'manual',
    scope = '*',
  ): Promise<AssetMapping> {
    return upsertMapping(this.deps.db, {
      symbol,
      scope,
      displayName: candidate.name || candidate.symbol,
      kind: 'crypto',
      chain: candidate.chain ?? null,
      contract: candidate.contract ?? null,
      decimals: 8,
      providerIds: { [providerName]: candidate.id },
      source,
      resolvedBy: providerName,
    });
  }

  /* ── Quotes ──────────────────────────────────────────────────────────── */

  private cacheKey(mapping: AssetMapping, vs: string): string {
    // Not a pin yet: its own provider's id stands for it.
    const id = mapping.id > 0 ? String(mapping.id) : JSON.stringify(mapping.providerIds);
    return `${id}|${vs.toLowerCase()}`;
  }

  /**
   * A quote for a pinned asset, from the cache when fresh, otherwise from the
   * first provider in the chain that can answer.
   *
   * Failover advances on any adapter failure, including "answered but does not
   * know this asset". Each provider is asked using ITS OWN id — ids are never
   * portable between providers, and reusing one would return the wrong asset's
   * price with full confidence.
   */
  async quote(mapping: AssetMapping, vs: string): Promise<QuoteResult | null> {
    const key = this.cacheKey(mapping, vs);
    const hit = this.cache.get(key);
    if (hit && this.now() - hit.storedAt <= this.effectiveTtlMs(hit.quote.provider)) {
      return hit.quote;
    }

    for (const provider of this.chain()) {
      const id = mapping.providerIds[provider.name];
      // Dexscreener identifies by chain+contract rather than an id it owns.
      const usable = id ?? (mapping.chain && mapping.contract ? undefined : null);
      // Every skip is recorded too (§3). "This provider was never asked, because
      // the pin holds no id it understands" is exactly the diagnosis that was
      // missing when a CoinGecko-only pin sat behind a CoinMarketCap-first chain.
      if (usable === null) {
        this.note('quote', provider.name, mapping.symbol, 'skipped-no-id', 0);
        continue;
      }
      if (!this.allowCall(provider.name)) {
        this.note('quote', provider.name, mapping.symbol, 'skipped-rate-limit', 0);
        continue;
      }

      const startedAt = this.now();
      try {
        const q = await provider.fetchQuote(
          {
            ...(id ? { id } : {}),
            symbol: mapping.symbol,
            chain: mapping.chain ?? undefined,
            contract: mapping.contract ?? undefined,
          },
          vs,
        );
        const result: QuoteResult = {
          price: q.price,
          vs: q.vs,
          at: q.at,
          provider: q.provider,
          attribution: provider.capabilities.attribution,
        };
        this.cache.set(key, { quote: result, storedAt: this.now() });
        this.noteHealth(provider.name, true, 'quoted');
        this.note('quote', provider.name, mapping.symbol, 'ok', this.now() - startedAt);
        return result;
      } catch (err) {
        const detail = err instanceof Error ? err.message : String(err);
        this.noteHealth(provider.name, false, detail);
        const notFound = err instanceof ProviderError && err.notFound;
        const cls = notFound ? { outcome: 'not-found' as AttemptOutcome } : classifyFailure(detail);
        this.note(
          'quote',
          provider.name,
          mapping.symbol,
          cls.outcome,
          this.now() - startedAt,
          detail,
          'status' in cls ? cls.status : undefined,
        );
        if (!notFound) {
          log.warn(
            `Price: ${provider.name} failed to quote ${mapping.symbol} ` +
              `(${cls.outcome}${'status' in cls && cls.status ? ` HTTP ${cls.status}` : ''}, ` +
              `${this.now() - startedAt}ms).`,
          );
        }
      }
    }
    return null;
  }

  /**
   * Why did the last set of attempts fail? Read back off the attempt log rather
   * than threaded through every return, so a new failure path cannot forget it.
   */
  private unavailableSince(
    since: number,
    symbols: readonly string[],
  ): { kind: 'unavailable'; reason?: 'throttled' | 'unreachable' | 'no-market'; symbol?: string } {
    // Scoped by TIME AND SYMBOL. The buffer is process-global and members are
    // served concurrently, so a time-only window let one member's rate limit
    // decide what a different member was told about an unrelated failure.
    const wanted = new Set(symbols.map((x) => x.trim().toUpperCase()).filter((x) => x));
    const mine = recentAttempts().filter(
      (a) => a.at >= since && wanted.has(a.symbol.trim().toUpperCase()),
    );
    const has = (...o: AttemptOutcome[]): boolean => mine.some((a) => o.includes(a.outcome));
    // WHICH CASE IT WAS, IN THE LOG (CCB-S6-002, D-264). The member gets one of two lines; an
    // operator needs to know whether to fix a key, wait, or do nothing at all. Carries the
    // tickers and the providers' own short causes, never a key.
    const cause = has('throttled', 'skipped-rate-limit')
      ? 'throttled'
      : has('unauthorized')
        ? 'a provider rejected its key, or the key is missing'
        : has('unreachable', 'bad-response')
          ? 'a provider was unreachable or answered unusably'
          : mine.length === 0
            ? 'no provider is enabled and configured'
            : 'the providers answered and none of them has a usable market for it';
    const tried = mine
      .map((a) => `${a.provider} ${a.op} ${a.outcome}${a.detail ? ` (${a.detail})` : ''}`)
      .join('; ');
    const line = `Price: no answer for "${[...wanted].join('/')}": ${cause}.${tried ? ` Tried: ${tried}` : ''}`;
    log.warn(line);
    if (has('unauthorized', 'unreachable', 'bad-response') || mine.length === 0) status.error(line);
    // THE PROVIDERS ANSWERED AND NONE LISTS IT (CCB-S6-024). That was reported to the
    // member as "unreachable", which is the opposite of what happened, and the line it
    // produced told them to try again in a moment. It is now its own reason, and it
    // carries what was asked for so the reply can name it.
    const answered =
      mine.length > 0 && !has('throttled', 'skipped-rate-limit', 'unauthorized', 'unreachable', 'bad-response');
    if (answered) {
      return { kind: 'unavailable', reason: 'no-market', symbol: [...wanted].join('/') };
    }
    return {
      kind: 'unavailable',
      reason: has('throttled', 'skipped-rate-limit') ? 'throttled' : 'unreachable',
    };
  }

  /** One place that writes the attempt log, so no branch can forget a field. */
  private note(
    op: 'resolve' | 'quote',
    provider: string,
    symbol: string,
    outcome: AttemptOutcome,
    ms: number,
    detail?: string,
    status?: number,
  ): void {
    recordAttempt({
      at: this.now(),
      provider,
      op,
      symbol,
      outcome,
      ms,
      ...(status !== undefined ? { status } : {}),
      ...(detail !== undefined ? { detail: detail.slice(0, 160) } : {}),
    });
  }

  /** The configured TTL, capped by what a provider's licence permits. */
  private effectiveTtlMs(providerName: string): number {
    const configured = this.deps.settings().cacheTtlSeconds;
    const cap =
      this.adapters.find((a) => a.name === providerName)?.capabilities.maxCacheSeconds ??
      Number.POSITIVE_INFINITY;
    return Math.min(configured, cap) * 1000;
  }

  /* ── The public question ─────────────────────────────────────────────── */

  /**
   * "What is `amount` of `baseText` worth in `quoteText`?"
   *
   * Fiat quotes are direct. Asset-to-asset is a CROSS RATE through the configured
   * base currency, because direct pairs mostly do not exist.
   */
  async price(
    base: string,
    quote: string | undefined,
    amount: number,
    scope = '*',
    alternates?: readonly string[],
    asked: AskedAs = {},
  ): Promise<PriceOutcome> {
    const outcome = await this.priced(base, quote, amount, scope, alternates, asked);
    const meant = asked.meant;
    if (!meant || (outcome.kind !== 'price' && outcome.kind !== 'conversion')) return outcome;
    // A YES PINS ONLY WHEN THERE WAS A PRICE (addendum 1). Somebody may have settled the word in
    // the meantime, the operator included: a pin that exists is never rewritten from here.
    try {
      if ((await findMapping(this.deps.db, meant.symbol, scope)) === null) {
        await this.pin(meant.symbol, meant.option, meant.provider, 'member-choice', scope);
        log.info(`Price: "${meant.symbol}" pinned to ${meant.option.name}; a member said it is the one meant.`);
      }
    } catch (err) {
      // The price is good and goes out. Not pinned means she asks again next time.
      const line = `Price: could not pin "${meant.symbol}": ${err instanceof Error ? err.message : String(err)}`;
      log.error(line);
      status.error(line);
    }
    return outcome;
  }

  private async priced(
    baseTextIn: string,
    quoteText: string | undefined,
    amount: number,
    scope = '*',
    /**
     * Other words from the same sentence that could be the asset (CCB-S3-006 §3).
     * If the chosen base is not pinned but one of these IS, the pinned one wins:
     * "one real bitcoin" picks `bitcoin` over `real`.
     *
     * This parameter did not exist until CCB-S3-008. The engine had been passing
     * it since CCB-S3-006 and TypeScript accepted the narrower implementation, so
     * the argument was silently discarded and two comments described a mechanism
     * that was never wired up.
     */
    alternates?: readonly string[],
    asked: AskedAs = {},
  ): Promise<PriceOutcome> {
    // Marks the start of THIS question, so the failure reason reported below is
    // read from this run's attempts and not from an older one's.
    const askedAt = this.now();
    // Prefer a word this instance already knows over one it does not. Checked
    // against the pin table only — no provider call — so it cannot itself become
    // a resolution.
    let chosen = baseTextIn;
    const isDeclared = (word: string): boolean =>
      (asked.declared ?? []).includes(word.trim().toUpperCase());
    // A word the member called a coin is not traded for a neighbour that happens to be known.
    if (
      !asked.contract &&
      !asked.meant &&
      !isDeclared(baseTextIn) &&
      alternates &&
      alternates.length > 0 &&
      !(await this.isPinned(baseTextIn, scope))
    ) {
      for (const alt of alternates) {
        if (alt && alt !== baseTextIn && (await this.isPinned(alt, scope))) {
          chosen = alt;
          break;
        }
      }
    }
    const baseText = chosen;
    const baseFiat = asked.contract ? undefined : asFiat(baseText);
    const find = async (word: string): ReturnType<CryptoPriceService['resolve']> => {
      const meant = asked.meant;
      if (
        meant &&
        meant.symbol.trim().toUpperCase() === word.trim().toUpperCase() &&
        (await findMapping(this.deps.db, word, scope)) === null
      ) {
        return { kind: 'mapping', mapping: this.agreed(meant) };
      }
      return this.resolve(word, scope, isDeclared(word), asked.isMember?.(word) === true);
    };
    // An address she offered under its own name needs no second search.
    const baseRes = asked.contract && !asked.meant
      ? await this.resolveContract(
          asked.contract,
          baseText === asked.contract ? undefined : baseText,
          scope,
        )
      : baseFiat
        ? null
        : await find(baseText);
    if (baseRes?.kind === 'ambiguous') {
      return {
        kind: 'ambiguous',
        // The key a pick is pinned under. For an address that is the address: the ticker may
        // belong to somebody else's coin.
        symbol: asked.contract ?? baseText,
        options: baseRes.options,
        provider: baseRes.provider,
      };
    }
    if (baseRes?.kind === 'only-small') {
      return {
        kind: 'only-small',
        symbol: baseText,
        option: baseRes.option,
        provider: baseRes.provider,
      };
    }
    if (baseRes?.kind === 'withheld') return { kind: 'withheld', symbol: baseText };
    if (baseRes?.kind === 'unknown') return { kind: 'unknown-asset', symbol: baseText };
    if (baseRes?.kind === 'unavailable') {
      return this.unavailableSince(askedAt, [asked.contract ?? baseText, quoteText ?? '']);
    }
    if (!baseRes && baseFiat) {
      // "what is USD worth" is not a question this answers.
      return { kind: 'unknown-asset', symbol: baseText };
    }
    const base = (baseRes as { kind: 'mapping'; mapping: AssetMapping }).mapping;

    const settings = this.deps.settings();
    const quoteName = quoteText ?? settings.baseCurrency;
    const quoteFiat = asFiat(quoteName);

    if (quoteFiat) {
      const q = await this.quote(base, quoteFiat.symbol.toLowerCase());
      if (q) {
        return {
          kind: 'price',
          amount,
          base,
          quote: quoteFiat,
          value: amount * q.price,
          at: q.at,
          provider: q.provider,
          attribution: q.attribution,
        };
      }
      // Not every provider prices in every fiat (Dexscreener is USD only), so
      // fall back to a cross through the base currency.
      const via = asFiat(settings.baseCurrency);
      if (!via || via.symbol === quoteFiat.symbol) return this.unavailableSince(askedAt, [baseText, quoteText ?? '']);
      const baseUsd = await this.quote(base, via.symbol.toLowerCase());
      if (!baseUsd) return this.unavailableSince(askedAt, [baseText, quoteText ?? '']);
      const fx = await this.fiatRate(via.symbol, quoteFiat.symbol);
      if (fx === null) return this.unavailableSince(askedAt, [baseText, quoteText ?? '']);
      return {
        kind: 'price',
        amount,
        base,
        quote: quoteFiat,
        value: amount * baseUsd.price * fx,
        at: baseUsd.at,
        provider: baseUsd.provider,
        attribution: baseUsd.attribution,
      };
    }

    // Asset → asset: cross through the base currency.
    const otherRes = await find(quoteName);
    if (otherRes.kind === 'only-small') {
      return {
        kind: 'only-small',
        symbol: quoteName,
        option: otherRes.option,
        provider: otherRes.provider,
      };
    }
    if (otherRes.kind === 'ambiguous') {
      return {
        kind: 'ambiguous',
        symbol: quoteName,
        options: otherRes.options,
        provider: otherRes.provider,
      };
    }
    if (otherRes.kind === 'withheld') return { kind: 'withheld', symbol: quoteName };
    if (otherRes.kind === 'unknown') return { kind: 'unknown-asset', symbol: quoteName };
    if (otherRes.kind === 'unavailable') return this.unavailableSince(askedAt, [baseText, quoteText ?? '']);
    const other = otherRes.mapping;

    if (other.id === base.id && other.symbol === base.symbol) {
      return {
        kind: 'price',
        amount,
        base,
        quote: other,
        value: amount,
        at: this.now(),
        provider: 'local',
        attribution: '',
      };
    }

    const via = asFiat(settings.baseCurrency);
    if (!via) return this.unavailableSince(askedAt, [baseText, quoteText ?? '']);
    const vs = via.symbol.toLowerCase();
    const a = await this.quote(base, vs);
    const b = await this.quote(other, vs);
    if (!a || !b || b.price === 0) return this.unavailableSince(askedAt, [baseText, quoteText ?? '']);
    return {
      kind: 'conversion',
      amount,
      base,
      quote: other,
      via: via.symbol,
      value: (amount * a.price) / b.price,
      at: Math.min(a.at, b.at),
      provider: a.provider === b.provider ? a.provider : `${a.provider}+${b.provider}`,
      // Both legs' credits are owed when they came from different sources.
      attribution: [a.attribution, b.attribution]
        .filter((x, i, arr) => x && arr.indexOf(x) === i)
        .join(' · '),
    };
  }

  /**
   * Fiat-to-fiat rate, priced by asking the chain what one unit of a widely
   * quoted asset is worth in both. Avoids adding an FX provider for the rare
   * case of a non-USD quote from a USD-only source.
   */
  private async fiatRate(from: string, to: string): Promise<number | null> {
    const anchor = await findMapping(this.deps.db, 'BTC');
    if (!anchor) return null;
    const a = await this.quote(anchor, from.toLowerCase());
    const b = await this.quote(anchor, to.toLowerCase());
    if (!a || !b || a.price === 0) return null;
    return b.price / a.price;
  }

  /* ── Diagnostics ─────────────────────────────────────────────────────── */

  cacheSize(): number {
    return this.cache.size;
  }
  clearCache(): void {
    this.cache.clear();
  }
  providerStatus(): {
    name: string;
    label: string;
    configured: boolean;
    note: string;
    health?: { ok: boolean; at: number; detail: string };
  }[] {
    return this.adapters.map((a) => {
      const h = this.health.get(a.name);
      return {
        name: a.name,
        label: a.label,
        configured: a.isConfigured(),
        note: a.capabilities.note,
        ...(h ? { health: h } : {}),
      };
    });
  }
}
