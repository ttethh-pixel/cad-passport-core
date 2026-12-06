param(
    [Parameter(Mandatory=$true)][string]$PackageZip,
    [Parameter(Mandatory=$true)][string]$OutputExe
)
$ErrorActionPreference = 'Stop'
. (Join-Path (Split-Path $PSScriptRoot -Parent) 'InstallerCommon.ps1')
$zip = (Resolve-Path -LiteralPath $PackageZip).Path
$output = [IO.Path]::GetFullPath($ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($OutputExe))
if ([IO.Path]::GetExtension($output) -ne '.exe') { throw 'Expected an EXE output path.' }
Add-Type -AssemblyName System.IO.Compression.FileSystem
$archive = [IO.Compression.ZipFile]::OpenRead($zip)
try {
    $manifests = @($archive.Entries | Where-Object { $_.FullName -cin @('PACKAGE.json', './PACKAGE.json') })
    if ($manifests.Count -ne 1) { throw 'Expected exactly one PACKAGE.json in the installation archive.' }
    $reader = [IO.StreamReader]::new($manifests[0].Open())
    try { $manifest = $reader.ReadToEnd() | ConvertFrom-Json }
    finally { $reader.Dispose() }
    $appVersion = Assert-AssistantAppVersion $manifest.app_version
} finally { $archive.Dispose() }
$stem = [IO.Path]::GetFileNameWithoutExtension($output)
$suffix = "-$appVersion"
if (!$stem.EndsWith($suffix, [StringComparison]::Ordinal)) {
    $output = Join-Path ([IO.Path]::GetDirectoryName($output)) "$stem$suffix.exe"
}
if ((Test-Path -LiteralPath $output) -or (Test-Path -LiteralPath "$output.sha256")) { throw 'Choose a new output filename.' }
$compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
$source = Join-Path $PSScriptRoot 'InstallBootstrap.cs'
$icon = Join-Path (Split-Path -Parent $PSScriptRoot) 'src\tflex-ai.ico'
$compilerArgs = @('/nologo','/target:winexe','/platform:x64','/optimize+',
    '/reference:System.Windows.Forms.dll','/reference:System.IO.Compression.dll','/reference:System.Drawing.dll','/reference:System.Web.Extensions.dll',
    "/win32icon:$icon","/resource:$zip,TflexSetup.zip","/out:$output",$source,(Join-Path $PSScriptRoot 'NativeSetup.cs'),(Join-Path $PSScriptRoot 'CadApplications.cs'))
& $compiler @compilerArgs
if ($LASTEXITCODE -ne 0) { throw "Could not build EXE setup ($LASTEXITCODE)." }
$hash = (Get-FileHash -LiteralPath $output -Algorithm SHA256).Hash.ToLowerInvariant()
"$hash  $([IO.Path]::GetFileName($output))" | Set-Content -LiteralPath "$output.sha256" -Encoding ASCII
Write-Output $output
