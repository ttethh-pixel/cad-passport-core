param(
    [Parameter(Mandatory)][string]$ChatSource,
    [Parameter(Mandatory)][string]$OutputDirectory,
    [string]$CadDir = "$env:ProgramFiles\T-FLEX CAD 17\Program"
)
$ErrorActionPreference = 'Stop'
$commit = '41f4d08a03c5e89ecad5103e59bcc876731d1b49'
$root = (Resolve-Path -LiteralPath $ChatSource).Path
if ((git -C $root rev-parse HEAD) -ne $commit) { throw "Expected T-FLEX-mcp-chat $commit" }
$changes = git -C $root status --porcelain -- bridge docs/assets
if ($LASTEXITCODE -or $changes) { throw 'Expected clean upstream sources' }
$bridge = Join-Path $root 'bridge'
$dir = (New-Item -ItemType Directory -Path $OutputDirectory).FullName
$encoding = [Text.UTF8Encoding]::new($true)
$code = [IO.File]::ReadAllText("$bridge\Engineering.cs")
$marker = 'if(action=="selection")return ReadSelection();'
$actions = @'
      if(action=="preview_selected_bore")return PreviewSelectedBore(a);
      if(action=="apply_selected_bore") {
        try { return ApplySelectedBore(a); }
        catch(Exception e) {
          string id=S(a,"operation_id");
          if(id!=null&&journal.ContainsKey(id))throw;
          return D("status","failed","cad_entered",false,"operation_id",id,"request_hash",S(a,"request_hash"),
            "error",D("code","PREFLIGHT_REJECTED","message",e.Message));
        }
      }
'@
if (!$code.Contains($marker)) { throw 'Missing dispatcher' }
$code = $code.Replace($marker, $marker + [Environment]::NewLine + $actions)
$code = $code.Replace('"selection_context",true,','"selection_context",true,"selection_edit_version",1,')
[IO.File]::WriteAllText("$dir\Engineering.cs",$code,$encoding)
[xml]$proj = Get-Content -Raw -LiteralPath "$bridge\TflexCodexBridge.csproj"
$csc = "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
$opts = @('/nologo','/target:library','/optimize+','/codepage:65001',"/out:$dir\TflexAssistantBridge.dll")
foreach ($ref in $proj.Project.ItemGroup.Reference) {
    if (!$ref) { continue }
    $dll = $ref.Include + '.dll'
    if ($ref.HintPath) { $dll = Join-Path $CadDir $dll }
    $opts += "/reference:$dll"
}
foreach ($item in $proj.Project.ItemGroup.EmbeddedResource) {
    if ($item) { $opts += "/resource:$bridge\$($item.Include),$($item.LogicalName)" }
}
foreach ($file in $proj.Project.ItemGroup.Compile) {
    if ($file -and $file.Include -notin @('Engineering.cs','BridgePlugin.cs')) { $opts += Join-Path $bridge $file.Include }
}
$opts += "$dir\Engineering.cs"
$opts += "$PSScriptRoot\Engineering.SelectedBore.cs"
$plugin = [IO.File]::ReadAllText("$bridge\BridgePlugin.cs")
$plugin = $plugin.Replace('base.OnCreateTools();RegisterCommand', 'base.OnCreateTools();if(!File.Exists(Path.Combine(Path.GetDirectoryName(GetType().Assembly.Location),"TflexAssistant.root")))return;RegisterCommand')
[IO.File]::WriteAllText("$dir\BridgePlugin.cs",$plugin,$encoding)
$opts += "$dir\BridgePlugin.cs"
& $csc @opts
if ($LASTEXITCODE) { throw 'C# build failed' }
Copy-Item -LiteralPath "$bridge\TflexCodexBridge.tfa" -Destination "$dir\TflexAssistantBridge.tfa"
Get-FileHash -LiteralPath "$dir\TflexAssistantBridge.dll"
