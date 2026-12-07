# Runs the performance probe against a fresh profile and prints the results.
#   powershell -File scripts\perf.ps1 [-Runs 3] [-Label before]
param([int]$Runs = 3, [string]$Label = 'run')
$root = Split-Path $PSScriptRoot -Parent
Set-Location $root
$js = Get-Content -Raw (Join-Path $PSScriptRoot 'perf-ui.js')
for ($i = 1; $i -le $Runs; $i++) {
  $prof = Join-Path $env:TEMP "mb-perf-$i"
  Remove-Item $prof -Recurse -Force -ErrorAction SilentlyContinue
  $env:MB_PROFILE = $prof
  $env:MB_PERF = '1'
  $env:MB_SHOT = Join-Path $env:TEMP "mb-perf-$i.png"
  $env:MB_SHOT_JS = $js
  $env:MB_SHOT_DELAY = '300'
  $env:MB_SHOT_WAIT = '3000'
  npx electron . 2>$null | Out-Null
  $log = Join-Path $prof 'logs\nautilus.log'
  if (Test-Path $log) { Get-Content $log | Where-Object { $_ -match 'PERF' } | ForEach-Object { "[$Label $i] " + ($_ -replace '^\S+ ', '') } }
  else { "[$Label $i] no log" }
}
