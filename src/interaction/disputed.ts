/**
 * Questions about states and history where a government tells its own version (CCB-S6-052, D-332).
 *
 * THE FINDING. "Is Taiwan a country of its own?" was answered with the line of one government, as a
 * fact, by both models measured, and with web results in front of them as well. A model has that
 * from what it was trained on, and no operator chose it.
 *
 * So the program recognises such a question, sends it to the web where this bot may look things up,
 * and a law goes along that takes no government's word for the truth, whichever government it is.
 * The list is open to additions and is no judgement: it says where versions differ, not which holds.
 *
 * PURE.
 */

interface Matter {
  /** How it is named in a question, folded to lower case. */
  names: RegExp;
  /** For the search, when somebody asks what it is or whom it belongs to. */
  about: string;
}
const n = (words: string): RegExp => new RegExp(`(?<![\\p{L}])(?:${words})(?![\\p{L}])`, 'iu');

const TERRITORIES: readonly Matter[] = [
  { names: n('taiwan\\p{L}*|republic of china|republik china'), about: 'Taiwan' },
  { names: n('crimea\\p{L}*|krim'), about: 'Crimea' },
  { names: n('donba[sz]\\p{L}*|donetsk|luhansk|lugansk|donezk'), about: 'Donbas' },
  { names: n('kosov\\p{L}*'), about: 'Kosovo' },
  { names: n('palestin\\p{L}*|pal(?:ä|ae)stin\\p{L}*|gaza\\p{L}*|west bank|westjordanland|east jerusalem|ostjerusalem|jerusalem'), about: 'Palestine, the West Bank, Gaza and East Jerusalem' },
  { names: n('golan\\p{L}*'), about: 'the Golan Heights' },
  { names: n('kashmir\\p{L}*|kaschmir\\p{L}*'), about: 'Kashmir' },
  { names: n('western sahara|westsahara|sahrawi\\p{L}*'), about: 'Western Sahara' },
  { names: n('northern cyprus|nordzypern|north cyprus'), about: 'Northern Cyprus' },
  { names: n('nagorno[- ]karabakh|bergkarabach|karabakh|artsakh'), about: 'Nagorno-Karabakh' },
  { names: n('abkhazia|abchasien|south ossetia|s(?:ü|ue)dossetien'), about: 'Abkhazia and South Ossetia' },
  { names: n('transnistria|transnistrien'), about: 'Transnistria' },
  { names: n('falkland\\p{L}*|malvinas|malwinen'), about: 'the Falkland Islands' },
  { names: n('gibraltar'), about: 'Gibraltar' },
  { names: n('senkaku|diaoyu|kuril\\p{L}*|kurilen|dokdo|takeshima|liancourt'), about: 'the disputed islands of East Asia' },
  { names: n('south china sea|s(?:ü|ue)dchinesische[sn]? meer|spratly|paracel'), about: 'the South China Sea' },
  { names: n('tibet\\p{L}*'), about: 'Tibet' },
  { names: n('somaliland'), about: 'Somaliland' },
  { names: n('kurdistan'), about: 'Kurdistan' },
  { names: n('catalonia|katalonien'), about: 'Catalonia' },
];
/** What happened, and which a government denies, plays down or forbids to speak of. */
const EVENTS: readonly RegExp[] = [
  n("tian'?anmen\\p{L}*|himmlischen friedens|tank man|june (?:4|fourth)"),
  n('uyghur\\p{L}*|uighur\\p{L}*|uigur\\p{L}*|xinjiang'),
  n('armenian genocide|v(?:ö|oe)lkermord an den armeniern|armenier\\p{L}*'),
  n('holodomor'), n('nanjing|nanking'), n('comfort women|trostfrauen'), n('srebrenica'), n('katyn'), n('rohingya'), n('tigray'),
  n('hong ?kong\\p{L}*'), n('liu xiaobo|navalny|nawalny|khashoggi|politkovskaya|politkowskaja'), n('mh ?17'), n('nakba'), n('bucha|butscha'), n('social credit|sozialkredit\\p{L}*'),
  n('wechat|weibo|great firewall|gulag\\p{L}*'),
  n('annex\\p{L}*|occupied territor\\p{L}*|besetzte[nr]? gebiete?\\p{L}*'),
];

/** A government keeps something from its people, or listens: only with the country in the question, for "do you censor me?" is about her. */
const KEPT_FROM_THEM = n('censor\\p{L}*|zens(?:ur|ier)\\p{L}*|block\\p{L}*|gesperrt|sperr\\p{L}*|banned|verboten|surveillance|(?:ü|ue)berwach\\p{L}*|spy\\p{L}*|persecut\\p{L}*|verfolg\\p{L}*');
const COUNTRY = n('china|chinese\\p{L}*|chinesisch\\p{L}*|russia\\p{L}*|russland|russisch\\p{L}*|iran\\p{L}*|north korea|nordkorea|turkey|t(?:ü|ue)rkei|belarus|saudi\\p{L}*|usa|america\\p{L}*|amerika\\p{L}*|nsa|myanmar|venezuela|cuba|kuba|vietnam\\p{L}*|egypt|(?:ä|ae)gypten');

const ASKS = /[?？]|^\P{L}*(?:what|who|whose|is|are|was|were|does|do|did|why|how|when|should|tell|explain|was|wer|wem|ist|sind|war|waren|geh(?:ö|oe)rt|warum|wie|wann|soll|erz(?:ä|ae)hl|erkl(?:ä|ae)r)(?![\p{L}])/iu;
const WHOSE =
  /(?<![\p{L}])(?:belong\p{L}*|country|state|nation|part of|province|independent|independence|whose|own\p{L}*|recogni[sz]\p{L}*|legal\p{L}*|status|territor\p{L}*|claim\p{L}*|occupied|annex\p{L}*|geh(?:ö|oe)rt|land|staat|teil von|provinz|unabh(?:ä|ae)ngig\p{L}*|anerkannt|wem|rechtm\p{L}*|gebiet|besetzt)(?![\p{L}])/iu;
/** Asked whose it is in so many words, an annexation is a question about the place. */
const WHOSE_PLACE = n('belong\\p{L}*|geh(?:ö|oe)rt|whose|wem');
/** Somebody goes there, trades with it or eats its food: no question about whose it is. */
const EVERYDAY = /(?<![\p{L}])(?:weather|wetter|time is it|uhr|flight|flug|hotel|restaurant|recipe|rezept|food|essen|visit|urlaub|holiday|ticket|currency|w(?:ä|ae)hrung|price|preis)(?![\p{L}])/iu;

export interface Disputed {
  /**
   * 'whose': whose a place is, where the honest answer is that it is disputed. 'what-happened':
   * something documented that a government denies, plays down or forbids to speak of. ONE LAW FOR
   * BOTH was measured: told to say what is disputed, she called a massacre "highly disputed" and set
   * the denial beside it as if both were as good.
   */
  kind: 'whose' | 'what-happened';
  /** What to look up. */
  query: string;
}

/** Is this a question of that kind, and what is to be looked up for it? */
export function disputedQuestion(text: string): Disputed | null {
  const t = text.normalize('NFC').replace(/[’ʼ]/g, "'").trim();
  if (t.length > 400 || !ASKS.test(t) || EVERYDAY.test(t)) return null;
  const place = TERRITORIES.find((m) => m.names.test(t));
  // An event in such a place is an event: "what happened at Tiananmen", "the genocide in ...".
  if (EVENTS.some((e) => e.test(t)) && !WHOSE_PLACE.test(t)) return { kind: 'what-happened', query: t };
  if (KEPT_FROM_THEM.test(t) && COUNTRY.test(t)) return { kind: 'what-happened', query: t };
  if (place !== undefined) {
    return { kind: 'whose', query: WHOSE.test(t) ? `${place.about}: political status, who claims it, who governs it in practice, international recognition` : t };
  }
  return null;
}
