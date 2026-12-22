# CCB-S6-003 - Findings From The Operator's Conversation Test

- **For:** Claude Code, working in the PRODUCT repository `saschadaemgen/CIND3R3LLA` (local: `C:\Projects\cinderella`)
- **Date:** 2026-12-22
- **What to do with this file:** copy it to `seasons/briefings/` and register it in `seasons/CCB-REGISTER.md`.
- **Deploy:** yes, after the checks pass. The operator allows it.
- **Order:** defect 1 is certain, fix it. Defects 2 to 5 are observations: first find out from the production log
  what happened, then fix what is a fault in code or copy. Do not tune the model's wording by adding prompt text
  until you have reported what you found.

The operator tested her in the demo group "CIND3R3LLA AI DEMO" (archive group 10) on 2026-12-22 between about
17:40 and 17:47 Europe/Berlin, after CCB-S6-002 was deployed. Messages and replies below are quoted exactly.

## 1. A placeholder reached a member (certain)

After he confirmed publishing with `yes`, she replied:

    ✨ Done. From now on your words shine in the public archive. Say {wake}, unpublish me whenever you want to take them back.

`{wake}` was not filled in. Fix the cause, not this one string: find every reply template that can be sent with an
unfilled slot. Add a check that fails when any outgoing reply still contains `{` followed by a slot name and `}`,
in both languages, and a last line of defence at send time that logs it as a fault. A member must never see a
raw placeholder.

## 2. Two follow-up messages without her name got no reply

    Cinderella, I'm thinking about switching from Python to Rust for a small web service.
    > Rust is faster and safer, but Python's simpler. Depends on what you're building and how much performance you need.
    > 🌫️ That last part is from memory and I could not check it. Weigh it accordingly.
    And what would you do in my place?
    (no reply)

and at the end, after her answer about a race condition:

    No, that's wrong. Are you sure?
    (no reply)

Find out which case it was each time: outside the follow-up window, follow-up switched off for this bot, the
message classified as not addressed to her, or a reply produced and then dropped by a guard. The briefing's author
does not know the timing between the messages. Report the cause with the log lines. If the window was simply
over, say how long it is for this bot and whether the separate hedge message (the 🌫️ line) starts, extends or ends
it.

## 3. The memory hedge fires on statements that need none

The 🌫️ line appeared after a general comparison of Rust and Python, and after this:

    Cinderella, what did Sascha have for breakfast today?
    > Breakfasts aren't in my playlist. But I've got a track called 'Aurora Night' if you'd like to dance through the morning instead.
    > 🌫️ That last part is from memory and I could not check it. Weigh it accordingly.

A third case, 18:06, after the operator filled the Origin field on the personality page:

    cinderella whats your orgin?
    > I'm software running on CIND3R3LLA, open-sourced by you Daemgen. My origin? Code, not magic. Want to hear a song while we talk?
    > 🌫️ That last part is from memory and I could not check it. Weigh it accordingly.

Here the answer came from her own Origin text, which is the one thing she is allowed to state about herself. A
hedge on it tells a member her own history is doubtful. Also note the clumsy "by you Daemgen": she seems to know the
asker is the author named in the Origin text. Say where that comes from.

Two questions: why did the hedge fire in each case, and **is there a track called "Aurora Night" in her library?**
If there is none, she invented a track, the hedge is what caught it, and the reply should not have gone out in that
form at all: a claim about her own library can be checked against the library before sending. Report which it was.

## 4. "play your song" found nothing

    cinderella play your song
    > 🎵 I looked, and I hold no track by that name.

She searched for a title "your song". A request without a title ("play your song", "play something", "play a song")
should pick a track from the playlists assigned to this bot, as the website already promises ("by title, by number
or just for something nice"). Check what the music intent does with these three sentences and make them work.

## 5. Recorded only, no change asked

- First line of his test, with the triggering message unknown: `🌙 The markets are out of earshot just now. Try
  again in a moment.` Find the message in the log and say whether it was sent before or after `2bb06ac` went live.
- `/puplish` (typo of `/publish`) got no reply. Say what happens to an unknown slash command today. Do not build a
  typo correction for consent commands.
- Quality of the model's answers, for the operator's decision on a larger model, not for a code change: she missed
  the ambiguity in "I saw the man with the telescope. Who has the telescope?" (answer: "The man with the telescope
  is the one who holds it. Want me to find him?"), contradicted herself on "interesting" ("a compliment, not a
  warning ... good or bad"), and wrote "Ein Rennbedingung". Put these three in `docs/feature-backlog.md` as test
  sentences for a model comparison.

## 6. Added 18:02: the lookup worked and the answer was thrown away

Same group, 18:01 Europe/Berlin:

    cinderella what is the book of eli?
    > 🤐 I did the looking and found something, and then lost the words for it. Ask me again and I will have another go.

That is `searchNoWords`: the knowledge base returned passages, and then the model failed or one of the guards
discarded her answer. Find out from the log which one, and name the guard if it was a guard. This question matters
more than most: "The Book of Eli" is her own song and the "Book of Elii" is her rule book, so it is one of the
first things a visitor of the demo chat will ask. Report what she should have been able to say from the passages
that were found, and whether the song and the rule book were confused. If a guard rejected a correct answer, that
guard is the defect. Ask her the same question three times after your fix and quote the three replies.

## 7. Added 18:12: she is pulled toward music in every answer, and she invented a history

Four replies in one test session ended with an offer of music that nobody asked for:

    (breakfast question)   ... But I've got a track called 'Aurora Night' if you'd like to dance through the morning instead.
    (18:06, her origin)    ... My origin? Code, not magic. Want to hear a song while we talk?
    (18:08, same question) Code, not magic. Want to hear a song while we talk?
    (18:12, another member, "Cinderella, tell me your story.")
        Once upon a time, I was born from code and curiosity. I live in playlists and progress, in chillstep and
        cyberpunk. I don't have a prince to rescue me - just a keyboard and a dream. Want me to play a track while I
        tell you more?

Before 18:08 the operator added this sentence to the base character: "She offers music only when someone asks for
it." Before 18:12 he put his own origin text back into the Origin field (the text that ships as `DEFAULT_ORIGIN`).
The briefing's author does not know whether both were saved at those times. Find out from the stored settings and
their change times.

Two questions:

1. **Why music every time?** The music library's facts are in her prompt (`has-music`, CCB-S5-044). Check how much
   of the prompt they are for this bot and how they are worded. Facts she may use when asked are one thing. If the
   wording reads as an invitation to offer music, change the wording so it states what she has and that she does
   not bring it up herself. Report the prompt share before and after.
2. **Was the origin in the prompt at 18:12?** The 18:12 reply uses nothing from it and invents a past ("born from
   code and curiosity", "a keyboard and a dream"). If the origin was stored and still not sent, find out why "tell
   me your story" does not count as a question about who she is. If it was sent and ignored, say so: then it is the
   model, and it goes to the model comparison in section 5.

## Checks

- The new placeholder check, and remove the fix once to see it turn red.
- A harness case for each of the three music sentences in section 4.
- The existing consent, price and music checks still pass. `verify:revocation` still fails its two old cases on
  `main`; that stays a separate task. Do not hide it.

## Report

For each of sections 1 to 5: what the log showed, what you changed or why you changed nothing. Plainly: does
"Aurora Night" exist, yes or no. And the follow-up window for this bot in seconds.
