param([string]$TflexRoot, [switch]$Elevated)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'InstallerCommon.ps1')

$manifest = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'PACKAGE.json') -Raw | ConvertFrom-Json
if ($manifest.version -ge 4) { throw 'This package uses bundled Node.js. Run the setup EXE for this package.' }
$dll = Join-Path $PSScriptRoot 'bridge\Bin\Release\TflexAssistantBridge.dll'
$nodeMsi = Join-Path $PSScriptRoot 'runtime\node-x64.msi'
foreach ($payload in @(@{Path=$dll; Hash=$manifest.bridge_sha256}, @{Path=$nodeMsi; Hash=$manifest.node_sha256})) {
    if ($payload.Hash -notmatch '^[a-f0-9]{64}$' -or (Get-AssistantHash $payload.Path) -ne $payload.Hash) {
        throw "Package checksum failed: $($payload.Path)"
    }
}

if (!$Elevated) {
    if ([string]::IsNullOrWhiteSpace($TflexRoot)) {
        $choices = @(Find-AssistantCadRoot)
        if ($choices.Count -eq 1) {
            $TflexRoot = $choices[0]
        } else {
            for ($i=0; $i -lt $choices.Count; $i++) { Write-Host "$($i+1). $($choices[$i])" }
            $TflexRoot = Read-Host 'Enter a number above or the full installation path of T-FLEX CAD 17 x64'
            if ($TflexRoot -match '^\d{1,6}$' -and [int]$TflexRoot -ge 1 -and [int]$TflexRoot -le $choices.Count) {
                $TflexRoot = $choices[[int]$TflexRoot-1]
            }
        }
    }
    if ([string]::IsNullOrWhiteSpace($TflexRoot)) { throw 'T-FLEX CAD 17 x64 was not selected.' }
    $TflexRoot = (Resolve-Path -LiteralPath $TflexRoot.Trim().Trim('"')).Path
    Assert-AssistantCadRoot $TflexRoot
    Write-Host "T-FLEX CAD: $TflexRoot"
    $arguments = '-NoProfile -ExecutionPolicy Bypass -File "{0}" -TflexRoot "{1}" -Elevated' -f $PSCommandPath, $TflexRoot.TrimEnd('\')
    $process = Start-Process -FilePath (Join-Path $PSHOME 'powershell.exe') -Verb RunAs -ArgumentList $arguments -PassThru -Wait
    if ($process.ExitCode -ne 0) { throw "Setup exited with code $($process.ExitCode)." }
    Write-Host 'Installed. Open T-FLEX CAD and select AI Assistant > Open Chat.'
    exit 0
}

Assert-AssistantCadRoot $TflexRoot
if (Get-Process -Name TFlexCad -ErrorAction SilentlyContinue) { throw 'Save your documents and close T-FLEX CAD before setup.' }
$programFiles = [Environment]::GetFolderPath('ProgramFiles')
function Find-SetupNode {
    $nodeDirectory = (Get-ItemProperty 'HKLM:\SOFTWARE\Node.js' -Name InstallPath -ErrorAction SilentlyContinue).InstallPath
    @($nodeDirectory, (Join-Path $programFiles 'nodejs')) | Where-Object { $_ } | ForEach-Object {
        Get-Item -LiteralPath (Join-Path $_ 'node.exe') -ErrorAction SilentlyContinue
    } | Where-Object { $_.VersionInfo.FileMajorPart -ge 24 -and (Test-AssistantX64 $_.FullName) } | Select-Object -First 1
}
if (!(Find-SetupNode)) {
    $signature = Get-AuthenticodeSignature -LiteralPath $nodeMsi
    if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch '(?:^|,\s*)O=OpenJS Foundation(?:,|$)') {
        throw 'Bundled Node.js MSI signature could not be verified.'
    }
    $arguments = '/i "{0}" /quiet /norestart' -f $nodeMsi
    $process = Start-Process -FilePath (Join-Path $env:WINDIR 'System32\msiexec.exe') -WindowStyle Hidden -ArgumentList $arguments -PassThru -Wait
    if ($process.ExitCode -notin @(0,3010)) { throw "Node.js installation failed with code $($process.ExitCode)." }
    if ($process.ExitCode -eq 3010) { Write-Warning 'Windows Installer requested a restart.' }
}
$node = Find-SetupNode
if (!$node) { throw 'Setup did not find Node.js 24 x64 or later after installation.' }
Write-Host "Node.js: $($node.VersionInfo.FileVersion)"
& (Join-Path $PSScriptRoot 'Install.ps1') -TflexRoot $TflexRoot
