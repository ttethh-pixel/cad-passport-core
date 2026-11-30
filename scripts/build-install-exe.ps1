param(
    [Parameter(Mandatory=$true)][string]$PackageZip,
    [Parameter(Mandatory=$true)][string]$OutputExe
)
$ErrorActionPreference = 'Stop'
$zip = (Resolve-Path -LiteralPath $PackageZip).Path
$output = [IO.Path]::GetFullPath($ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($OutputExe))
if ([IO.Path]::GetExtension($output) -ne '.exe') { throw 'Expected an EXE output path.' }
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
Write-Host "EXE: $output"
