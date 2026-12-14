param(
 [Parameter(Mandatory)][string]$ImagePath,
 [Parameter(Mandatory)][string]$ProviderPatch,
 [Parameter(Mandatory)][string]$NewWorkPath,
 [ValidateSet('nominal','unit','caption')][string]$ReadingKind='nominal'
)
$ErrorActionPreference='Stop'
$cli=Join-Path $HOME 'AppData/Local/Programs/DeepSeek Harness/resources/runtime/cli/bin/dsh.cmd'
if(!(Test-Path -LiteralPath $cli)){throw 'DeepSeek Harness CLI is missing'}
$provider=(Resolve-Path -LiteralPath $ProviderPatch).Path
$url=(Get-Content -LiteralPath $provider | Select-String '^\s*baseURL:\s*' | ForEach-Object {($_.Line -split ':\s+',2)[1].Trim()})
if(@($url).Count -ne 1){throw 'A single configured local model endpoint is required'}
$endpoint=[Uri]$url
if(!$endpoint.IsLoopback -or $endpoint.Scheme -notin @('http','https')){throw 'Provider URL must be on loopback'}
$source=(Resolve-Path -LiteralPath $ImagePath).Path
if((Get-Item -LiteralPath $source).Extension -ine '.png'){throw 'Pass one PNG issued by MCP'}
if(Test-Path -LiteralPath $NewWorkPath){throw 'Use a new output directory'}
$work=(New-Item -ItemType Directory -Path $NewWorkPath).FullName
$previousHome=$env:DSH_HOME
$env:DSH_HOME=Join-Path $work 'home'
Copy-Item -LiteralPath $source -Destination (Join-Path $work 'input.png')
$prompt=if($ReadingKind -eq 'unit'){
 'Вызови read_image для файла input.png. Перед тобой один кадр с пометкой о единицах размеров чертежа. Перепиши пометку дословно. Если пометка отсутствует, видна частично или нечитаема, верни UNREADABLE. Не предполагай единицу по стандарту. Верни только JSON с полем literal. Не открывай другие файлы и не вызывай shell.'
}elseif($ReadingKind -eq 'caption'){
 'Вызови read_image для файла input.png. Это фрагмент машиностроительного чертежа. Перепиши дословно только печатную подпись вида рядом с контуром. Если подпись отсутствует, видна частично или неоднозначна, верни UNREADABLE. Верни только JSON с полем literal. Не открывай другие файлы и не вызывай shell.'
}else{
 'Вызови read_image для файла input.png. Это один кадр размерной надписи с машиностроительного чертежа. Перепиши дословно всю читаемую размерную надпись, включая знаки и единицу только если они есть на кадре. Не вычисляй число, не добавляй единицу по умолчанию. Если надпись отсутствует, неясна или видны разные надписи, верни UNREADABLE. Верни только JSON с полем literal. Не открывай другие файлы и не вызывай shell.'
}
Push-Location $work
try{
 & $cli --profile headless --patch $provider --json --permission-mode workspace-write --approval-policy never $prompt 1> events.jsonl 2> stderr.log
 $status=$LASTEXITCODE
 if($status -ne 0){Get-Content -LiteralPath stderr.log -Tail 12}
 exit $status
} finally {
 Pop-Location
 $env:DSH_HOME=$previousHome
}
