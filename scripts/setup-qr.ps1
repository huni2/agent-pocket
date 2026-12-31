$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath (Split-Path -Parent $PSScriptRoot)
& npm install qrcode@1.5.4 --save-exact --ignore-scripts --no-audit --no-fund
if ($LASTEXITCODE -ne 0) { throw 'QR dependency installation failed.' }
