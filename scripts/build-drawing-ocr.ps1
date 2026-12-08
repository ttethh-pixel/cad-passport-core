param([string]$OutputExe = (Join-Path (Split-Path $PSScriptRoot -Parent) 'mcp\TflexDrawingOcr.exe'))
$ErrorActionPreference = 'Stop'
$framework = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319'
$metadata = Join-Path $env:WINDIR 'System32\WinMetadata'
$references = @('System.Drawing.dll','System.Web.Extensions.dll',(Join-Path $framework 'System.Runtime.dll'),(Join-Path $framework 'System.Runtime.InteropServices.WindowsRuntime.dll'),(Join-Path $framework 'System.Runtime.WindowsRuntime.dll'))
$references += @('Windows.Data.winmd','Windows.Foundation.winmd','Windows.Globalization.winmd','Windows.Graphics.winmd',
    'Windows.Media.winmd','Windows.Storage.winmd') | ForEach-Object { Join-Path $metadata $_ }
$compilerArgs = @('/nologo','/target:exe','/platform:x64','/optimize+',"/out:$OutputExe")
$compilerArgs += $references | ForEach-Object { "/reference:$_" }
$compilerArgs += (Join-Path $PSScriptRoot 'DrawingOcr.cs')
& (Join-Path $framework 'csc.exe') @compilerArgs
if ($LASTEXITCODE -ne 0) { throw 'Could not build the drawing OCR worker.' }
