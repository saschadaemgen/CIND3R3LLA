# CCB-S6-019 - The SimpleX Core Moves From 6.5.4 To The Current SDK

- **For:** Claude Code, working in the PRODUCT repository `saschadaemgen/CIND3R3LLA` (local: `C:\Projects\cinderella`)
- **Date:** 2026-12-25
- **What to do with this file:** copy it to `seasons/briefings/` and register it in `seasons/CCB-REGISTER.md`.
- **Order:** this comes BEFORE CCB-S6-018. Put S6-018 on hold, whatever state it is in. Its Phase 1 runs
  afterwards, on the new core, and its question 5 is answered by this task.
- **Deploy:** yes. The operator decided: if the rehearsal in step 5 is green without exception, you switch
  production yourself. At the smallest deviation you stop and report.

## Why now

> **Corrected by [Addendum 1](CCB-S6-019-addendum-1.md): the reason below is wrong.** The names
> plugin does not need the newer core. The reason for this task is the operator's decision to run
> the current core, taken knowing that.

The decisions record says the newer core "goes back to being optional" and that no feature is blocked on it. One
is now: the operator wants SimpleX public names (CCB-S6-018), and the newer SDK carries them. The same entry names
the danger, and it has not gone away: a native core swap under a live database holding the bots' identities.

## What I read from the packages. Verify it, do not take it from this file

- npm `latest` is `simplex-chat` **7.2.0** with `@simplex-chat/types` **7.2.0**. Installed: 6.5.4 and 0.8.0. If
  `latest` has moved on when you start, say so and take the current one.
- `dist/api.d.ts`: 14 methods added, none removed. Added: `apiAddMemberViaGroup`, `apiChatItemsRead`,
  `apiConnectContactViaAddress`, `apiConnectPreparedContact`, `apiConnectPreparedGroup`,
  `apiConnectPreparedLink`, `apiContactInfo`, `apiGetChatItemInfo`, `apiGetNetworkConfig`, `apiGetUserServers`,
  `apiPrepareContact`, `apiPrepareGroup`, `apiSetNetworkConfig`, `apiSetUserDomain`.
- Names: `apiConnectPlan` now also returns `planSimplexName` and `otherSimplexName` (`SimplexNameInfo`:
  `nameType` `publicGroup` or `contact`, and `nameDomain`). `SimplexTLD` is `simplex`, `testing`, `web`.
- **The native core arrives differently.** 6.5.4 downloaded and compiled at `npm install`. 7.2.0 has no install
  scripts: `libsimplex` and a prebuilt add-on are downloaded **on first use** from GitHub releases into the
  user's cache directory, pinned by SHA-256. `npx simplex-chat install` fetches them ahead of time, and
  `SIMPLEX_LIBS_DIR` / `SIMPLEX_ADDON_PATH` point at local copies.

## The two dangers, and the rules that follow from them

**1. There is no clean way back once she has been online on the new core.** The core migrates its own database
when it opens it, and 6.5.4 cannot open the result. Restoring a backup later does not help either: after the new
core has exchanged messages, an older copy of the database is out of step with every contact and group.

- Before she connects: a failed switch is answered by restoring the backup and the old version.
- After she has connected: **fix forward. Never restore.**

**2. A copy of the production core database must never reach the network.** Two cores holding the same identities
take each other's messages, and the damage lands in production.

- The rehearsal copy is opened and migrated, and nothing more. No `startChat`.
- On top of that the rehearsal runs where it provably cannot reach any SimpleX server. Say how you proved it.
- The copy and everything derived from it is destroyed afterwards.

## Steps

### 1. Read first

The release notes from 6.5.4 to the target, for anything that changes how a bot behaves. Then the core's command
parser at the target version for **every raw command string the adapter sends** (the prepared-group commands, the
reaction command from D-086, and the rest). Make a table: command, where it is sent, unchanged or changed.

### 2. The code on the new SDK, on throwaway cores only

- Build and lint clean. Work through what the new types break, above all the event union.
- Every check passes, including the ones that boot an in-process core.
- Every raw command from the table is demonstrated against the new core, not inferred from the parser.
- D-086: measure whether the reaction wrapper still fails. Keep the workaround unless it is measured fixed, and
  even then replacing it is a separate task.
- **Do not adopt the new wrappers here** (`apiPrepareGroup`, `apiConnectPreparedGroup` and the others). This task
  changes the core and what the change forces. List the rest as follow-ups.

### 3. Files and media, between two throwaway profiles

Receive and send: a song with its cover, a picture, an animated GIF, a portrait video, a profile picture. The
stream depends on all of them.

### 4. How the native core gets onto the server

It must be there **before** the unit starts. A first start that depends on GitHub answering is not acceptable.
Decide where the libraries live given the unit's user and its sandboxing, fetch them ahead of time in the deploy
path, and make a missing library a loud start failure with a clear message. Update the deploy script and record
the decision. The old compile step goes.

### 5. Rehearsal on a copy of the production core database

Offline, open and migrate only, under the rules above. Compare before and after: profiles, groups, members per
group, contacts, files. Record how long the migration took and how the size changed. **Green means: every count
identical, no error, no warning you cannot explain.** Anything else: stop and report, production untouched.

### 6. The switch, only if step 5 is green

1. Stop the unit.
2. Back up the core's database files and a dump of the product database, with checksums, outside the checkout.
3. Install, with the libraries from step 4 in place.
4. Start. If the start fails **before** the core has connected: restore backup and old version, report.
5. Check without posting anything into any group: every bot identity is present, every group is present with the
   same membership state as before, subscriptions are up, the console loads, incoming events arrive.
6. Confirm the other services on the host were not touched.

Keep the backup, say in the report where it is, and do not delete it without asking.

## What must be unchanged for the members

- **Nobody is asked anything.** Every recorded consent, including the declared ones from CCB-S6-015, stays exactly
  as it is. A member identifier that changed through the migration would be a reason to stop in step 5.
- She answers, plays music with covers, counts reactions of opted-in members, and the stream receives posts,
  media and deletions as before.

## Not in this task

The names plugin (CCB-S6-018), a public name for a bot, a different database backend for the core, the new
wrappers.

## Also measure, because CCB-S6-018 needs it next

On a throwaway core with a fresh identity, online: what the new core returns for a registered `.simplex` name, for
an unregistered one, and for an invalid one. Which facts it gives (channel or contact, the domain) and which it
does not, in particular whether an expiry date is reachable through the core at all.

## Documents

A decision entry that supersedes the "optional" conclusion and says what changed its premise, the lines in
`CLAUDE.md` and the architecture notes that name 6.5.4, and the deploy notes for the libraries.

## Report

Versions before and after. What the new types broke and how you fixed it. The raw-command table with results.
The rehearsal numbers. Where the backup lies. The live checks. The follow-ups you did not take. What the core
returns for names.

Then the operator tests in the demo group, and CCB-S6-018 Phase 1 follows.
