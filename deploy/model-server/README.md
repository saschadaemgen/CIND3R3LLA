# The model server's watchdog and log (CCB-S6-020, D-283)

These run on the machine with the graphics card, not on the production host.

| File | What it does |
|---|---|
| `ollama-watchdog.ps1` | Runs every minute from a scheduled task. Records every failed check and restarts a server that is gone or has not answered for 30 seconds. |
| `ollama-serve.ps1` | Starts the server and writes its output to a log of bounded size. |
| `install.ps1` | Installs both, restarts the server once, then checks a stopped and a frozen server. Needs an elevated PowerShell 7. Safe to run again. |
| `watchdog.config.example.json` | The shape of `watchdog.config.json`. The real one stays on the machine; the installer writes it from the watchdog already there. |

## Priority

The server and its runners run **above normal** and the task runs at priority 3. At the
Task Scheduler default (7, below normal) the watchdog and the server it started got next
to no processor time on a saturated PC: a model list took 5 s and an embedding with the
model unloaded 60 s, against 0.05 s and 1.4 s above normal (measured 2026-12-25). The
installer sets this for every new ollama.exe and llama-server.exe in the registry (Image
File Execution Options), so runners started later get it too; the watchdog raises any
process it finds below that, and logs it once.

## Rights

The task runs **without** administrator rights: it restarts the account's own program.
Scripts and configuration can be changed only by administrators; the logs sit in a
`logs` subfolder the task's account can write.

## Logs

Everything it writes is in the `logs` subfolder of the watchdog's folder:

| Log | Content | Upper size |
|---|---|---|
| `ollama-watchdog.log` | Failed checks, recoveries, restarts and why | 6 files of 2 MB |
| `ollama-server.log` | One line per request with status and duration, plus the server's own messages | 6 files of 10 MB |

A failed check records: the time, which address, what failed (no connection, no answer in
time, error status, model missing), how long it waited, the loaded models, the graphics
card's memory and the processes using it, processor load and free memory.

A server that has never answered is left alone for its first 5 minutes: finding the
graphics card once took over two minutes. The watchdog does **not** restart when the server answers locally but not on its private
address, or when the required model is not installed. A restart cannot repair either.

A restart leaves no model loaded, so the next question pays for loading it. The check itself
only lists models; it neither loads nor unloads one.

A server started by the Ollama tray app instead of the watchdog writes no log here.
