#Requires -Version 7
<#
  Runs the model server and writes what it says to a log with a fixed upper size
  (CCB-S6-020): serverLogKeep old files of serverLogMaxBytes each, plus the current one.
  Ollama logs one line per request with its status and duration, and no prompt text at its
  default log level.
#>
param([string]$ConfigPath = (Join-Path $PSScriptRoot 'watchdog.config.json'))

$ErrorActionPreference = 'Continue'
$PSNativeCommandUseErrorActionPreference = $false
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$cfg = Get-Content -LiteralPath $ConfigPath -Raw | ConvertFrom-Json -AsHashtable
$maxBytes = $cfg.ContainsKey('serverLogMaxBytes') ? [long]$cfg.serverLogMaxBytes : 10MB
$keep = $cfg.ContainsKey('serverLogKeep') ? [int]$cfg.serverLogKeep : 5
$arguments = $cfg.ContainsKey('arguments') ? @($cfg.arguments) : @('serve')
$path = Join-Path $cfg.logDir 'ollama-server.log'

function Open-Log {
    $stream = [IO.FileStream]::new($path, 'Append', 'Write', 'ReadWrite, Delete')
    $writer = [IO.StreamWriter]::new($stream)
    $writer.AutoFlush = $true
    $writer
}

$writer = Open-Log
function Write-Line([string]$Text) {
    if ($script:writer.BaseStream.Length -ge $maxBytes) {
        $script:writer.Dispose()
        for ($i = $keep - 1; $i -ge 1; $i--) {
            if (Test-Path -LiteralPath "$path.$i") { Move-Item -LiteralPath "$path.$i" "$path.$($i + 1)" -Force }
        }
        Move-Item -LiteralPath $path "$path.1" -Force
        $script:writer = Open-Log
    }
    $script:writer.WriteLine($Text)
}

Write-Line "$(Get-Date -Format 'yyyy-MM-ddTHH:mm:ss.fffzzz') [wrapper] starting the model server"
& $cfg.exe @arguments 2>&1 | ForEach-Object { Write-Line "$_" }
Write-Line "$(Get-Date -Format 'yyyy-MM-ddTHH:mm:ss.fffzzz') [wrapper] the model server ended with code $LASTEXITCODE"
$writer.Dispose()
