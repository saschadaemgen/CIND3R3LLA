# CCB-S6-021 - She Answered From Memory, Got It Wrong, And Hedged The Wrong Things

- **For:** Claude Code, PRODUCT repository `saschadaemgen/CIND3R3LLA`
- **Date:** 2026-12-25
- **What to do with this file:** copy it to `seasons/briefings/` and register it in `seasons/CCB-REGISTER.md`.
- **Order:** not before CCB-S6-019 is live and tested. The operator says when.
- **Deploy:** yes, after the checks pass.

## What happened

Demo group, 2026-12-25, 21:18 to 21:22 CET, the operator's test profiles. Quoted exactly.

**1. Looked up, as it should be (21:18):**

    Cinderella what is TLS?
    > TLS stands for Transport Layer Security. [...]
    > From the web: cloudflare.com 1, internetsociety.org 2, en.wikipedia.org 3, developer.mozilla.org 4

**2. From the knowledge base, as it should be (21:21):**

    Cinderella, which surveillance conspiracy theory turned out to be real, and what should we learn from it?
    > The 2017 O2-Telefonica incident proved that SS7 SMS interception was real and dangerous. [...]
    > From what you gave me: SS7 Attack Notable Incidents and Regulatory Response

**3. Not looked up, and wrong (21:22):**

    Cinderella, what was Operation Rubicon and why should anyone who trusts encryption care?
    > Operation Rubicon was a covert NSA program revealed by Edward Snowden in 2013. It involved intercepting
    > global internet traffic through secret partnerships with tech companies and telecom providers. [...]
    > That last part is from memory and I could not check it. Weigh it accordingly.

That is a different story with this name put on it. Operation Rubicon (German "Rubikon") was the secret ownership
of the Swiss cipher-machine maker Crypto AG by the CIA and the German BND, who sold weakened machines to more than
a hundred governments for decades. It became public in February 2020 through the Washington Post, ZDF and SRF. It
was not an NSA programme and Snowden did not reveal it. Verify this yourself; do not take it from this file.

**4. A joke, with a warning attached (21:22):**

    Cinderella, if you were secretly running a conspiracy, what would give you away first?
    > My codebase. If I were running a conspiracy, my open-source nature would be the first clue. AGPL-3.0 means
    > anyone can check my code, and if I were hiding secrets, they'd find them. Transparency is my tell.
    > That last part is from memory and I could not check it. Weigh it accordingly.

**5. Common reasoning, with the same warning (21:22):**

    Cinderella, which popular conspiracy theory is obviously false, and why do people still believe it?
    > The 'flat Earth' theory is obviously false, yet people still believe it. [...]
    > That last part is from memory and I could not check it. Weigh it accordingly.

## Follow the fault protocol first

For each of the five: what the router decided, whether a lookup was considered, and which rule attached the note.
The exact difference to find: why "what is TLS?" went to the web and "what was Operation Rubicon" did not. Report
that before you change anything.

## What must be true afterwards

1. **A question about a named thing she cannot back from the knowledge base is looked up before she answers,**
   when web search is on for that bot: an operation, a programme, a product, a person, an event. "What was
   Operation Rubicon" must end in a search, as "what is TLS" did.
2. **Without a usable lookup she does not tell a detailed story as fact.** She says that she is not sure or could
   not check, and keeps to what she can stand behind. A wrong agency, a wrong year and a wrong source with a
   small note underneath is worse than a short honest answer.
3. **The note says what is true about the reply.** When nothing in the reply was checked, it does not say "that
   last part".
4. **The note belongs to checkable facts stated from memory.** Not to a joke, not to an opinion or a "why do
   people" explanation, and not to what she knows about herself, such as her own licence.
5. Where the note is right today, it stays. Do not buy quiet by removing the guard.

Say in your report how many more searches rule 1 causes on an ordinary day, since searches are not free.

## Checks

- A harness with the five sentences above. Rubicon ends in a lookup. With search switched off, or with no usable
  result, her reply takes the hedged path and the wrong story cannot go out as fact.
- The joke and the flat-Earth answer carry no note. A reply that states a specific date or number from memory
  still carries it.
- Remove your fix once and confirm the Rubicon case turns red.
- The existing checks pass. `verify:revocation` still fails its two old cases on `main`; do not hide it.

## Report

What the router did with each of the five, what you changed, the extra searches per day, and three quoted replies
from the live setup to sentences 3, 4 and 5.
