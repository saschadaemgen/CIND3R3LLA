/**
 * What an emoji means, in words (CCB-S6-052, D-330).
 *
 * THE FINDING. To a message that was one emoji she wrote about the emoji, or sent it back: right in
 * one of eighteen. A model knows that a face with a thermometer is ill when it is told so in words.
 *
 * Only for a message that is nothing else. PURE.
 */

const MEANS: readonly (readonly [string, string])[] = [
  ['😘😗😙😚💋', 'a kiss: affection, meant playfully'],
  ['🥰😍💕💞💓💗💖💘💝', 'being fond of you'],
  ['❤️🧡💛💚💙💜🖤🤍🤎♥️', 'love, or a warm thank you'],
  ['🤗🫂', 'a hug'],
  ['🤒🤧😷🤕', 'being ill: a cold, a fever or a headache'],
  ['🤢🤮', 'feeling sick, or finding something disgusting'],
  ['🥵', 'being far too hot'], ['🥶', 'freezing'],
  ['😎🕶️', 'feeling cool and pleased with oneself'],
  ['🥱😴😪💤', 'being tired, or bored'],
  ['🙄😒', 'being annoyed: oh please, not that again'],
  ['😂🤣😆😹', 'laughing hard about what you said'],
  ['😀😃😄😁🙂😊☺️', 'a friendly smile'],
  ['😉😜😝😛🤪😏', 'teasing you, with a wink'],
  ['🤔🧐', 'doubting it, or thinking it over'], ['🤨', 'not believing you'],
  ['😢😭😿💔', 'being sad'], ['😔😞🙁☹️😟', 'being down'],
  ['😡😠🤬', 'being angry'], ['😤', 'being fed up'],
  ['😱😨😰', 'being shocked or scared'], ['😳', 'being embarrassed'],
  ['🤯', 'being amazed: too much for one head'], ['😮😲😯', 'being surprised'],
  ['😅', 'relief, a bit embarrassed'], ['🥳🎉🎊🍾', 'celebrating'],
  ['🤷🤷‍♂️🤷‍♀️', 'no idea, and not minding'], ['🤦🤦‍♂️🤦‍♀️', 'not believing how silly that is'],
  ['👍👌🆗✅', 'agreeing: all good'], ['👎', 'not liking it'],
  ['👏🙌', 'applause for you'], ['🙏', 'thank you, or please'], ['💪', 'strength, or you can do it'],
  ['👋', 'waving: hello or goodbye'], ['🤝', 'a deal'], ['✌️', 'peace'], ['🤞', 'hoping for luck'],
  ['🖕', 'an insult, half meant'], ['🤡', 'calling somebody a clown'], ['💩', 'calling something rubbish'],
  ['🔥', 'that was excellent'], ['💯', 'complete agreement'], ['⭐🌟✨', 'that was lovely'],
  ['💀☠️', 'dying of laughter'], ['👀', 'watching with curiosity'], ['🤫', 'keep it quiet'], ['😇', 'claiming to be innocent'], ['😈👿', 'being up to no good'],
  ['🍕🍔🍟🌭🥪🌮🌯🍝🍜🍣🥗🍳🥘', 'being hungry, or offering something to eat'], ['🍰🎂🧁🍪🍩🍫🍦🍨', 'something sweet: a treat'],
  ['☕🍵', 'a coffee or a tea, or needing one'], ['🍺🍻🥂🍷🍸🍹🥃', 'having a drink with you'],
  ['🌧️☔⛈️🌩️', 'rain and gloomy weather'], ['☀️🌞', 'sunshine and good mood'], ['❄️⛄☃️', 'snow and cold'],
  ['🌙🌛🌜', 'good night'], ['🌹💐🌷🌸🌺🌻', 'flowers for you'], ['🎁', 'a present'], ['🎂', 'a birthday'],
  ['🚀', 'here we go, up and away'], ['🐌', 'that is slow'], ['⏰⏳⌛', 'time is running, or waiting'],
];
const TABLE = new Map<string, string>();
const plain = (e: string): string => e.replace(/[\u{1F3FB}-\u{1F3FF}]|\uFE0F/gu, '');
const parts = (s: string): string[] => [...new Intl.Segmenter('en', { granularity: 'grapheme' }).segment(s)].map((g) => g.segment);
for (const [list, means] of MEANS) for (const e of parts(list)) if (!TABLE.has(plain(e))) TABLE.set(plain(e), means);

/** What a message says that is nothing but emojis, or null for every other one. '' when it is not known. */
export function meaningOfEmoji(text: string): string | null {
  const t = text.replace(/\s+/g, '');
  if (t === '' || !/\p{Extended_Pictographic}/u.test(t) || /[\p{L}\p{N}?]/u.test(t.replace(/\u20E3|[#*]/g, ''))) return null;
  const all = parts(t).filter((g) => /\p{Extended_Pictographic}/u.test(g));
  if (all.length === 0 || all.length > 8) return null;
  return [...new Set(all.map((e) => TABLE.get(plain(e)) ?? '').filter((m) => m !== ''))].slice(0, 3).join(', and ');
}
