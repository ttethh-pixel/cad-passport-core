param(
 [Parameter(Mandatory)][string]$ChatRepo,
 [Parameter(Mandatory)][string]$OutputDirectory,
 [string]$CadDir="$env:ProgramFiles\T-FLEX CAD 17\Program"
)
$ErrorActionPreference='Stop'
$commit='41f4d08a03c5e89ecad5103e59bcc876731d1b49'
if(Test-Path -LiteralPath $OutputDirectory){throw 'A new output directory is required'}
$dir=(New-Item -ItemType Directory -Path $OutputDirectory).FullName
$archive=Join-Path $dir 'upstream.zip'
& git -C $ChatRepo archive --format=zip --output=$archive $commit bridge docs/assets
if($LASTEXITCODE){throw 'Pinned upstream archive failed'}
Expand-Archive -LiteralPath $archive -DestinationPath "$dir\upstream"
$bridge="$dir\upstream\bridge"
$encoding=[Text.UTF8Encoding]::new($true)
function Replace-Exact([string]$value,[string]$old,[string]$new) {
 if(!$value.Contains($old)){throw "Missing pinned bridge marker: $old"}
 return $value.Replace($old,$new)
}
$code=[IO.File]::ReadAllText("$bridge\Engineering.cs")
$code=Replace-Exact $code 'Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"TflexAssistant","instances",Instance)' 'Path.Combine(ReserveLab.Data,"instances",Instance)'
$code=Replace-Exact $code '"selection_context",true,' '"selection_context",true,"csharp_reserve_version",1,"csharp_reserve_templates",new[]{ReserveLab.Template},"csharp_reserve_test_profile",true,'
$code=Replace-Exact $code '"revision",revisions[d],"active",Object.ReferenceEquals(d,TFlex.Application.ActiveDocument)' '"revision",revisions[d],"isolated_test_document",ReserveIsolatedUnsaved(d),"active",Object.ReferenceEquals(d,TFlex.Application.ActiveDocument)'
$code=Replace-Exact $code 'if(action=="run") {' 'if(action=="reserve_step")return ReserveStep(a); if(action=="run") {'
$code=Replace-Exact $code 'try{return Mutate(a);}catch(Exception e) {' 'try{if(!ReserveRunAllowed(a))throw new InvalidOperationException("RESERVE_LAB_RUN_GUARD");var intercepted=ReservePrimaryReceipt(a);return intercepted??Mutate(a);}catch(Exception e) {'
$code=Replace-Exact $code 'row["measurements"]=scoped;' 'row["measurements"]=scoped;if(reserveStep!=null){row["template"]=ReserveLab.Template;row["reserve_parent_operation_id"]=S(reserveStep,"parent_operation_id");row["reserve_parent_request_hash"]=S(reserveStep,"parent_request_hash");row["reserve_passport"]=Obj(reserveStep,"passport");}'
$code=Replace-Exact $code 'if(id=="create_block"){var o=new Block(d);' 'if(id=="create_block"){if(reserveStep!=null)return CenteredBlockReserve.Create(d,Positive(a,"x_mm"),Positive(a,"y_mm"),Positive(a,"z_mm"));var o=new Block(d);'
[IO.File]::WriteAllText("$dir\Engineering.cs",$code,$encoding)
$plugin=[IO.File]::ReadAllText("$bridge\BridgePlugin.cs")
$plugin=Replace-Exact $plugin 'Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"TflexAssistant","instances")' 'Path.Combine(ReserveLab.Data,"instances")'
$plugin=Replace-Exact $plugin 'Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"TflexAssistant")' 'ReserveLab.Data'
$plugin=Replace-Exact $plugin 'public static void Log(string text){try{' 'public static void Log(string text){try{if(!ReserveLab.Enabled)return;'
$plugin=Replace-Exact $plugin 'protected override void OnInitialize() {' 'protected override void OnInitialize() {if(!ReserveLab.Enabled)return;'
$plugin=[regex]::Replace($plugin,'(?s)protected override void OnCreateTools\(\) \{.*?(?=protected override void OnCommand\()','protected override void OnCreateTools() { }'+[Environment]::NewLine)
[IO.File]::WriteAllText("$dir\BridgePlugin.cs",$plugin,$encoding)
$server=[IO.File]::ReadAllText("$bridge\BridgeServer.cs")
$server=Replace-Exact $server 'if(args==null)throw new InvalidDataException("args object required");' 'if(args==null)throw new InvalidDataException("args object required");if(command!="engineering")throw new InvalidOperationException("RESERVE_LAB_ENGINEERING_ONLY");'
[IO.File]::WriteAllText("$dir\BridgeServer.cs",$server,$encoding)
[xml]$proj=Get-Content -Raw -LiteralPath "$bridge\TflexCodexBridge.csproj"
$csc="$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
$opts=@('/nologo','/target:library','/optimize+','/codepage:65001',"/out:$dir\TflexAssistantBridge.dll")
foreach($ref in $proj.Project.ItemGroup.Reference){if(!$ref){continue};$dll=$ref.Include+'.dll';if($ref.HintPath){$dll=Join-Path $CadDir $dll};$opts+="/reference:$dll"}
foreach($item in $proj.Project.ItemGroup.EmbeddedResource){if($item){$opts+="/resource:$bridge\$($item.Include),$($item.LogicalName)"}}
foreach($file in $proj.Project.ItemGroup.Compile){if($file -and $file.Include -notin @('Engineering.cs','BridgePlugin.cs','BridgeServer.cs')){$opts+=Join-Path $bridge $file.Include}}
$opts+=@("$dir\Engineering.cs","$dir\BridgePlugin.cs","$dir\BridgeServer.cs","$PSScriptRoot\Engineering.Reserve.cs","$PSScriptRoot\CenteredBlock.cs")
& $csc @opts
if($LASTEXITCODE){throw 'Test bridge build failed'}
Copy-Item -LiteralPath "$bridge\TflexCodexBridge.tfa" -Destination "$dir\TflexAssistantBridge.tfa"
Get-FileHash -LiteralPath "$dir\TflexAssistantBridge.dll"
