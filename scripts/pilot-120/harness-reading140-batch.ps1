param(
 [Parameter(Mandatory)][string]$FramesPath,
 [Parameter(Mandatory)][string]$ProviderPatch,
 [Parameter(Mandatory)][string]$NewWorkPath,
 [Parameter(Mandatory)][string]$Model,
 [switch]$Caption
)
$ErrorActionPreference='Stop'
$frames=(Resolve-Path -LiteralPath $FramesPath).Path
$provider=(Resolve-Path -LiteralPath $ProviderPatch).Path
$images=@(Get-ChildItem -LiteralPath $frames -File -Filter '*.png' | Sort-Object Name)
if(!$images.Count){throw 'No PNG files provided'}
if($images.Count -gt 16){throw 'Select one dimension chain and its units note'}
if(Test-Path -LiteralPath $NewWorkPath){throw 'Use a new output directory'}
$work=(New-Item -ItemType Directory -Path $NewWorkPath).FullName
$worker=Join-Path $PSScriptRoot 'harness-reading140.ps1'
$audit=Join-Path $PSScriptRoot 'harness-reading140-audit.mjs'
$dirs=@()
foreach($image in $images){
 $sessionDir=Join-Path $work $image.BaseName
 $kind=if($Caption){'caption'}elseif($image.BaseName -match '^unit(?:-|$)'){'unit'}else{'nominal'}
 $run=@('-NoProfile','-File',$worker,'-ImagePath',$image.FullName,'-ProviderPatch',$provider,'-NewWorkPath',$sessionDir,'-ReadingKind',$kind)
 pwsh @run
 if($LASTEXITCODE -ne 0){exit $LASTEXITCODE}
 $dirs+=,$sessionDir
}
node $audit $Model @dirs | Set-Content -LiteralPath (Join-Path $work 'observations.json') -Encoding utf8
if($LASTEXITCODE -ne 0){exit $LASTEXITCODE}
