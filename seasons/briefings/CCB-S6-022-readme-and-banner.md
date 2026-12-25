# CCB-S6-022 - A New README And A New Banner

- **For:** Claude Code, working in the PRODUCT repository `saschadaemgen/CIND3R3LLA` (local: `C:\Projects\cinderella`)
- **Date:** 2026-12-25
- **What to do with this file:** copy it to `seasons/briefings/` and register it in `seasons/CCB-REGISTER.md`.
- **Order:** after the task you are on. Documents only: nothing is deployed to the server.

## What the operator decided

- **The README is written again from the ground up.** Sober and factual, much shorter than today's 404 lines.
- **A new banner**, in the design of the SimpleGo repositories with CIND3R3LLA's own colour and mark. The operator
  approved the file `C:\Projects\_transfer\cinderella-banner.png` (2400 x 600).

Today's banner is crowded and says things that are not true of the product: Matrix, OpenRouter, a graphics card's
name. Today's README opens with a long essay before it says what the software is.

## The banner

- Put it at `.github/assets/cinderella_banner.png`, the place and naming the SimpleGo repositories use.
- The README shows it centred at full width, with the alt text "CIND3R3LLA".
- `assets/banner.jpg` leaves the README. Delete the file only if nothing else uses it; `assets/` also serves the
  running application, so check before you remove anything. Say in the report what you found.

## The README

### Shape, modelled on the SimpleGo READMEs

    banner, centred
    <h1 align="center">CIND3R3LLA</h1>
    one bold sentence, one plain sentence, centred
    a row of small badges in the plain shields style: licence, version, platform, website

    ## What it is
    ## What she does today
    ## Principles
    ## See it live
    ## Run it yourself
    ## Status
    ## Documentation
    ## Security and privacy
    ## License

Aim for 120 to 160 lines. The title is "CIND3R3LLA", without "(advanced AI Bot Suite)".

### The opening

- Bold sentence: **A self-hosted AI assistant for SimpleX groups.**
- Then one plain sentence in the same spirit as the website's: she is a character in your group who talks, searches
  the web, plays music and knows your documents, and the AI behind her runs on your own hardware.
- "CIND3R3LLA is the software. Cinderella is our bot running on it." Say it once, early.

### What each section holds

- **What it is:** three or four sentences. Who it is for, where it runs, what it costs (nothing, AGPL-3.0).
- **What she does today:** a short list of what is live and nothing else. Conversation with a character the
  operator writes, answers from the operator's documents with the source named, web search with sources, crypto
  prices, music with covers, the public stream with consent (words, names, profile pictures, reactions, media),
  the channel bridge, the console. One line each.
- **Principles:** three, in two sentences each. The model runs on your hardware. Nothing is published without the
  author's consent, and one command takes it back. Her rules are readable: The Book of Eli. This is where the old
  essay's point survives, in a few lines.
- **See it live:** the demo group, the activity stream, the website. Take the addresses from where the product
  already keeps them; invent none.
- **Run it yourself:** what it needs and the shortest honest path to a running bot, with a link to the full guide.
- **Status:** alpha, and a short plain list of what is not built or not finished.
- **Documentation:** links into `docs/`. Every link must resolve.
- **Security and privacy:** a few lines and the way to report a problem.
- **License:** AGPL-3.0, and the line "Built on SimpleX. Not affiliated with SimpleX Chat."

### Rules for the text

- **Every sentence is true of the product today.** You check each against the code, as you did for the old one.
  Counts that drift, such as the number of rules, are left out or derived, never typed from memory.
- **No slogans, no superlatives, no essay.** State what it is and what it does.
- **SimpleX is named only to say where she works**: "for SimpleX groups", "on the SimpleX network". Never as part of
  the product's name, and nothing that suggests their endorsement.
- **Nothing about networks or providers she does not use.**
- No em-dashes anywhere. English throughout.

### Nothing is lost

The old README holds a great deal of careful, checked material. **Move it, do not delete it.** Whatever the new
README no longer carries goes into `docs/`, into the document where it belongs or into a new one, and the new
README links there. Say in the report where each old chapter went.

### One thing to leave for the operator

The old README has a section "Or have it run for you". Do not carry a hosting offer into the new README on your
own. Keep that text with the moved material and name it in the report; the operator decides whether it returns.

## Checks

- Every relative link and every image in the README resolves.
- The existing documentation checks pass.
- Read the rendered README once on GitHub after the push: banner sharp, badges in one row, nothing overflowing on
  a phone width.

## Report

The line count before and after, where each old chapter went, what happened to `assets/banner.jpg`, the hosting
section's new place, and anything you left out because you could not back it.
