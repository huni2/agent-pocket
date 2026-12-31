param([Parameter(Mandatory=$true)][string]$WranglerPath, [Parameter(Mandatory=$true)][string]$AccountId)
$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $projectRoot
if (-not (Test-Path -LiteralPath $WranglerPath)) { throw 'Wrangler CLI was not found.' }
if ($AccountId -notmatch '^[a-f0-9]{32}$') { throw 'Invalid Cloudflare account ID.' }
$localDirectory = Join-Path $projectRoot '.local'
New-Item -ItemType Directory -Path $localDirectory -Force | Out-Null
$deploymentFile = Join-Path $localDirectory 'relay-deployment.json'
$configFile = Join-Path $localDirectory 'relay.json'
$encoding = New-Object System.Text.UTF8Encoding($false)
if (Test-Path -LiteralPath $deploymentFile) { $deployment = Get-Content -Raw -Encoding UTF8 -LiteralPath $deploymentFile | ConvertFrom-Json }
else {
    $deployment = @{ name = ('agent-pocket-relay-' + [guid]::NewGuid().ToString('N').Substring(0,8)); accountId = $AccountId }
    [IO.File]::WriteAllText($deploymentFile, ($deployment | ConvertTo-Json), $encoding)
}
if ($deployment.accountId -ne $AccountId) { throw 'Saved relay belongs to a different account. No changes were made.' }
Add-Type -AssemblyName System.Security
if (Test-Path -LiteralPath $configFile) {
    $savedRelay = Get-Content -Raw -Encoding UTF8 -LiteralPath $configFile | ConvertFrom-Json
    if ($savedRelay.protectedSecret) { $secret = [Text.Encoding]::UTF8.GetString([Security.Cryptography.ProtectedData]::Unprotect([Convert]::FromBase64String($savedRelay.protectedSecret), $null, [Security.Cryptography.DataProtectionScope]::CurrentUser)) }
    else { $secret = $savedRelay.secret }
}
if (-not $secret) {
    $secretBytes = New-Object byte[] 32
    $generator = [Security.Cryptography.RandomNumberGenerator]::Create()
    $generator.GetBytes($secretBytes)
    $generator.Dispose()
    $secret = [BitConverter]::ToString($secretBytes).Replace('-','').ToLowerInvariant()
    $protectedSecret = [Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Protect([Text.Encoding]::UTF8.GetBytes($secret), $null, [Security.Cryptography.DataProtectionScope]::CurrentUser))
    [IO.File]::WriteAllText($configFile, (@{ url = $null; protectedSecret = $protectedSecret; vault = 'windows-current-user' } | ConvertTo-Json), $encoding)
}
$previousAccount = $env:CLOUDFLARE_ACCOUNT_ID
$previousMetrics = $env:WRANGLER_SEND_METRICS
try {
    $env:CLOUDFLARE_ACCOUNT_ID = $AccountId
    $env:WRANGLER_SEND_METRICS = 'false'
    Write-Host "Deploying a separate Worker: $($deployment.name)"
    & node '.\scripts\stamp-release.mjs'
    if ($LASTEXITCODE -ne 0) { throw 'App release stamping failed.' }
    $output = & node $WranglerPath deploy --config relay/wrangler.toml --name $deployment.name --message 'Agent Pocket authenticated personal relay'
    $deployExit = $LASTEXITCODE
    $output | ForEach-Object { Write-Host $_ }
    if ($deployExit -ne 0) { throw 'Relay deployment failed. No paid plan upgrades are performed by this script.' }
    $deployText = $output -join "`n"
    $urlMatches = [regex]::Matches($deployText, 'https://[a-z0-9.-]+\.workers\.dev')
    if ($urlMatches.Count -eq 0) { throw 'Worker URL was not found in deployment output.' }
    $relayUrl = $urlMatches[$urlMatches.Count-1].Value
    $secret | & node $WranglerPath secret put CONNECTOR_SECRET --config relay/wrangler.toml --name $deployment.name
    if ($LASTEXITCODE -ne 0) { throw 'Connector secret setup failed.' }
    $protectedSecret = [Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Protect([Text.Encoding]::UTF8.GetBytes($secret), $null, [Security.Cryptography.DataProtectionScope]::CurrentUser))
    [IO.File]::WriteAllText($configFile, (@{ url = $relayUrl; protectedSecret = $protectedSecret; vault = 'windows-current-user' } | ConvertTo-Json), $encoding)
    Write-Host "DEPLOYED: $relayUrl"
    Write-Host 'Connector credentials are stored only in .local/relay.json and the Worker secret store; not printed.'
} finally {
    $env:CLOUDFLARE_ACCOUNT_ID = $previousAccount
    $env:WRANGLER_SEND_METRICS = $previousMetrics
}
