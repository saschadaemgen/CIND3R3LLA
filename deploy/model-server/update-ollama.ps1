#Requires -Version 7
#Requires -RunAsAdministrator
<#
  Updates or repairs the model server by hand (CCB-S6-057). See "Updates, and the tray app" in
  the README: an update must not run while the watchdog can start the server again.

    1. checks the installer: complete, and signed by Ollama
    2. pauses the watchdog, stops the server and the tray app
    3. installs, and checks that the file that starts a model is there
    4. switches the tray app's autostart off
    5. starts the watchdog again, whatever happened, and asks the model for one sentence

  Models and settings are not touched. Run it as the account the server belongs to. Everything
  about this machine comes from the watchdog's own configuration.
#>
param(
    # The installer. Without it: the one the tray app has downloaded.
    [string]$Setup = (Join-Path $env:LOCALAPPDATA 'Ollama\OllamaSetup.exe'),
    [string]$Folder = 'C:\ProgramData\Cinderella\OllamaWatchdog',
    [string]$TaskName = 'Cinderella Ollama Watchdog'
)
$ErrorActionPreference = 'Stop'
$cfg = Get-Content -LiteralPath (Join-Path $Folder 'watchdog.config.json') -Raw | ConvertFrom-Json -AsHashtable
$app = Split-Path $cfg.exe
$runner = $cfg.ContainsKey('runner') ? $cfg.runner : (Join-Path $app 'lib\ollama\llama-server.exe')
$names = 'ollama app', 'ollama', 'llama-server'
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$log = Join-Path $cfg.logDir "update-$stamp.txt"

function Say([string]$Text) {
    $line = "$(Get-Date -Format 'yyyy-MM-ddTHH:mm:sszzz') $Text"
    Write-Host $line
    Add-Content -LiteralPath $log -Value $line -Encoding utf8
}
function Get-Ours {
    @(Get-Process -Name $names -ErrorAction SilentlyContinue | Where-Object { $_.Path -like "$app\*" })
}
function Stop-Ours {
    Get-Ours | Stop-Process -Force -ErrorAction SilentlyContinue
    Start-Sleep -Seconds 3
    $left = Get-Ours
    if ($left.Count -gt 0) { throw "still running: process $($left.Id -join ', ')" }
}

$paused = $false
$failed = $false
try {
    # 1. Only a complete installer signed by Ollama is run.
    if (-not (Test-Path -LiteralPath $app)) { throw "the program folder of the configuration is not there: $app" }
    if (-not (Test-Path -LiteralPath $Setup)) { throw "no installer at $Setup. Download OllamaSetup.exe from ollama.com and name it with -Setup." }
    $sign = Get-AuthenticodeSignature -LiteralPath $Setup
    Say "installer: $($sign.Status), $($sign.SignerCertificate.Subject)"
    if ($sign.Status -ne 'Valid' -or $sign.SignerCertificate.Subject -notmatch 'Ollama') { throw 'the installer is not validly signed by Ollama' }

    # 2. The watchdog would start the old server again in the middle of the installation.
    $null = Get-ScheduledTask -TaskName $TaskName
    $paused = $true
    $null = Disable-ScheduledTask -TaskName $TaskName
    Stop-ScheduledTask -TaskName $TaskName
    Stop-Ours
    Say 'watchdog paused, server and tray app stopped'

    # 3. Waits for the installer only, not for what it starts afterwards.
    Say 'installing, this takes a few minutes'
    $process = Start-Process -FilePath $Setup -PassThru -ArgumentList '/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', '/SP-', "/LOG=`"$(Join-Path $cfg.logDir "update-$stamp-installer.txt")`""
    $null = $process.Handle
    if (-not $process.WaitForExit(900000)) { throw 'the installer did not finish in 15 minutes' }
    if ($process.ExitCode -ne 0) { throw "the installer ended with code $($process.ExitCode)" }
    if (-not (Test-Path -LiteralPath $runner -PathType Leaf)) { throw "still missing after the installation: $runner" }
    Say 'installed, and the file that starts a model is there'

    # 4. The tray app is what updates by itself at every sign-in. The watchdog starts the server.
    Start-Sleep -Seconds 3
    Stop-Ours
    $link = Join-Path ([Environment]::GetFolderPath('Startup')) 'Ollama.lnk'
    if (Test-Path -LiteralPath $link) {
        Move-Item -LiteralPath $link -Destination (Join-Path $cfg.logDir "Ollama-autostart-off-$stamp.lnk") -Force
        Say 'autostart of the tray app switched off'
    }
    else { Say 'the tray app has no autostart in the Startup folder' }
}
catch {
    $failed = $true
    Say "FAILED: $($_.Exception.Message)"
}
finally {
    if ($paused) {
        $null = Enable-ScheduledTask -TaskName $TaskName
        Start-ScheduledTask -TaskName $TaskName
        Say 'watchdog running again'
    }
}
if (-not $paused) { exit 1 }

# 5. Proof: the model writes one sentence. A list of models would prove nothing.
$until = (Get-Date).AddMinutes(4)
$version = $null
while (-not $version -and (Get-Date) -lt $until) {
    try { $version = (Invoke-RestMethod "$($cfg.localUrl)/api/version" -TimeoutSec 3).version } catch { Start-Sleep -Seconds 3 }
}
if (-not $version) { Say 'RESULT: the model server does not answer yet. See ollama-watchdog.log.'; exit 1 }
Say "the model server answers, version $version; loading the model"
try {
    $body = @{ model = $cfg.model; prompt = 'Say hello in one short sentence.'; stream = $false; think = $false } | ConvertTo-Json
    $answer = Invoke-RestMethod "$($cfg.localUrl)/api/generate" -Method Post -ContentType 'application/json' -Body $body -TimeoutSec 240
    Say "the model wrote: $($answer.response)"
}
catch { Say "RESULT: the model does not answer. $($_.Exception.Message) $($_.ErrorDetails.Message)"; exit 1 }
if ($failed) { Say 'RESULT: the model answers, but the update did not go through. The line with FAILED says why.'; exit 1 }
Say 'RESULT: everything works.'
