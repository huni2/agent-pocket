$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath (Split-Path -Parent $PSScriptRoot)
& npm install @simplewebauthn/server@14.2 @simplewebauthn/browser@14.2 --save-exact --ignore-scripts --no-audit --no-fund
if ($LASTEXITCODE -ne 0) { throw 'Passkey library installation failed.' }
Copy-Item -LiteralPath '.\node_modules\@simplewebauthn\browser\dist\bundle\index.umd.min.js' -Destination '.\public\webauthn.js' -Force
