# CCB-S6-018 - New Plugin: SimpleX Names

- **For:** Claude Code, working in the PRODUCT repository `saschadaemgen/CIND3R3LLA` (local: `C:\Projects\cinderella`)
- **Date:** 2026-12-25
- **What to do with this file:** copy it to `seasons/briefings/` and register it in `seasons/CCB-REGISTER.md`.
- **This briefing has two phases. Phase 1 ends with a report and a STOP. Do not write plugin code, do not change
  the server and do not deploy until the operator has answered that report.**

## What the operator wants

Members ask Cinderella about SimpleX public names, for example:

    Cinderella, is the name SimpleGo registered at SimpleX?

and she looks it up and answers. He chose all four of these:

1. **Registered or not.**
2. **Where it leads:** whether the name carries a channel, a contact address, or both.
3. **Until when** it is registered.
4. **Watch and report:** she remembers a name and says so when its state changes.

## Background, to be verified by you and not taken from this file

SimpleX public names went on sale on 2026-12-12 at `simplex.domains`. A name looks like `#example.simplex` for a
channel and `@example.simplex` for a contact or business address, and one registration can carry both. The records
are kept on the Ethereum blockchain. An earlier test namespace ended in `.testing`. Official sources:

- `simplex-chat/simplex-chat`: `docs/protocol/names-overview.md`, `docs/guide/register-simplex-name.md`
- `simplex-chat/simplexmq`: `scripts/resolver`, and the `[NAMES]` section of the SMP server configuration
- `simplex.domains`

This installation's embedded SimpleX core is `simplex-chat` `^6.5.4` (see `package.json`). Names arrived in the 7.x
apps, so the core she runs on most likely cannot resolve a name by itself.

## Phase 1: find out how she can look a name up, then report and stop

Read the official sources above and the code where the documents are not enough. Answer these, each with its source:

1. **How do the official 7.1 clients resolve a name?** Which component reads the chain: the app, the SMP server, a
   separate resolver service? What travels between them?
2. **The records.** Which chain, which contracts and addresses serve `.simplex`, and what a record holds: links,
   expiry, owner. Which states a name can be in: never registered, registered, expired but still held back, and
   anything else such as reserved names. Is `.testing` still served?
3. **Name rules.** Allowed characters, minimum and maximum length, how upper and lower case are treated, subnames.
4. **Can this installation resolve names through SimpleX itself?** Look at the SMP servers this installation is
   configured to use. Do they resolve names? Read only: change nothing on any server, and if you cannot tell from
   where you are, say so instead of guessing.
5. **Could the embedded core do it after an upgrade to 7.1?** Assess only: what the upgrade would touch and what
   could break. Do not upgrade.
6. **Is there an official, documented lookup interface** at `simplex.domains` or elsewhere? Reading their website's
   pages by machine is not an option.

Then lay out the possible ways in, with a recommendation. For each one:

- what has to be installed or configured, and where,
- **who outside this installation learns what** when a member asks about a name,
- what it costs in effort and in running resources,
- what happens when it is unreachable.

The ways I expect, to be corrected by what you find: through the operator's own SimpleX servers; a direct read-only
call to an Ethereum endpoint, either a public one or the operator's own node; an upgrade of the embedded core.

**Stop here and report.** The operator picks the way in.

## Phase 2: the plugin, once the operator has chosen

The behaviour below is decided. Only the way in is open.

### Shape

A plugin in the shape of Crypto Prices: id `simplex-names`, **off by default**, enabled per bot like every other
plugin, one new intent, its own page under Plugins. Read-only by construction: it holds no wallet and no key and
can never send a transaction.

### Understanding the question

- English and German, casual spelling included: "is the name SimpleGo registered at SimpleX?", "is
  simplego.simplex taken?", "who has #simplego?", "is @mystore free?", "ist der Name SimpleGo bei SimpleX
  registriert?", "ist simplego noch frei?".
- CCB-S6-017 showed that the live model decides first and can file a clear request under chat. A message that is
  plainly a name question must reach this plugin whatever the model says, in the way S6-017 solved it for music.
- "SimpleGo", "simplego", "#simplego", "@simplego" and "simplego.simplex" are the same name. Without an ending the
  main namespace is meant. `.testing` is looked up only when the member writes it, and only if it is still served.
- A name that breaks the rules from Phase 1 is not looked up. She says what is wrong with it.

### What she answers

Short, in her voice, and always with these facts:

| State | What the reply must contain |
|---|---|
| Registered | That it is registered, what it carries (channel, contact address, both, or nothing yet), and until when. She writes the name in the form the SimpleX app opens: `#name.simplex`, `@name.simplex`. |
| Expired but held back | That its registration has run out and it is not free yet, with the date if the record gives one. |
| Not registered | That nobody has registered it, and that names are registered at `simplex.domains`. |
| Could not check | That she could not look it up right now. |

Rules that matter more than her tone:

- **"Could not check" is never "not registered".** A failed lookup must not read as a free name. Unreachable,
  timed out and malformed answers are all "could not check", and each is recorded for the plugin page.
- **"Not registered" is not "you can have it".** Names can be reserved. She never promises that a name can be
  registered.
- **She states records, she does not vouch.** A registered name says nothing about who is behind it. She never
  calls a name official, genuine or safe.
- She does not post the long link behind a name and does not post the owner's wallet address.
- Follow-ups within the follow-up window work: "and carvilon?", "until when?".

### Watch and report

- "Cinderella, watch simplego for me", "tell me when simplego is free", "sag Bescheid, wenn simplego frei wird".
  She confirms, and the confirmation says how long she will watch.
- She checks watched names on a schedule and reports **once**, when the state differs from the one she confirmed:
  registered, expired, free again. She reports in the same chat, as a reply to the message that asked. Then the
  watch ends.
- "What are you watching for me?" lists the member's watches. "Stop watching simplego" ends one.
- A watch also ends when the member leaves the group, and when the asking message is deleted: deleting the request
  withdraws it.
- A failed check changes nothing and is never reported as a change.
- Limits, as settings on the plugin page with these defaults: 5 active watches per member, 30 per group, a check
  every 30 minutes, a watch ends after 90 days.
- A watch stores the chat, the member, the asking message, the name, the state last seen and the time. Nothing
  else, and it is deleted when the watch ends. Say in your report exactly what is stored, because the website's
  privacy text has to name it.

### The plugin page

Status of the way in (not configured, working, failing: these are three different things), a box to look a name up
by hand, the current watches with a way to end one, the limits above, and the recent failed lookups with their
reason.

### Care for the outside

- Cache a lookup briefly so a busy group does not turn into a stream of requests, and never serve a cached answer
  older than the setting allows.
- A limit on lookups per member per minute, so the plugin cannot be used to hammer the way in.
- Whatever leaves this installation carries the name and nothing about the member who asked.

### Checks

A harness with a stand-in for the way in, so no check depends on the network:

- registered with a channel, with both links, with none; expired but held back; not registered; an invalid name;
- the way in unreachable, slow and answering nonsense: three times "could not check", never "not registered";
- every phrasing listed above, in both languages, reaches the plugin; "Cinderella, what is a SimpleX name?" stays
  an ordinary question;
- a watch reports once on a change and ends, does not report on a failed check, respects both limits, and ends
  when the asking message is deleted;
- with the plugin off the intent does not exist, and enabling it for one bot does not enable it for another;
- the existing checks pass. `verify:revocation` still fails its two old cases on `main`; do not hide it.

### Report after Phase 2

What you built, the replies to five real names from the live setup (quoted), what is stored for a watch, what
leaves the installation on a lookup and to whom, and what the operator has to set on the plugin page.
