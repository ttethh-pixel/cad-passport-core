$ErrorActionPreference='Stop'
$root=Split-Path -Parent $PSScriptRoot
$build=Join-Path $root 'test-artifacts'
New-Item -ItemType Directory -Force -Path $build | Out-Null
$compiler=Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
foreach($policy in @('RollbackProof','GeometrySafety')) {
  $testExe=Join-Path $build ($policy+'Tests.exe')
  & $compiler /nologo /target:exe /r:System.Core.dll /r:System.Web.Extensions.dll "/out:$testExe" (Join-Path $root ('bridge\'+$policy+'.cs')) (Join-Path $root ('tests\'+$policy+'Tests.cs'))
  if($LASTEXITCODE -ne 0){throw ($policy+' test compilation failed')}
  & $testExe
  if($LASTEXITCODE -ne 0){throw ($policy+' tests failed')}
}
& node --test (Join-Path $root 'tests\rollback-wiring.test.mjs')
if($LASTEXITCODE -ne 0){throw 'Rollback wiring tests failed'}
