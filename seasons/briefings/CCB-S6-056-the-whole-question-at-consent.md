# CCB-S6-056: whoever agrees is asked the whole question, and can read the rules first

Product repository, branch `main`. **Start only after CCB-S6-037 is live and pushed;** the operator tells you.

## The fault

A member's post stood in the public stream with a grey letter instead of their picture. The operator: "The profile picture must not be missing. It has to be asked for or explained when they agree."

What the code does today (`src/consent/commands.ts`, `/publish`):
1. `/publish` calls `requestStanding` without `extras`, so it records words only, never the picture and the reactions.
2. The sentence that says so (`pictureHint`) is sent only for the outcome `active`. Where the operator approves requests, the outcome is `pending`, the member gets only `standingWaiting`, and **nobody tells them that their picture is missing.**
"{wake}, publish me" asks for everything in one question and is right.

Check first in the consent table that this is what happened to the member concerned (words yes, picture no). If their picture consent is there and a picture exists in SimpleX, it is another fault: find that one too. Name nobody in a commit or a document.

## 1. One question, on every way

- `/publish` no longer records anything by itself. It asks **the same question** as "{wake}, publish me", with the same notice naming name, picture and reactions, as a reply to the member, and the member answers by replying yes or no. Same path in the code, not a copy.
- It stays **one** round (the operator's rule in CCB-S6-015): `/publish`, one question, one yes. No second question about the picture.
- Nothing is recorded without a yes. A question nobody answers changes nothing and ends like the other consent questions.
- Whoever publishes already and lacks picture or reactions gets by `/publish` what they get in words today: the question for exactly what is missing. Whoever has everything is told so.
- `/unpublish` stays immediate, without a question.
- With two bots in a group only the one that answers `/publish` today asks.
- The panel's sentences that say `/publish` needs no answer or covers only words (Consent page, "Who agreed" and "The words that count") become true again. So does every other place: her arrival notice, `/help`, the assistant texts, the rules she is told, `PUBLISH_REPLY`.
- Her arrival notice says "with your name on it". It becomes: "with your name and your profile picture on it, and your reactions to public posts counted without your name". Change nothing else in that notice.

## 2. The rules, one tap away

- Two new settings on Publishing, Consent, in a section "Legal pages" (see 2a): **"Privacy page"** and **"Privacy page in German"** (https only, up to 200 characters, empty by default; the German one falls back to the first).
- When set, every question that asks for consent (publish me, `/publish`, the question for what is missing, the release of a single post) ends with one line of the application's own, which no edited text can lose:
  - en: `How this works in detail: <address>`
  - de: `Wie das genau geregelt ist: <Adresse>`
- The same line stands in the message after an approval, and in the answer to `/unpublish`.
- When empty, the line is not there, and the Consent page says so in one quiet sentence.
- The address is sent as it was entered: no tracking, no shortening, no preview fetched by the bot for it.
- `/help` and a question such as "what happens to my data?" or "wo steht der Datenschutz?" get the same address. If none is set, she says that the operator has not named one, and invents nothing.

## 2a. Legal notice, privacy and disclaimer on every public page

The operator's rule, for everything of his that a visitor can open: **legal notice, privacy and disclaimer are always there, at most one click away.** The public pages of the product carry none of the three today: whoever opens a stream or a post by its own address finds nothing.

- The section of point 2 is called **"Legal pages"** and also holds **"Legal notice"** and **"Disclaimer"**, with a German address each that falls back to the first (same rules as the privacy page).
- Every page of the product that somebody can open without signing in shows the links that are set, in this order: Legal notice, Privacy, Disclaimer (German: Impressum, Datenschutz, Haftungsausschluss). Find these pages in the routes, do not trust a list: the stream in all its views, a post's page, the report form, error pages, the sign-in page.
- They are visible without scrolling through the stream, small and quiet, in a line that fits the page and stays on one line at 390 pixels. New tab, `rel="noopener"`. They work without scripts.
- Inside a frame on another website they are left out, because that website carries its own. Without scripts, or when it is not certain that the page is framed, they are shown.
- What is not set is not shown, and the panel says under "Needs you" on Home that the legal notice of the public pages is missing, with the way to it, as long as a public stream exists.
- The demo of the panel shows the new settings with sample addresses; its own three links in the line at the top stay as they are.
- Commit: `feat(front)`.

## 3. Those who agreed without being asked

Members who publish now and were never asked about the picture (words yes, picture no, no earlier question that named it and was answered with no):
- Once, and only after their next public post, a **private** message on the way of the reaction hint (`src/consent/reaction-hint.ts`: direct, otherwise the support thread, never in the group):
  - en: `Your posts are public without your profile picture, because you were never asked about it. Would you like it beside your posts? Write "{wake}, publish me" in the group and reply yes to my question.` and the line with the privacy page
  - de: `Deine Beiträge sind ohne dein Profilbild öffentlich, weil du nie danach gefragt wurdest. Möchtest du es neben deinen Beiträgen haben? Schreib in der Gruppe "{wake}, veröffentliche mich" und antworte mit Ja auf meine Frage.`
- Remembered, so that it never comes twice. Whoever said no is not asked again.
- **Nobody's picture is shown without their own yes**, and there is no function in the panel that gives it for them.

## 4. The letter

Where a member has no picture in SimpleX or did not agree to it, the letter stays, but it looks intended: the size of a picture, the same gap to the bubble, dark ground, a 2 px ring in the accent, the letter white and bold, optically centred.
In the conversation look, the window on the home page and the full view alike. Nothing in it tells why the picture is missing.

## 5. Must be true afterwards

Proven by checks, with an invented group and members, never in the production database:
- For each way (words en and de, `/publish`, single post) and each state (new, waiting, active with and without picture, taken back), with and without the operator's approval: the question names name, picture and reactions, carries the address when one is set, and after yes and approval the picture is beside the post. The old code must turn the `/publish` case red.
- After no, after no answer, after `/unpublish`: no picture is stored.
- A picture changed or removed in SimpleX changes or goes in the stream with the next message, as today.

## 6. How to work

The operator's working machine: no artificial load, one check at a time, at most 4 of 16 cores, low priority, no parallel helpers. Large output goes to `D:\SimpleGo\`, not to C:. Checks delete what they created. The repository is public: no members' names, no links of channels. No em dashes. Bugs are fixed forward.
Migration only if something must be remembered. `fix(consent)`, `feat(consent)`, `fix(front)` as separate commits, a decision entry, deploy, health, then push.

## 7. Report

In simple German, short: what was wrong, what a member reads now (both languages, word for word), what the operator has to enter where, how many members will get the private message (a number, no names), what is open.
