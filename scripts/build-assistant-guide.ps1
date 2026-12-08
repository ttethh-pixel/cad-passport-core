param([string]$OutputExe = (Join-Path (Split-Path $PSScriptRoot -Parent) 'mcp\TflexAssistantGuide.exe'))
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$project = Join-Path $root 'bridge\TflexCodexBridge.csproj'
[xml]$definition = Get-Content -Raw -LiteralPath $project
$framework = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319'
$source = Join-Path $root 'bridge\AssistantGuide.cs'
$icon = Join-Path $root 'src\tflex-ai.ico'
$compilerArgs = @('/nologo','/codepage:65001','/target:winexe','/platform:x64','/optimize+','/define:STANDALONE_GUIDE',
    '/reference:System.Windows.Forms.dll','/reference:System.Drawing.dll',"/out:$OutputExe","/win32icon:$icon")
foreach ($resource in $definition.Project.ItemGroup.EmbeddedResource) {
    if ($resource.LogicalName -like 'AssistantGuide.*') {
        $image = Join-Path (Split-Path $project -Parent) $resource.Include
        $compilerArgs += "/resource:$image,$($resource.LogicalName)"
    }
}
& (Join-Path $framework 'csc.exe') @compilerArgs $source
if ($LASTEXITCODE -ne 0) { throw 'Could not build the offline assistant guide.' }
