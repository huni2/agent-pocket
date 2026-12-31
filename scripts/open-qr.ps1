$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$protectedFile = Join-Path $projectRoot '.local\desktop-link.json'
if (Test-Path -LiteralPath $protectedFile) {
    Add-Type -AssemblyName System.Security
    $savedLink = Get-Content -Raw -Encoding UTF8 -LiteralPath $protectedFile | ConvertFrom-Json
    $desktopUrl = [Text.Encoding]::UTF8.GetString([Security.Cryptography.ProtectedData]::Unprotect([Convert]::FromBase64String($savedLink.protectedLink), $null, [Security.Cryptography.DataProtectionScope]::CurrentUser))
} else { $desktopUrl = (Get-Content -Raw -Encoding UTF8 -LiteralPath (Join-Path $projectRoot '.local\desktop-url.txt')).Trim() }
if ($desktopUrl -notmatch '^http://127\.0\.0\.1:[0-9]{1,5}/#admin=[a-zA-Z0-9_-]+$') { throw 'Invalid local management address.' }
Start-Process -FilePath $desktopUrl
