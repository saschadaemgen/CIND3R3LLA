# CCB-S6-028 - A Channel On smp5.simplex.im Cannot Be Joined

- **For:** Claude Code, working in the PRODUCT repository `saschadaemgen/CIND3R3LLA` (local: `C:\Projects\cinderella`)
- **Date:** 2026-12-26
- **What to do with this file:** copy it to `seasons/briefings/` and register it in `seasons/CCB-REGISTER.md`.
- **Order:** the operator decides. It blocks adding channels, so it may go straight after CCB-S6-025. One task at a time.
- **Deploy:** Phase 1 changes nothing anywhere. Phase 2 only after the operator has answered your report.

## What happened

The operator tried to add a second channel in the Admin Panel: Channel Bridge, Channels, paste the link, Join.
The page answered in the red box:

> The core rejected the connect command "/_connect group #11":
> {"type":"errorAgent","agentError":{"type":"BROKER","brokerAddress":"smp://hpq7_4gGJiilmz5Rf-CswuU5kZGkm_zOIooSw6yALRg=@smp5.simplex.im,jjbyvoemxysm7qxap7m5d5m35jzv5qq6gnlv7s4rsn7tdwwmuqciwpid.onion","brokerErr":{"type":"NETWORK","networkEr...
> (full detail in the server log)

The table under it lists one channel: "CIND3R3LLA AI Bot News Channel", group id 9, last post "never", link
known "yes".

## What is known, and what is not

Three questions, answered only as far as the evidence goes.

1. **What works demonstrably.** The first of the two join steps: `/_prepare group` returned a group id (11), so
   the link was read and the channel data fetched. She answers in the demo group. One channel is listed.
2. **What is the exact difference.** The second step, `/_connect group #11` (`connectPreparedGroup` in
   `src/bot/runtime/core.ts`), needs the broker `smp5.simplex.im`, and the agent reports a network error for
   it. D-282 already records that `smp4.simplex.im` and `smp6.simplex.im` are unreachable from the host. The
   key fingerprint in the error is the one published for smp5 beside smp4 and smp6 in a copy of the simplexmq
   README, so this is the real preset server and the third of the same family.
3. **Which state changed.** A prepared group 11 now exists in the core without a connection.

**Not known, and not to be assumed:**

- whether these three servers are down for everybody or only unreachable from this host;
- which kind of network error it is. The page cut the detail off at `networkEr`;
- whether IPv4 and IPv6 behave differently;
- whether channel 9 is really connected. "Last post: never" fits both "nothing was posted since" and "nothing
  can arrive".

## Phase 1: read only, then report

Change nothing on the host, in the core's settings or in the database. Do not press Join again on production to
see what happens.

1. **The full error** from the server log for this attempt. Name the kind of network error in the report.
2. **From the VPS**, for `smp4`, `smp5`, `smp6.simplex.im` and for two servers she demonstrably uses (take them
   from what the core holds for her own queues): name resolution with A and AAAA, and a TCP connection to port
   5223 and to 443, once forced to IPv4 and once to IPv6. One table.
3. **From the operator's Windows machine**, where you run: the same three hosts on port 5223
   (`Test-NetConnection smp5.simplex.im -Port 5223`). This says whether the servers are up at all.
4. **The host's firewall rules, listed only.** Outbound rules that could explain step 2.
5. **The core's network settings as it runs:** SOCKS proxy, host mode, private message routing and its
   fallback, timeouts. Read them, do not change them.
6. **Channel 9:** her membership state, the servers its relays and queues are on, and whether the subscriptions
   are active. Say plainly which of the two readings of "never" is true.
7. **Group 11:** the state the core holds it in, and, read from the code, what a second Join with the same link
   does today: a second prepared group, the same one again, or an error.
8. **The three contacts** D-282 counts as affected by smp4 and smp6: still the case?

**The report:** the findings, the cause in one sentence, and the ways to fix it, each with what it changes for
everything else that runs on that server. The server carries more than this bot. A change to the host's network
or to how the core routes all its traffic is the operator's decision, not a side effect of this task.

## Phase 2: what must be true at the end

After the operator's answer. Fix forward.

- **The channel can be joined,** or the page says in plain words why not.
- **A join that fails leaves nothing behind.** Either the half-finished group is cleaned up when the second step
  fails, or the next Join picks it up. Trying again never piles up prepared groups. Say in the report what you
  would do with group 11 before you touch it.
- **The red box speaks to a person.** One plain sentence: which server could not be reached from this server,
  that nothing was joined, and what to do next. No JSON on the page. The raw detail stays in the server log, or
  opens on request and closes again with a second click. This holds for every broker network error on that
  page, not only for this one.
- **The three contacts on smp4 and smp6** are covered by the same fix, or the report says why not.
- **A decisions entry** with its status, and the checks you ran.

## Rules that apply

- Nothing about a member goes into a log or a report beyond what the task needs.
- On the server: additive only, named targets only, never another service's files.
- The Admin Panel is called the Admin Panel in every text a person reads.
