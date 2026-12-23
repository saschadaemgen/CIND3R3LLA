# CCB-S6-015 - The Operator's Test Profiles Do Not Confirm Again, And Consent Talk Stays Out Of The Stream

- **For:** Claude Code, working in the PRODUCT repository `saschadaemgen/CIND3R3LLA` (local: `C:\Projects\cinderella`)
- **Date:** 2026-12-23
- **What to do with this file:** copy it to `seasons/briefings/` and register it in `seasons/CCB-REGISTER.md`.
- **Deploy:** yes, after the checks pass. The operator allows it.
- **Do this first**, before CCB-S6-014.

## Why

CCB-S6-008 made members confirm once more for the profile picture. CCB-S6-013 made them confirm once more for
reactions, a few hours later. Both rounds were asked for by the briefings, so this is the briefing author's fault
and not the build's. The operator, on 2026-12-23: every member of the demo group is one of his own test profiles.
He has confirmed for each of them already, he has to do it again by hand for seven profiles, and every round
fills the public stream with consent talk. His words: "That is a lot of work. I am messing up the whole stream
with it."

## Part 1 - One data correction for the demo group, on the operator's declaration

The operator declares: **all members of archive group 10 ("CIND3R3LLA AI DEMO") as of 2026-12-23 are his own
profiles.** He is the person concerned for each of them, and he gives the consent for profile picture and counted
reactions for all of them herewith.

- For every member of group 10 who has opted in to publishing words, record the picture consent and the
  reactions consent as given now. Forward only: reactions from before this moment are not counted.
- Record with each of these rows where the consent came from: the operator's declaration of 2026-12-23 that the
  profiles are his own, with a reference to this briefing. It must be distinguishable from a consent a member gave
  in the chat.
- **Group 10 only, these members only, once.** This is a correction of data on the declaration of the person
  concerned. It is not a feature. Build no console button, no command and no setting that lets an operator give
  consent for a member. The rule that nobody can opt in on another person's behalf stands, and the 21 members of
  the other groups are untouched: they confirm themselves or their reactions are not counted.
- If you see a member in group 10 who cannot be one of his test profiles (for example one that joined through the
  public link today), do not include it. List it and ask.
- Enter it in the decisions document, with the reason.

## Part 2 - Consent talk is not content of the archive

Find out first what the stream shows today of a consent exchange: the member's "publish me" or `/publish`, her
question, the member's "yes" or "no", her confirmation, and the same for unpublishing, hiding, restoring and
destroying. Report it with examples from group 10.

Then make this true:

- **None of it appears in the public stream, the feeds or the search.** Not the member's request, not her
  question, not the answer, not her confirmation. It is administration between a member and her, it says nothing
  to a visitor, and a member's "yes" is not a post.
- That holds in every language and for the plain-language forms as well as the commands.
- **Take the existing ones out too**: every such message already public in any group leaves the public surfaces.
  Say how many that were. Nothing is deleted from the group itself.
- A message that only looks similar stays: "yes" as an answer to an ordinary question is a post like any other.
  The rule is the consent dialogue she is actually in with that member, not the word.

## Part 3 - No further rounds without asking

The confirmation now names words, name, profile picture and reactions. If a later task adds something else that
becomes public about a member, do not build another round of confirming on your own. Stop and ask the operator
how he wants it handled. Write that into the place where the consent texts are defined, so the next session reads
it.

## Checks

- After Part 1: for each member of group 10 the console shows words, picture and reactions as confirmed, and a
  reaction given by one of them after the deploy is counted in the stream.
- Part 2: a harness with a full consent exchange in both languages. Nothing of it is in the stream, the feed or
  the search. An ordinary "yes" in another conversation is.
- The existing consent checks pass. `verify:revocation` still fails its two old cases on `main`; that stays a
  separate task. Do not hide it.

## Report

The list of members of group 10 you corrected (names as shown in the group are fine, they are the operator's),
any member you left out, how many consent messages left the public surfaces, and anything you built differently
from this text and why.
