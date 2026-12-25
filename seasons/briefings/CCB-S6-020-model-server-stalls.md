# CCB-S6-020 - The Model Server Stalls And Nobody Can Say Why

- **For:** Claude Code, PRODUCT repository `saschadaemgen/CIND3R3LLA`. The work itself is on the operator's
  Windows PC, where the model server (Ollama) and its watchdog run.
- **Date:** 2026-12-25
- **What to do with this file:** copy it to `seasons/briefings/` and register it in `seasons/CCB-REGISTER.md`.
- **Order:** before the second core switch. CCB-S6-019 stays on hold until this is reported.

## What you found

On 2026-12-25 at 18:10:51 CET, in the demo group, she answered "Cinderella what is TLS?" with the
`searchUnchecked` line. The embedding call ran into her own 15-second limit. The reply model had answered a second
earlier, but took 6.1 seconds against 0.8 to 4.5 on earlier days. The same error appeared twice on 22 December, so
the failed core switch is probably not the cause.

The watchdog logged a failed check at 18:09:50 and another at 18:12:16. Failed checks per day: 47 on 22 December,
8 and 8 on the two days after, 22 today.

Two gaps: the model server writes no log, and the watchdog's retries can take longer than its task may run, so it
may be stopped before it restarts a hung server.

## What to do

### 1. Evidence first: the model server's log

Turn it on. Bound it so it cannot fill the disk. A short restart of the model server is accepted; say when it
happened.

### 2. The watchdog

- Fix the timing: its retries must fit inside the time its task is allowed, with room to restart the server.
- On every failed check, record what makes the next stall explainable: the time, what failed (no connection, no
  answer in time, an error status), how long it waited, which models were loaded, and the graphics card's memory
  with the processes using it.
- When it restarts the server, it records that it did and why.
- Report whether the watchdog itself can cause a slow answer: does its check or a restart leave the models
  unloaded, so the next real question pays for loading them?

### 3. One lead to check, not to assume

The two days with many failed checks, 22 December and today, are the two days with heavy work on this PC. Compare
the times of the failed checks with the times your own checks ran against the model or used the graphics card,
and with anything else the logs show about the machine's load. Say whether it lines up or not.

### 4. Leave alone

The model, its context size, how long it stays loaded, her 15-second limit, and everything in production. If one
of these looks like the cause, report it and propose a change. Do not make it.

## Checks

- With the server stopped: the watchdog notices, restarts it within its allowed time and logs both.
- With the server hung (the process frozen, not ended): the same.
- A failed check leaves an entry with every field from step 2.

## Report

What you turned on and where the logs are. What the watchdog did wrong and does now. Whether the lead in step 3
holds. Where the watchdog's script is kept, and if that is only on this PC, put a copy under version control so
it cannot be lost. Then the operator decides about the core switch.
