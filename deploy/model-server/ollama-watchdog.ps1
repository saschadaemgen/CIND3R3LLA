#Requires -Version 7
<#
  Watchdog for the local model server (CCB-S6-020).

  Runs every minute from a scheduled task. Everything it needs about this machine comes
  from watchdog.config.json beside it, which is NOT in the repository.

  The whole run has to fit inside the task's time limit (2 minutes). Worst case: two checks
  (5 s each), the diagnostics (about 12 s), the grace period (30 s), stopping (about 5 s)
  and waiting for the new server (up to 40 s). A hard deadline covers the rest.

  The task must run at a priority that gets processor time on a saturated machine. At the
  Task Scheduler default (below normal) a run used 0.1 s of processor time in 90 s and was
  killed before its first line.
#>
param([string]$ConfigPath = (Join-Path $PSScriptRoot 'watchdog.config.json'))

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$clock = [Diagnostics.Stopwatch]::StartNew()

$cfg = Get-Content -LiteralPath $ConfigPath -Raw | ConvertFrom-Json -AsHashtable
$defaults = @{
    checkTimeoutSec = 5; graceSec = 30; healthWaitSec = 40; deadlineSec = 100
    logMaxBytes = 2MB; logKeep = 5; serverLogMaxBytes = 10MB; serverLogKeep = 5
    processMatch = '(^|\s)serve(\s|$)'; arguments = @('serve'); privateUrl = $null; startupGraceSec = 300
}
foreach ($key in $defaults.Keys) { if (-not $cfg.ContainsKey($key)) { $cfg[$key] = $defaults[$key] } }

# What starts a model. The server runs, lists its models and answers its version without it.
if (-not $cfg.ContainsKey('runner')) { $cfg.runner = Join-Path (Split-Path $cfg.exe) 'lib\ollama\llama-server.exe' }
$logPath = Join-Path $cfg.logDir 'ollama-watchdog.log'
$statePath = Join-Path $cfg.logDir 'watchdog-state.json'
$serverLog = Join-Path $cfg.logDir 'ollama-server.log'

function Write-Log([string]$Message) {
    try {
        if ((Test-Path -LiteralPath $logPath) -and (Get-Item -LiteralPath $logPath).Length -gt $cfg.logMaxBytes) {
            for ($i = $cfg.logKeep - 1; $i -ge 1; $i--) {
                if (Test-Path -LiteralPath "$logPath.$i") { Move-Item -LiteralPath "$logPath.$i" "$logPath.$($i + 1)" -Force }
            }
            Move-Item -LiteralPath $logPath "$logPath.1" -Force
        }
        Add-Content -LiteralPath $logPath -Encoding utf8 -Value ('{0} {1}' -f (Get-Date -Format 'yyyy-MM-ddTHH:mm:ss.fffzzz'), $Message)
    }
    catch { }
}

# One request. Says WHAT failed and HOW LONG it waited.
function Test-Api([string]$Base) {
    $client = [Net.Http.HttpClient]::new()
    $client.Timeout = [TimeSpan]::FromSeconds($cfg.checkTimeoutSec)
    $watch = [Diagnostics.Stopwatch]::StartNew()
    $kind = $null; $detail = ''
    try {
        $response = $client.GetAsync("$Base/api/tags").GetAwaiter().GetResult()
        if (-not $response.IsSuccessStatusCode) { $kind = "error status $([int]$response.StatusCode)" }
        elseif (-not $response.Content.ReadAsStringAsync().GetAwaiter().GetResult().Contains($cfg.model)) {
            $kind = 'model missing'; $detail = $cfg.model
        }
    }
    catch {
        $inner = $_.Exception
        while ($inner.InnerException) { $inner = $inner.InnerException }
        $timedOut = $inner -is [TimeoutException] -or $inner -is [Threading.Tasks.TaskCanceledException] -or
            $watch.Elapsed.TotalSeconds -ge ($cfg.checkTimeoutSec - 0.2)
        $kind = $timedOut ? 'no answer in time' : 'no connection'
        $detail = $inner.Message
    }
    finally { $client.Dispose() }
    [pscustomobject]@{ Ok = -not $kind; Kind = $kind; Ms = [int]$watch.ElapsedMilliseconds; Detail = $detail }
}

function Get-LoadedModels {
    try {
        $ps = Invoke-RestMethod -Uri "$($cfg.localUrl)/api/ps" -TimeoutSec 3
        $list = @($ps.models | ForEach-Object {
                "$($_.name) vram=$([int]($_.size_vram / 1MB))MB ctx=$($_.context_length) until=$($_.expires_at)"
            })
        $list.Count ? ($list -join '; ') : 'none'
    }
    catch { $null }
}

function Get-ServerProcesses {
    @(Get-CimInstance Win32_Process -OperationTimeoutSec 5 -ErrorAction SilentlyContinue |
            Where-Object { $_.ExecutablePath -eq $cfg.exe -and $_.CommandLine -match $cfg.processMatch })
}

# The server and everything it started (the model runners hold the graphics memory).
function Get-ServerTree {
    $all = @(Get-CimInstance Win32_Process -OperationTimeoutSec 5 -ErrorAction SilentlyContinue)
    $ids = [Collections.Generic.List[int]]::new()
    foreach ($p in Get-ServerProcesses) { $ids.Add([int]$p.ProcessId) }
    for ($i = 0; $i -lt $ids.Count; $i++) {
        foreach ($child in $all | Where-Object { $_.ParentProcessId -eq $ids[$i] -and $_.Name -match '^(ollama|llama)' }) {
            if (-not $ids.Contains([int]$child.ProcessId)) { $ids.Add([int]$child.ProcessId) }
        }
    }
    # Runners left over from a server that is already gone.
    $root = Split-Path $cfg.exe
    foreach ($orphan in $all | Where-Object { $_.Name -eq 'llama-server.exe' -and $_.ExecutablePath -like "$root*" }) {
        if (-not ($all.ProcessId -contains $orphan.ParentProcessId) -and -not $ids.Contains([int]$orphan.ProcessId)) {
            $ids.Add([int]$orphan.ProcessId)
        }
    }
    $ids
}

# The server and its runners run above normal, so that other work on this PC cannot starve
# them. Says so once: only a process that was actually raised is logged.
function Set-ServerPriority {
    foreach ($id in Get-ServerTree) {
        try {
            $process = Get-Process -Id $id
            if ($process.PriorityClass -in 'Normal', 'BelowNormal', 'Idle') {
                $was = $process.PriorityClass
                $process.PriorityClass = 'AboveNormal'
                Write-Log "RAISED priority of $($process.ProcessName) ($id) from $was to AboveNormal"
            }
        }
        catch { Write-Log "could not raise the priority of process ${id}: $($_.Exception.Message)" }
    }
}

function Get-Machine {
    $gpu = 'not readable'
    try {
        $start = [Diagnostics.ProcessStartInfo]::new('nvidia-smi', '--query-gpu=memory.used,memory.free,memory.total,utilization.gpu --format=csv,noheader')
        $start.RedirectStandardOutput = $true; $start.CreateNoWindow = $true
        $smi = [Diagnostics.Process]::Start($start)
        if ($smi.WaitForExit(4000)) { $gpu = $smi.StandardOutput.ReadToEnd().Trim() } else { $smi.Kill(); $gpu = 'nvidia-smi did not answer in 4 s' }
    }
    catch { }
    $users = 'not readable'
    try {
        # nvidia-smi cannot report memory per process on Windows; these counters can.
        $rows = Get-CimInstance Win32_PerfFormattedData_GPUPerformanceCounters_GPUProcessMemory -OperationTimeoutSec 4 |
            Where-Object { $_.DedicatedUsage -gt 100MB } | Sort-Object DedicatedUsage -Descending | Select-Object -First 8
        $users = @($rows | ForEach-Object {
                $id = [int]($_.Name -replace '^pid_(\d+)_.*', '$1')
                $name = (Get-Process -Id $id -ErrorAction SilentlyContinue).ProcessName
                "$($name ? $name : '?')($id)=$([int]($_.DedicatedUsage / 1MB))MB"
            }) -join ', '
    }
    catch { }
    $machine = 'not readable'
    try {
        $cpu = (Get-CimInstance Win32_PerfFormattedData_PerfOS_Processor -Filter "Name='_Total'" -OperationTimeoutSec 4).PercentProcessorTime
        $free = [int]((Get-CimInstance Win32_OperatingSystem -OperationTimeoutSec 4).FreePhysicalMemory / 1KB)
        $machine = "cpu=$cpu% freeRam=${free}MB"
    }
    catch { }
    "gpu(used,free,total,util)=[$gpu] gpuProcesses=[$users] $machine"
}

function Write-Failure([string]$Where, $Check) {
    # First, before anything that asks the graphics stack: that can hang when it matters.
    Write-Log "FAILED CHECK where=$Where what='$($Check.Kind)' waitedMs=$($Check.Ms) detail='$($Check.Detail)'"
    $models = Get-LoadedModels
    if ($null -eq $models) {
        $last = 'never recorded'
        try { $s = Get-Content -LiteralPath $statePath -Raw | ConvertFrom-Json; $last = "$($s.models) (seen $($s.at))" } catch { }
        $models = "could not be asked; last seen: $last"
    }
    Write-Log "STATE at that failed check: models=[$models] $(Get-Machine)"
}

# Which server process has been seen answering. A process that never was may still be starting.
function Save-State {
    @{ at = (Get-Date -Format 's'); models = (Get-LoadedModels); pid = @(Get-ServerProcesses).ProcessId } |
        ConvertTo-Json | Set-Content -LiteralPath $statePath -Encoding utf8
}

function Start-Server([string]$Why) {
    Write-Log "STARTING the model server. Why: $Why"
    $wrapper = Join-Path $PSScriptRoot 'ollama-serve.ps1'
    $arguments = @('-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', "`"$wrapper`"",
        '-ConfigPath', "`"$ConfigPath`"")
    $null = Start-Process -FilePath (Get-Process -Id $PID).Path -ArgumentList $arguments -WorkingDirectory $cfg.userProfile -WindowStyle Hidden -PassThru
    $waitUntil = [Math]::Min($clock.Elapsed.TotalSeconds + $cfg.healthWaitSec, $cfg.deadlineSec)
    do {
        Start-Sleep -Seconds 2
        $check = Test-Api $cfg.localUrl
        if ($check.Ok) {
            Set-ServerPriority
            Save-State
            Write-Log "STARTED, answering after $([int]$clock.Elapsed.TotalSeconds) s of this run. No model is loaded yet, so the next question pays for loading it."
            return $true
        }
    } while ($clock.Elapsed.TotalSeconds -lt $waitUntil)
    Write-Log "STARTED but not answering yet (what='$($check.Kind)'). The next run checks again."
    $false
}

try {
    $env:USERPROFILE = $cfg.userProfile
    $env:HOME = $cfg.userProfile
    $models = Join-Path $cfg.userProfile '.ollama\models'
    if (Test-Path -LiteralPath $models) { $env:OLLAMA_MODELS = $models }

    # An update that stops half way can take this file away (CCB-S6-057): then every call to a
    # model fails and the list of models still comes. A restart cannot bring the file back, and
    # would only unload what is loaded.
    $complete = Test-Path -LiteralPath $cfg.runner -PathType Leaf
    if (-not $complete) {
        Write-Log "FAILED CHECK where=program-folder what='program file missing' detail='$($cfg.runner)'"
        Write-Log 'NOT restarting: a restart cannot repair it. Install the model server again, see update-ollama.ps1.'
    }

    $local = Test-Api $cfg.localUrl
    if (-not $complete) {
        if (-not $local.Ok) { Write-Failure 'local-address' $local }
        exit 1
    }
    $private = if ($local.Ok -and $cfg.privateUrl) { Test-Api $cfg.privateUrl } else { $null }

    if ($local.Ok -and ($null -eq $private -or $private.Ok)) {
        Set-ServerPriority
        Save-State
        exit 0
    }

    # The server answers on this machine but not through the bridge: restarting it would only
    # unload the models. The same goes for a model that is not installed.
    if ($local.Ok) {
        Write-Failure 'private-address' $private
        Write-Log 'NOT restarting: the server answers locally, so the fault is the bridge or the network.'
        exit 1
    }
    Write-Failure 'local-address' $local
    if ($local.Kind -eq 'model missing') {
        Write-Log 'NOT restarting: a restart cannot install a model.'
        exit 1
    }

    if ((Get-ServerProcesses).Count -eq 0) {
        foreach ($id in Get-ServerTree) { Stop-Process -Id $id -Force -ErrorAction SilentlyContinue }
        exit ((Start-Server 'no server process is running') ? 0 : 1)
    }

    # A server that has never answered yet may still be starting (finding the graphics card
    # took over two minutes on a saturated PC). Stopping it would start that over, for ever.
    Set-ServerPriority
    $server = @(Get-ServerProcesses)[0]
    $answeredBefore = $false
    try { $answeredBefore = @((Get-Content -LiteralPath $statePath -Raw | ConvertFrom-Json).pid) -contains $server.ProcessId } catch { }
    $age = [int]((Get-Date) - $server.CreationDate).TotalSeconds
    if (-not $answeredBefore -and $age -lt $cfg.startupGraceSec) {
        Write-Log "NOT restarting: process $($server.ProcessId) is $age s old and has not answered yet, so it is still starting."
        exit 1
    }

    $failedSince = $clock.Elapsed.TotalSeconds
    do {
        Start-Sleep -Seconds 3
        $check = Test-Api $cfg.localUrl
        if ($check.Ok) {
            Write-Log "RECOVERED without a restart after $([int]($clock.Elapsed.TotalSeconds - $failedSince)) s."
            exit 0
        }
    } while (($clock.Elapsed.TotalSeconds - $failedSince) -lt $cfg.graceSec)

    $why = "the server process runs but has not answered for $([int]($clock.Elapsed.TotalSeconds - $failedSince + $local.Ms / 1000)) s (last: $($check.Kind))"
    $tree = @(Get-ServerTree)
    foreach ($id in $tree) { Stop-Process -Id $id -Force -ErrorAction SilentlyContinue }
    Write-Log "STOPPED the model server, processes $($tree -join ','). Why: $why"
    Start-Sleep -Seconds 2
    exit ((Start-Server $why) ? 0 : 1)
}
catch {
    Write-Log "Watchdog error: $($_.Exception.Message)"
    exit 1
}
