# CCB-S6-011 - Reactions Show In The Stream, As Counts Without Names

- **For:** Claude Code, working in the PRODUCT repository `saschadaemgen/CIND3R3LLA` (local: `C:\Projects\cinderella`)
- **Date:** 2026-12-23
- **What to do with this file:** copy it to `seasons/briefings/` and register it in `seasons/CCB-REGISTER.md`.
- **Deploy:** yes, after the checks pass. The operator allows it.
- **Order:** after CCB-S6-010. One task at a time.

## Why

SimpleX lets a member react to a message with one of eight reactions: 👍 👎 😀 😂 😢 ❤ 🚀 ✅. The operator wants
the public stream to show them. His decision, in his words: when a reaction is given to content that is free, that
is published, it is shown in the stream too, "but without names. Only the number and the reactions. That way we
can show all reactions, whether those who gave them have consented or not."

## What the visitor sees

- Under a published post, a row of small straight-edged tags: the reaction and its count, for example `👍 3`
  `🚀 1`. Only reactions that were given, in the fixed order of the eight above. Nothing when there are none.
- The count in the small technical type. The tags are not buttons: a visitor of the website cannot react, and
  there is no list of who reacted, no tooltip with names, no link.
- A change in the group reaches the stream through the live update: a count goes up or down, a tag appears or
  goes, with a short soft change and without moving the layout more than the row itself needs. The row's space is
  part of the post's height that the host is told.
- Screen readers get it as one sentence, for example "Reactions: 3 thumbs up, 1 rocket".

## The rule that makes this permissible: counts only

A reaction comes from a member who has not consented to publication. It may be shown only because nothing about
that member is published or even kept.

- **Store the totals per message and reaction, and nothing else.** No member id, no name, no time of an
  individual reaction, in no table and in no log line. If the chat core's event carries the total for each
  reaction, take the total from the event. If it only carries the single reaction and who gave it, find a way that
  still stores no identity (for example by asking the core for the item's current totals), and say what you did.
  If neither is possible, stop and report it. Do not build a per-member table for this.
- **Only for posts the stream may show.** Her own posts and posts of members who published. A reaction to an
  unpublished post is not stored for the stream and never shown.
- **Withdrawing a post takes its reactions with it** at once. Deleting a message in the group does the same.
- The eight SimpleX reactions only. Anything else is ignored.
- Nothing about reactions appears in feeds, the sitemap, structured data or search. They are decoration of a post,
  not content of the archive.

## Settings

One switch per stream instance, "Show reactions", on by default, with one sentence in the console that says what
it shows and that no names are stored. Off means the stream shows none and stops storing new totals.

## Also say in the report

- Whether reactions given before this change can be read from the core for already published posts, or whether
  the counts start from now.
- What the bot does today when someone reacts to one of her messages. Nothing about her behaviour changes here.
- The exact sentence an operator could put into a privacy policy. The operator will have it added to his website.

## Checks

- A harness: a reaction on a published post shows with the right count, a second one adds, a removed one
  subtracts and removes the tag at zero, a reaction on an unpublished post shows nowhere, withdrawal removes the
  row, the switch off removes all rows.
- A check that no table and no log line written by this feature contains a member identifier.
- Look at it framed at 1280 px and 390 px with a post that has several reactions. Screenshots in the report.
- `verify:revocation` still fails its two old cases on `main`; that stays a separate task. Do not hide it.

## Report

How the totals are obtained without storing who reacted, whether old reactions are included, the privacy
sentence, the screenshots, and anything you built differently from this text and why.
