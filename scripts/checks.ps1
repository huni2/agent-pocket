param([switch]$SkipBuild)
$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $projectRoot
if (-not $SkipBuild) { & (Join-Path $PSScriptRoot 'build-native.ps1') }
$compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
$testOutput = Join-Path $projectRoot 'test-output'
New-Item -ItemType Directory -Path $testOutput -Force | Out-Null
if (-not $SkipBuild) {
    & $compiler /nologo /target:exe /optimize+ "/out:$testOutput\ConsoleFixture.exe" (Join-Path $projectRoot 'test\ConsoleFixture.cs')
    if ($LASTEXITCODE -ne 0) { throw 'Fixture build failed.' }
}
if (-not (Test-Path -LiteralPath '.\native\bin\ConsoleBridge.exe')) { throw 'Native bridge is not built.' }
if (-not (Test-Path -LiteralPath '.\test-output\ConsoleFixture.exe')) { throw 'Test fixture is not built.' }
& node --check src/server.mjs
if ($LASTEXITCODE -ne 0) { throw 'Server syntax check failed.' }
& node --check public/app.js
if ($LASTEXITCODE -ne 0) { throw 'UI syntax check failed.' }
& node --check src/connector.mjs
if ($LASTEXITCODE -ne 0) { throw 'Connector syntax check failed.' }
& node --check relay/worker.mjs
if ($LASTEXITCODE -ne 0) { throw 'Relay syntax check failed.' }
& node --test test/core.test.mjs test/menu.test.mjs test/native.test.mjs test/relay.test.mjs test/pairing.test.mjs test/access.test.mjs test/projects.test.mjs test/ui.test.mjs test/updates.test.mjs test/protection.test.mjs test/secure-browser.test.mjs test/demo.test.mjs
if ($LASTEXITCODE -ne 0) { throw 'Tests failed.' }
