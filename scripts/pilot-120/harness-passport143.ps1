param(
 [Parameter(Mandatory)][string]$SourceImage,
 [Parameter(Mandatory)][string]$ProviderPatch,
 [Parameter(Mandatory)][string]$NewWorkPath,
 [ValidateSet('base','combined')][string]$Mode='combined',
 [ValidateSet('standard','focused','attached')][string]$Route='standard',
 [switch]$PreserveReadings,
 [switch]$ReadFirst,
 [switch]$CompactPassport,
 [ValidateRange(0,65536)][int]$OutputTokenBudget=0,
 [ValidateRange(0,3600)][int]$TimeLimitSeconds=0
)
$ErrorActionPreference='Stop'
if($ReadFirst -and (!$PreserveReadings -or $Mode -ne 'combined')){throw 'ReadFirst requires the preserved-reading experiment in combined mode'}
if($CompactPassport -and $Route -ne 'attached'){throw 'CompactPassport requires attached mode'}
$root=(Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../..')).Path
$cli=Join-Path $HOME 'AppData/Local/Programs/DeepSeek Harness/resources/runtime/cli/bin/dsh.cmd'
if(!(Test-Path -LiteralPath $cli)){throw 'DeepSeek Harness CLI is missing'}
$provider=(Resolve-Path -LiteralPath $ProviderPatch).Path
$urls=@(Get-Content -LiteralPath $provider | Select-String '^\s*baseURL:\s*' | ForEach-Object {($_.Line -split ':\s+',2)[1].Trim()})
if($urls.Count -ne 1){throw 'A single local provider is required'}
$uri=[Uri]$urls[0]
if(!$uri.IsLoopback -or $uri.Scheme -notin @('http','https')){throw 'Provider URL must be on loopback'}
$source=Get-Item -LiteralPath $SourceImage
if($source.Extension -notin '.png','.jpg','.jpeg'){throw 'Expected one raster source'}
if(Test-Path -LiteralPath $NewWorkPath){throw 'Use a new output directory'}
$run=(New-Item -ItemType Directory -Path $NewWorkPath).FullName
$sourceName='input'+$source.Extension.ToLowerInvariant()
$inputFile=Join-Path $run $sourceName
Copy-Item -LiteralPath $source.FullName -Destination $inputFile
if($OutputTokenBudget){
 $yaml=Get-Content -LiteralPath $provider -Raw
 $field=[regex]'(?m)^([ \t]*maxTokens:[ \t]*)[0-9]+([ \t]*\r?)$'
 if($field.Matches($yaml).Count -ne 1){throw 'Expected one model maxTokens field in the provider patch'}
 $provider=Join-Path $run 'provider-budget.yml'
 $replacement='${1}'+$OutputTokenBudget+'${2}'
 [IO.File]::WriteAllText($provider,$field.Replace($yaml,$replacement))
}
$node=(Get-Command node.exe -ErrorAction Stop).Source.Replace("'","''")
$mcp=(Join-Path $root 'mcp').Replace("'","''")
$serverArgs="['./engineer-server.mjs', '--dsh-vision']"
$sourceArgument=$inputFile
$nextTools='Затем tflex_start_analysis и tflex_interpret_sheet для текущего листа.'
if($Route -ne 'standard'){
 $focused=(Join-Path $root 'scripts/pilot-120/early-geometry-server143.mjs').Replace("'","''")
 $serverArgs="['$focused']"
 $nextTools='Сразу после этого вызови tflex_interpret_sheet для текущего листа.'
}
if($Route -eq 'attached'){
 $env:TFLEX_PILOT_SOURCE_143=$inputFile
 $sourceArgument=$sourceName
 $nextTools='Используй engineering_first143 из ответа. Сверь только нужные фрагменты и верни паспорт или конкретные вопросы.'
}
$patch=@"
- insert:
    - id: tflex-passport143
      name: '@deepseek-ai/dsh-mcp-client'
      config:
        serverName: tflex
        transport: stdio
        command: '$node'
        args: $serverArgs
        cwd: '$mcp'
        toolCallTimeoutMs: 120000
        startupTimeoutMs: 30000
        maxInstructionBytes: 120000
        failOnStartupError: true
"@
$overlay=Join-Path $run 'vision.yml'
[IO.File]::WriteAllText($overlay,$patch)
$env:DSH_HOME=Join-Path $run 'home'
$env:TFLEX_ASSISTANT_DATA=Join-Path $run 'data'
$env:TFLEX_PILOT_CROPS='1'
if($Route -ne 'standard'){$env:TFLEX_PILOT_METRICS_143=Join-Path $run 'mcp-times.jsonl'}
foreach($flag in (Get-ChildItem Env: | Where-Object Name -match '^TFLEX_(STUDY_\d+|OFFLINE_.*)$')){
 [Environment]::SetEnvironmentVariable($flag.Name,$null,'Process')
}
foreach($n in 118..141){
 $value=switch($n){120{'conflict'} 121{'joint'} 124{'guarded'} 128{'guarded'} default{'combined'}}
 [Environment]::SetEnvironmentVariable("TFLEX_STUDY_$n",$value,'Process')
}
if($Mode -eq 'combined'){$env:TFLEX_STUDY_143='combined'}
$env:TFLEX_UNIT_RESUME_143=if($PreserveReadings){'1'}else{'0'}
$env:TFLEX_PILOT_COMPACT_143=if($CompactPassport){'1'}else{'0'}
$env:TFLEX_READ_FIRST_143=if($ReadFirst){'1'}else{'0'}
$unitGuidance=if($PreserveReadings){'Если MCP вернул unit_question143, оставь эти чтения в паспорте как буквальные и задай один общий вопрос. Кадры уже сохранены. При ответе по примечанию MCP сам применит единицу к сохранённым строкам текущего листа.'}else{''}
$finalFormat=if($CompactPassport){'Верни один компактный JSON без Markdown: status, views [{view_id,role}], features [{name,view_id,parameters:[{name,literal,label_id}]}], unresolved [{view_id,question,label_id либо box_px}]. Используй только view_id и label_id, полученные через MCP с этого листа. Метка размера ссылается на выданный кадр, не повторяй frame_id, хеши, координаты, опоры и данные источника в итоговом JSON. Для вопроса об отсутствующей надписи укажи box_px. Все обязательные конструктивные элементы включи в features или разнеси по адресным вопросам. Если какой-то элемент не подтверждён, верни NEEDS_EVIDENCE с вопросом. Если всё подтверждено, верни PASSPORT_FOR_REVIEW. Не разрешай построение.'}else{'Верни только JSON с полями status (PASSPORT_FOR_REVIEW либо NEEDS_EVIDENCE), views, features, unresolved. features содержит конструктивные элементы, их расположение и подтверждённые параметры; для каждого параметра укажи вид, буквальную надпись, метку или область в пикселях, две опоры где применимо. unresolved указывает вид, область и конкретный вопрос. Не разрешай построение и не выводи текст вне JSON.'}
$prompt=@"
Составь паспорт детали с нуля по единственному исходному изображению. Работай только через MCP tflex и его кадры. Запрещены shell, поиск/открытие других файлов, библиотека, готовые паспорта, вызовы CAD и построение.
1. Вызови tflex_prepare_drawing_passport с image_path '$sourceArgument', passport_mode fresh и user_request 'Составь паспорт с нуля'. $nextTools
2. Сверь виды, внешний профиль, отверстия, выступы, вырезы и базы. Используй возвращённые кандидаты и координаты для выбора фрагментов. Читай надписи по выданным кадрам. Пиксельные расстояния не дают номинал. Если доступен tflex_read_sheet_unit143, используй его для реально видимого общего примечания. В новом маршруте отдавай буквальную надпись в literal. Если основания или номинал не подтверждены, укажи точную причину.
$unitGuidance
3. $finalFormat
"@
$env:TFLEX_PILOT_EPOCH_143=[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds().ToString()
$start=[Diagnostics.Stopwatch]::StartNew()
$timedOut=$false
Push-Location -LiteralPath $run
try{
 $cliArgs=@('--profile','headless','--patch',$provider,'--patch',$overlay,'--json','--permission-mode','workspace-write','--approval-policy','never',$prompt)
 if($TimeLimitSeconds -eq 0){
  & $cli @cliArgs 1> events.jsonl 2> stderr.log
  $status=$LASTEXITCODE
 }else{
  # Same executable and entry point as the installed dsh.cmd. The owned process
  # tree lets the panel advance after a timed-out document without stopping Strata.
  $install=(Resolve-Path -LiteralPath (Join-Path (Split-Path -Parent $cli) '../../../..')).Path
  $info=[Diagnostics.ProcessStartInfo]::new((Join-Path $install 'DeepSeek Harness.exe'))
  $info.WorkingDirectory=$run
  $info.UseShellExecute=$false
  $info.CreateNoWindow=$true
  $info.RedirectStandardOutput=$true
  $info.RedirectStandardError=$true
  $info.Environment['ELECTRON_RUN_AS_NODE']='1'
  $info.ArgumentList.Add('--expose-internals')
  $info.ArgumentList.Add((Join-Path $install 'resources/app.asar/dsh/node_modules/@deepseek-ai/dsh-desktop-host/lib/cli.js'))
  foreach($arg in $cliArgs){$info.ArgumentList.Add($arg)}
  $stdout=[IO.File]::Open((Join-Path $run 'events.jsonl'),[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::Read)
  $stderr=[IO.File]::Open((Join-Path $run 'stderr.log'),[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::Read)
  try{
   $owned=[Diagnostics.Process]::Start($info)
   $copies=@($owned.StandardOutput.BaseStream.CopyToAsync($stdout),$owned.StandardError.BaseStream.CopyToAsync($stderr))
   if(!$owned.WaitForExit($TimeLimitSeconds*1000)){
    $timedOut=$true
    if(!$owned.HasExited){$owned.Kill($true)}
    $owned.WaitForExit()
   }
   [Threading.Tasks.Task]::WaitAll([Threading.Tasks.Task[]]$copies)
   $status=if($timedOut){124}else{$owned.ExitCode}
  }finally{
   if($owned){$owned.Dispose()}
   $stdout.Dispose()
   $stderr.Dispose()
  }
 }
}finally{Pop-Location}
if(Select-String -LiteralPath (Join-Path $run 'stderr.log') -Pattern 'tflex-passport143 .*initial connection|server instructions exceed' -Quiet){$status=91}
$hash=(Get-FileHash -LiteralPath $inputFile).Hash.ToLowerInvariant()
[IO.File]::WriteAllText((Join-Path $run 'run.json'),(@{mode=$Mode; route=$Route; preserve_readings=[bool]$PreserveReadings; read_first=[bool]$ReadFirst; compact_passport=[bool]$CompactPassport; output_token_budget=if($OutputTokenBudget){$OutputTokenBudget}else{$null}; timed_out=$timedOut; limit_s=$TimeLimitSeconds; source_sha256=$hash; seconds=$start.Elapsed.TotalSeconds; exit_code=$status}|ConvertTo-Json -Compress))
exit $status
