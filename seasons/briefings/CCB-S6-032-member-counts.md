# CCB-S6-032: how many members the group has

Product repository, branch `main`. Asked for by the operator on 2026-12-26, "if it can be done". Do it after
CCB-S6-031. Two phases.

## Phase 1: find out, change nothing

Answer from the running system and the code, read only:

1. Can she tell how many members a group has right now, and which role each has? Which roles does SimpleX know
   here, and which of them occur in the SimpleGo group today?
2. Who is in that number: members who left or were removed, members who were invited and never joined, her own
   profile, other bots?
3. Does the number she can read match the one the SimpleX app shows for the same group? If not, why not.
4. How fresh is it, and what does keeping it fresh cost?

Report that, with the numbers for the SimpleGo group, and go on to Phase 2 only for what Phase 1 proved possible.
What is not possible is said plainly in the report and not built around.

## Phase 2: show it

Must be true:

1. Above the activity stream, in its head, the group's size is shown as plain words and numbers, for example
   "128 members". Only numbers. Never a name, never a list, never a picture.
2. The number is the one the SimpleX app shows for the group, so nobody finds two different counts. If Phase 1
   found that this cannot be met exactly, say which members are in and which are out, and why.
3. **Roles, if Phase 1 allows it:** beside it, how many administrators and how many moderators. Owners count as
   administrators. A role with nobody in it is not shown.
4. The number changes on the page without a reload when the group changes, and it moves the way the house moves
   when it does. Reduced motion: it is simply the new number.
5. Small screens: it fits at 390 px without pushing the controls apart.

## Admin Panel

On the instance's page, two switches, each with the behaviour behind it:

- "Show the number of members": **off by default.** It is a new public figure about a group, so no instance starts
  publishing it by an update alone. The operator switches it on.
- "Show administrators and moderators": only available while the first is on, off by default.

## Not to do

- Nothing about a single member becomes visible through this, also not by a count of one: decide what is shown for
  very small groups and say so.
- The contract with the website does not change. If it has to, stop and report it.

## Checks

- A harness: counts for a group with members who left, were removed, were invited only; roles; both switches off
  and on; a group of one and of two.
- Look at it for real on the live stream and through the website at 1280 px and 390 px, with the switches off, with
  the first on, with both on.

## Report

Phase 1 answers; what you built; pictures; what you did not check. Say in one sentence what the website's privacy
page should know about this: the operator decides whether it gets its own order.
