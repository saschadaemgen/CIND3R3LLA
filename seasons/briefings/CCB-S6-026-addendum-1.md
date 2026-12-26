# CCB-S6-026, Addendum 1 - She Asked, He Said Yes, And Then She Did Not Know The Coin

- **For:** Claude Code, working in the PRODUCT repository `saschadaemgen/CIND3R3LLA` (local: `C:\Projects\cinderella`)
- **Date:** 2026-12-26
- **What to do with this file:** copy it to `seasons/briefings/` and note it in the register row of CCB-S6-026.
- **Order:** after the run of `RUN-2026-12-26-bot.md`, or now if that run is not going. Before CCB-S6-029.
- **Deploy:** yes, after the checks pass.

## What happened

Demo group, 2026-12-26, 18:52 to 18:53 CET, the operator's own profile. Quoted exactly.

    Cinderella, what is the price of WEATHER?
    > 🪙 The only thing I find under WEATHER is a small token: Weather Finance on bnb. Is that the one you mean?

    yes
    > 🕯️ I asked the markets about WEATHER and none of them lists it. That is a coin I do not know, not a
    > provider that is down.

She named the coin, and one message later she does not know it. The question itself is right and is what
CCB-S6-026 asked for.

The same test with "Cinderella, what does an iPhone cost?" went as intended: she looked on the web, named her
sources and said the number came from a search preview.

## What is known, and what is not

1. **What works demonstrably.** The floor, and the question below it.
2. **Read in the code, not seen running.** `settleCoinQuestion` in `src/interaction/engine.ts` writes the pin
   first (`prices.pin(symbol, option, option.provider, 'member-choice')`) and then calls `answerPrice`. The reply
   that came is `priceNoMarket`. So the lookup found the token by its name, and the price call for the same token
   found nothing.
3. **Which state changed.** Most likely WEATHER is pinned again in production since 18:53, to a token no provider
   prices. If so, every later question about WEATHER gets that sentence, and no question any more.

Not known: whether the pin was written, and why the price call differs from the lookup.

## Phase 1: read only

- Is WEATHER pinned now? To what, by which origin, since when?
- What does each provider answer when asked for a price of exactly that token, and why did the lookup find it?
- Is it the same for the other words under the floor, EVERY for one?

## What must be true at the end

- **She asks only about a coin she can then give a price for.** If the only thing found under a word cannot be
  priced, there is no question. She says what is true, or looks on the web as for any other word.
- **A yes ends in a price.** If the price fails after a yes for a reason of the moment, she says a sentence that
  fits what she said before: it is the one, and no market gives her a price for it right now. A new line beside
  the others in `src/interaction/settings.ts`, in both languages, written the way the lines there are written.
  Never "a coin I do not know" about a coin she named herself.
- **A yes pins only when a price was obtained.** A yes that leads to no price writes nothing.
- **The pin of 18:53,** if it exists: say so in the report and remove it the way you removed the seven, unless the
  coin can be priced after your fix.

## Checks

With recorded provider answers, as in CCB-S6-026:

- found and priceable under the floor: question, yes, price, pin written;
- found and not priceable: no question, nothing written;
- yes, and the price fails at that moment: the fitting sentence, nothing written;
- no: unchanged.

Then read back live with production's own keys, writing nothing, and say which words you tried.

## Report

The cause in one sentence, the state of the pin table before and after, and what you built differently from this
text and why.
