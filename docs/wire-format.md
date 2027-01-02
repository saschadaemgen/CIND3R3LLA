# Cinderella — SimpleX Wire-Format Findings

> _Living document — Cinderella, Seasons 1–5. Ground truth is the code in this repository; where an earlier briefing outline diverged from the code, the divergence is noted inline. Maintained under the CCB briefing scheme, per change rather than per season; a "last updated under" stamp is not kept here, because it went stale the first time nobody remembered it — this header still said "Seasons 1–3, last updated under CCB-S3-020" while the body had gained CCB-S5-007 and CCB-S5-032 notes (corrected on the Season 5 close, CCB-S5-065; the same correction the other living documents received under CCB-S5-063)._

This document records the SimpleX protocol and SDK behaviours that materially affect Cinderella's implementation. Everything below is verified against the code in this repo; where the working outline and the code disagree, the code wins and the divergence is called out inline and collected at the end.

Sources read: `src/bot/avatar.ts`, `src/bot/client.ts`, `src/consent/commands.ts`, `src/capture/handler.ts`, `src/capture/message.ts`, `src/bot/files.ts`, `src/index.ts`, `migrations/002_consent.sql`, and the SDK source `node_modules/simplex-chat/src/bot.ts` (simplex-chat 6.5.4).

## 1. Profile image is a small square JPEG data URI, budgeted to fit the profile envelope

The bot avatar is not a file reference — it is a base64 `data:` URI carried literally inside the SimpleX profile. SimpleX profile images ride inside the profile message envelope (documented in the code as ~15,610 bytes encoded), so the image must be kept small or the core silently declines to propagate it.

> Note (CCB-S5-007, D-161): **nothing in this section changed**, but the SOURCE of the image did. Each hosted bot now has its own `avatar_path` (migration 049), NULL meaning the deployment default from `AVATAR_PATH`, and the boot loop loads and budgets **one image per bot** through the same `loadAvatarDataUri`. So every constant, budget and step-down below applies per bot rather than once per deployment. See architecture §32.6.

`buildAvatarDataUri` (`src/bot/avatar.ts:41`) downscales the source to a **square JPEG** and drops resolution then quality until the encoded URI fits a byte budget. The relevant constants (`src/bot/avatar.ts:36-38`):

- `MAX_DATA_URI_CHARS = 12000` — the enforced budget, deliberately kept "comfortably under" the ~15,610-byte envelope rather than at it.
- `SIZES = [192, 160, 128]` — pixel dimensions tried largest-first.
- `QUALITIES = [72, 64, 56, 48, 40]` — JPEG quality steps tried within each size.

The MIME type emitted is **`image/jpg`** (not `image/jpeg`), i.e. the literal prefix is `data:image/jpg;base64,` (`src/bot/avatar.ts:50`). Sharp is invoked with `.rotate()` to honour EXIF orientation and `.resize(px, px, { fit: 'cover', position: 'centre' })` for the square crop. JPEG is used deliberately — the file header comment (`src/bot/avatar.ts:19`) notes PNG "renders blurry."

> Note: the outline says "~192px square JPEG." That is the _starting_ size only. The code will step down to 160px or 128px, and reduce quality, if 192px does not fit `MAX_DATA_URI_CHARS`. If nothing fits, `buildAvatarDataUri` returns the smallest URI it produced anyway (`src/bot/avatar.ts:56`) and `loadAvatarDataUri` logs a warning that it may not propagate (`src/bot/avatar.ts:73-79`).

> Note: the outline's "~15,610-byte profile message envelope" appears in the code only as an explanatory comment (`src/bot/avatar.ts:17`, `35`). The value actually enforced in code is the 12000-**character** URI budget, not a 15,610-byte check.

## 2. Member-profile updates reach contacts immediately, but groups only on the next group send

This is the single most important SimpleX wire-format fact for the avatar feature, and the code is built entirely around it.

**bot.run reconciles the whole profile, image included.** The boot profile passed to `bot.run` carries the image inline (`src/bot/client.ts:80-107`). The SDK's `updateBotUserProfile` (`node_modules/simplex-chat/src/bot.ts:199-214`) deep-compares (`fast-deep-equal`) the config profile against the stored profile via `util.fromLocalProfile(user.profile)`, and when they differ **and** `updateProfile` is true, calls `apiUpdateProfile(userId, profile)` with the _full_ profile — image included. So Cinderella sets the image on first run and self-heals it on any boot where the stored profile differs.

- Critical subtlety encoded in `client.ts`: the boot profile only includes the `image` key when an avatar file was actually loaded (`...(image ? { image } : {})`, `src/bot/client.ts:86`), and `updateProfile` is set to `image !== undefined` (`src/bot/client.ts:103`). This is because a profile object _without_ an image would deep-differ from a stored profile _with_ one, causing the SDK to wipe the avatar on every avatar-less boot. The header comment (`src/bot/avatar.ts:8-11`) documents that an earlier `updateProfile:false` + separate re-apply approach "fought the SDK" and blanked the avatar every boot.

**`apiUpdateProfile` only notifies direct CONTACTS.** The bot is a consent bot with no open contact address (`createAddress: false`, `src/bot/client.ts:92`) and therefore effectively zero direct contacts. So the profile update alone reaches nobody in the group.

**Groups receive the profile only when the bot next sends a group message.** The SimpleX core piggybacks the member-profile update (an `XInfo` protocol message) onto the next outgoing group message, gating on `userMemberProfileSentAt < userMemberProfileUpdatedAt` — setting the avatar advances the "updated" side (`src/bot/avatar.ts:92-96`). `flushAvatarToGroups` (`src/bot/avatar.ts:103`) forces this: it reads the active user's image, computes a sha256 marker of it, and if that marker has not already been flushed (a `settings` row keyed **per bot** since CCB-S5-001: `avatarGroupFlushMarker:<simplexUserId>`, `flushMarkerKey` in `src/bot/avatar.ts`, because one deployment-wide key let bot A's flush mark bot B as done) it sends **one** minimal group message — the literal `FLUSH_MESSAGE = '🕯️✨'` (`src/bot/avatar.ts:87`) — to every group. After a successful send it records the marker so restarts do not spam the group. This is wired into startup at `src/index.ts:109-116`, after capture is registered.

> Note on terminology: the outline (and `avatar.ts`) describe the gate as `user_member_profile_sent_at < user_member_profile_updated_at`. That is the SimpleX core's own (SQLite) column semantics; the SDK-facing comment spells the same thing in camelCase. Both refer to the core's internal state, not to any column in Cinderella's Postgres schema.

## 3. Consent commands are recognised on GROUP messages only, by exact string match

Consent is the product's legal backbone, and the command surface is deliberately narrow.

**Only group messages are parsed at all.** `parseGroupMessage` (`src/capture/message.ts:116`) returns `null` unless the item is a group chat (`chatInfo.type === 'group'`), in the receive direction (`chatItem.chatDir.type === 'groupRcv'` — a real member's message, never the bot's own sends or system events), and carries real message content (`content.type === 'rcvMsgContent'`). Direct/local chats and group-event items are dropped before any command logic runs.

**Command recognition is exact-match.** `parseConsentCommand` (`src/consent/commands.ts:19-24`) trims and lowercases the text and matches it against exactly `/publish` or `/unpublish`. Anything else (a command with trailing words, an inline mention) returns `null` and is treated as ordinary content.

**A command must be plain text with no attachment.** In the capture handler, `commandFor` only calls `parseConsentCommand` when `msg.type === 'text' && !msg.file` (`src/capture/handler.ts:102-103`). Recognised commands are routed to the `onCommand` hook and are explicitly **not persisted** as archive content (`src/capture/handler.ts:124-139`).

> Divergence worth recording: Cinderella does **not** use the SDK's built-in command mechanism. The SDK offers `onCommands` + `util.ciBotCommand` (`node_modules/simplex-chat/src/bot.ts:41`, `123-140`) for keyword dispatch, but Cinderella ignores it and does its own parsing inside the capture handler. (Confirmed: a grep of `src/` for `onCommands`/`ciBotCommand` returns no usages.) This is consistent — Cinderella subscribes to the raw `newChatItems` event itself — but means the SDK's command-parsing rules do not apply here; the exact-match rule above is Cinderella's own.

## 3a. Natural addressing rides the same group-message envelope (CCB-S3-002)

Slash commands are no longer the only way in, but nothing about the **envelope** changed:
natural addressing reads the same `newChatItems` group items, through the same
`parseGroupMessage` filter, and answers into the same group chat. No new SimpleX surface,
no new event, no new command mechanism. (How those answers are SENT changed in CCB-S3-003 —
see §3c.)

Three wire-level facts are worth recording:

- **The reply-to signal is the quoted item's direction.** A member replying to one of
  Cinderella's messages is an address in itself. It is detected from
  `chatItem.quotedItem?.chatDir?.type === 'groupSnd'` — `groupSnd` meaning the quoted item was
  sent by *us* in that group — surfaced as `CapturedMessage.quotedFromBot`
  (`src/capture/message.ts`). There is no other reliable "this is a reply to the bot" marker
  in the envelope.
- **The forwarded marker is `meta.itemForwarded`, not `meta.forwardedByMember`.** They look
  interchangeable and are not. `itemForwarded` (`CIForwardedFrom`) is what the clients use to
  draw the "forwarded" label and is surfaced as `CapturedMessage.forwarded`;
  `forwardedByMember` is a group ROUTING detail that is set on perfectly ordinary messages.
  Verified in the live SimpleX database: real `/publish` commands carry
  `forwarded_by_group_member_id` while carrying no `fwd_from_tag`. A guard keyed off the
  wrong field would have silently stopped consent commands from working.
- **Command-shaped text never enters the conversational path.** A message whose text begins
  with `/` is handled by the slash path or not at all (`src/interaction/engine.ts`). Without
  this, a disabled `/publish` could still be triggered by talking to her.
- **Persona strings are sent verbatim, and the RECEIVER formats them.** The bot hands the core
  a plain string; the core stores exactly that (`{"type":"text","text":"…"}`, no parsed
  formatting) and each receiving client parses the markup for display. An earlier version of
  this document concluded from the first half of that sentence that "SimpleX renders no
  markdown" — which is false, and is what shipped literal asterisks to a live group. See §3b
  for what the parser actually accepts.

Because attachments are content rather than instructions, the engine ignores any message with
a file or a non-`text` type — a photo captioned "publish me" is not a consent decision.

## 3b. SimpleX message formatting — single-character delimiters (verified)

SimpleX chat renders its own markup, and it is **not CommonMark**. Delimiters are single
characters, and **doubling any of them disables the format** and prints the delimiters
literally.

| Format | Delimiter | Example | Renders as |
| --- | --- | --- | --- |
| bold | `*` | `*yes*` | **yes** |
| italic | `_` | `_maybe_` | _maybe_ |
| strikethrough | `~` | `~gone~` | ~~gone~~ |
| code / snippet | `` ` `` | `` `code` `` | monospace |
| secret / spoiler | `#` | `#hidden#` | hidden until tapped |
| coloured | `!<digit> … !` | `!1 red!` | coloured text |
| link (bare) | none | `https://example.org` | auto-detected, format `uri` |
| link (with text) | `[…](…)` | `[docs](https://example.org/a/b)` | format `hyperLink` — **see the caveat below** |
| mention | `@` | `@alice` | member mention |

**On the website** (CCB-S6-029, D-292) a `hyperLink` run is drawn as a link with its text. Its `text`
is the whole `[text](url)`, read on production. A message without runs is read by the same form and
with the same refusal of a dot in the text. In SimpleX nothing changed.

**`hyperLink` exists, and this table did not know it until CCB-S4-042.** The row above said
links were auto-detection only. The shipped 6.5.4 parser has a `hyperLink` format carrying
`showText` and `linkUri`, produced by CommonMark-style `[text](url)` — the one CommonMark
construct that survives here, while `**bold**` and `__ital__` do not.

**AND IT BREAKS ON A DOT IN THE DISPLAY TEXT.** Measured against the shipped core, sending real
chat items into a throwaway group and reading `chatItem.formattedText` back:

| Sent | Parsed |
|---|---|
| `[text](https://example.org/x)` | `hyperLink{showText:"text", linkUri:"https://example.org/x"}` |
| `a [example org](https://example.org/x)` | `plain, hyperLink` |
| `a [example.org](https://example.org/x)` | **nothing at all** — the whole message is literal |
| `example.org [1](https://example.org/x)` | `uri, plain, hyperLink` |

The failure is not scoped to the run: one dot inside the brackets and the ENTIRE message comes
back unformatted, brackets and parentheses included. That is the same shape as the asterisks
incident this document already records, and it is why the source line she sends is
`domain [1](url)` rather than `[domain](url)`: the number is the shortest display text that is
guaranteed to contain no dot. See `src/interaction/attribution.ts`.

**How this was established.** `chat_parse_markdown` is exported by `libsimplex.dll` but is NOT
exposed by the Node binding (`simplex.node` exports eight functions and that is not one of
them), so the oracle was the documented one: boot the core against a throwaway database, create
a group, send each candidate, read `chatItem.formattedText`. The full constructor list was also
read out of the DLL's JSON tag table: `unknown, phone, email, memberName, mention, commandStr,
command, nameInfo, simplexName, smpHosts, simplexUri, linkType, simplexLink, linkUri, showText,
hyperLink, uri, color, colored, small, secret, snippet, strikeThrough, italic, bold`.

**Colour, verified against the running parser (CCB-S3-006 §6).** `!<n> text!` where `n` is
a DIGIT, or the colour name spelled out. Only six indices exist:

| Index | Name form | Colour |
|---|---|---|
| `!1 …!` | `!red …!` | red |
| `!2 …!` | `!green …!` | green |
| `!3 …!` | `!blue …!` | blue |
| `!4 …!` | `!yellow …!` | yellow |
| `!5 …!` | `!cyan …!` | cyan |
| `!6 …!` | `!magenta …!` | magenta |

`!0`, `!7`, `!8`, `!9`, `!black` and `!white` produce NO formatting at all — the text and
the delimiters are shown literally. `!- text!` is the separate `small` format.

Cinderella's shipped copy uses **no colour**. Six indices with no theme guarantee is a weak
basis for meaning, and the briefing's own instruction was to use it sparingly and never
decoratively; bold, italic and separators carry the whole layout instead. The mapping is
recorded here so a future decision to use it starts from fact rather than a guess.

**How this was established.** Two independent methods, in agreement (CCB-S3-003):

1. The embedded 6.5.4 core was booted against a throwaway database and asked to parse each
   candidate string; the core's own `chatItem.formattedText` was read back. Note the oracle is
   `chatItem.formattedText`, a SIBLING of `content` — `content.msgContent` echoes the raw text
   unchanged and tells you nothing about parsing.
2. The parser source `Simplex.Chat.Markdown` at tag `v6.5.4` (matching the GHC symbols in the
   shipped `libsimplex.dll`) and its test suite were read.

**Now consumed for the archive (CCB-S3-025).** The public stream renders this formatting rather than
printing the delimiters. Capture stores the whole `AChatItem` in `raw_json`, so `chatItem.formattedText`
(the runs, a sibling of `content`) is already present on every row; `published_messages` (migration 019)
derives a compact `formatted_text` (`{f: <Format.type or null>, t: <run text>}[]`) from
`raw_json -> 'chatItem' -> 'formattedText'` on read, and `src/web/front/render.ts` maps each run to a
whitelisted tag (`bold`→`<strong>`, `italic`→`<em>`, `strikeThrough`→`<s>`, `snippet`→`<code>`,
`small`→`<small>`, `secret`→a CSS spoiler), escaping every run's text. Formats that are links/mentions/
etc. render as plain text (links are already surfaced as separate link cards). The derivation reads only
the message's OWN runs (never the quoted item or profile) and is nulled by the view whenever a bot
message's name-redaction applies — see security.md §9b.

**The decisive observation.** `x **dbl** and *sgl* y` parses to
`[{"text":"x **dbl** and "},{"format":{"type":"bold"},"text":"sgl"},{"text":" y"}]` — the
single-asterisk word became bold while the double-asterisk word survived as literal text,
asterisks included. `**bold**`, `__ital__` and `~~strike~~` all parse to *no formatting at all*.

Boundary rules that matter when writing copy, all observed directly:

- Multi-word spans work: `*two words*` is bold.
- Whitespace just inside a delimiter kills the span: `* bold *` is literal.
- Punctuation immediately after a closing delimiter is fine: `*ja*,` and `*Cinderella*.` both
  format. (Every shipped string was run through the real parser before release.)
- Underscores inside a word do not italicise, so `snake_case` is safe.
- A **paired** delimiter in a member's display name will format: a member called `#Robin#`
  would render as a spoiler span. `sanitizeDisplayName` in `src/interaction/reply.ts` strips
  `*`, `~`, `` ` `` and `#` from names used in the mention prefix for exactly this reason.

`scripts/verify-interaction.ts` fails if any shipped persona string, retort or prefix template
contains a doubled delimiter, so this cannot silently regress.

## 3c. Outbound replies: a SimpleX reply by default (CCB-S3-003, turned round by CCB-S6-050)

Since D-315 `quote` is the default and nothing is exempt from it: questions about consent, the
confirmations of slash commands and nickname retorts are replies too. What follows is how the
choice is made; the history of the default is in D-033 and D-315.

Two SDK calls produce visibly different messages in the group:

- `apiSendTextMessage(chatInfo, text)` with no `inReplyTo` — a **normal group message**.
- `apiSendTextReply(chatItem, text)` — a **quoting reply**: SimpleX repeats the quoted
  message above the answer.

Until CCB-S3-003 every reply used the second form, so each answer carried a copy of the
member's message. In the live group that meant 30 of the bot's 33 sent items were quoting
replies (the only exceptions being the join welcome and two avatar-flush markers), which read
as duplicated, assembled noise to members not part of the exchange.

Both the interaction engine and the slash-command handler now go through one transport,
`sendToChat` (`src/bot/send.ts`), which picks the call from a single boolean. The choice is
made by `formatOutbound` (`src/interaction/reply.ts`) from the admin `replyMode` setting:

| Mode | Transport | Text |
| --- | --- | --- |
| `plain` | `apiSendTextMessage` | the reply body |
| `mention` | `apiSendTextMessage` | `<name>, ` + the reply body |
| `quote` (default) | `apiSendTextReply` | the reply body |

**Nickname retorts never carry a name prefix** (a retort is a snub, not an address). If the chat reference is somehow missing, `sendToChat`
falls back to the quoting form rather than dropping the message — cluttered is recoverable,
an unsent consent confirmation is not.

## 3d. Market data: the instance's only outbound calls (CCB-S3-004)

Everything else Cinderella does is inbound. The Crypto Prices plugin adds the only EGRESS, to
whichever of three providers is configured.

- **What leaves the host:** a canonical asset id (or a chain and contract address) and a
  currency code. No member id, no message text, no group identity. When a word has no pin yet,
  the WORD that was asked about, or the contract address a member wrote, is what the providers
  are asked for (CCB-S6-026 states it; the word was sent before that too).
- **The size of a match** is one more read per resolution (CCB-S6-026): CoinGecko
  `/coins/markets`, CoinMarketCap `/v2/cryptocurrency/quotes/latest` with the matched ids.
- **Attribution is a licence term.** CoinGecko requires "Powered by CoinGecko" and
  CoinMarketCap requires "Data provided by CoinMarketCap.com" wherever their data is shown.
  A group chat has no footer, so the credit is appended to the reply and names the provider
  that ACTUALLY answered — after failover that is not necessarily the first one tried.
  Dexscreener requires no attribution.
- **Caching rights, read from the current terms rather than assumed:** CoinGecko permits
  caching but requires a refresh at least daily, which the cache enforces as a per-provider
  ceiling; CoinMarketCap carves caching out of its storage ban; Dexscreener's terms are silent,
  so its data is treated as transient by policy.
- **Responses are not trusted:** a bad status, a timeout, a missing price, or a cross rate with
  only one leg is a failure, never a zero and never a stale value beyond the TTL.
- **Chain-scoped lookups are mandatory for on-chain sources.** Forked chains reuse contract
  addresses — Ethereum and PulseChain HEX share one — so an address-only query can return
  another chain's price with no error.
- **Keys are stored encrypted** in the plugin's settings row and never rendered back, logged,
  or written to an audit entry.

## 3e. Her own sends come back as chat items, and that is how they are archived (CCB-S3-007)

`apiSendTextMessage` and `apiSendTextReply` both return `T.AChatItem[]` — the items the
core created for the send, not an acknowledgement. The fields capture relies on:

| Field | Meaning |
|---|---|
| `chatItem.chatDir.type === 'groupSnd'` | sent by us in this group (received items are `groupRcv`) |
| `chatItem.content.type` | `sndMsgContent` for a send; `rcvMsgContent` for a receipt |
| `chatItem.meta.itemId` | the id in-group deletion events refer to — persisted as `group_msg_id` |
| `chatItem.meta.itemTs` | the send timestamp: when the sender's server took the message |
| `chatItem.meta.createdAt` | when this core stored it, which is when it arrived |
| `chatInfo.groupInfo.membership.memberId` | **the bot's own stable member id in that group** |

That last one matters: her archived rows carry a real group member id, not a sentinel
string. Nothing keys off it — `is_bot` is what the derivation tests — but it means her rows
are traceable the same way everyone else's are, and an in-group deletion of one of her
messages reaches it through the ordinary deletion events, which are not direction-filtered.

A send returns an ARRAY, and capture iterates it: each item is its own `group_msg_id`.

## 3f. Native bot command menu — available in the SDK, not applicable to a group bot (CCB-S3-010 §2c)

`simplex-chat` 6.5.4 DOES expose the command-menu capability the Rust bot uses. Verified in the
type and SDK sources, not assumed:

- `T.ChatBotCommand` = `Command { keyword, label, params? }` | `Menu { label, commands[] }` — a flat
  command or a submenu, exactly the Rust shape.
- It is registered as a PROFILE PREFERENCE: `bot.run({ options: { commands } })` writes
  `profile.preferences.commands` and marks the profile `peerType: "bot"` (`bot.js` `mkBotProfile`).
  Cinderella already runs `useBotProfile: true` with `commands: []`, so it is one option away.
- Reception is plain text: `util.ciBotCommand` matches `/keyword params` with a regex. The menu is a
  CLIENT-SIDE compose affordance — a client reading a bot contact's `preferences.commands` renders a
  menu and sends `/keyword` as ordinary text.

**Why it is not in use.** The menu is a DIRECT-CONVERSATION feature: it renders in the compose bar of
a 1:1 chat with the bot. Cinderella runs `createAddress: false` — she has no contact address, and
members interact with her only IN THE GROUP, where there is no per-bot compose menu. Registering
commands on her profile would set a menu no member could reach. `commands` also exists on
`GroupPreferences`, but that is set by the group owner via `apiUpdateGroupProfile`; Cinderella is a
member, and changing a neighbour-owned group's profile is exactly the additive-only line the deploy
rules draw.

**What was built instead.** `buildCommandMenu()` in `src/interaction/help.ts` produces
`ChatBotCommand[]` from the SAME active catalog as the text help. It is not wired to a live surface,
but if Cinderella is ever given a direct-chat surface, enabling the menu is one line —
`options.commands: buildCommandMenu(activeIntentList())` — and it already reflects exactly what is
enabled. The text help is the surface members actually have.

## 3g. SimpleX supplies link-preview title AND thumbnail (CCB-S3-014)

A `link`-type message carries `msgContent.preview: LinkPreview { uri, title, description, image }`.
The `image` is a base64 thumbnail the SENDER's client generated. Cinderella previously kept the
title and description but dropped the image; it now keeps the image too and PREFERS it — decoding
the base64 and serving it locally means not one byte leaves our network for a video card. A
server-side fetch of the provider thumbnail is the fallback only when the wire carried no image
(a URL pasted in a text message, or a sender whose client made no preview). So yes, SimpleX
supplies the preview data, and yes, we use it.

## 4. There is no private per-member channel — consent is group-only, and confirmations are public

The outline references "the member-support scope as the only private per-member channel." **That channel is not implemented in the current code.** This is a Season 2 concept, not present in the codebase.

Evidence:

- `parseGroupMessage` discards every non-group item (`src/capture/message.ts:119-123`), so no direct/DM message ever reaches consent handling.
- A grep of `src/` finds no member-support scope, no `directRcv` handling, and no direct-contact message path (the only `src/` hit for any of these terms is `createAddress: false`). The only `contactConnected`/`contactDeletedByContact` handlers are the SDK's own log lines (`node_modules/simplex-chat/src/bot.ts:143-148`); the bot deliberately creates no contact address (`createAddress: false`, `src/bot/client.ts:92`).
- The confirmation reply is sent with `apiSendTextReply(msg.raw, text)` (`src/consent/commands.ts:63`), where `msg.raw` is the original **group** chat item. So the `/publish` / `/unpublish` acknowledgements (`UNPUBLISH_REPLY`, `FAILURE_REPLY` in `src/consent/commands.ts`, and since CCB-S6-056 the question `/publish` asks) are posted **into the group, visibly to everyone** — they are not private DMs.

> Divergence, explicit: outline says a private per-member support channel is the mechanism; the code has **no private per-member channel at all**. Consent is entirely group-scoped, and even the consent confirmations are public group replies. Treat "member-support / private DM" as _planned / not yet implemented_.

> **Updated by CCB-S3-016 (see §8a).** "No private channel" is true of the CODE, not the SDK: the member support scope IS exposed by `simplex-chat` 6.5.4 and is reachable by a group-only bot. It is still not *built*, but it is available — the capability audit in §8 is the corrective.

**CCB-S3-002 inherits this constraint.** The briefing asks for personal answers (`STATUS`,
undo detail) to be kept out of the public group "where a private channel exists". None does,
so the rule's fallback applies: those answers are kept **short**. `STATUS` is a single line
with two counts and no message content, and the undo reply states only that something was
undone. Every natural-language reply, like every slash-command confirmation, is a public group
reply. Reply rate limits (per member and per chat, `src/interaction/state.ts`) exist because
that publicness makes flooding a group through her a real risk.

## 5. SimpleX has no persistent user identity — consent is bound to a stable-but-not-durable member id

SimpleX does not give a member a durable, cross-session identity. A member who leaves and rejoins a group is issued a **new** group member id. Cinderella's schema is designed around exactly this.

`migrations/002_consent.sql:1-13` binds consent to the **stable group member id** (`consent.member_id TEXT PRIMARY KEY`, line 7), never the display name (which can collide across members and is mutable). The migration's own comment states the consequence directly: "A member who leaves and rejoins gets a new member id, so consent does not carry over — that is intended (fresh consent on rejoin)." (`migrations/002_consent.sql:3-4`)

Consequences that follow from this, all visible in code:

- **No durable bans / no durable identity.** Because the id is regenerated on rejoin, there is no stable handle to ban or to carry consent across a leave/rejoin. Consent is intentionally re-requested.
- **The id is used everywhere consent matters.** Capture records `senderMemberId` from `member.memberId` (`src/capture/message.ts:137`, and the field is documented "Stable group member id (NOT the display name)" at `message.ts:46`). The consent handler records opt-in/opt-out against `msg.senderMemberId` (`src/consent/commands.ts:83`, `87`), and the publish-state view joins `messages.sender_member_id` to `consent.member_id` (`migrations/002_consent.sql:35`).
- **Publication is derived, forward-only.** The `message_publish_state` view (`migrations/002_consent.sql:21-35`) computes `published` live from: not deleted, a consent row exists, `revoked_at IS NULL`, and `sent_at >= opted_in_at`. Opt-in timestamps use the group-message clock domain (`opted_in_at` is the `/publish` message's timestamp, per the column comment at `migrations/002_consent.sql:8-10`), so "from the moment you say yes, forward only" is enforced at the id+timestamp level, not by a stored flag.

## 6. Public archive front — the embed/host wire contract (CCB-S2-003)

Not SimpleX wire, but the outward HTTP/embedding contract the public front commits
to (so hosts, crawlers, and later briefings can rely on it):

- **iframe auto-height.** The embed page posts `{ cinderellaEmbedHeight: <px> }` to
  `window.parent` on `load`/`resize` (and via `ResizeObserver`), and again after a
  live-update DOM swap (CCB-S2-006), matching the Season 1 snippet's listener that
  filters on `e.origin === publicOrigin` and `e.data.cinderellaEmbedHeight`
  (`src/web/views/embeds.ts:24-30`, `src/web/front/render.ts` `HEIGHT_SCRIPT` /
  `LIVE_SCRIPT`).
- **URL-driven, crawlable filter state.** Filtering/search is expressed as query
  params on `GET /embed/:id`: `type` (one of text/image/video/voice/link/file),
  `since`/`until` (`YYYY-MM-DD`, interpreted UTC), `q` (full-text), `page`. Each is
  honoured only if the instance enables that filter; the canonical URL echoes the
  active params, so filtered/searched views are shareable and indexable.
- **Media URL scheme.** A published item's media is addressed as
  `GET /embed/:id/media/:messageId` — resolved through `published_messages` every
  request (never a raw path), `404` when not published. Images and video render inline
  (`content-disposition: inline`); files download. The route honours HTTP **byte-ranges**
  (CCB-S2-008): it always sends `Accept-Ranges: bytes`, and a `Range` request gets a
  `206` with `Content-Range` (satisfiable) or `416` (not) — required for inline `<video>`
  on WebKit and for seeking. The consent check runs before the range branch, so an
  unpublished id `404`s regardless of a `Range` header.
- **Inline video + embed snippet (CCB-S2-008).** Video is a native
  `<video controls preload="metadata" playsinline>`; a Download button (and the native
  download control) appear only when the instance's `player.showDownload` is on, else the
  player carries `controlsList="nodownload"`. The copy-paste host snippet's iframe now
  carries `allow="fullscreen" allowfullscreen` so the fullscreen button works cross-origin,
  and the page re-posts `{cinderellaEmbedHeight}` on `loadedmetadata`/`fullscreenchange`.
- **SEO payload.** The page head emits schema.org JSON-LD as a `@graph`
  (`WebSite`, `Organization`, and an `ItemList` of `DiscussionForumPosting`), plus
  Open Graph / Twitter Card tags; `<` is escaped to `<` so message text cannot
  break out of the `<script type="application/ld+json">` block.
- **SEO artifact endpoints (CCB-S2-004).** All consent-gated, all off the instance
  `seo` config:
  - `GET /embed/:id/sitemap.xml` — `<urlset>` of public front URLs (base, pagination,
    per-type filters) with `<lastmod>` from the newest published `sent_at`; empty when
    the instance is `noindex`.
  - `GET /sitemap.xml` — origin `<sitemapindex>` referencing the marketing-site sitemap
    (`/sitemap-site.xml`, CCB-S2-012) + every instance sitemap.
  - `GET /robots.txt` — since CCB-S2-012, `Allow: /` with explicit `Disallow:` for each
    admin surface, `Sitemap: {origin}/sitemap.xml` (§7).
  - `GET /embed/:id/feed.xml` — RSS 2.0 of published items (linked from the page head
    as `rel="alternate" type="application/rss+xml"`).
  - `GET /embed/:id/og.png` — a 1200×630 PNG social preview (SVG rasterized via
    `sharp`), only when `seo.og.autoImage` is on.
  - JSON-LD `@graph` is toggle-driven: WebSite+SearchAction, Organization,
    CollectionPage+BreadcrumbList wrapping an ItemList of the configured posting type
    (`DiscussionForumPosting` / `Article` / `SocialMediaPosting`), plus
    ImageObject/VideoObject on media items.
- **Theme sync contract (CCB-S2-005).** The front persists the visitor's theme in
  `localStorage['sg-theme']` (`'light'`/`'dark'`) — the SAME origin-scoped key the
  operator's site uses, so the stream and site stay in sync. `data-theme` on `<html>`
  is the switch (default `dark`); a no-flash `<head>` script applies the stored value
  before paint (and honours `prefers-color-scheme` for `mode: auto`); `<meta
name="theme-color">` is `#050A12` (dark) / `#FAFBFD` (light), updated on toggle.
- **Live auto-update + infinite-scroll contract (CCB-S2-006/007).** An open page keeps
  itself current AND pages the archive without a manual refresh, via consent-gated
  endpoints keyed by the SAME query params as the page (so the filtered view stays
  live), all reading `published_messages`:
  - **Cursor**: an opaque base64url of `"<sent_at::text>|<id>"` (full precision). SSR
    emits it on each card (`data-cursor`) and the next-page cursor on `#stream-list`
    (`data-next-cursor`, plus `data-has-more`, `data-at-top`, `data-window-cap`,
    `data-page-size`, `data-hash`, `data-poll`). A malformed cursor → `400`.
  - `GET /embed/:id/page?cursor=<c>&dir=older|newer` → `{ "html": "<li…>…", "nextCursor":
"<c>|null", "hasMore": <bool> }`. `html` is the bare card sequence (reuses the SSR
    renderer). `older` pages down (strictly older); `newer` pages up (newest-first).
    `cache-control: no-store`.
  - `GET /embed/:id/state?cursor=<bottom>&top=<top>` → `{ "hash": "<16-hex>", "ids":
[<band ids>], "hasNewer": <bool> }` over the loaded band `[bottom, top]` inclusive.
    Ids + hash only (never bodies/media), `cache-control: public, max-age=5`. Without a
    cursor it falls back to the legacy page-1 window (empty-view use).
  - The client (`STREAM_SCRIPT`) auto-loads older on scroll (IntersectionObserver),
    windows the DOM (height-preserving top spacer), polls `state` every ~18s to sweep
    recalled ids + prepend new head publishes, re-posts iframe height after every
    mutation, and **pauses while `document.hidden`**. `/page` + `/state` sit in SEPARATE
    per-IP rate-limit buckets. A recalled id vanishes (media `404`s) within one interval.
  - **Crawlable deep pages**: `<link rel="prev"/"next">` in `<head>` (range-gated,
    canonicalBase-consistent) alongside the unchanged `?page=N` SSR pages + sitemap.
  - The CCB-S2-006 `/fragment` route + wholesale swap are REMOVED; SSE
    (`/embed/:id/events`) remains a recorded future upgrade.
- **Content report contract (CCB-S2-009).** `POST /embed/:id/report` — a plain same-origin
  `<form>` POST (fields `msg`, `reason` ∈ {illegal, spam, copyright, other}, optional `note`),
  no CSRF/session (the one exempt mutating public-front route). Always answers with a neutral
  `303` → `?reported=1` (whether stored, deduped, or gated), so it is never an existence/publication
  oracle; `400` only for a reason outside the enum, `403` for a `Sec-Fetch-Site: cross-site`
  submission or over the per-IP rate limit. A report never changes publication (visible-until-review).
  The confirmation banner renders on the follow-up `GET /embed/:id?reported=1`.

## 7. Public marketing site — routing & i18n wire contract (CCB-S2-012, moved under D-089)

> **This contract is no longer served by this repository's process.** The marketing site
> is its own service on `127.0.0.1:8788` (**D-089**) and the wire contract below is now
> maintained there. It is kept here because it is still an accurate description of what
> that service serves, and because the *edge* that routes to it is configured from this
> repository's `deploy/` directory. The domain root on the CONSOLE origin now redirects
> to `/dashboard`, not to `/<lang>`.

The domain root of the marketing origin is a public SSR site (`src/pages/` in the site
repository), separate from `/embed` and the admin. Routes and the language contract:

- `GET /` → `302` to `/<lang>`, where `<lang>` is the persisted `cin-lang` cookie if a
  supported locale, else the first supported `Accept-Language`, else the default (`en`).
  `cache-control: no-store`.
- `GET /<lang>` → the localized landing page; `GET /<lang>/<slug>` → a localized page
  (built pages render content; the not-yet-built ones render a `noindex` "coming soon"
  stub — never a 404; an unknown slug is a `404`). One static route per **loaded** locale
  (`locales/<code>.json`), so adding a language is a file, not code.
- **Language persistence.** Serving any `/<lang>*` page sets `cin-lang=<lang>`
  (`HttpOnly`, `SameSite=Lax`, `Path=/`, 1-year) — a functional/essential cookie, no
  consent required (like the theme).
- **SEO head.** Per page: `<title>`, meta description, `<link rel="canonical">`,
  `hreflang` alternates for every locale + `x-default`, Open Graph + Twitter (per-locale
  `og:locale`), and JSON-LD `@graph` = Organization + WebSite + SoftwareApplication (stable
  `@id`s cross-linked by `publisher`). Home is `index, follow`; thin stubs `noindex, follow`.
- `GET /sitemap-site.xml` → `<urlset>` of the indexable pages, one `<url>` per locale each
  carrying `xhtml:link rel="alternate"` hreflang entries; referenced from the origin
  `/sitemap.xml` index. `cache-control: public, max-age=3600`.
- **Headers** (`applySiteHeaders`): the same nonce CSP as the archive front but
  `frame-ancestors 'none'` + `X-Frame-Options: DENY` (non-embeddable), indexable,
  `cache-control: no-store` (per-request nonce). No mutating routes.
- **Theme sync.** Reuses the same `localStorage['sg-theme']` key + `data-theme`/no-flash
  contract as §6 (shared via `src/web/theme.ts`).
- **Consent-gated add-ons (D-025).** When the operator enables analytics AND the cookie
  banner, an inline nonce'd bootstrap shows the banner and, only on `cin-consent=granted`
  (localStorage), injects the operator's analytics `<script src>`; the analytics origin is
  added to `script-src`/`connect-src`. With the banner off, nothing loads. Social share is
  script-free `<a>` links to each network's share endpoint (title + canonical URL params).

## 8. SDK capability inventory (CCB-S3-016)

Verified against **`simplex-chat` 6.5.4** and **`@simplex-chat/types` 0.8.0** — the versions in
`package.json` and `node_modules`, read directly, not from memory or external docs. Each row is
one of three states: **usable** (exposed by the TS SDK and reachable from Cinderella's group-only,
`createAddress: false` posture), **core-only** (present in the chat core / command protocol but not
surfaced by the TS wrapper — the class of gap that produced the command-menu surprise), or
**absent**. "Enables" is what it would buy Cinderella, for planning — nothing here is built.

Evidence paths are inside `node_modules/@simplex-chat/types/dist/` (`t/…` = `types.d.ts`,
`e/…` = `events.d.ts`, `tj/…` = `types.js`) and `node_modules/simplex-chat/dist/` (`a/…` =
`api.d.ts`, `aj/…` = `api.js`).

### 8a. Priority answer — the member support scope IS reachable (contradicts §4's framing)

**The member support scope ("Chat with admins", GC­S­Member­Support, ≥6.4.1) is exposed by the TS
SDK at 6.5.4 and is a real private per-member channel.** §4 above says "there is no private
per-member channel"; that is true of the *code as built* but not of the *SDK*, and this section is
the correction. Cinderella can reach it without any contact address.

Established, with evidence:

- **Send into a member's support scope — USABLE.** `ChatRef` carries `chatScope?: GroupChatScope`
  (`t:1032-1035`), and `GroupChatScope.MemberSupport` carries `groupMemberId_?` (`t:1659-1662`).
  `apiSendMessages` / `apiSendTextMessage` accept a `ChatRef` (`a:198,203`) and pass it straight
  through (`aj apiSendMessages`: `"chatType" in chat ? chat : …`). `ChatRef.cmdString` appends the
  scope (`tj:66`), and for member support that serialises to **`(_support:<groupMemberId>)`**
  (`tj:146`). So a send to `{ chatType:'group', chatId:G, chatScope:{ type:'memberSupport',
  groupMemberId_:M } }` targets member M's private support chat. A send with no `groupMemberId_`
  targets the moderators' shared support view.
- **Receive from it — USABLE, via the ordinary stream.** A received item's `chatInfo` is
  `ChatInfo.Group` which carries `groupChatScope?: GroupChatScopeInfo` (`t:977-978`), and
  `GroupChatScopeInfo.MemberSupport` carries `groupMember_?` (`t:1672-1673`). There is **no
  dedicated support event** — support messages arrive on the same `newChatItems` event as group
  messages, distinguished only by `chatInfo.groupChatScope` being present.
- **How capture tells them apart, and how to exclude them — CONCRETE.** `parseGroupMessage`
  (`src/capture/message.ts`) today reads `chatInfo.groupInfo` and does **not** inspect
  `groupChatScope`. So a support-scope message would today be captured and treated as an ordinary
  group message — and could be published. The exclusion point is exact: **if
  `aChatItem.chatInfo.type === 'group' && chatInfo.groupChatScope` is present, the item is
  support-scoped and must never be archived or published.** This must be added before anything is
  built on the scope.
- **Which role — moderator is very likely sufficient, unverified at the boundary.** SimpleX shows
  member support chats to admins/moderators; Cinderella is already a moderator. The TS types do not
  encode the required role (role checks are core-enforced), so the exact minimum is a live-test
  question, but nothing in the surface blocks a moderator.
- **Initiate vs reply-only — UNRESOLVED, needs a live test.** The SDK lets you *construct* a send
  to a specific member's support scope (`groupMemberId_`), so the wrapper does not restrict
  initiation. Whether the **core** delivers a moderator-initiated *first* message to a member who
  has not opened "Chat with admins" is not determinable from the TS types and must be tested live.
  **This is the single most consequential open question in the audit**, because it decides whether
  private *onboarding* is possible or whether the private channel is reply-only.
- **Enumerating open support chats — USABLE.** `GroupMember.supportChat?: GroupSupportChat`
  (`t:1805`) carries `unread`, `memberAttention`, `mentions`, `lastMsgFromMemberTs` (`t:1917-1923`).
  Reading the member list (`apiListMembers`, `a:278`) tells you which members have an open support
  chat and which are waiting, with no dedicated command.

**Consequences.** If initiation works: private onboarding (a consent walk-through in DM), private
`STATUS` replies (a member's counts kept out of the public group), and private moderation notices
("your message was removed, here is why") all become possible — and CCB-S3-002's "keep personal
answers short because everything is public" constraint could be relaxed *for opted-in members who
have a support chat*. If it is reply-only, all of that is still possible but only after the member
opens the support chat first. Either way, the capture-side exclusion above is a prerequisite so
nothing private ever reaches the public archive.

### 8b. Capability table

| Capability | Status | Evidence | Enables |
|---|---|---|---|
| **Messaging** | | | |
| Send text / image / video / voice / file / link | usable | `apiSendMessages` + `ComposedMessage{msgContent,fileSource}` (`a:198`, `t ComposedMessage`) | already used for her replies |
| Formatting (single-delimiter markup, colour map) | usable | documented §3b, §3d | already used |
| Edit her own message | **used** (CCB-S5-032) | `apiUpdateChatItem` (`a:213`), wired as `updateGroupItemAsOwner` | the bridge propagates a channel edit into the copy in place |
| Delete her own message | **used** (CCB-S5-032) | `apiDeleteChatItems` with `CIDeleteMode.Broadcast`, wired as `deleteGroupItemsBroadcastAsOwner` (Internal mode was already the consent-erasure path) | the bridge withdraws a deleted channel post from the group, for everyone |
| Reply / quote | usable | `apiSendTextMessage(…, inReplyTo)` (`a:203`); already used | pairing answers to questions in-chat |
| Forward | **core-only** | no `apiForward*` in the SDK; the core knows forwarding (error `invalidForward`, `t:890`) — reachable only by a raw `sendChatCmd` string | re-post an archived item; low priority |
| **Reactions** | | | |
| Add / remove an emoji reaction | **core-only** | The SDK wrapper is defective in **both** directions — `apiChatItemReaction` (`a:228`) tests the response against `"chatItemsDeleted"` and throws on success, and its declared return type is wrong. Reachable only by a raw `sendChatCmd` accepting `chatItemReaction`. See **D-086** | 👍 a member's message; a lightweight "seen/heard" ack |
| Read reactions others add | usable, subscribed | `chatItemReaction` event (`e ChatItemReaction{added,reaction}`), counted for members who opted in (D-278) | react-to-react; sentiment/among-members signal |
| Emoji set constrained? | core-enforced | `MsgReaction.Emoji{emoji:string}` (`t`) is an *unvalidated string* in the SDK; the core restricts to its known set and returns `MsgReaction.Unknown` otherwise | must send only known emoji; the SDK will not catch a bad one |
| **Moderation** | | | |
| Delete another member's message (for everyone) | usable | `apiDeleteMemberChatItem(groupId,itemIds)` (`a:223`) — already the moderation-takedown primitive | remove illegal/abuse content |
| Delete for self vs for everyone | usable | `CIDeleteMode`: `broadcast` (everyone) vs `internal` (self) (`t:334`) | choose visibility of a takedown |
| Delete several / all-from-one-member | usable | `apiDeleteChatItems` takes an id array; `apiRemoveMembers(…, withMessages:true)` (`a:268`) removes a member AND their messages | bulk cleanup; ban-and-purge |
| **Member management** | | | |
| Read member list, roles, join times | usable | `apiListMembers` → `GroupMember{memberRole,memberStatus,createdAt,supportChat}` (`a:278`) | a real member roster; detect who is pending |
| Remove a member | usable | `apiRemoveMembers(groupId,ids,withMessages?)` (`a:268`) | eject a spammer |
| Change a member's role | usable | `apiSetMembersRole(groupId,ids,role)` (`a:258`); roles: relay/observer/author/member/moderator/admin/owner (`t GroupMemberRole`) | promote a trusted member; demote |
| Block a member for all (= mute) | usable | `apiBlockMembersForAll(groupId,ids,blocked)` (`a:263`) | silence without ejecting |
| **Member admission (knocking)** | | | |
| See pending members | usable | `apiListMembers` + status `pending_approval` / `pending_review` (`t GroupMemberStatus`) | a moderation queue |
| Accept a pending member | usable | `apiAcceptMember(groupId,memberId,role)` (`a:253`) | admit after a check |
| Reject a pending member | usable (via remove) | `apiRemoveMembers`; status `rejected` exists; no dedicated `apiRejectMember` in the SDK | decline an applicant |
| Interact before admission | **core-only / untested** | a pending member surfaces as `newMemberPendingReview` (an in-band group event, `t:2505`); talking to them before admission would use the support scope — see 8a | private vetting before letting someone in |
| Set knocking review criteria | usable (owner) | `GroupProfile.memberAdmission?: GroupMemberAdmission{review}` via `apiUpdateGroupProfile` (`a:288`) | require review to join |
| **Group management** | | | |
| Read / change group profile, description, welcome, preferences | usable (owner) | `apiUpdateGroupProfile(groupId,GroupProfile)` (`a:288`); `GroupProfile{description,groupPreferences,memberAdmission,publicGroup}` (`t`) | edit the welcome; set the command menu (§3f) via `groupPreferences.commands` |
| Create / revoke a join link, set its role | usable (admin) | `apiCreateGroupLink` / `apiSetGroupLinkMemberRole` / `apiDeleteGroupLink` (`a:293,298,303`) | issue and rotate invite links |
| Add a member by contact | usable but N/A | `apiAddMember(groupId,contactId,role)` (`a:243`) needs a *contact*; Cinderella has none (`createAddress:false`) | not useful without a contact surface |
| **Profile** | | | |
| Display name, image; propagation | usable | `apiUpdateProfile` (`a:414`); updates reach groups on the next group send (§2) | already used for the avatar |
| Bot profile flag / command menu | usable, **not applicable** | `peerType:'bot'` + `preferences.commands`; direct-chat only — see §3f | dead surface for a group bot |
| **Files** | | | |
| Receive (download) a file | usable | `apiReceiveFile(fileId)` (`a:233`); XFTP behaviour per §Appendix; already used | media capture |
| Send (upload) a file | usable | `ComposedMessage.fileSource` on `apiSendMessages` (`t`) | send a generated image/report |
| Cancel a transfer | usable | `apiCancelFile(fileId)` (`a:238`) | abort a stuck receipt |

### 8b-bis. The onboarding events, by their real names (CCB-S4-024/025, D-128/D-129)

Written out because a plausible-sounding wrong name cost a briefing. Step three's pair was
then established the same way, from the union rather than from a guess, before its listener
was written.

| What | The real event tag | Where the id is | Where the rest is |
|---|---|---|---|
| A contact request arrives | **`receivedContactRequest`** | `ev.contactRequest.contactRequestId` | `ev.contactRequest.profile.displayName`, `localDisplayName` as fallback |
| The contact comes up | **`contactConnected`** | `ev.contact.contactId` | `ev.contact.localDisplayName` |
| A group invitation arrives | **`receivedGroupInvitation`** | `ev.groupInfo.groupId` | `ev.contact` is the inviter; `ev.memberRole` is the role OFFERED, `ev.fromMemberRole` the inviter's own |
| The membership comes up | **`userJoinedGroup`** | `ev.groupInfo.groupId` | `ev.groupInfo.membership.memberRole` is the role actually HELD; `ev.hostMember` is the host |

`contactRequest` is **not an event tag at all.** It is a `ChatInfo` kind, which is why it
appears in `util.js`'s `chatInfoName` switch (`case "contactRequest": return \`request from
@...\``) next to `direct`, `group`, `local` and `contactConnection`. Reading that switch as
a list of event names is the trap; `CEvt.Tag` is the authority, and
`verify:runtime-host` now checks every subscribed tag against it.

The accept command is `apiAcceptContactRequest(contactReqId)` and the join command is
`apiJoinGroup(groupId)`, which returns `T.GroupInfo`. **Neither takes a user id**, so both
execute as the active profile and must go through the scheduler (D-127, D-129). Contrast
the address step, whose `apiCreateUserAddress(userId)` does take one.

`ev.memberRole` on the invitation and `membership.memberRole` after the join are **two
different facts**, and neither is the operator's expected role. See D-129.

### 8c. Events — the full set, and what she ignores

The SDK can deliver every event in `ChatEvent` (`events.d.ts:2`). Cinderella subscribes to
`newChatItems`, `chatItemUpdated`, `chatItemsDeleted`, `groupChatItemsDeleted`, `groupUpdated`,
`userJoinedGroup`, the file events (`rcvFileComplete/Error/Warning`), the send-side file events
(`sndFileCompleteXFTP`, `sndFileError`, `sndFileWarning` — the D-224 delivery watches,
`src/bot/runtime/host.ts:322-344`), the member-arrival events for the welcome plugin
(`joinedGroupMember`, `connectedToGroupMember`, `joinedGroupMemberConnecting`,
`host.ts:374-376`; `connectedToGroupMember` fires once per EXISTING member when SHE joins, so
`joinedGroupMember` is the greeting trigger — the D-209 grammar, recorded in
`src/plugins/welcome/trigger.ts:8-9`), and, for onboarding, `receivedContactRequest` and
`contactConnected`. (This list said she ignored `joinedGroupMember` until the Season 5 close;
the welcome plugin, CCB-S5-041, had subscribed it and this section was not updated with it.)
Notable events she does **not** listen to, and what each would enable:

- `chatItemReaction` — a member reacted; enables reading reactions (8b).
- `groupMemberUpdated`, `memberRole`, `memberBlockedForAll` — a member's profile/role/block
  changed; enables keeping a live roster and reacting to moderation by others.
- `deletedMember`, `leftMember` — someone left or was removed; enables tidy "member left" handling
  and consent cleanup (their id is now gone — see §5).
- `chatItemsStatusesUpdated` — delivery/read receipts; enables knowing a reply was seen.
- `receivedGroupInvitation`, `sentGroupInvitation`, `groupLinkConnecting` —
  the join lifecycle; enables onboarding hooks.
- `hostConnected` / `hostDisconnected` / `subscriptionStatus` — transport health; enables a real
  connectivity indicator on the dashboard instead of inferring it.

### 8d. Gaps: present in the core, not surfaced by the TS SDK

The command-menu surprise (§3f) came from exactly this gap, so it is called out separately:

- **Native command menu** — in the SDK types but a direct-chat affordance, unreachable for a
  group-only bot (§3f). *Available-but-not-applicable.*
- **Forwarding** — the core supports it (the `invalidForward` error exists) but there is no
  `apiForwardChatItems` wrapper. Reachable only by composing a raw command string through
  `sendChatCmd`. *Core-only.*
- **Reject-a-member** as a first-class op — only remove/`rejected`-status; no `apiRejectMember`.
- **Reaction emoji validation** — the allowed set lives in the core, not the SDK, so the wrapper
  will happily send an emoji the core then rejects.

### 8e. The findings that most change what Cinderella could become

1. **A private per-member channel exists and is reachable** (8a). This is the headline, and it
   overturns §4's "no private channel at all." Private onboarding, private status, and private
   moderation notices move from "impossible" to "possible pending one live test" (can a moderator
   *initiate*, or only reply?).
2. **The capture pipeline was one check away from leaking support-scope messages — now closed
   (CCB-S3-019).** Because they ride the same `newChatItems` event, an opted-in member's private
   "Chat with admins" thread would have been captured and published. The `chatInfo.groupChatScope`
   exclusion is now enforced by `isPublicGroupChat` in `parseGroupMessage` (the single capture gate),
   fail-closed as a whitelist — see security.md §9h / D-059. It remains the prerequisite that makes
   any *deliberate* support-scope work safe to build on.
3. **Real moderation and membership tooling is already exposed** — accept/reject pending members,
   remove, role changes, block-for-all, and reading the roster with join times and pending status.
   The console currently exposes none of it; a moderation queue is a build, not a research problem.
4. **Reactions are a low-noise interaction primitive** she does not use — both sending
   (a lightweight ack) and receiving (a `chatItemReaction` event she doesn't subscribe to).
   They are **not free**: the SDK wrapper throws on success in both directions, so sending
   requires a raw `sendChatCmd` workaround, and the core accepts only eight specific emoji
   by code point. See **D-086**.

**Doc assumptions this audit contradicts:** §4's title and its line "the code has **no private
per-member channel at all**" — correct about the code, wrong as a statement about what is possible;
the member support scope is available in the SDK at the running version. §4 now carries a forward
pointer to this section.

### 8f. Direct contact - group member: the structural link (CCB-S3-017 Addendum A)

Question asked: to act on consent PRIVATELY, a direct contact must be tied to a specific group
member without letting anyone impersonate anyone. Is there a structural link that does this, so no
pairing-code protocol is needed? **Answer: yes, the link exists and is trustworthy - but it is
CONDITIONAL, and nothing can be built on it until the direct-contact surface (CCB-S3-017 section 3,
not in this repo) exists.**

**The link, both directions, core-delivered:**
- `GroupMember.memberContactId?: number` (`t:1799`) - the `contactId` of a direct contact created
  from this member; present only when such a contact exists. `memberContactProfileId` (`t:1800`) is
  always present and is NOT a "we have a channel" signal - it names a profile, not a contact.
- `Contact.contactGroupMemberId?: number` (`t:1303`) - the back-pointer from a contact to the
  `groupMemberId` it was minted from. `Contact.groupDirectInv` (`t:1305`) additionally records
  `fromGroupId_` / `fromGroupMemberId_` / `fromGroupMemberConnId_` (`t:1678-1684`) - the originating
  group, member, and the **member connection** the invite rode.
- `newMemberContactReceivedInv` (`e:31`) delivers `{ contact, member, groupInfo }` TOGETHER at
  creation - the core hands over the contact and its authenticated member record in one payload.

**The bot can initiate it, without a public address.** `apiCreateMemberContact(groupId,
groupMemberId)` (`a:425`) and `apiSendMemberContactInvitation(contactId, message?)` (`a:431`) let
the bot open a direct contact to a member it already knows from the roster; `newMemberContactReceivedInv`
is the inbound (member-initiated) path. Both ride the member's existing authenticated group
connection (`fromGroupMemberConnId_`), so `createAddress:false` does not block it. Trust: the
binding is set by our own core over that authenticated connection, not asserted by the remote party
- a contact cannot claim to be a member it is not.

**Why it is NOT unconditionally safe (adversarial finding).** The whole mechanism is gated on the
group's `directMessages` preference (`FullGroupPreferences.directMessages`, `t:1626`). If a group
has direct messages OFF - a legitimate posture for a public archive/announce group, which is the
kind Cinderella runs - `apiCreateMemberContact` returns `directMessagesProhibited` (`t:909-913`) and
the member-contact link never forms in either direction. In that configuration the structural link
is unavailable, and the pairing-code fallback (issue privately, redeem publicly - CCB-S3-017
Addendum A) OR the support scope (section 8a) would be the only private route. **So keep the pairing
fallback documented; do not delete it on the strength of the types alone.**

**Open questions that need a LIVE test before relying on this for consent:**
1. `apiCreateMemberContact` in a `directMessages`-off group (expect a throw) - is there any other
   link?
2. Behaviour when the target member's `activeConn` is absent (no established connection).
3. Whether a LATER inbound direct message reliably carries a populated `contactGroupMemberId` (not
   only at the `newMemberContactReceivedInv` moment).
4. Whether the member's client auto-accepts or requires manual acceptance of a bot-initiated invite.
5. That the core authenticates member identity from the connection, not a remote-asserted id.

**Binding lifecycle (as it would be, on top of section 3):** a "binding" is largely the SDK's own
contact-member record; the only stored state needed is the resolution and its provenance. The
STALE-MEMBER case is the sharp edge: `contactGroupMemberId` is the NUMERIC `groupMemberId`, while
consent is keyed to the stable `memberId` string (section 5), and a member who leaves and rejoins
returns with a NEW member record. So resolve numeric `groupMemberId` -> `memberId` at USE time,
never cache it across a rejoin, and treat the binding as VOID when the member record is gone (do not
carry a consent action against a member who no longer exists). Per-group is inherent (a member is
group-scoped). Unbinding = delete the contact / operator revoke; audit both.

**Blocked on CCB-S3-017 section 3.** None of this can be built now: there is no inbound direct path,
no contact-lifecycle subscriptions, no `directRcv` parser (or its exclusion from the archive), no
direct reply transport, and `applyConsentChange` is keyed by group `memberId` with no way to name a
target from a contact identity (`src/consent/apply.ts`, `src/consent/commands.ts`). CCB-S3-017
itself is not in this repo. The audit answers the design question; the build waits on section 3.

### 8g. One core, several profiles: what the SDK does and does not attribute (CCB-S4-021, CCB-S5-001)

_Added 2026-08-08 under CCB-S5-003. This document had no entry for hosting more than one profile,
which is now the production shape._

**The SDK's subscriber table is keyed by event tag alone, with no user dimension.** A handler
registered as `chat.on('newChatItems', …)` receives **every hosted profile's** messages, not just the
one it was wired for. This is the single most important wire fact about multi-profile hosting, and it
fails in the quiet direction: with one profile hosted the handler is trivially correct, so nothing
reveals the missing dimension until a second profile exists and starts answering the first one's
groups. Cinderella therefore registers exactly **one** subscriber per tag and fans out by the
receiving `userId` itself (`src/bot/runtime/events.ts`, `router.ts`), presenting the same
`on(tag, handler)` shape to capture and the interaction layer so their code did not change.

**The SDK swallows a subscriber's throw** into `console.log` and continues (`api.js`,
`runEventsLoop`). On the capture path that means archiving can stop with nothing but a line on stdout
to say so, which is the masking CCB-S3-023 forbids. The runtime keeps the SDK's one good property
(every handler still runs when an earlier one threw) and re-throws the failures as one error that is
counted, logged with context and pushed to the admin dashboard.

**`apiSendMessages` accepts `[ChatType, number]` in place of a full `ChatInfo`** (CCB-S4-047, D-149).
This matters for anything sent later than the message that triggered it: the SDK's `AChatItem` is a
live object that survives neither a JSON queue payload nor a restart, but a **group id does**. A
recital's beats two through eight are sent minutes later by a queue job carrying an id and an index,
through `src/bot/recital-port.ts`, for exactly that reason.

**`apiDeleteChatItems` takes no user id and the core scopes its DELETE by `user_id`** (CCB-S5-001,
D-155). Issued while the wrong profile is active it removes nothing and **raises nothing**. There is
no wire-level signal to distinguish that from a delete that legitimately found nothing, so the
distinction has to be made before the call, by resolving the owning profile. See `security.md` §11b
and `adapter-contract.md` §7.

**`apiCreateUserAddress(userId)` does take a user id**, unlike most of the commands above; §8b-bis
already records it. The inconsistency is the point: which commands are user-scoped by argument and
which by the active-user switch cannot be inferred, and has to be checked per command.

### 8h. Season 5 wire facts (added on the season close, CCB-S5-065)

These landed across Season 5 and were recorded in `CLAUDE.md`, the decisions and the code, but
this document — whose subject they are — had no entry for them.

- **A channel post has no member.** A channel surfaces as a group whose items carry direction
  `channelRcv` with **no member on the item**, which is why a channel post can never travel the
  consent path: `parseChannelPost` sits beside `parseGroupMessage` and the two are exclusive by
  direction (CCB-S5-032, D-187; `src/capture/parse.ts`, `verify:bridge` proves the exclusivity
  in both directions).
- **The core's numeric group id is local to one profile's database.** Two bots in one room hold
  two different ids, and a **rejoin gives the same room a new one** (measured: the operator's
  group moved 4 → 8 and the channel 7 → 9 in one day). Anything that must identify a channel
  across profiles or across time derives its key from the channel's **link**
  (`channelKeyFor`, `src/plugins/channel-bridge/origin.ts`), never from the local id
  (standing rule, D-205).
- **The two music send shapes, decided by the cover alone** (CCB-S5-044, D-216): a track with
  a cover goes as **one `MsgContent.Video` message**; a track without goes as a title line plus
  a bare `MsgContent.Voice` player. Both were proven as sends before shipping
  (`src/bot/music-port.ts`, `verify:music-encode`).
- **A price question with the name of a member in it** (CCB-S6-074): `coins/markets?order=market_cap_desc&per_page=250&page=1|2` at CoinGecko, `cryptocurrency/listings/latest?limit=1000&sort=market_cap` at CoinMarketCap, kept for a day. Then only a request by the coin's id.
- **The sorting names a wish** (CCB-S6-078): `intent` can be `PUBLISH_ONE`, `DELETE`, `TERMS`, `NAME` and `NAME_BACK` as well, `slots.whose` is `self` or `other`, `slots.meaning` a field in one to four words without an article (D-365). An answer about somebody's own name is a second, smaller request to the same model: `{"kind": "meaning" | "no" | "other", "meaning"}`, with the language in square brackets in front of the text.
- **A public name** (CCB-S6-074): in the text of a message it stands as `Name (musician)`, in search results and in the operator's line as the name alone. Everywhere else it is `member A` like every other. A query to the search service has the name in quotation marks with its field behind it, `"Name" musician`. Without the marks Serper took a rare name for a slip and answered about another one (tried 2027-01-02, D-367).
- **The sorting names a topic** (CCB-S6-068): where the sorter can say more than the kind, its schema has `topic`, one of the ids it was given or `none`. Her answer has `helps` (boolean) where a help contact may stand under it. Opus 5.6 ends with `stop_reason: "refusal"` and no text for what it will not touch.
- **Serper, the news index** (CCB-S6-073, tried 2027-01-01): `POST https://google.serper.dev/news` with `{"q", "num", "tbs": "qdr:d" | "qdr:w", "gl", "hl"}`. The articles are in `news`, each with `title`, `link`, `date` ("3 hours ago", "vor 2 Stunden") and `source`; `snippet` can be missing.
- **`/_ttl <userId> <seconds>`** bounds everything the core keeps for a profile, public posts included. The program only reads it and switches it off (CCB-S6-072, D-345).
- **`/_ttl <userId> @<contactId> <seconds>`** bounds one private chat. The core deletes when a limit is set where there was none or a longer one (measured, 7.2.0). The same limit said again deletes nothing, and
  neither did a start in half a minute of watching. So it is set to 0 and then to the limit.
- **Deleting a message in the core with `internal`** answers with the items it took and reports those it did not have as a separate error event. With the item go its versions, reactions, raw message and **the file
  at the path the core holds**, wherever that lies.
- **`chatItemsDeleted`** comes for a member's deletion, a moderator's and a group's timer. Only the timer has `timed: true` (with `byUser: true`). The first two leave a marked item whose text is still there.
- **An edit replaces the whole content.** An image message edited with a text content keeps its file and loses its picture in the apps. Repeat type, still and length.
- **`apiGetChatItemInfo`** looks among the groups of the active profile only: `chatItemNotFound` or `groupNotFound` from one profile says nothing about another.
- **File sends are no longer hypothetical.** §8b's "send a file" row was recorded as merely
  *usable*; it is now **used** by three paths — recital chapter images, bridge re-hosted media,
  and music — and the send-side events (`sndFileCompleteXFTP` / `sndFileError` / `sndFileWarning`)
  are subscribed as delivery watches on the music paths (D-224; the bridge and recital sends have
  the event half only, recorded in the backlog).

## 9. The local AI subsystem adds no wire behaviour (D-068)

Recorded because the commit subjects suggest otherwise. "Persistent SimpleX bot onboarding
settings", "profile and group control plane" and "enforce runtime profile and group policy"
(the parallel-chat AI work, `b308201`..`e236ccf`, see [`architecture.md`](architecture.md)
§24) read as if they drive the SimpleX core. **They do not.** Each service states, and the
code bears out, that it stores configuration and resolves policy only:

- `src/profiles/bot-onboarding.ts` stores desired `BotOptions`, address settings, workflow
  policy and safety controls as a state machine, and **does not invoke the SimpleX SDK**. The
  workflow states (`waiting_contact_request`, `group_invitation_pending`, `role_verified`, …)
  describe intent the operator has recorded, not connections the process has made.
- `src/profiles/service.ts` stores profile, group and authority assignments against technical
  SimpleX identifiers, and **does not connect to SimpleX, join a group, process an invitation
  link, or execute a remote command**.
- `src/profiles/runtime-policy.ts` maps an already-received group message onto a configured
  profile/group/role, and never joins, accepts, or sends anything.

So the wire contracts recorded in §1–§8 are unchanged by that work: the same
`bot.run`-carried profile (§1), the same group-message event shape and support-scope
distinction (§8), the same file-transfer behaviour below. The one place where local AI
touches an external wire at all is the **Ollama HTTP endpoint**, which is not a SimpleX
surface; its configuration and reachability were reviewed and settled under CCB-S4-008/010
([`security.md`](security.md) §12: the validator refuses a non-private host, `isPrivateAiHost`
in `src/config.ts`). This sentence called it "an open Season 4 security question" until the
Season 5 close; it had been closed for a season.

If a future briefing makes any of these services actually drive the SDK, this section must be
rewritten from the code, because the containment property it records is what keeps onboarding
configuration from becoming an unreviewed remote-command path.

## Appendix: related file-transfer wire behaviour (context)

Not in the outline, but relevant to the same "what SimpleX actually puts on the wire" theme and verified in `src/bot/files.ts`: SimpleX media is **preview-only until downloaded**. An incoming image/video/file carries only metadata plus a base64 thumbnail inline; the real bytes move over XFTP and must be _received_ per file (`files.ts:1-15`, `receive` at `files.ts:68`). Receipts are issued with `storeEncrypted: false` so the file lands readable for the media store, and `userApprovedRelays: true` (`files.ts:98`). XFTP relays expire files after ~48h, so late/failed receipts are surfaced rather than retried forever (`files.ts:8`). `rcvFileWarning` is treated as transient (the transfer continues), while `rcvFileError` is terminal (`files.ts:154-172`, and the subscription wiring at `src/bot/client.ts:116-120`).

## Summary of divergences from the outline

1. **Private per-member channel does not exist.** The outline's "member-support scope as the only private per-member channel" is not implemented. Consent is group-only; there is no direct/DM path (`src/capture/message.ts:119-123`), and consent confirmations are posted publicly into the group as group replies (`src/consent/commands.ts:63`). Planned / not yet implemented — but see §8a, which establishes the wire path DOES exist and the build is what waits (the CCB-S3-017 audit's corrective; this summary row and that section disagreed without a pointer until the Season 5 close).
2. **Avatar size is a range, not a fixed 192px.** The outline's "~192px square JPEG" is the starting size; the code steps down through 160px/128px and five quality levels to fit budget (`SIZES`/`QUALITIES`, `src/bot/avatar.ts:37-38`).
3. **The enforced budget is 12000 URI characters, not the ~15,610-byte envelope.** The 15,610 figure is only an explanatory comment (`src/bot/avatar.ts:17`, `35`); the actual check is `MAX_DATA_URI_CHARS = 12000` (`src/bot/avatar.ts:36`, `52`, `73`).
4. **MIME type is `image/jpg`, not `image/jpeg`.** Literal prefix `data:image/jpg;base64,` (`src/bot/avatar.ts:50`).
5. **Consent commands do not use the SDK's command dispatch.** The outline implies command handling; the code ignores the SDK's `onCommands`/`ciBotCommand` path and parses `/publish`/`/unpublish` itself in the capture handler with an exact string match plus a no-attachment guard (`src/capture/handler.ts:102-103`, `src/consent/commands.ts:19-24`).

## 10. The raw commands on core 7.2.0 (CCB-S6-019)

The sections above record what was verified on 6.5.4 and are left as they were. Each command the
adapter sends was run on a throwaway 7.2.0 core and its parser line compared with 6.5.4.

| Command | Sent from | Parser | Demonstrated |
|---|---|---|---|
| `/_files_folder <path>` | `bot/client.ts` | unchanged | yes |
| `/_send #<id> ... json` | `runtime/core.ts` `sendGroupText` | changed: optional `sign=` added | yes, with a quote |
| `/_reaction` | `runtime/core.ts` `setReaction` | unchanged | yes, add |
| `/_prepare group` | `runtime/core.ts` | changed: optional `domain=` added | yes, group (`direct=on`) and channel (`direct=off`) |
| `/_connect group #<id>` | `runtime/core.ts` | unchanged | yes, both |
| `/_ttl <userId> [<seconds>]` | `runtime/core.ts` | unchanged | yes, set and read |
| `/freceive` | `bot/files.ts` | unchanged | yes, five media shapes |

**D-086 update:** `apiChatItemReaction` returns normally on 7.2.0, adding and removing.

## Approval before publication (CCB-S6-023)

Console: `GET /approvals`; `POST /approvals/:id/approve`, `/approvals/:id/refuse` (`reason`),
`/approvals/members/:memberId/withdraw`, `/approvals/releases/:id/withdraw`,
`/approvals/groups/:id` (`needsApproval`), `/approvals/notify` (`target`). Read from the core:
`quotedItem.itemId/sharedMsgId/chatDir` and `groupMember.memberContactId` on a group item, and
direct items (`chatDir.type = directRcv`) for open requests only. Sent to the core:
`/_create member contact #<group> <member>`, `/_invite member contact @<contact> <message>`.

## The full view (CCB-S6-025, D-286)

A picture or a video of the stream opens in a full view. The stream stands in a frame of
another origin that is as tall as its content, so nothing inside it can cover the visitor's
screen. The full view is therefore a second, small document of the stream's own origin, which
the host page shows in a second, transparent frame over the whole screen. Three documents
speak: the host page, the stream frame and the view frame. This section is the contract
between them, as built.

`rect` is `{ x, y, w, h }`: four finite numbers in CSS pixels, and no other key. `item` is a
token matching `[A-Za-z0-9_-]{1,64}`. It is `m` followed by the post's id (`m4711`) and it
carries no address. Every message is an object with exactly one key.

**Addresses.** `<stream>` is the embed's address, `https://<origin>/embed/<id>`.

- `<stream>?view=lightbox` returns the view document: empty, transparent and waiting.
  `&lang=de` gives German labels.
- `<stream>?view=lightbox&item=<token>` opens that item by itself with a plain fade. Closing
  it leads to `<stream>`. A token that is not public answers `404`.
- `GET <stream>/view/<token>` is what the view document reads for one item (JSON, same
  origin, `no-store`). It takes the stream's filter parameters `type`, `since`, `until`, `q`.
  `404` for a post that is not public, that cannot open, or that belongs to another group on
  an instance limited to groups. Its `prev` and `next` are tokens or `null`.

- `GET <stream>/view/<token>?show=1` is the same read for a running slideshow (CCB-S6-027): `prev`
  and `next` name pictures only. `show` in the answer says whether a slideshow can start there.
- `GET <stream>/slideshow` answers `{ first }`, the token of the newest picture, or `null` while
  fewer than two can take part or the instance has it switched off. Same filter parameters.
- `GET <stream>/slideshow/song` is the instance's chosen song, with ranges, or `404`.

The slideshow adds no message to the ones below. A host sees it as a full view whose picture
changes, message 9 each time. The view frame's `allow` needs `fullscreen` for the show's own
full screen control and `autoplay` for its song.

**Stream frame to host (`window.parent`).**

1. `{ cinderellaEmbedLightboxWarm: true }` on the first press on anything that can open.
   The host creates the view frame now, so that it is loaded when the click arrives.
2. `{ cinderellaEmbedLightbox: { item, rect } }` asks to open. `rect` is the row picture's
   place in the stream frame's own viewport.
3. `{ cinderellaEmbedLightboxAt: { item, rect } }` answers message 6. `rect` is `null` when
   the row is no longer in the page.

**Host to stream frame.**

4. `{ cinderellaEmbedLightboxOpened: true }` at once on message 2. Without it within 400 ms
   the stream opens the view itself (below).
5. `{ cinderellaEmbedLightboxShown: { item } }`: the stream hides that row picture, keeping
   its space, and shows again any it hid before.
6. `{ cinderellaEmbedLightboxWhere: { item } }` asks where that row picture is now.
7. `{ cinderellaEmbedLightboxClosed: { item } }`: the stream shows the picture again,
   lights it up once and returns the focus to it.

**View frame to host (`window.parent`).**

8. `{ cinderellaLightboxReady: true }` when the document can take message 12. It is sent
   once per load, before or after the click.
9. `{ cinderellaLightboxShown: { item } }` after the first painted frame, and again after
   Previous or Next. The host passes it on as message 5.
10. `{ cinderellaLightboxWhere: { item } }` when closing begins. The host passes it on as 6.
11. `{ cinderellaLightboxClosing: { item } }` when the way back starts, and
    `{ cinderellaLightboxClosed: { item } }` when it has landed. The host hides the view
    frame on the second and passes it on as message 7.

**Host to view frame.**

12. `{ cinderellaLightboxShow: { item, rect } }`, `rect` in screen coordinates: message 2's
    rect plus the stream frame's own `getBoundingClientRect()` left and top.
13. `{ cinderellaLightboxAt: { item, rect } }` answers message 10, in screen coordinates or
    `null`. The host scrolls its own page first so that the row picture is on screen.
14. `{ cinderellaLightboxClose: true }` when the visitor presses Back or Escape while the
    keyboard is on the host page. The view then closes the ordinary way, with 10 and 11.

**What is not in the briefing's list and holds as built.**

- A press during the way back turns it round. The view has then sent Closing and sends no
  Closed; a later closing sends Where, Closing and Closed again. A host must not hide the
  view frame on Closing.
- A token the view cannot open (not public, withdrawn in the meantime) shows nothing and is
  reported as Closing then Closed, so the host always gets its frame back.
- Messages 1 to 3 and 8 to 11 are posted with the target origin `*`, because neither frame
  can know the host's origin. They carry a token and numbers only. The host posts with the
  stream's origin as the target and reads a message only when `e.origin` is the stream's
  origin and `e.source` is the frame it expects.

**What the host has to do.** The whole of it is `HOST_SCRIPT` in
`scripts/lib/full-view-host.ts`, about sixty lines, which the browser check runs:

- The view frame: `position: fixed`, the whole viewport, no border, `background: transparent`,
  above everything, `visibility: hidden; pointer-events: none` until message 2 and again
  after Closed. Its `src` is the stream frame's address without its query plus
  `?view=lightbox`. It needs `allow="autoplay; clipboard-write"`: without `autoplay` a video
  starts muted or not at all, without `clipboard-write` the share panel cannot copy. If it is
  sandboxed it needs `allow-scripts allow-same-origin allow-popups allow-downloads`.
- Focus: `iframe.focus()` on the view frame when it is shown and once more on Ready (a frame
  that is still loading loses the focus), and on the stream frame after Closed.
- Scroll: stop the host page from scrolling while the view is open.
- No colour of its own behind the view frame. A waiting view changes no pixel of the page.

**A host that does not answer.** With no message 4 within 400 ms the stream stops asking for
the rest of the page view. It opens the view document in a frame of its own inside the stream
frame, over the part of the stream frame that is on the screen (measured with an
`IntersectionObserver`; the whole frame where there is none). The picture is then as large as
that band allows, and wider than the stream frame it cannot be. A video is not opened there:
it gets the browser's own controls back and plays in its row, as before this briefing.
Nothing opens in a new tab. A press with a modifier key or the middle button still follows
the link to the file, and without scripts a picture is a link to its file and a video has its
own controls.

**Unframed.** Opened directly, the stream plays the host for itself: the same view document in
a fixed frame over the window, the page held still while it is open.

**Between the two documents of the stream's origin.** Where the browser lets two frames of one
origin reach each other (they are in one page), the view reads from the stream document, not
through messages: the row's already decoded picture to fly with, the visitor's active filters
so that Previous and Next walk what the visitor sees, and which of the two is sounding, so
that only one sound plays at a time. The stream also hands Escape, the arrows, space and Tab
to the view directly while the keyboard is still in the stream frame. A host carries none of
this.

## The order in a stream's address (CCB-S6-031, D-296)

`sort=top-today`, `sort=top-week` or `sort=top-all` on `/embed/:id`, `/page`, `/state`, `/slideshow` and
`/view/:token`: best rated first, over the last 24 hours, the last 7 days or everything. Anything
else is the ordinary order. A cursor of such a list is `base64url("<rating>~<sent_at>|<id>")`; it is
answered 400 in the ordinary order, and the ordinary one is in this. `/state` takes `ids=` (what the
page shows, in its order) and `more=1` (older posts exist below) in place of the two cursors. No
message between the website and the frames is new or changed.

## The full view and a post of words (CCB-S6-030, D-294)

No message is new and none has changed. A slideshow may now stand on a post that has no picture. Its
token is made like every other (`m` and the post's number); the stream answers `Where` with the
rectangle of that post's text and hides the text while the slide stands for it. A host that passes
the messages on as the contract says needs no change.

## What the core calls a channel, and a channel nobody got into (CCB-S6-038, D-299)

`GroupInfo.useRelays` or `groupProfile.publicGroup.groupType === 'channel'`; both were set on both
channels of the production core. A join that was prepared and never connected leaves such a record
too: `membership.memberStatus` is `unknown`, the relay's is `accepted`, and no post ever arrives. A
channel post carries `chatItem.formattedText` like any message.

## Who the group's list holds (CCB-S6-032, D-297)

Read from the core's store and the source at 7.1.10. Roles: `relay`, `observer`, `author`, `member`,
`moderator`, `admin`, `owner`. `apiListMembers` returns everybody but oneself, in every state: also
`left`, `removed`, `invited`, `unknown`. Both clients show the count of those who are neither `left`
nor `removed`, plus one. `groupSummary.currentMembers` counts another set (from `introduced` to
`creator`, oneself included), kept by triggers in the store. For a channel the clients show
`publicMemberCount`, which the relays report. A group she was removed from keeps its list as it was.
No message between the website and the frames is new or changed.

## What a quote carries (CCB-S6-041, D-305)

`chatItem.quotedItem.content` is the `MsgContent` of the message that is replied to, so its text comes
with the reply. `chatDir` says who wrote it (`groupSnd` for one's own) and `itemId` is there only when the
core still has the item. The parser takes `content.text` and nothing else of it.

## A channel's face and link, and choosing sources (CCB-S6-043, D-309)

`groupInfo.groupProfile.image` is the picture as a data address (JPEG, about 12 kB on the production
core), for groups and channels alike. `groupProfile.publicGroup.groupLink` is the channel's own short link
(`https://<server>/c#...`); `viaGroupLinkUri` is the long one a bot joined by (`simplex:/contact#/...`).
`groupUpdated` brings `toGroup` with the new profile. Seen on the core: the values. Not yet seen: the
event, for a channel whose owner changed the picture.

`src=<id>`, repeatable, on `/embed/:id`, `/page`, `/state`, `/slideshow` and `/view/:token`: the groups and
channels to show. The answer of `/view/:token` has three more fields: `channel` (the word, or null),
`link` and `group`. No message between the website and the frames is new or changed.

## Links (CCB-S6-040, D-310)

A link preview is written by the sender's app and its `uri` may be anything. It is stored, searched and
published only when it is `http:` or `https:`; a preview with another address leaves no link, and the
message itself is unchanged.

## Joining a channel, failing, and trying again (CCB-S6-046, D-311)

Measured on 7.2.0 on the host, with throwaway profiles and a channel of our own.

- `/_connect plan` on a channel's short link answers `known` while any record of it is there whose membership
  is not over, one that never got through included. It says `ok` again once the membership is over (`left`).
- `/_connect group #<id>` that fails before the first answer leaves the record untouched. One that fails
  later has set `connLinkPreparedConnection` and written the channel's owner into the group, and every
  further `/_connect` on that record fails with `UNIQUE constraint failed: group_members`. A new record,
  prepared from `preparedGroup.connLinkToConnect` and the record's own `groupProfile`, connects. Preparing
  needs no network.
- An accepted join: the answer `startedConnectionToGroup`, the membership `unknown`, `accepted`,
  `connected`, and `userJoinedGroup`, within about a second.
- `viaGroupLinkUri` is empty until the connect has reached the first server. `createdAt` is when the record
  was prepared.
- A record that was left stays until it is deleted, and still holds the link.

## What a short link says of itself, and a channel before it is joined (CCB-S6-049, D-313)

- A short link is `https://<server>/<letter>#<key>` or `simplex:/<letter>#<key>?h=<servers>`. The letter is the kind: `c` a
  channel, `g` a group, `a` an address, `i` an invitation, `r` a relay (from the source of simplexmq). The key alone
  names the channel; server name and `h` may differ. A long link (`/contact#/?...`) does not say what it is for.
- `/_connect plan` answers with `groupSLinkData_.groupProfile`: `displayName` and `image`, a data address. No record is made.

## What a website may tell a framed stream (CCB-S6-048, D-314)

A frame that is as tall as its content does not know what the visitor sees. The stream finds out by itself, four times a second
while it matters. A website that says it makes the listening bar follow without a delay:

```js
frame.contentWindow.postMessage({ cinderellaEmbedView: { top, height } }, STREAM_ORIGIN);
```

- `top`: how many CSS pixels of the frame lie above what is seen, at least 0. A header of the website that covers the top of the
  window is counted as not seen. `height`: how many pixels of the frame are seen, 0 when none are.
- When: once after `cinderellaEmbedReady`, then on scrolling and resizing, at most once per drawn frame, and after the website
  changed the frame's height.
- Only the framing window is listened to. Anything that is not two finite numbers is ignored.

Two words in the address: `look=new` shows the conversation where the stream still has rows. `room=1` says that the frame is wider
than the column by 60 pixels on each side (18 where the frame is 820 pixels wide or less); the stream then keeps that room empty
beside its content, and the glow of the portrait and of the clock is not cut off at the frame's edge.

`sky=1` (CCB-S6-053, D-316) says that the page around the frame shows its own sky: a framed stream then draws no background at all,
so the website's starfield shows between and through the bubbles. The website has to give its frame element no background either,
and the same `color-scheme` as the stream. Without the word the stream draws its own background, as before; on the stream's own page
it always does.

**The window of a home page (`view=teaser`, CCB-S6-055).** A stream with the conversation look answers with a window of a fixed
height, and reports it as every view does (`cinderellaEmbedHeight`). The heights are a contract with the website:

| frame width | without `room` | with `room=1` |
| --- | --- | --- |
| window wider than 660 px | 752 | 832 |
| window 660 px and less, frame over 480 px | 782 | 862 |
| frame 480 px and less (a phone) | 722 | 758 |

Without `room` the window fills the frame's width. With `room=1` it keeps 40 px free around it (18 on a phone) for the glow of
the light on its edge, and the reported height includes that margin. `sky=1` works here as in the frame.

**`head=1` with `view=frame` (CCB-S6-055).** The website's own heading stands beside the bars: from 1000 px of content width the
bars with their line take the right 7 of 12 columns (gap 72), the left 5 stay empty, and this row is exactly 240 px high with
nothing above it, its content at the lower edge. Below 1000 px, and without the word, nothing changes. The word stays in the
stream's own day and page links.

## A reply on the wire, and what is late (CCB-S6-050, D-315)

Read in the core's source (v7.1.5, the same on 7.2.0) and tried on the real one.

- **Sending.** `quotedItemId` in a composed message, for text and for files alike. The core puts the words of the message replied to INTO the new
  message (`QuotedMsg`), so every member's device holds that copy. Under a picture, a video or a link the copy is cut down to its
  text; under text, a file or a voice message a replied-to picture keeps its small preview.
- **It refuses** to reply to a message that is marked deleted or is no message: `errorStore invalidQuote`. That also catches a deletion this
  program has not been told of yet.
- **Receiving.** `quotedItem`: `chatDir` says whose it was (`groupSnd`, `directSnd`: ours), `itemId` is this core's number of it, absent when the core
  no longer holds it, `sharedMsgId` is the same for everybody.
- **Times.** `itemTs` is the broker's time, the moment the sender's server took the message; where an admin passes a message on, it is the time of
  the original. `createdAt` is when this core stored it. The difference is how long it was on its way. A phone that was
  offline hands its message over when it is back, and then nothing in the message says how old it is.
- **After a restart** everything that waited on the servers comes in at once, each sender's messages in their order and the senders in
  none. Each carries its own `itemTs`, so what is older than `lateAfterMinutes` is known for late.
- **How it looks**, seen in the desktop app 7.1.10: the name and at most three lines of the message replied to in a darker field on top, the answer
  under it. A picture stands small at the right, a voice message shows its length. A song sent as a reply has the question above its
  cover. What stands between single asterisks is drawn slanted there, no longer bold.
- **How a member replies.** Android and iOS: swipe the message to the left (`ChatView.kt`, `SwipeToDismissModifier`; `ChatView.swift`,
  `DragGesture`). Desktop has no swipe (`if (appPlatform.isDesktop ...) Modifier`): right-click, and "Reply" is the first entry. A bot's
  message is like any other.
- **The first message of a direct chat** goes out with the invitation and has no number here; its question is known by its words.

## Legal links on the public pages (CCB-S6-056, D-320)

Every public page answers with a line of up to three links when it is opened by itself. A request with `Sec-Fetch-Dest: iframe` (or `frame`,
`embed`, `object`) gets the page without it, so nothing changes inside a website's frame and the heights reported there stay what they were.
Where the header is missing the line is in the page and a script removes it when the page is framed. The answer names `Sec-Fetch-Dest` in
`Vary`. `GET` on an address that does not exist answers a browser with a small page; anything else gets the word or the JSON as before.

## Conversations in the stream's list (CCB-S6-058, D-321)

Only in the conversation look, and not in a list by rating or in a search (`joined` false).

- **A card** carries `data-up="<id>"`, the post before it in its conversation, when there is one. `hidden` on a card means that it stands above its
  answer already, `hidden` on `.asked` that the question stands above this card already.
- **`GET /embed/:id/page`** also answers `joined`. A page holds whole conversations, or pieces of twelve exchanges of a long one, so it can hold more posts
  than its size; none of them comes again on the next page. The cursor is that of the last post of a piece.
- **`GET /embed/:id/state?ids=<ids>&cursor=<bottom>&top=<top>`** answers which of the named posts are still public (`ids`, `markers`), followed by posts that
  belong in between and are missing on the page, `hasNewer`, and `up`: for each post the one before it, as it is now. At most 400 ids.
- **A member's reply in `raw_json`** names the message it replies to in `chatItem.quotedItem.sharedMsgId`; `messages.quoted_shared_id` is generated from it.
