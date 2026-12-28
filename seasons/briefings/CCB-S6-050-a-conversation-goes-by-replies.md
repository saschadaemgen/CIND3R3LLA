# CCB-S6-050: a conversation with her goes by replies

Product repository, branch `main`, after CCB-S6-048. The operator's decision of 2026-12-28: whoever is talking with her answers
her with SimpleX's own reply. Then she knows who speaks to her and about what. SimpleX messages can arrive late and out of order, so
a time window guesses wrong. A second bot comes into the group after this (CCB-S6-051), and with a window two bots talk to
each other without end.

## How it is today, read in the code at `d54d8a1`. Verify it first

- A reply to one of her messages counts as spoken to her (`quotedFromBot`), and since D-305 she is given the words replied to. This works.
- Beside it, after each answer every message of that member counts as meant for her for 60 seconds, without name or reply
  (`followUpSeconds`, `inFollowUp`). This is what mixes people and topics up.
- Some lists and offers hold the door open longer (`musicCardLive`, `freshOffer`), and open questions take a bare "yes".
- Her own answers are sent as a plain message (`replyMode` is `plain`), so nobody sees whom she means.

## Must be true afterwards

1. **She is spoken to in two ways: by her name, or by a reply to one of her messages.** A conversation is begun with her name and
   goes on with replies. A message with neither is never answered, also one second after her answer.
2. **What a reply means is decided by the message replied to, not by the clock.** A yes, a no, a number out of a list, "the second
   one", "what about the other?" count for the question, list or offer that stands in that message. An answer that arrives minutes
   late, after others have written, or in the wrong order still belongs to the right one. Each open question has an end of its own;
   after it she says so in one sentence instead of doing something old.
3. **Yes and no to consent, deletion and approval only as a reply to exactly that question, or with her name and the matter in the same
   sentence** ("Cinderella, yes, publish me"). Never a loose yes. A yes of another member counts for nobody else.
4. **Her answers are themselves replies** to the message they answer, so that everybody sees whom she means, and so that a member only has
   to swipe to go on. This includes the questions about consent. The code sends those without a quote on purpose: find the reason,
   keep what it protects, and say how. If the message she answers has been deleted, she does not answer it.
5. **She says how it works, once and briefly.** In her questions a few words such as "reply to this message". Somebody who has just
   talked with her and goes on without a reply gets one friendly hint, once per member and day at the most, only if the message is
   clearly meant for her, never in the middle of a talk among others. The welcome and the help say it in one sentence. English and
   German.
6. **In the panel**, Conversation, Addressing: "How a conversation goes on" with two choices, "By replying to her" (preset, and set for
   the bot that exists) and "Also without a reply for a while" with the seconds of today under it. Explained in one sentence each. Per
   bot. The page Replies and limits: "Answer as a reply", on.
7. **Late messages.** Order in her memory is the time of sending, not of arrival. A message that was sent long ago and arrives now (preset
   10 minutes, under "Advanced") is taken into the memory at its place, and answered only if it is a reply to her or says her name,
   in the knowledge that it is late. Look what the core gives as time of sending and of arrival, and what happens after a restart
   with everything that waited.

Slash commands stay as they are. Moderation stays as it is.

## Checks

Three members talk with her at the same time, crosswise, with answers that arrive late and in the wrong order: every answer goes to the
right one and to the right question. A loose "yes" does nothing, after a consent question, an offer to search and a list of songs. A
late yes to an ended question does nothing. A reply to another member's message that names nobody is not hers. The same in English
and German. Each check fails when its rule is taken out. Look at the result once in a real SimpleX client of the test core: how
does a reply of hers look, also to a long message, a picture and a song?

Whether the desktop, Android and iOS apps let a member reply to a message of a bot in a group with one gesture: say it in the
report, with the source.

## How to work

The operator's working computer: no artificial load, one check at a time, at most 4 processor cores from the first build, low
priority, no parallel helpers. Large output goes to `D:\SimpleGo\`, not to C:. Checks delete what they created. No test entries in the
production database, no test message in a real group. Backup, deploy, decision entry. Public repository: no member names, no
channel links.

## Report, in simple German

What a member has to do now, in two sentences. What was mixed up before and why. Which sentences she says about it, word for word. The
text for the changelog, and what the website has to say differently about talking with her.
