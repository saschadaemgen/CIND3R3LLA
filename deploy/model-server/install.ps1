#Requires -Version 7
#Requires -RunAsAdministrator
<#
  Installs the watchdog and the server log (CCB-S6-020), restarts the model server once and
  then runs the two checks: server stopped, server frozen. Run from an elevated PowerShell 7.
  The model is unavailable for a short while during each of the three steps.

  It reads this machine's values out of the watchdog that is already installed, so nothing
  about the machine is kept in the repository.
#>
param(
    [string]$Folder = 'C:\ProgramData\Cinderella\OllamaWatchdog',
    [string]$TaskName = 'Cinderella Ollama Watchdog',
    [switch]$SkipChecks
)
$ErrorActionPreference = 'Stop'
$report = Join-Path $Folder "install-report-$(Get-Date -Format 'yyyyMMdd-HHmmss').txt"
function Say([string]$Text) {
    $line = "$(Get-Date -Format 'yyyy-MM-ddTHH:mm:sszzz') $Text"
    Write-Host $line
    Add-Content -LiteralPath $report -Value $line -Encoding utf8
}

$script = Join-Path $Folder 'ollama-watchdog.ps1'
$configPath = Join-Path $Folder 'watchdog.config.json'

# 1. This machine's values.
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
        logDir      = $Folder
    } | ConvertTo-Json | Set-Content -LiteralPath $configPath -Encoding utf8
    Say 'wrote watchdog.config.json from the installed script'
}
$cfg = Get-Content -LiteralPath $configPath -Raw | ConvertFrom-Json

function Get-Loaded {
    try {
        @((Invoke-RestMethod "$($cfg.localUrl)/api/ps" -TimeoutSec 5).models |
                ForEach-Object { "$($_.name) ctx=$($_.context_length) until=$($_.expires_at)" }) -join '; '
    }
    catch { 'could not be asked' }
}
function Test-Up {
    try { $null = Invoke-RestMethod "$($cfg.localUrl)/api/tags" -TimeoutSec 3; $true } catch { $false }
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
function Wait-Restart([int[]]$OldIds, [int]$Seconds) {
    $end = (Get-Date).AddSeconds($Seconds)
    while ((Get-Date) -lt $end) {
        $new = @(Get-Server | Where-Object { $OldIds -notcontains $_.ProcessId })
        if ($new -and (Test-Up)) { return $new[0].ProcessId }
        Start-Sleep -Seconds 3
    }
    $null
}

Say "before: loaded models: $(Get-Loaded)"

# 2. Install, keeping the old script.
Disable-ScheduledTask -TaskName $TaskName | Out-Null
try {
    Stop-ScheduledTask -TaskName $TaskName
    Copy-Item -LiteralPath $script "$script.before-s6-020-$(Get-Date -Format 'yyyyMMdd-HHmmss')"
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'ollama-watchdog.ps1') $script -Force
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'ollama-serve.ps1') (Join-Path $Folder 'ollama-serve.ps1') -Force
    Say 'installed the new watchdog and the log wrapper'
    Say "RESTART of the model server begins (old process $((Get-Server).ProcessId -join ','))"
    Stop-Server
}
finally { Enable-ScheduledTask -TaskName $TaskName | Out-Null }
Start-ScheduledTask -TaskName $TaskName
$id = Wait-Restart @() 150
if (-not $id) { Say 'FAILED: the server did not come back. See ollama-watchdog.log.'; exit 1 }
Say "RESTART finished: new process $id"
Start-Sleep -Seconds 3
$serverLog = Join-Path $Folder 'ollama-server.log'
$config = if (Test-Path -LiteralPath $serverLog) { Select-String -LiteralPath $serverLog -Pattern 'server config' | Select-Object -Last 1 }
if (-not $config) { Say 'WARNING: the running server writes no log. The Ollama tray app may have started it; end the app and run this again.' }
foreach ($name in 'OLLAMA_CONTEXT_LENGTH', 'OLLAMA_KEEP_ALIVE', 'OLLAMA_NUM_PARALLEL') {
    if ($config -and $config.Line -match "$name`:(\S+)") { Say "server runs with $name=$($Matches[1])" }
}

# 3. The two checks. Only the model server's own process is touched.
if (-not $SkipChecks) {
    $old = @((Get-Server).ProcessId)
    Say "CHECK stopped: begins, stopping process $($old -join ',')"
    Stop-Server
    $id = Wait-Restart $old 180
    Say ($id ? "CHECK stopped: passed, the watchdog started process $id" : 'CHECK stopped: FAILED')
    if (-not $id) { exit 1 }

    Start-Sleep -Seconds 5
    Add-Type -Namespace Ccb -Name Nt -MemberDefinition @'
[DllImport("ntdll.dll")] public static extern int NtSuspendProcess(System.IntPtr handle);
[DllImport("ntdll.dll")] public static extern int NtResumeProcess(System.IntPtr handle);
'@
    $old = @((Get-Server).ProcessId)
    $target = Get-Process -Id $old[0]
    Say "CHECK frozen: begins, freezing process $($target.Id)"
    $null = [Ccb.Nt]::NtSuspendProcess($target.Handle)
    $id = Wait-Restart $old 240
    Say ($id ? "CHECK frozen: passed, the watchdog replaced it with process $id" : 'CHECK frozen: FAILED, resuming the frozen process')
    if (-not $id) { $null = [Ccb.Nt]::NtResumeProcess($target.Handle); exit 1 }
}

$info = Get-ScheduledTaskInfo -TaskName $TaskName
Say "task last result: $($info.LastTaskResult) (0 is a normal end; 267014 means it was cut off)"
Say "after: loaded models: $(Get-Loaded)"
Say "report written to $report"
