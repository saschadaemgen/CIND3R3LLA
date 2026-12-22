# CCB-S6-006 - The Seamless Stream Uses The Host's Typefaces, And The Book Scene Opens Gently

- **For:** Claude Code, working in the PRODUCT repository `saschadaemgen/CIND3R3LLA` (local: `C:\Projects\cinderella`)
- **Date:** 2026-12-22
- **What to do with this file:** copy it to `seasons/briefings/` and register it in `seasons/CCB-REGISTER.md`.
- **Deploy:** yes, after the checks pass. The operator allows it.
- **Order:** before CCB-S6-005 (listen along). Small task.

## Part 1 - Typefaces

CCB-S6-004 reported that the website's two typefaces are not in the product, so the seamless stream is set in
another type than the page around it. A stream in a different type is still a module, and the operator wants it to
be the page.

- Ship **Source Sans 3** (text) and **JetBrains Mono** (small technical type) with the product, self-hosted, served
  from the stream's own origin. Both are published under the SIL Open Font License 1.1. Take them from their
  official releases, keep the licence files next to them, and say in the report where you took them from and which
  version.
- Variable files or the weights 400, 600, 700 and 900 for Source Sans 3, and 400 to 700 for JetBrains Mono. Latin
  subset is enough if the product has a subsetting step; do not build one for this.
- Use them in the seamless appearance and in the teaser. The standalone appearance of other instances keeps its
  type. Nothing is loaded from a third party, and the stream's own policy allows only its own origin for fonts.
- `font-display: swap`, and the height message fires again when a font arrives, so the host never clips a line.
- If downloading the files needs the operator's approval in your session, ask him once, naming the files and
  sources.

## Part 2 - "Show me the Book of Elii"

After CCB-S6-003 the question "what is the book of eli?" gets a good answer. But "Show me the Book of Elii" still
plays the old scene, and that scene opens with a hard limit. The operator's rule from CCB-S6-003 applies here too:
she never opens with a hard limit, and she does not quote a law unless someone asks for a specific law.

- The scene opens with what the book is, how many laws it holds and how many of them she may quote, and how to ask
  for one ("law 12", "a law about music"). Short.
- A specific law is shown when someone asks for a specific one. A random law is fine when someone asks for "a law"
  or "any law", but a random pick never lands on a hard limit.
- The hard limits themselves stay exactly as they are and stay readable on request. Only the opening changes.

## Part 3 - "Music" in the kind menu

The stream now shows songs as cards with cover and player, but the menu for the kind of post has no entry for
them. Add "Music", so a visitor can filter the stream to songs only. Same rules as the other kinds.

## Checks

- Filtering by "Music" returns song posts only, within the group filter and the consent rules.

- The seamless stream and the teaser request both font families from their own origin and nothing from elsewhere.
- Other instances' standalone pages are unchanged in type.
- "Show me the Book of Elii" ten times in the harness: no reply opens with a hard limit.
- `verify:revocation` still fails its two old cases on `main`; that stays a separate task. Do not hide it.

## Report

Font sources and versions, a screenshot of the seamless stream in the new type, and three quoted replies to "Show
me the Book of Elii".
