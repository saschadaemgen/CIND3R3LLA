# CCB-S6-017 - She Understands What Song Is Meant

- **For:** Claude Code, working in the PRODUCT repository `saschadaemgen/CIND3R3LLA` (local: `C:\Projects\cinderella`)
- **Date:** 2026-12-25
- **What to do with this file:** copy it to `seasons/briefings/` and register it in `seasons/CCB-REGISTER.md`.
- **Deploy:** yes, after the checks pass. The operator allows it.

## What happened

Demo group "CIND3R3LLA AI DEMO" (archive group 10), 2026-12-25, member "Sascha" (the operator). Quoted exactly:

    12:40  Cinderella can y play Tor only 4 me ?
           > Nope. Tor's for everyone. But if you're asking for a private chat, I'm all ears.

    12:41  Cinderella play the latest track from the SimpleGo OST 4 me
           > 🎵 I looked, and I hold no track by that name.

    12:41  Cinderella play Through the dark
           > (the track arrives with its cover: "SimpleGo OST - Through the Dark (Tor only) - cannatoshi")

So she plays a song only when its main title is given. The first two requests meant the same track or its
playlist, and both failed in different ways:

1. **"Tor only" is part of that track's title**, in brackets. She did not look in the library at all and answered
   as if he had asked about the Tor network.
2. **"The latest track from the SimpleGo OST"** names a playlist and a position in it. She searched for a track
   with that whole phrase as its title.

## Follow the fault protocol first

For each of the two failed messages, find in the production log what the router decided and why: which intent, what
the music lookup was given, what it returned. Report that before you change anything. Request 3 is the proven
working case to compare against.

## What must be true afterwards

1. **Any distinctive part of a title finds the track.** The main title, a subtitle, the text in brackets ("Tor
   only", "Cyberpunk RmX"), the playlist prefix, the artist. Upper and lower case do not matter, and a small typing
   error does not either.
2. **A request with a play word is checked against the library before she chats about it.** When a message
   addressed to her asks to play, put on or hear something and the rest matches a title or part of one, it is a
   music request, whatever else the words could mean. "Tor only" must find the song before it finds the network.
3. **Casual spelling is understood**: "can y play", "can u play", "pls", "plz", "4 me", "for me", a trailing
   question mark, and the German equivalents. None of these may end up in the title she searches for.
4. **Requests that point into a playlist work:**
   - "the latest track from the SimpleGo OST", "the newest one from ...", "the last one you got" pick the track
     added to that playlist most recently. Say in the report what "latest" is taken from.
   - "the first track from ...", "track 5 from ...", "something from ...", "anything from ..." work in the same
     way. Say which of these worked before.
   - A playlist is recognised by its name or a distinctive part of it. "The SimpleGo OST" is the playlist "SimpleGo
     OST (Original Soundtrack)".
5. **Several matches: she asks, she does not refuse.** She names up to five candidates with numbers, and the
   member answers with a number or a title within the follow-up window.
6. **No match: she helps.** Instead of only "I hold no track by that name", she offers the closest titles if there
   are any, and otherwise names her playlists. She never invents a title.
7. Only the playlists assigned to this bot are searched, as today.
8. "Play your title song" and the Book of Eli rules from CCB-S6-008 keep working unchanged.

## Checks

- A harness with the three sentences above, exactly as written, against a library that contains "SimpleGo OST -
  Through the Dark (Tor only) - cannatoshi" in a playlist "SimpleGo OST (Original Soundtrack)". All three end with
  that track being played.
- The same for: a typo in the title, a title given only by its bracket text, two tracks that both match (she
  asks), nothing that matches (she offers the closest or her playlists).
- A sentence about the Tor network without a play word ("Cinderella, is Tor safe?") is still an ordinary question.
- Remove your fix once and confirm the first two cases turn red.
- The existing music and consent checks pass. `verify:revocation` still fails its two old cases on `main`; that
  stays a separate task. Do not hide it.

## Report

What the router did with each of the two failed messages, what you changed, the list of phrasings that now work,
and three quoted replies from the live setup to each of the first two sentences.
