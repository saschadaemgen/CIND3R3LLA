# CCB-S6-020 Addendum 1 - Three Things For A Second Run Of The Installer

- **For:** Claude Code, PRODUCT repository `saschadaemgen/CIND3R3LLA`
- **Date:** 2026-12-25
- **Belongs to:** `CCB-S6-020-model-server-stalls.md`. File it beside the briefing and note it in the register row.
- **The operator ran `install.ps1` at 19:55 CET, before this addendum existed.** Check that first run as you
  planned. Then put the three things below into the installer for one second run. An elevated run costs him
  restarts of the model server, so everything that still needs one goes into that single run, and the installer
  must be safe to run again on a machine where it has already run.

## What the operator measured

Task Manager on the model server's PC, 2026-12-25 19:56 CET: processor at **100 percent for the whole 60 seconds
shown** (8 cores, 16 logical), memory at 76 percent of 128 GB, both disks under 10 percent, graphics card at 5
percent. The largest users of the processor at that moment: the Hyper-V host service with about 36 percent
(virtual machines), several Java processes with about 19 percent together, shells started by Claude Code sessions
with about 16 percent, and the antivirus service with about 10 percent. Those sessions work on other projects,
not on this one. So the machine is short of processor time, not of memory or disk. That fits your finding that 23
of 24 failed checks came while a Claude Code command ran.

## 1. The model server gets the processor first

Development work on that PC must not be able to starve her model.

- The model server and the runner processes it starts run at a higher processor priority than ordinary work. Not
  realtime. Say which class you chose and why.
- A runner started later gets it too. Say how you make sure of that, since a child process does not simply
  inherit it.
- The watchdog log says once when it raised a process, not every minute.
- **Measure it, with the machine as busy as it is now:** the time for a model list, for one embedding call and
  for one short reply, before and after. The embedding call at 18:10 needed more than 15 seconds; that is the
  number to beat.

## 2. The elevated task runs only what an administrator wrote

You reported that the watchdog runs the model server with administrator rights from a folder the operator's
normal account can write to. With the new `watchdog.config.json` naming the program and its arguments, any program
running under his account could make itself administrator by editing one file.

- The installer sets the folder so that only administrators and the system can change the scripts and the
  configuration. The operator's normal account can still read the logs.
- The installer verifies it and says so in its report. A failed verification is a failed installation.

## 3. Nothing the old watchdog did for the server gets lost

The installer read five values out of the installed script. Compare everything else the old script did for the
server, from the copy the installer kept: environment variables, the addresses it listens on, the working
directory. List old against new in the report. If the old script set something the new one does not, carry it
over, and say whether her model was reachable from production in the meantime.

After the restart the installer also checks the private address once, not only the local one, and reports the
result. If her model answers locally but not through the bridge, she has no model, and that must not pass as a
successful installation.

## The installer on a busy machine

Its two checks wait a fixed time for the watchdog. On a saturated processor they could fail although nothing is
wrong. If a check fails, the report records the processor load at that moment, so a slow machine can be told from
a broken watchdog.

## Also say in your report

- Whether the Ollama tray app should keep starting with Windows. A server started by it writes no log, and its
  pending update to 0.40.26 would restart the server outside the watchdog.

Then tell the operator the installer is ready for its second run. He closes the Android emulator, runs it once
more and reports back.
