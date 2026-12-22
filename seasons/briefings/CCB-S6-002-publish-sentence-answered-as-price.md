# CCB-S6-002 - "please publish my content" Was Answered As A Price Question

- **For:** Claude Code, working in the PRODUCT repository `saschadaemgen/CIND3R3LLA` (local: `C:\Projects\cinderella`)
- **Date:** 2026-12-22
- **What to do with this file:** copy it to `seasons/briefings/` and register it in `seasons/CCB-REGISTER.md`.
- **Deploy:** yes, after the checks pass. The operator allows it.

## What happened

Demo group "CIND3R3LLA AI DEMO" (archive group 10), 2026-12-22, 17:17 Europe/Berlin. The operator (member
"Sascha", admin) wrote:

    cinderella please publish my content

She replied, quoting his message:

    🌙 The markets are out of earshot just now. Try again in a moment.

That is the string `priceUnavailable` (`src/interaction/settings.ts`). So two things went wrong, and they are
separate defects:

1. **A consent sentence was routed to PRICE.** He asked to publish. Nothing in the sentence names a coin or a price.
2. **The price lookup itself failed.** Either the plugin is unconfigured, or the provider was unreachable.

**Known from the operator:** shortly before, in the same group, he asked for the price of WPLS and she named it
correctly. So the price lookup worked minutes earlier. That makes it likely that defect 2 is a consequence of
defect 1 (a lookup for a coin that does not exist, taken from his sentence) and not an outage. Prove or refute it.
If so, `priceUnavailable` was also the wrong reply for that case: "I do not know that coin" is not "the market is
unreachable".

## Follow the fault protocol first

1. What works, proven? Find it out, do not assume: does `/publish` work in that group right now? Does a plain price
   question ("Cinderella, what is the price of Bitcoin?") work right now?
2. What is the exact difference between the working and the failing case?
3. Which state changed? The operator had very likely asked price questions (WPLS) shortly before. That is a
   suspicion of the briefing's author, not a fact. `answerPrice` has a parameter `carried` for a question
   "inferred from the previous turn". Check whether this message was carried into PRICE from an earlier turn.

Read the production log for that minute before you change anything. Report what the router decided and why.

## What must be true afterwards

- A message that the router resolves to PUBLISH, UNPUBLISH or RESTORE is never answered by PRICE, and never
  carried into any other intent from a previous turn. `NEVER_OVERRIDDEN` in `src/interaction/engine.ts` states that
  intention already. Find out why it did not hold here.
- "Cinderella please publish my content", "Cinderella, publish my posts" and the German forms lead to the same
  confirmation question as `/publish`. If the lexicon does not know "my content", add it. A consent change still
  never happens on one message.
- A sentence with no coin, no amount and no price word never reaches `answerPrice`, carried or not.
- If the price lookup fails, the log says which case it was: plugin off, key missing, provider unreachable,
  throttled. Tell the operator which one it was at 17:17. Do not print a key.

## Checks

- A harness case for the exact sentence above, once directly and once right after a price question in the same
  follow-up window. Both must end in the publish confirmation.
- Remove your fix once and confirm the case turns red.
- The existing consent and price checks still pass. `verify:revocation` fails two cases on `main` already; that is a
  separate task and not yours here. Do not hide it.

## Not part of this task

- No change to the consent rules themselves.
- No change to the website repository. The website now says in public that she tells coin prices. If the price
  lookup does not work on production, say so clearly in your report, because that sentence is then false.

## Report

Cause of each of the two defects, what you changed, what you checked, and the answer to: do price questions work on
production right now, yes or no.
