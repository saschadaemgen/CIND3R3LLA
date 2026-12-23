# CCB-S6-013 - Only The Reactions Of Members Who Opted In Are Counted

- **For:** Claude Code, working in the PRODUCT repository `saschadaemgen/CIND3R3LLA` (local: `C:\Projects\cinderella`)
- **Date:** 2026-12-23
- **What to do with this file:** copy it to `seasons/briefings/` and register it in `seasons/CCB-REGISTER.md`.
- **Deploy:** yes, after the checks pass. The operator allows it.
- **This changes CCB-S6-011**, which is live since this morning. Do it next.

## Why

CCB-S6-011 shows every reaction under a published post as a number, also the reactions of members who never opted
in. The operator had asked for exactly that. Then the website session found that this contradicts what the
product and the website promise in many places: nothing of a member is published without that member's own
opt-in. The operator was shown both ways and decided on 2026-12-23: **only the reactions of members who opted in
are counted.** The promise stays true without an exception.

## What must be true afterwards

1. **A reaction counts only if the member who gave it has opted in to publication, in that group, at that
   moment.** A reaction of a member who has not opted in is never stored for the stream and never shown.
2. **Forward only, like everything else.** A reaction given before the member's opt-in is not counted, also not
   after the opt-in. Only reactions given from then on count.
3. **Withdrawing takes the member's reactions out of every count at once**, on every post, their own and other
   members'. So does leaving the group or being removed. If they opt in again later, earlier reactions do not
   come back.
4. **Removing or changing a reaction in the group** changes the count at once, as today.
5. **To do 1 to 3 the product now has to know who gave a counted reaction.** That is allowed here, because that
   member consented. Store it only for members who opted in, only as long as their consent stands, and delete the
   rows on withdrawal. For members who have not opted in, nothing about their reactions is written anywhere, in
   no table and in no log line. Replace the totals-only storage of CCB-S6-011 accordingly and say what happens to
   the totals that exist now: they come from unknown members and must not stay. The clean way is to drop them, so
   the counts start again from now.
6. **The stream still shows numbers only.** No names, no list, no tooltip. That part of CCB-S6-011 stays.
7. **Her own reactions**, if the bot ever reacts, are counted like her posts are shown. Say whether she does.

## Consent has to name it

The publish confirmation speaks of words, name and profile picture. A reaction is none of these.

- Add one plain sentence to the confirmation, in both languages, before the member says yes, for example: "Your
  reactions to public posts are counted there too, without your name."
- Members who opted in before this change: their words stay public, but their reactions do not count until they
  have confirmed once more, in the same way you built for the profile picture. If a member confirms once and both
  the picture and the reactions are open, ask for both in one question.
- The command `/publish` records without asking. Say what it means for reactions and make it consistent with what
  you did for the picture.
- Quote the final confirmation texts in both languages in the report. The operator needs them for his privacy
  policy.

## Settings

The switch "Show reactions" per instance stays. Change its sentence in the console to say what is true now:
reactions of members who opted in, as numbers without names.

## Checks

- A harness: a reaction of a member who opted in and confirmed counts. One of a member who did not opt in does
  not. One of a member whose old consent does not name reactions does not. Withdrawal removes that member's
  reactions from other members' posts too. A reaction from before the opt-in never appears.
- A check that nothing is written about a reaction of a member who has not opted in.
- The existing consent, picture and stream checks pass.
- `verify:revocation` still fails its two old cases on `main`; that stays a separate task. Do not hide it.

## Report

What you stored before and what you store now, what happened to the existing totals, the confirmation texts in
both languages, how many members in the demo group must confirm again, and one sentence an operator can put into a
privacy policy that is exactly true.
