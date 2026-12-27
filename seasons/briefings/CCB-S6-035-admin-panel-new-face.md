# CCB-S6-035: the Admin Panel gets its new structure and its new look

Product repository, branch `main`. Do it after CCB-S6-034 and CCB-S6-038 are live. You may deploy by yourself when
the checks pass: the operator walks through the panel online. Make a backup before the switch and say how the panel is
reached if a page fails.

Two orders follow and are not part of this one: CCB-S6-036 (the assistant: explanations, guides, questions) and
CCB-S6-037 (the public demo). Build this so that both can be added, and leave no empty place for them on the page.

## The reference

`C:\Projects\_transfer\admin-panel-reference\`

- `index.html`: the approved look and motion. Open it, use it, resize it. The operator approved it on 2026-12-26.
  Seven of its pages are drawn; the others show only their place. Its values are samples, never copy them. Its
  assistant column belongs to CCB-S6-036.
- `structure.md`: every new page, what it is for, and which of today's pages goes into it.

Take look, motion and structure from it, not its code. Where the text below differs from it, the text wins.

## What was wrong

The operator cannot find or change things in his own panel. There are very many settings, more are coming, some
appear in two places, and pages are grouped by how the code is built rather than by what he wants to do.

## Must be true afterwards

**Structure**

1. Seven groups and Home, exactly as in `structure.md`. Every page of today has one place in it. If a page or a
   setting has none, stop at that one, propose a place in the report, and go on with the rest.
2. **No setting is lost, and none changes its value, its scope or its effect.** Make a list of every field, switch
   and action of today's panel before you begin, and check it against the new one at the end. The list and its result
   go into the report. A setting that stood in two places stands in one; say which.
3. Every old address leads to the new place of the same thing.
4. Home says what needs attention, from real data: requests waiting for approval, failures, things withheld, a
   backup that did not run. Nothing waiting: it says so. Every line leads to the page where it is settled.
5. A search in the top bar finds a page or a single setting by its name and its description, and opens it there.
6. The top bar says which bot is being edited. Every section says whether it holds for this bot or for all bots.
7. **No page is one long list.** A page is divided into sections by what the operator wants to do, each with a heading
   and one line saying what it is for. Settings that act together stand together.
   - **Each section that has special settings has its own "Advanced"**, closed, right below its ordinary ones. Not one
     for the whole page, and not one where there is nothing special.
   - Ordinary is what somebody changes in daily use or needs to understand the section. Special is the rest: limits,
     thresholds, time spans, technical switches. Your judgement, listed in the report.
   - The closed "Advanced" says how many settings are in it and whether one of them differs from its default, so that
     nothing works unseen. It slides open, a second press closes it. The search opens it when it leads there.
   - **Nothing is left out to make a page shorter.** The operator wants rather one setting more than one less.
8. Every setting has a name in plain words, one line saying what it does, and its unit where it has one. Rewrite
   what only a programmer understands. A changed setting shows that it differs from its default and what that is.

8a. **One job, one place.** Whatever the operator wants to do, every step of it can be done from one page, and the page
    says what is still missing. On 2026-12-27 he needed three pages in two menus to find out that a channel could not
    be shown in his stream at all. Walk through these jobs in the finished panel and count the pages: show a channel in
    the stream; approve a member; add a song and use it in the slideshow; add a document she may answer from; change
    what she says about herself. More than one page for one of them needs a reason in the report.
8b. The list of streams says for each one, without opening it: its name, which groups and channels it shows, when it was
    last visited, and whether it is in use. An unused one is recognisable as such. Today it shows four names with codes,
    and he could not tell which one runs on his website.
8d. **It is understood by somebody who does not know the code.** Before you finish, give a helper without this
    conversation only the running panel, no search and no source, and these jobs: approve somebody who wants to be
    published; add a song; make the stream on the website look different; greet new members differently; find out why
    she answers slowly; see whether the last backup worked; show a channel in the stream. Record where it went first.
    A wrong first step means the place or the name is wrong: change it, and try that job again.
8c. A control that cannot be used says beside it why, and what has to be done first.

**Look**

9. Flat and edgeless: no cards, no round boxes, no starry sky, no glow. Ruled rows, bands with small headings,
   square fields and buttons. Black, greys and white. **The only colour is in the logo.** Amber only for warnings.
   Round is allowed for a switch and for a picture of a person or a bot.
10. Changed settings gather in one bar at the bottom that counts them and saves them together, as in the reference.
    A page is not left with unsaved changes without asking.
11. It works on a 390 px phone, a normal laptop, and a very wide screen. On a wide screen the content uses the
    width sensibly; lines of text do not run across a metre of glass.

**Motion**

12. **Every operation moves with a smooth slide.** One curve, one duration: 560 ms, `cubic-bezier(.32,.72,0,1)`.
    Groups open and close by sliding; a new page pushes in from the right while the old one gives way, and going
    back is the reverse; highlights, tabs, the save bar and the search sheet slide. Nothing jumps, nothing simply
    appears.
13. A second click on what was opened closes it again.
14. Reduced motion: no movement, everything still works. Without JavaScript every page can still be read and saved.

**Safety**

15. Every protection of today's panel holds unchanged: sign-in, step-up, CSRF, address rules, the strict page policy,
    audit entries. No page gets a weaker one because it moved.
16. No control without a working function behind it. Known case, reported with CCB-S6-034: the switch
    "Strip metadata" changes no file and only hides the label. Files are always cleaned, so the switch goes, and the page
    says so in one line instead. What is planned and not built is not shown, "Public Names"
    included.

## How to work

The frame, the groups and the shared parts first, then the pages, group by group. Commit per group. The existing
`verify:admin*` and `verify:ai-navigation` harnesses check today's panel: change them where this order changes the
panel, and never weaken a check that guards safety. Say which you changed and why.

Work with `scripts/admin-preview.ts` and its placeholder data. The production database is not used for this order,
neither for reading nor for test entries.

## Checks

- The inventory of point 2, before and after, by script.
- Each old address against the new one.
- One change saved and read back on every page that saves, for one bot and for all bots.
- Every page at 390, 1280 and 2560 px: no sideways scroll, no text cut off, no error in the browser.
- Keyboard only, through sign-in, search, one change and saving.

## Hand over for the walkthrough

A list of the pages in the order he should walk through them online, one line each, and for each job of point 8d where it
is done now.

## Report

What is built; the inventory result; settings that moved into one place; names you rewrote, old and new; harnesses
you changed; pictures of Home and of one page per group at 1280 px and of three at 390 px; what you did not check.
