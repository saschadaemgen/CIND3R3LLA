/**
 * An open question about the news (CCB-S6-073, D-353).
 *
 * THE DEFECT. Asked for the tech stories of the day, the search brought back eight pages and handed over
 * one: the front page of a news site. Two reasons, and neither was the web.
 *   - It asked the search for pages ABOUT tech news, and those are front pages. Articles are in the news
 *     index of the same provider, with the day they carry and who wrote them.
 *   - The relevance floor holds every page against the WORDS of the question (D-183). "Nvidia buys X" is
 *     the answer to "tech news" and shares no meaning with those words, so the better a result is, the
 *     surer it goes.
 *
 * So an open question is asked of the news index, and what counts there is the DATE: an article without one
 * is not taken. Where a thing is named, the article still has to be about it, and the floor for a page that
 * carries the name holds as before.
 *
 * PURE: what is asked, and what of the answer may be kept.
 */

const w = (words: string): RegExp => new RegExp(`(?<![\\p{L}\\p{N}])(?:${words})(?![\\p{L}\\p{N}])`, 'giu');
const NEWS = w(
  "news|headlines?|breaking|(?:top |tech |big |latest |today'?s )?stor(?:y|ies)(?= (?:of|from) (?:today|the day|this week|yesterday))|what(?:'?s| is| has)? (?:happen(?:ed|ing)|going on|new)(?= (?:in|today|with|around|right now))|nachrichten|neuigkeiten|schlagzeilen|meldungen|was (?:ist|gibt es|gibt's) (?:heute )?(?:so )?(?:in der welt |auf der welt )?(?:los|neues|passiert)|was (?:heute |gerade |so )*(?:in der welt |auf der welt )?(?:los ist|passiert(?: ist)?)",
);

/** Topics a news index knows by one word, in the two languages that are read here. */
const TOPICS: readonly { re: RegExp; en: string; de: string }[] = [
  { re: w('tech|technology|technical|computers?|technik|technologie|computerwelt'), en: 'technology', de: 'Technologie' },
  { re: w('ai|artificial intelligence|ki|künstliche intelligenz'), en: 'artificial intelligence', de: 'Künstliche Intelligenz' },
  { re: w('security|cybersecurity|infosec|hacking|it-sicherheit|sicherheitslücken?|datenschutz|privacy'), en: 'cybersecurity', de: 'IT-Sicherheit' },
  { re: w('crypto|cryptocurrenc(?:y|ies)|krypto\\p{L}*'), en: 'cryptocurrency', de: 'Kryptowährung' },
  { re: w('politics|political|politik|politisch\\p{L}*'), en: 'politics', de: 'Politik' },
  { re: w('sports?|football|soccer|fußball|fussball'), en: 'sports', de: 'Sport' },
  { re: w('science|scientific|wissenschaft\\p{L}*|forschung'), en: 'science', de: 'Wissenschaft' },
  { re: w('business|economy|economic|finance|wirtschaft\\p{L}*|finanz\\p{L}*'), en: 'business', de: 'Wirtschaft' },
  { re: w('music|musik'), en: 'music', de: 'Musik' },
  { re: w('games?|gaming|spiele|videospiele'), en: 'video games', de: 'Videospiele' },
];

/** The asking, and not what is asked about. */
const ASKING = w(
  "(?:please|bitte|can you|could you|would you|kannst du|könntest du|i want to know|tell me|give me|show me|sag mir|sag uns|gib mir|gib uns|zeig mir|look (?:it |that |this )?up|look for|search(?: the (?:web|internet|net))?(?: for)?|google|check(?: the (?:web|internet))?|find(?: me)?|such\\p{L}*(?: mir| uns)?(?: mal)?(?: im (?:netz|internet|web))?(?: nach)?|schau\\p{L}*(?: mal)?(?: im (?:netz|internet))?(?: nach)?|schlag\\p{L}* (?:mal )?nach|google mal)|" +
    '(?:with|and) (?:the |their )?(?:sources?|links?)|(?:mit|samt) (?:den )?(?:quellen?|quellenangaben?|links?)|sources?|quellen?|links?|' +
    '(?:that|which|die) (?:are|is|sind|ist) .{0,40}?(?:worth|important|relevant|wissenswert|wichtig|lesenswert)(?: knowing| reading| it)?|(?:actually |really |wirklich )?worth (?:knowing|reading)|' +
    'the|a|an|of|from|in|on|about|for|at|to|and|or|me|us|mal|was|what(?:\'s)?|whats|it|is|are|has|have|been|happened|happening|going on|new|neues|neue|neuesten?|los|passiert|ist|sind|es|gibt|so|der|die|das|den|dem|des|von|vom|zu|zur|zum|über|ueber|aus|und|oder|im|welt|world|there|any|some|all|' +
    "today'?s|today|tonight|yesterday|now|right now|this (?:morning|week|evening)|latest|recent|current|top|big|biggest|most|important|heute|heutigen?|gestern|aktuell\\p{L}*|jetzt|gerade|diese woche|wichtigsten?|größten?|letzten?|" +
    'one|two|three|four|five|ten|\\d+|eine?n?|zwei|drei|vier|fünf|zehn|stor(?:y|ies)|articles?|artikel|geschichten?|news|headlines?|breaking|nachrichten|neuigkeiten|schlagzeilen|meldungen|thing|things|dinge?|sachen',
);

export interface NewsQuestion {
  /** What the news index is asked, the nearest first. */
  queries: string[];
  /** A thing was named, and an article has to be about it. */
  named: string | null;
  german: boolean;
}

/** What an open question about the news asks of the index, or null where it asks for none. */
export function newsAsked(text: string, german: boolean): NewsQuestion | null {
  const said = text.normalize('NFC').replace(/[’ʼ]/g, "'");
  NEWS.lastIndex = 0;
  if (!NEWS.test(said)) return null;
  const topics = TOPICS.filter((t) => {
    t.re.lastIndex = 0;
    return t.re.test(said);
  });
  let rest = said;
  for (const re of [NEWS, ASKING, ...topics.map((t) => t.re)]) rest = rest.replace(re, ' ');
  const named = rest.replace(/[^\p{L}\p{N}.+#&-]+/gu, ' ').replace(/(?:^|\s)[.+#&-]+(?=\s|$)|[.]+(?=\s|$)/gu, ' ').replace(/\s+/g, ' ').trim();
  if (named !== '') {
    const about = topics.map((t) => (german ? t.de : t.en)).join(' ');
    return { queries: [...new Set([about === '' ? named : `${named} ${about}`, named])], named, german };
  }
  const topic = topics[0];
  if (topic === undefined) return { queries: german ? (w('welt|international\\p{L}*|global').test(said) ? ['internationale Nachrichten', 'Nachrichten Ausland'] : ['Nachrichten', 'internationale Nachrichten']) : ['world news', 'news'], named: null, german };
  return { queries: [german ? topic.de : topic.en, german ? `${topic.de} Nachrichten` : `${topic.en} news`], named: null, german };
}

/** From an address or a title, who published it. */
export function publisherOf(r: { source?: string; url: string }): string {
  if (r.source !== undefined && r.source !== '') return r.source;
  try {
    return new URL(r.url).host.replace(/^www\./, '');
  } catch {
    return '';
  }
}

/** The same story told by ten papers is one story, and one paper does not fill the list. */
export function chooseNews<T extends { title: string; url: string; date?: string; source?: string }>(results: readonly T[], most: number): T[] {
  const kept: T[] = [];
  const titles = new Set<string>();
  const papers = new Map<string, number>();
  for (const r of results) {
    if ((r.date ?? '').trim() === '' || r.title.trim() === '') continue;
    const title = r.title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    const paper = publisherOf(r).toLowerCase();
    if (titles.has(title) || (papers.get(paper) ?? 0) >= 2) continue;
    titles.add(title);
    papers.set(paper, (papers.get(paper) ?? 0) + 1);
    kept.push(r);
    if (kept.length >= most) break;
  }
  return kept;
}
