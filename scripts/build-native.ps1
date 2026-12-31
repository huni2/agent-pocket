$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
$outputDirectory = Join-Path $projectRoot 'native\bin'
New-Item -ItemType Directory -Path $outputDirectory -Force | Out-Null
& $compiler /nologo /target:winexe /optimize+ /reference:System.Web.Extensions.dll /reference:System.Management.dll "/out:$outputDirectory\ConsoleBridge.exe" (Join-Path $projectRoot 'native\ConsoleBridge.cs')
if ($LASTEXITCODE -ne 0) { throw 'ConsoleBridge build failed.' }
Write-Host 'Built native/bin/ConsoleBridge.exe'
