param([switch]$Check,[switch]$Login,[switch]$Deploy,[ValidatePattern('^$|^[a-fA-F0-9]{32}$')][string]$AccountId='')
$ErrorActionPreference='Stop'
$projectRoot=Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $projectRoot
if ($env:OS -ne 'Windows_NT') { throw 'Pocket requires Windows.' }
if (-not (Get-Command node -ErrorAction SilentlyContinue)) { throw 'Install a supported Node.js LTS release first.' }
$nodeVersion=& node -p 'process.versions.node'
if ([version]$nodeVersion -lt [version]'22.12.0') { throw 'Node.js 22.12 or newer is required. Use a supported security-patched release.' }
if ($Check) {
    $connectorReachable=$false
    $sameInstallation=$false
    $connectorPort=if ($env:POCKET_PORT) { [int]$env:POCKET_PORT } else { 4317 }
    try { $health=Invoke-RestMethod -Uri "http://127.0.0.1:$connectorPort/healthz" -TimeoutSec 2; $connectorReachable=$health.ok -eq $true -and $health.app -eq 'agent-pocket' } catch {}
    if ($connectorReachable -and (Test-Path -LiteralPath '.local\remote-info.json')) { try { $saved=Get-Content -Raw -Encoding UTF8 -LiteralPath '.local\remote-info.json' | ConvertFrom-Json; $sameInstallation=$saved.instance -and $saved.instance -eq $health.instance } catch {} }
    @{ windows=$true; node=$nodeVersion; dependencies=(Test-Path -LiteralPath 'node_modules\@simplewebauthn\server'); bridgeBuilt=(Test-Path -LiteralPath 'native\bin\ConsoleBridge.exe'); relayConfigured=(Test-Path -LiteralPath '.local\relay.json'); connectorReachable=$connectorReachable; sameInstallation=[bool]$sameInstallation } | ConvertTo-Json
    exit 0
}
& npm ci --ignore-scripts --no-audit --no-fund
if ($LASTEXITCODE -ne 0) { throw 'Dependency installation failed.' }
& (Join-Path $PSScriptRoot 'build-native.ps1')
if ($LASTEXITCODE -ne 0) { throw 'Console bridge build failed.' }
$wrangler=Join-Path $projectRoot 'node_modules\wrangler\bin\wrangler.js'
if ($Login) { & node $wrangler login; if ($LASTEXITCODE -ne 0) { throw 'Cloudflare login was not completed.' } }
if ($Deploy) {
    if (-not $AccountId) { throw 'Pass your own Cloudflare account ID with -AccountId.' }
    & (Join-Path $PSScriptRoot 'deploy-relay.ps1') -WranglerPath $wrangler -AccountId $AccountId
    if ($LASTEXITCODE -ne 0) { throw 'Personal relay deployment failed.' }
}
Write-Host 'Setup complete. Run start.cmd, then approve your phone from the notebook management screen.'
Write-Host 'To check this installation without changing it: .\scripts\setup.ps1 -Check'
