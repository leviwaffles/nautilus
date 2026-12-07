# Runs one probe script in a fresh dev profile and prints its PERF lines.
#   powershell -File scripts\probe.ps1 scripts\perf-panels.js
param([Parameter(Mandatory)][string]$Js, [int]$Wait = 4000, [string]$Settings = '')
$root = Split-Path $PSScriptRoot -Parent
Set-Location $root
$prof = Join-Path $env:TEMP 'mb-probe'
Remove-Item $prof -Recurse -Force -ErrorAction SilentlyContinue
$env:MB_PROFILE = $prof
if ($Settings) { New-Item -ItemType Directory -Force (Join-Path $prof 'data') | Out-Null; Set-Content (Join-Path $prof 'data\settings.json') $Settings -Encoding ascii }
$env:MB_PERF = '1'
$env:MB_SHOT = Join-Path $env:TEMP 'mb-probe.png'
$env:MB_SHOT_JS = Get-Content -Raw $Js
$env:MB_SHOT_DELAY = '300'
$env:MB_SHOT_WAIT = "$Wait"
npx electron . 2>$null | Out-Null
Get-Content (Join-Path $prof 'logs\nautilus.log') -ErrorAction SilentlyContinue | Where-Object { $_ -match 'PERF|error' } | ForEach-Object { $_ -replace '^\S+ ', '' }
