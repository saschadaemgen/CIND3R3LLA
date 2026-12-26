# CCB-S6-026 - No Ordinary Word Becomes A Coin By Itself

- **For:** Claude Code, working in the PRODUCT repository `saschadaemgen/CIND3R3LLA` (local: `C:\Projects\cinderella`)
- **Date:** 2026-12-26
- **What to do with this file:** copy it to `seasons/briefings/` and register it in `seasons/CCB-REGISTER.md`.
- **Order:** after CCB-S6-025. Then CCB-S6-021. One task at a time.
- **Deploy:** yes, after the checks pass.

## What happened

Production held seven ordinary words as coins: WEATHER, EVERY, PUBLISH, IPHONE, SHOW, RTX, BTX. CCB-S6-024 stopped
such a pin from turning a sentence into a price question, and on 2026-12-26 the operator had the seven removed
(`1d48910`). Your report named what is left:

> The cause is unchanged: a price question that names an ordinary word with exactly one provider match is still
> pinned automatically, so a new pin of this kind can appear.

The operator, asked whether the cause should be fixed: "Yes, please do that."

## Why it matters beyond a tidy table

`resolve()` in `src/plugins/crypto-prices/service.ts` pins on two paths without asking anyone:

- exactly one candidate from a provider, whatever it is;
- several candidates, one of them `dominanceFactor` times heavier than the next.

There is a token for almost every word. So a member who asks what an iPhone costs, or an RTX card, gets the price
of some token nobody meant, stated as the answer, and the word is then a coin for everyone, forever. That is a
wrong answer in her own voice, and the pin makes it permanent.

## First, read only

1. The seven removed rows were saved at
   `<scratchpad>\removed-pins.jsonl`. That folder is
   temporary. If the file is still there, read it first and copy what matters into the report: for each of the
   seven the provider, the asset it pointed at, how the pin came about (written by a lookup, or picked by a member
   from a list), and whatever figure the provider gave for its size.
2. For the 24 pins that remain (23 locked seeds and WPLS): the same figures, as far as the providers give them.
3. `weightOf()` mixes four kinds of figure: market capitalisation, pool liquidity, 24 hour volume, and one divided
   by a rank. A floor in dollars means nothing for a rank. Say per kind what a real asset looks like and what the
   seven looked like.

## The rule to build

**A lookup may pin by itself only when the asset is plainly real. Otherwise she asks first, once, in plain
words, and pins only on a yes.**

- "Plainly real" is a floor on the provider's own figure, set from what step 1 to 3 show, so that none of the
  seven would have passed and no asset a member would expect to be known is stopped. It is a setting of the price
  plugin beside "dominance factor", with its field on the plugin's page in the Admin Panel, an honest hint under
  it, and a default that is the number you justify in the report. No field without the behaviour behind it.
- The floor applies to **both** automatic paths. One candidate alone is no evidence. Dominance among small tokens
  is no evidence either.
- **Below the floor she asks.** One question, answered in plain words (yes, no, "the coin", "the phone"):
  - English: `🪙 The only thing I find under {word} is a small token: {name} on {chain}. Is that the one you mean?`
  - German: `🪙 Unter {word} finde ich nur einen kleinen Token: {name} auf {chain}. Meinst du den?`
  - Where a provider gives no chain, leave that part out rather than printing an empty place.
- **Yes:** pin it the way a pick from the list is pinned today, and answer the price. Nobody is asked again.
- **No:** nothing is pinned. If web search is switched on for this bot she looks the price of the thing up there
  and says where it is from. If not, one line in the manner of the weather line from CCB-S6-024:
  - English: `🪙 Then I cannot give you a price: I only know coin prices, and web search is switched off for me.`
  - German: `🪙 Dann kann ich dir keinen Preis nennen: Ich kenne nur Coin-Preise, und die Websuche ist für mich
    ausgeschaltet.`
- **No answer** within the time an open question of hers lasts today: nothing is pinned, nothing more is said.
- **She does not ask when the member has already said it is a coin:** "the WEATHER token", "$WEATHER", "WEATHER
  coin", a contract address. Then the member has answered the question before it was put. It is pinned as a
  member's choice.
- Several small candidates and none above the floor: the list she shows today, as today. A pick from it pins.
- Locked pins, seeds and pins the operator set by hand are untouched. "Pinned forever" stays the rule for every
  pin that exists: the same question must not start to mean a different token because a ranking moved.

Her questions are conversation, not commands. No slash form is needed and none is to be named.

## The page that lists pins

On the price plugin's page, "Pinned assets": say what a row shows today. Each row must let the operator see how
the pin came about (seed, set by you, chosen by a member, written by a lookup) and when it was last used, so a
wrong one can be spotted and removed there. If that is already so, say so and change nothing.

## Checks

- A harness that drives the seven cases through the real resolver with recorded provider answers: none is pinned
  by itself; each leads to the question; yes pins, no does not, silence does not.
- "What does an iPhone cost?" with web search on leads, after a no, to a looked up price with its source. With web
  search off, to the one line.
- A real asset above the floor that is not a seed is still pinned without a question.
- "$WEATHER" and "the WEATHER token" pin without a question.
- A locked pin is never asked about and never changed.
- Each fix removed once at its source turns its case red.
- English and German, both texts as written above.
- `verify:revocation` still fails its two old cases and `verify:retention` failed one timer case once under load.
  Both stay separate tasks. Do not hide them.

## Report

The figures from the three read only steps, the floor you chose and what it does to each of the seven and to
each of the 24 that remain, what a row on the page shows, and anything you built differently from this text and
why.
