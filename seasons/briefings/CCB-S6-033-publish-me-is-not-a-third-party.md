# CCB-S6-033: "publish me too" is a member speaking for themselves

Product repository, branch `main`. A fault seen live on 2026-12-26, 23:03, in the SimpleX group. **Do this first,
before CCB-S6-030:** it keeps a member from giving their own consent.

## What happened

A member (display name left out here) wrote: `cinderella please publish me too`

She answered: "That spell is not mine to cast. Only me can open that door, and only for themselves. Ask them to
tell me directly."

Two things are wrong. She refused a member who asked for themselves. And the sentence says "Only me can open that
door", so the word "me" was taken for somebody's name.

## What the code shows

`src/interaction/engine.ts`, cases `PUBLISH`, `UNPUBLISH` and `RESTORE`: whenever the resolver fills
`slots.targetName`, she answers `refuseThirdParty` with that value as `{name}`. Nothing checks whether the value is
the sender. Here the value was "me". Whether the rules or the model put it there this time is for you to find and
say.

## Phase 1: reproduce, change nothing

With the sentence above and with the list under Checks: which resolver fills `targetName`, with what, for each one.
Record it. Look in the production log for how often `refused a third-party consent request` was written in the
last 30 days, and for how many of those the member plainly meant themselves, as far as the log lets you tell
without reading more than it holds.

## Must be true afterwards

1. **A member who names themselves is not a third party.** That covers the words for oneself in both languages
   (me, myself, my posts, mine; mich, mir, meine Beiträge, ich selbst and the like) and the sender's own display
   name. Such a request takes the ordinary path of the sender's own consent, with the same handshake as any other
   request to publish. No shortcut: one message still never publishes anything by itself.
2. **Somebody else stays refused, exactly as today.** "publish Bob", "publish him too", "publish my friend",
   "unpublish her": refusal, no action, whoever asks. This order must not open that door by a hair. Where it is
   unclear whether the sender means themselves, she asks; she does not guess towards publishing.
3. It holds whichever resolver answered, the rules or the model. The last guard sits in the engine, so a resolver
   that fills the slot wrongly again cannot bring the fault back.
4. The refusal sentence can no longer be built with a word for oneself in the place of the name.
5. The same for `UNPUBLISH` and `RESTORE`.

## Checks

A harness with recorded answers, each sentence through both resolvers:

- Own: `cinderella please publish me too`, `publish me`, `publish my posts`, `please unpublish me`,
  `Cinderella, veröffentliche mich auch`, `veröffentliche meine Beiträge`, and one with the sender's own name.
- Other: `publish Bob too`, `publish him`, `veröffentliche Anna`, `unpublish her posts`.
- Unclear: one sentence of your choice that could be either, and what she asks.
- A counter-test: take the fix out and the own sentences are refused again.

Then say the first sentence to her in the test group and show her answer.

## Report

Which resolver was at fault and why, the Phase 1 numbers, what you changed, the recorded answers, what you did not
check. Decisions and security notes where they apply: this touches the consent rules. You may deploy by yourself
when the checks pass.
