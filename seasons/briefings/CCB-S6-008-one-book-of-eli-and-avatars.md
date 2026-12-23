# CCB-S6-008 - One Book Of Eli, Her Title Song, And Faces In The Stream

- **For:** Claude Code, working in the PRODUCT repository `saschadaemgen/CIND3R3LLA` (local: `C:\Projects\cinderella`)
- **Date:** 2026-12-23
- **What to do with this file:** copy it to `seasons/briefings/` and register it in `seasons/CCB-REGISTER.md`.
- **Deploy:** yes, after the checks pass. The operator allows it.
- **Order:** after CCB-S6-006 is finished (the typefaces), BEFORE CCB-S6-007. Part 1 and 2 correct a wrong statement
  she makes in public right now.

## A correction first

CCB-S6-003 and CCB-S6-006 told you that "The Book of Eli" with one "i" is a song and "Book of Elii" with two is her
rule book. **That was wrong, and it was the briefing author's invention, not the operator's.** The operator, on
2026-12-23: "Of course with one i. And the song is about her. It is her song, her title song. There are three
remixes of it. She should slowly understand that too."

So today she says in the demo group, to anyone who asks:

    🎵 The Book of Eli is my song by cannatoshi. With two i, the Book of Elii is my rule book, where my laws are written.

The second sentence is false and has to go.

## Part 1 - The spelling: "Book of Eli", one "i", everywhere

The product spells her rule book "Book of Elii" in about 54 places in 16 files under `src`, `docs` and `locales`,
among them the console's menu entry, the page of the laws, replies and the prompt. The name is **"The Book of Eli"**.

- Correct every place a person can read: console menu and pages, replies in both languages, the stream, the
  documentation, the prompt text she is given.
- A member who types "Elii", "Elli" or "Ely" is still understood. That is a tolerance of the input, never a
  spelling she uses herself.
- Identifiers in code, route paths and database values: rename them where it is safe and cheap. Where a route is
  public or stored data would have to migrate, keep the old one working and say which ones you left and why.
- Add a check that fails when "Elii" appears in any reply, console string or prompt text again.

## Part 2 - What the Book of Eli is, in her words

These are the facts, from the operator. She may say all of them:

- **The Book of Eli is her rule book.** It holds the laws she runs under. The counts are the ones you reported:
  124 laws, 66 of which she may read out.
- **"The Book of Eli" is also her title song.** It is a song about her, by cannatoshi. There are three remixes of
  it. Take their exact titles from the music library, do not assume them. The briefing's author has seen these
  names on the covers and in the stream: an "Awake Before Midnight" remix, "Cyberpunk Shout It Out" remix (in the
  stream as "CIND3R3LLA - THE BOOK OF ELI (Cyberpunk RmX) by cannatoshi") and a "Frankenstein No Love" remix.

What follows from that:

1. "What is the Book of Eli?" gets one short answer that names both: her rule book, and her title song about her,
   which exists in three remixes, with an offer to play one. No sentence about spelling.
2. "Show me the Book of Eli" keeps the opening you built in CCB-S6-006, with the corrected name.
3. "Play your song", "play your title song", "play the Book of Eli": she plays one of the three remixes. Say in
   the report how she chooses, and that a member can ask for a specific remix by its name.
4. The three tracks are her own. When she is asked who the song is about, she says it is about her.
5. Make sure the library, the playlists and the stream's song cards use the same spelling and the same artist.

Ask her each of these three times after the fix and quote the replies: "what is the book of eli?", "play your
title song", "who is your song about?".

## Part 3 - Faces in the stream

The operator: "In the activity stream no avatars are shown." Seen by the briefing's author on the live site on
2026-12-23: her own portrait shows next to her posts. A member has a grey disc with the first letter of the name.

**First report** why members have no picture today: was it never built, or was it left out on purpose for privacy?
Quote the place in the code or in the decisions.

**Then build it, inside the consent rules, not around them:**

- A member's profile picture is personal data. The consent a member gave so far was for their words. The reply to
  `/publish` says so ("your words shine in the public archive"). So a picture may only appear for a member whose
  consent names it.
- Change the publish confirmation so it says plainly, before the member says yes, that their name and their
  profile picture appear next to their posts. Both languages.
- Members who published before this change keep the letter disc until they confirm once more. Do not show their
  picture on the strength of the old consent. Say how many members that concerns in the demo group.
- `/unpublish` removes the picture from the stream at once, like the posts.
- The picture is served from the stream's own origin, in a small fixed size, with its metadata stripped, with
  reserved space, and never loaded from anywhere else. A member without a picture keeps the letter disc.
- The bot's own portrait stays as it is.
- An instance setting, on by default, lets an operator switch member pictures off for a stream.

If you find a reason why this must not be built as described, stop and report it instead of building something
weaker.

## Checks

- No "Elii" in any reply, console string or prompt text.
- The three questions of Part 2, three times each, quoted.
- Avatars: a member with old consent shows the letter disc, a member with new consent shows the picture, after
  `/unpublish` the picture address answers 404, a foreign group's picture answers 404 on a filtered instance.
- `verify:revocation` still fails its two old cases on `main`; that stays a separate task. Do not hide it.

## Report

The places where you kept the old spelling and why, the three times three quoted replies, why members had no
picture before, how many members must confirm again, and the exact new text of the publish confirmation in both
languages. The operator needs that text for his privacy policy.
