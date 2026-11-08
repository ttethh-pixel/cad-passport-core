$ErrorActionPreference='Stop'
$root=Split-Path -Parent $PSScriptRoot
$build=Join-Path $root 'test-artifacts'
New-Item -ItemType Directory -Force -Path $build | Out-Null
$exe=Join-Path $build 'BridgeTransportTests.exe'
$csc=Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
& $csc /nologo /target:exe "/out:$exe" /r:System.Web.Extensions.dll (Join-Path $root 'bridge\BridgeServer.cs') (Join-Path $root 'tests\BridgeTransportTests.cs')
if($LASTEXITCODE -ne 0){throw 'Transport test compilation failed'}
& $exe
if($LASTEXITCODE -ne 0){throw "Transport checks failed: $LASTEXITCODE"}
