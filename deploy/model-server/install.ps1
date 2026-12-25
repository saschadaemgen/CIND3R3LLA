#Requires -Version 7
#Requires -RunAsAdministrator
<#
  Installs the watchdog and the server log (CCB-S6-020 and its addendum). Run from an
  elevated PowerShell 7. Safe to run again on a machine where it has already run.

  Order, so that a fault leaves the running server alone:
    1. lock the folder, install the scripts, set the task and the process priority
    2. prove the watchdog runs under its task, with the server still up
    3. only then restart the server, check the private address, and run the two checks

  It reads this machine's values out of the watchdog that is already installed, so nothing
  about the machine is kept in the repository.
#>
param(
    [string]$Folder = 'C:\ProgramData\Cinderella\OllamaWatchdog',
    [string]$TaskName = 'Cinderella Ollama Watchdog',
    [switch]$SkipChecks
)
$ErrorActionPreference = 'Stop'
$script = Join-Path $Folder 'ollama-watchdog.ps1'
$configPath = Join-Path $Folder 'watchdog.config.json'
$logs = Join-Path $Folder 'logs'
$report = Join-Path $Folder "install-report-$(Get-Date -Format 'yyyyMMdd-HHmmss').txt"

function Say([string]$Text) {
    $line = "$(Get-Date -Format 'yyyy-MM-ddTHH:mm:sszzz') $Text"
    Write-Host $line
    Add-Content -LiteralPath $report -Value $line -Encoding utf8
}
function Get-Cpu {
    try { "$((Get-CimInstance Win32_PerfFormattedData_PerfOS_Processor -Filter "Name='_Total'").PercentProcessorTime)%" } catch { 'not readable' }
}
function Fail([string]$Text) {
    Say "FAILED: $Text (processor load $(Get-Cpu))"
    Say "report written to $report"
    Write-Host "If her model is not answering, start it in a NORMAL (not administrator) PowerShell 7:`n  & '$Folder\ollama-serve.ps1'"
    exit 1
}

# 1a. Only administrators and the system may change anything here; everybody may read.
#     The logs sit in their own subfolder, which the task's own account may write.
$task = Get-ScheduledTask -TaskName $TaskName
$account = $task.Principal.UserId
$accountSid = ([Security.Principal.NTAccount]$account).Translate([Security.Principal.SecurityIdentifier]).Value
$parent = Split-Path $Folder
$null = New-Item -ItemType Directory -Force $logs
$null = icacls $parent /setowner '*S-1-5-32-544' /T /C /Q
$null = icacls $parent /inheritance:r /grant:r '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' '*S-1-5-32-545:(OI)(CI)RX' /Q
$null = icacls "$parent\*" /reset /T /C /Q
$null = icacls $logs /grant "*$($accountSid):(OI)(CI)M" /Q

$writeRights = 0x2 -bor 0x4 -bor 0x10 -bor 0x40 -bor 0x100 -bor 0x10000 -bor 0x40000 -bor 0x80000 -bor 0x10000000 -bor 0x40000000
$trusted = 'S-1-5-18', 'S-1-5-32-544'
function Test-Locked {
    $items = @(Get-Item -LiteralPath $parent) + @(Get-ChildItem -LiteralPath $parent -Recurse -Force |
            Where-Object { $_.FullName -ne $logs -and -not $_.FullName.StartsWith("$logs\") })
    foreach ($item in $items) {
        $acl = Get-Acl -LiteralPath $item.FullName
        $owner = $acl.GetOwner([Security.Principal.SecurityIdentifier]).Value
        if ($trusted -notcontains $owner) { "$($item.FullName): owner $owner" }
        foreach ($rule in $acl.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier])) {
            if ($rule.AccessControlType -eq 'Allow' -and $trusted -notcontains $rule.IdentityReference.Value -and
                ([int]$rule.FileSystemRights -band $writeRights)) {
                "$($item.FullName): $($rule.IdentityReference.Value) may write"
            }
        }
    }
}
$problems = @(Test-Locked)
if ($problems) { Fail "the folder is not locked: $($problems -join '; ')" }
Say "folder verified: only administrators and the system can change the scripts and configuration; logs are in $logs"

# 1b. This machine's values, then the scripts.
if (-not (Test-Path -LiteralPath $configPath)) {
    $old = Get-Content -LiteralPath $script -Raw
    function Read-Value([string]$Name) {
        if ($old -notmatch "(?m)^\`$$Name\s*=\s*'([^']+)'") { throw "Could not read `$$Name from the installed watchdog." }
        $Matches[1]
    }
    @{
        exe         = Read-Value 'ollamaExe'
        userProfile = Read-Value 'userProfilePath'
        model       = Read-Value 'model'
        localUrl    = (Read-Value 'localUrl') -replace '/api/tags$'
        privateUrl  = (Read-Value 'privateUrl') -replace '/api/tags$'
    } | ConvertTo-Json | Set-Content -LiteralPath $configPath -Encoding utf8
    Say 'wrote watchdog.config.json from the installed script'
}
$cfg = Get-Content -LiteralPath $configPath -Raw | ConvertFrom-Json -AsHashtable
$cfg.logDir = $logs
$cfg | ConvertTo-Json | Set-Content -LiteralPath $configPath -Encoding utf8

# The task must not be running while its files and settings change.
Disable-ScheduledTask -TaskName $TaskName | Out-Null
try {
    Stop-ScheduledTask -TaskName $TaskName
    if ((Get-Content -LiteralPath $script -Raw) -notmatch 'CCB-S6-020') {
        Copy-Item -LiteralPath $script "$script.before-s6-020-$(Get-Date -Format 'yyyyMMdd-HHmmss')"
    }
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'ollama-watchdog.ps1') $script -Force
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'ollama-serve.ps1') (Join-Path $Folder 'ollama-serve.ps1') -Force
    foreach ($name in 'ollama-watchdog.log', 'ollama-watchdog.log.1', 'ollama-server.log') {
        $from = Join-Path $Folder $name
        if ((Test-Path -LiteralPath $from) -and -not (Test-Path -LiteralPath (Join-Path $logs $name))) {
            Move-Item -LiteralPath $from (Join-Path $logs $name)
        }
    }
    Say 'installed the watchdog and the log wrapper'

    # 1c. No elevation: it restarts the account's own program and needs no more than that,
    #     and the program it starts sits in a folder that account can write to. Priority 3
    #     (above normal), because the default (7, below normal) gets no processor time on a
    #     saturated PC.
    $settings = $task.Settings
    $settings.Priority = 3
    $principal = New-ScheduledTaskPrincipal -UserId $account -LogonType S4U -RunLevel Limited
    Set-ScheduledTask -TaskName $TaskName -Settings $settings -Principal $principal | Out-Null

    # 1d. Every new server and runner process starts above normal, however it is started.
    foreach ($exe in 'ollama.exe', 'llama-server.exe') {
        $key = "HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Image File Execution Options\$exe\PerfOptions"
        $null = New-Item -Path $key -Force
        Set-ItemProperty -Path $key -Name CpuPriorityClass -Value 6 -Type DWord
    }
}
finally { Enable-ScheduledTask -TaskName $TaskName | Out-Null }
$now = Get-ScheduledTask -TaskName $TaskName
Say "task now runs with run level $($now.Principal.RunLevel) and priority $($now.Settings.Priority); ollama.exe and llama-server.exe start above normal"

function Test-Up([string]$Base) {
    try { $null = Invoke-RestMethod "$Base/api/tags" -TimeoutSec 10; $true } catch { $false }
}
function Get-Server {
    @(Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -eq $cfg.exe -and $_.CommandLine -match '(^|\s)serve(\s|$)' })
}
function Stop-Server {
    $all = @(Get-CimInstance Win32_Process)
    foreach ($server in Get-Server) {
        $all | Where-Object { $_.ParentProcessId -eq $server.ProcessId -and $_.Name -match '^(ollama|llama)' } |
            ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
        Stop-Process -Id $server.ProcessId -Force -ErrorAction SilentlyContinue
    }
}
# True once a watchdog run under the task has seen this server process answer.
function Wait-Seen([int]$Seconds, [int[]]$NotThese) {
    $state = Join-Path $logs 'watchdog-state.json'
    $since = Get-Date
    $end = $since.AddSeconds($Seconds)
    while ((Get-Date) -lt $end) {
        if ((Test-Path -LiteralPath $state) -and (Get-Item -LiteralPath $state).LastWriteTime -ge $since) {
            $seen = @((Get-Content -LiteralPath $state -Raw | ConvertFrom-Json).pid)
            $match = @(Get-Server | Where-Object { $seen -contains $_.ProcessId -and $NotThese -notcontains $_.ProcessId })
            if ($match) { return $match[0].ProcessId }
        }
        Start-Sleep -Seconds 3
    }
    $null
}

# 2. Does the watchdog run at all? Nothing is stopped until it has.
if (Test-Up $cfg.localUrl) {
    Start-ScheduledTask -TaskName $TaskName
    if (-not (Wait-Seen 300 @())) { Fail 'the watchdog did not complete a run under its task. The model server was not touched.' }
    Say 'the watchdog completed a run under its task'
}
else { Say 'the model server is not answering at the start; the watchdog has to start it' }

# 3. Restart, so that the server is one the watchdog started and it writes the log.
Say "RESTART of the model server begins (old process $((Get-Server).ProcessId -join ','))"
$old = @((Get-Server).ProcessId)
Stop-Server
Start-ScheduledTask -TaskName $TaskName
$id = Wait-Seen 420 $old
if (-not $id) { Fail 'the server did not come back under the watchdog. See logs\ollama-watchdog.log.' }
Say "RESTART finished: new process $id"

if (-not (Test-Up $cfg.privateUrl)) {
    Start-Sleep -Seconds 30
    if (-not (Test-Up $cfg.privateUrl)) { Fail 'the server answers locally but NOT on the private address. Production has no model.' }
}
Say 'private address: answers'
$serverLog = Join-Path $logs 'ollama-server.log'
$config = if (Test-Path -LiteralPath $serverLog) { Select-String -LiteralPath $serverLog -Pattern 'server config' | Select-Object -Last 1 }
if (-not $config) { Fail 'the running server writes no log. The Ollama tray app may have started it: end the app and run this again.' }
foreach ($name in 'OLLAMA_CONTEXT_LENGTH', 'OLLAMA_KEEP_ALIVE', 'OLLAMA_NUM_PARALLEL', 'OLLAMA_HOST', 'OLLAMA_MODELS') {
    if ($config.Line -match "\s$name`:(\S+)") { Say "server runs with $name=$($Matches[1])" }
}

function Measure-Call([scriptblock]$Call) {
    $watch = [Diagnostics.Stopwatch]::StartNew()
    try { $null = & $Call; "$([Math]::Round($watch.Elapsed.TotalSeconds, 2)) s" } catch { "failed after $([int]$watch.Elapsed.TotalSeconds) s" }
}
$u = $cfg.localUrl
Say "timing, processor load $(Get-Cpu)"
Say "  model list: $(Measure-Call { Invoke-RestMethod "$u/api/tags" -TimeoutSec 60 })"
Say "  embedding:  $(Measure-Call { Invoke-RestMethod "$u/api/embed" -Method Post -TimeoutSec 180 -Body '{"model":"nomic-embed-text","input":["search_query: what is TLS?"],"keep_alive":"5m"}' })"
$body = @{ model = $cfg.model; prompt = 'Say hello in five words.'; stream = $false; think = $false; options = @{ num_predict = 20 } } | ConvertTo-Json
Say "  short reply (loads the model): $(Measure-Call { Invoke-RestMethod "$u/api/generate" -Method Post -TimeoutSec 300 -Body $body })"
Say "  short reply again:             $(Measure-Call { Invoke-RestMethod "$u/api/generate" -Method Post -TimeoutSec 300 -Body $body })"
foreach ($p in Get-Process ollama, llama-server -ErrorAction SilentlyContinue) { Say "  $($p.ProcessName) $($p.Id) priority $($p.PriorityClass)" }

# 4. The two checks. Only the model server's own process is touched.
if (-not $SkipChecks) {
    $old = @((Get-Server).ProcessId)
    Say "CHECK stopped: begins, stopping process $($old -join ',')"
    Stop-Server
    $id = Wait-Seen 420 $old
    if (-not $id) { Fail 'CHECK stopped' }
    Say "CHECK stopped: passed, the watchdog started process $id"

    Add-Type -Namespace Ccb -Name Nt -MemberDefinition @'
[DllImport("ntdll.dll")] public static extern int NtSuspendProcess(System.IntPtr handle);
[DllImport("ntdll.dll")] public static extern int NtResumeProcess(System.IntPtr handle);
'@
    $old = @((Get-Server).ProcessId)
    $target = Get-Process -Id $old[0]
    Say "CHECK frozen: begins, freezing process $($target.Id)"
    $null = [Ccb.Nt]::NtSuspendProcess($target.Handle)
    $id = Wait-Seen 420 $old
    if (-not $id) { $null = [Ccb.Nt]::NtResumeProcess($target.Handle); Fail 'CHECK frozen (the frozen process was resumed)' }
    Say "CHECK frozen: passed, the watchdog replaced it with process $id"
}

if (-not (Test-Up $cfg.privateUrl)) { Fail 'at the end the private address does not answer' }
$problems = @(Test-Locked)
if ($problems) { Fail "the folder is not locked: $($problems -join '; ')" }
Say "SUCCESS. task last result: $((Get-ScheduledTaskInfo -TaskName $TaskName).LastTaskResult), processor load $(Get-Cpu)"
Say "report written to $report"
