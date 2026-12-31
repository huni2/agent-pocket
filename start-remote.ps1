param([switch]$Verify,[int]$Port=4317,[int]$AdminPort=4319,[switch]$NoOpen)
$ErrorActionPreference='Stop'
Set-Location -LiteralPath $PSScriptRoot
if (-not (Test-Path -LiteralPath '.\node_modules\@simplewebauthn\server')) { throw 'Run npm ci first.' }
if (-not (Test-Path -LiteralPath '.\native\bin\ConsoleBridge.exe')) { & '.\scripts\build-native.ps1' }
$env:POCKET_PORT=[string]$Port
$env:POCKET_ADMIN_PORT=[string]$AdminPort
if ($NoOpen) { $env:POCKET_NO_OPEN='1' }
if ($Verify) { & node '.\src\connector.mjs' '--verify' } else { & node '.\src\connector.mjs' }
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
