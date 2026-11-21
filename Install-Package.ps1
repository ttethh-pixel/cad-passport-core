param([string]$TflexRoot)
$ErrorActionPreference = 'Stop'
$manifest = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'PACKAGE.json') -Raw | ConvertFrom-Json
$dll = Join-Path $PSScriptRoot 'bridge\Bin\Release\TflexAssistantBridge.dll'
if ((Get-FileHash -LiteralPath $dll -Algorithm SHA256).Hash -ne $manifest.bridge_sha256) {
    throw 'Bridge DLL does not match the package SHA-256.'
}
if ([string]::IsNullOrWhiteSpace($TflexRoot)) {
    $default = Join-Path $env:ProgramFiles 'T-FLEX CAD'
    if (!(Test-Path -LiteralPath (Join-Path $default 'Program\Applications.ini'))) {
        $default = 'D:\Program Files\T-FLEX CAD'
    }
    $TflexRoot = Read-Host "T-FLEX CAD root (Enter for $default)"
    if ([string]::IsNullOrWhiteSpace($TflexRoot)) { $TflexRoot = $default }
}
$TflexRoot = (Resolve-Path -LiteralPath $TflexRoot.Trim().Trim('"')).Path
if (!(Test-Path -LiteralPath (Join-Path $TflexRoot 'Program\Applications.ini') -PathType Leaf)) {
    throw 'Select the T-FLEX CAD root containing Program\Applications.ini.'
}
$installer = Join-Path $PSScriptRoot 'Install.ps1'
$arguments = '-NoProfile -ExecutionPolicy Bypass -File "{0}" -TflexRoot "{1}"' -f $installer, $TflexRoot.TrimEnd('\')
$process = Start-Process -FilePath (Join-Path $PSHOME 'powershell.exe') -Verb RunAs -ArgumentList $arguments -PassThru -Wait
if ($process.ExitCode -ne 0) { throw "T-FLEX installer exited with code $($process.ExitCode)." }
Write-Host 'Bridge installed. Start T-FLEX CAD.'
