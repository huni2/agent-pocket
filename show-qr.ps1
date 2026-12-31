$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
if (-not (Test-Path -LiteralPath '.\.local\desktop-url.txt')) { throw '먼저 start.cmd로 포켓을 실행하세요.' }
& '.\scripts\open-qr.ps1'
