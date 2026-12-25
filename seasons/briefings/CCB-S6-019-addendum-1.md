# CCB-S6-019 Addendum 1 - The Upgrade Goes Ahead, For A Different Reason

- **For:** Claude Code, PRODUCT repository `saschadaemgen/CIND3R3LLA`
- **Date:** 2026-12-25
- **Belongs to:** `CCB-S6-019-core-upgrade.md`. File it beside the briefing and note it in the register row.

The operator has read your Phase 1 report for CCB-S6-018 and decided two things:

1. **The core upgrade goes ahead now**, as CCB-S6-019 describes, to 7.2.0.
2. **The names plugin follows afterwards by your way A** and will not use the core at all.

## Correction: the reason

The briefing says under "Why now" that the names feature is blocked on the newer core. Your own Phase 1 report
shows that it is not: way A works on 6.5.4, and even 7.2.0 gives no expiry date for a registered name. That
paragraph is wrong.

**The reason for this task is the operator's decision to run the current core**, taken knowing that the plugin
does not need it. Record that reason in the decision entry. Do not record the wrong one, and do not let it stand
uncorrected in the copy under `seasons/briefings/`.

## Dropped

The section "Also measure, because CCB-S6-018 needs it next". The plugin asks its own resolver, so what the core
returns for a name is no longer needed.

## Added to step 5, the rehearsal

**Servers.** You found that the new core can no longer reach servers older than 6.4. From the rehearsal copy,
read only, list every SMP and XFTP server the bots depend on: their own queues and the queues of their contacts
and group members. For each, say whether it is known to be new enough.

- A server known to be too old: **stop and report.** Members behind it would silently stop hearing from her, and
  that is the operator's call.
- A server whose version you cannot establish: name it in the report. It does not stop the switch.

## Added to step 6, the switch

**Her network settings must come through unchanged.** Read how she routes before and after the switch and report
both. You noted that the core's default does not use private routing while the apps' default does. Changing that
is a separate decision and not part of this task; put it in the follow-ups.

## Everything else stands

The two dangers and their rules, the rehearsal on an offline copy, the backup, the rule that nobody is asked
anything, and the stop at the smallest deviation.

Afterwards the operator tests in the demo group. Only then does CCB-S6-018 Phase 2 start, by its own Addendum 1.
