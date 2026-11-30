param([string]$TflexRoot='D:\Program Files\T-FLEX CAD')
$ErrorActionPreference='Stop'
$msbuild=Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\MSBuild.exe'
& $msbuild (Join-Path $PSScriptRoot 'bridge\TflexCodexBridge.csproj') /p:Configuration=Release "/p:TflexCadDir=$TflexRoot\Program" /verbosity:minimal
if($LASTEXITCODE -ne 0){throw 'Bridge build failed'}
& (Join-Path $PSScriptRoot 'scripts/build-drawing-ocr.ps1')
