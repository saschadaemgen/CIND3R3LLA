# The model server's watchdog and log (CCB-S6-020, D-283)

These run on the machine with the graphics card, not on the production host.

| File | What it does |
|---|---|
| `ollama-watchdog.ps1` | Runs every minute from a scheduled task. Records every failed check and restarts a server that is gone or has not answered for 30 seconds. |
| `ollama-serve.ps1` | Starts the server and writes its output to a log of bounded size. |
| `install.ps1` | Installs both, restarts the server once, then checks a stopped and a frozen server. Needs an elevated PowerShell 7. Safe to run again. |
| `update-ollama.ps1` | Updates or repairs the model server by hand: pauses the watchdog, stops the server, runs the signed installer, switches the tray app's autostart off, starts the watchdog again and asks the model for one sentence. Needs an elevated PowerShell 7. |
| `watchdog.config.example.json` | The shape of `watchdog.config.json`. The real one stays on the machine; the installer writes it from the watchdog already there. |

## Updates, and the tray app

The Ollama tray app updates itself when somebody signs in. On this machine it is not what runs
the server, the watchdog is, so the two collide: the installer replaces files of a server that
is running, or that the watchdog starts again in the middle of it. On 2026-12-29 an update
stopped half way like that and left `lib\ollama\llama-server.exe` missing. The server went on
listing its models and could start none of them, for eight hours.

- **The tray app's autostart must be off** on a machine with this watchdog. `update-ollama.ps1`
  switches it off; after an update made in any other way, look again (Task Manager, Startup apps).
- **An update is done by hand**, in this order: watchdog paused, server and tray app stopped, the
  signed installer, watchdog started again. `update-ollama.ps1` does exactly that. Download
  `OllamaSetup.exe` from ollama.com first; without `-Setup` it takes the one the tray app has
  already downloaded.
- **Each run of the watchdog checks that the file is there.** When it is missing it writes
  `FAILED CHECK ... what='program file missing'` and does not restart anything.

## After another model was chosen in the panel

The panel decides which model she uses (Engine, Routing). The watchdog has a model of its own in
`watchdog.config.json`, the line `"model"`: it checks that this one is installed, and the installer
and the update script ask it for a sentence. They do not follow the panel. So after a change there:

1. Open `watchdog.config.json` in the watchdog's folder as administrator.
2. Put the name from the panel into `"model"`, exactly as it stands there, for example `qwen3:14b`.
3. Save. The next run of the watchdog, within a minute, reads it. Nothing has to be restarted.

Left as it was, nothing breaks while the old model stays installed. Once it is removed, the watchdog
writes `what='model missing'` for a model nobody uses any more.

When a model does not fit on the card as a whole, the panel says so on Home under Needs you.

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
address, when the required model is not installed, or when a program file is missing. A restart
cannot repair any of them.

A restart leaves no model loaded, so the next question pays for loading it. The check itself
only lists models; it neither loads nor unloads one. Whether a model really answers is known to
the application, which learns it from its own calls (D-324).

A server started by the Ollama tray app instead of the watchdog writes no log here.
