# CCB-S6-001 - A Stream Can Show One Group

- **For:** Claude Code, working in the PRODUCT repository `saschadaemgen/CIND3R3LLA`
- **Season:** 6 (this briefing opens it)
- **Type:** feature, small, plus a record-only list at the end
- **Read against:** `main` @ `015c7d8`
- **Deploy:** yes, by you, after the checks pass
- **Where this file came from:** the operator keeps it in `C:\Projects\_transfer`. Copy it to `seasons/briefings/` and
  register it in `seasons/CCB-REGISTER.md`.

## What the operator wants

The new home page of the marketing site shows the activity stream of ONE group, the public
Cinderella demo chat. Today an embed shows everything that is published on the instance. On
2026-12-22 the live embed showed two songs she had just posted in the demo chat directly above
posts from the Cyb3rD3sk group from August.

More groups with their own bots come later (SimpleGo is the next one). Each gets its own stream.
There is no switcher between groups in this briefing.

## Part 1 - Build

An embed instance gets an optional list of groups. Nothing chosen means "everything", exactly as
today, so every existing embed keeps its content byte for byte.

**1. The setting.** Add it to `EmbedSettings` (`src/db/embeds.ts`), stored as group ids, default
empty. Group ids are the archive's own ids, not display names: groups get renamed. `normalizeEmbedSettings`
must drop ids that are not whole positive numbers.

**2. The console.** On the embed editor (`src/web/views/embeds.ts`) add a field "Groups in this
stream": one checkbox per group that has a capturing record, showing its name. Under it, one line of
help: "Nothing ticked shows every group." State plainly on the page what the stream currently shows.
If a stored group no longer exists, say so on the page. Do not silently widen the stream to everything.

**3. The filter belongs in the SQL, for every public route of that instance.** I found these reads in
`src/web/front/embed.ts`. Verify the list, it may be incomplete:

| Route | Reads today |
|---|---|
| `/embed/:id` | `listPublishedItems`, `listPublishedIds`, `latestPublishedImageId`, `listPublishedChannels` |
| live update (state, fragment, cursor page) | `listPublishedSpanState`, `listPublishedIds`, `listPublishedItemsByCursor` |
| `/embed/:id/card/:msgId`, `/embed/:id/m/:msgId` | `getPublishedItem` |
| `/embed/:id/media/:msgId` | `getPublishedMedia` |
| report form | `isPublished` |
| `sitemap.xml`, `feed.xml`, `og.png` | `listPublishedItems`, `listPublishedItemRefs`, `publishedLastmod` |

**A message from another group must answer 404 through a filtered instance**, on the permalink, the
card and the media route. Filtering the list alone would be a decoration: the page would look right
and every other group's posts would still be one URL away.

**4. Channel announcements.** A filtered instance shows posts from the chosen groups only. Bridge
announcements stay out of it, they have their own block. If the data model makes that wrong, stop and
say so instead of choosing.

**5. Consent is untouched.** This narrows what is shown. It must never widen it. Every read keeps going
through the same published views.

**6. Speed.** The stream was slow once and it took a whole briefing to fix (D-237 and the two views in
migration 069). Measure the filtered list and the filtered state poll before and after, on data of
realistic size, and report the numbers. Add an index only if the measurement asks for one.

## Checks that must exist afterwards

- An instance without groups renders the same items as before.
- A filtered instance contains no item from another group on ANY route in the table above.
- Permalink, card and media of a foreign group's message: 404, with a positive control beside it (the
  same message answers 200 through an unfiltered instance).
- A withdrawn consent disappears from a filtered instance immediately.
- The checks can fail: remove the filter from one route and show the check going red.

## What the operator does after your deploy

Write these steps into your report, short and in this order:

1. Console, embed page, create a new embed named "Demo chat".
2. Tick only the group "CIND3R3LLA AI Bot Suite" (it may meanwhile be named "CIND3R3LLA AI DEMO").
3. Save and copy the new embed id. **The website needs exactly this id.**

Do not change the existing embed `RQ7nVOPWi0DM`. The live website still uses it until the new page is up.

## Part 2 - Record only, do not build

Observed live by the operator on 2026-12-22. Put them in the backlog with this evidence. They have been
said in chat only and would be lost otherwise.

1. **A true source under a false answer.** Asked why the sntrup761 keypair pool runs empty after the first
   contact, she named the wrong `entityId` (contact queue recipient id instead of reply queue rcvId) as the
   cause and cited "SimpleGo Protocol Analysis: Index and Session History". The `entityId` mistake is real but
   belongs to Session 35 and has nothing to do with the pool. The documented cause of the second-contact
   failure is Session 49, Bug #32: `subscribe_all` had been removed in Session 48. She joined two separate
   facts from one document and the source line made it look verified. The evidence gate of D-256 checks that
   the document was used, not that the claims belong together. Note that the question carried a false premise,
   and that `docs/release-info/v0.2.0-beta.md` in the SimpleGo repository still states the old theory.
2. **A calibration example was sent to a member word for word:** "Bot, human, ghost in the wire, pick one..."
   (`src/interaction/personality.ts:305`).
3. **With music switched off for the bot she joked** when asked to play a track, instead of saying that she
   cannot.
4. **Two web searches ended in "could not check"** (14:28 and 14:39 Berlin) because the embedding call hit its
   15 second limit. Later measurements were fast (cold 0.77 s, warm 0.03 s). Cause unknown. Record it as
   unexplained.
5. **She searches the web for facts that stand in her own origin** and then denies them.
6. **An instruction about how to answer was treated as a question** to be answered.

## Report

What you built, the measured numbers, which reads you found that my table missed, and the three operator
steps. If something here contradicts the code, the code wins: say it and stop at that point.
