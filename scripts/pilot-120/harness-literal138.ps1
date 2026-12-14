param(
 [Parameter(Mandatory)][string]$ImagePath,
 [Parameter(Mandatory)][string]$ProviderPatch,
 [Parameter(Mandatory)][string]$NewWorkPath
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
$prompt='Вызови read_image для файла input.png. Это кадр машиностроительного чертежа. Прочитай дословно полную подпись вида под геометрией. Если несколько надписей или текст неясен, выведи UNREADABLE. Не исправляй написание. Верни только JSON с полем literal. Не открывай другие файлы и не вызывай shell.'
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
