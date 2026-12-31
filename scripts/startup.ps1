param([ValidateSet('Status','Install','Remove')][string]$Action='Status')
$ErrorActionPreference='Stop'
if ($env:OS -ne 'Windows_NT') { throw 'Windows is required.' }
$projectRoot=[IO.Path]::GetFullPath((Split-Path -Parent $PSScriptRoot))
$launcher=Join-Path $projectRoot 'start-remote.ps1'
if (-not (Test-Path -LiteralPath $launcher -PathType Leaf)) { throw 'Pocket launcher is missing.' }
$hasher=[Security.Cryptography.SHA256]::Create()
try { $suffix=([BitConverter]::ToString($hasher.ComputeHash([Text.Encoding]::UTF8.GetBytes($projectRoot.ToLowerInvariant())))).Replace('-','').Substring(0,12) } finally { $hasher.Dispose() }
$key='HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
$name='Pocket-'+$suffix
$command='powershell.exe -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "'+$launcher+'" -NoOpen'
$current=$null
if (Test-Path -LiteralPath $key) { $runKey=Get-Item -LiteralPath $key; try { $current=$runKey.GetValue($name,$null) } finally { $runKey.Dispose() } }
if ($Action -ne 'Status' -and $current -and $current -ne $command) { throw 'A different startup entry uses this name; no change was made.' }
if ($Action -eq 'Install') {
    if (-not (Test-Path -LiteralPath (Join-Path $projectRoot '.local\relay.json'))) { throw 'Configure the personal relay before enabling startup.' }
    if (-not (Test-Path -LiteralPath $key)) { New-Item -Path $key | Out-Null }
    New-ItemProperty -LiteralPath $key -Name $name -PropertyType String -Value $command -Force | Out-Null
    $current=$command
}
if ($Action -eq 'Remove' -and $current -eq $command) { Remove-ItemProperty -LiteralPath $key -Name $name; $current=$null }
@{ installed=($current -eq $command); currentUserOnly=$true; startsAfter='Windows login'; restoresTerminals=$false } | ConvertTo-Json
