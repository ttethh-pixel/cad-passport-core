param(
    [string]$TflexRoot = 'D:\Program Files\T-FLEX CAD',
    [string]$BridgeBuildDir = '',
    [string]$ApplicationRoot = ''
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'InstallerCommon.ps1')
$TflexRoot = (Resolve-Path -LiteralPath $TflexRoot).Path
$installPrefix = $TflexRoot.TrimEnd('\') + '\'
foreach ($cad in @(Get-Process TFlexCad -ErrorAction SilentlyContinue)) {
    try {
        $program = $cad.MainModule.FileName
        $loadedBridge = @($cad.Modules | Where-Object { $_.ModuleName -ieq 'TflexAssistantBridge.dll' })
        $usesInstallation = $program.StartsWith($installPrefix, [StringComparison]::OrdinalIgnoreCase) -or
            @($loadedBridge | Where-Object { $_.FileName.StartsWith($installPrefix, [StringComparison]::OrdinalIgnoreCase) }).Count -gt 0
    } catch {
        if ($cad.HasExited) { continue }
        throw "Could not verify the installation used by T-FLEX process $($cad.Id)."
    }
    if ($usesInstallation) { throw 'Close T-FLEX normally and save your documents before installing/updating this plugin.' }
}
if ([string]::IsNullOrWhiteSpace($BridgeBuildDir)) { $BridgeBuildDir = Join-Path $PSScriptRoot 'bridge\Bin\Release' }
if ([string]::IsNullOrWhiteSpace($ApplicationRoot)) { $ApplicationRoot = $PSScriptRoot }
$BridgeBuildDir = (Resolve-Path -LiteralPath $BridgeBuildDir).Path
$ApplicationRoot = (Resolve-Path -LiteralPath $ApplicationRoot).Path
foreach ($entry in @('src\app.py', 'mcp\engineer-server.mjs')) {
    if (-not (Test-Path -LiteralPath (Join-Path $ApplicationRoot $entry) -PathType Leaf)) { throw "Application root is incomplete: $entry" }
}
$ini = Join-Path $TflexRoot 'Program\Applications.ini'
$dll = Join-Path $BridgeBuildDir 'TflexAssistantBridge.dll'
$tfa = Join-Path $PSScriptRoot 'bridge\TflexCodexBridge.tfa'
foreach ($file in @($ini, $dll, $tfa)) { if (-not (Test-Path -LiteralPath $file -PathType Leaf)) { throw "Required file missing: $file" } }
$format = Read-AssistantIni $ini
$beforeSection = Get-AssistantSection $format.Text
$newline = if ($format.Text.Contains("`r`n")) { "`r`n" } else { "`n" }
$section = (@("[$AssistantGuid]", 'Type=1', 'Dll=TflexAssistantBridge.dll', 'Name=T-FLEX Assistant', 'AutoStart=1', 'Managed=1', '') -join $newline)
$newBody = Set-AssistantSection $format.Text $section
$backup = Join-Path $PSScriptRoot ('backups\install-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
New-Item -ItemType Directory -Path $backup | Out-Null
Copy-Item -LiteralPath $ini -Destination (Join-Path $backup 'Applications.ini')
$files = @()
$rootHashProvider = [Security.Cryptography.SHA256]::Create()
try { $rootHash = [BitConverter]::ToString($rootHashProvider.ComputeHash([Text.Encoding]::UTF8.GetBytes($ApplicationRoot))).Replace('-', '') }
finally { $rootHashProvider.Dispose() }
for ($i = 0; $i -lt $AssistantFiles.Count; $i++) {
    $relative = $AssistantFiles[$i]; $target = Resolve-AssistantTarget $TflexRoot $relative
    $existed = Test-Path -LiteralPath $target -PathType Leaf
    $saved = '{0}.bak' -f $i
    if ($existed) { Copy-Item -LiteralPath $target -Destination (Join-Path $backup $saved) }
    $expectedHash = if ($relative.EndsWith('.dll')) { Get-AssistantHash $dll } elseif ($relative.EndsWith('.tfa')) { Get-AssistantHash $tfa } else { $rootHash }
    $files += [ordered]@{ relative = $relative; existed = $existed; backup = $saved; before_sha256 = $(if ($existed) { Get-AssistantHash $target } else { $null }); installed_sha256 = $expectedHash }
}
$manifest = [ordered]@{ version = 1; kind = 'install'; status = 'prepared'; tflex_root = $TflexRoot; application_root = $ApplicationRoot; bridge_build_dir = $BridgeBuildDir; created = [DateTime]::UtcNow.ToString('o'); before_section = $beforeSection; installed_section = (Get-AssistantSection $newBody); files = $files }
$manifestPath = Join-Path $backup 'manifest.json'
Save-AssistantManifest $manifestPath $manifest
try {
    foreach ($entry in $files) {
        $target = Resolve-AssistantTarget $TflexRoot $entry.relative
        New-Item -ItemType Directory -Force -Path (Split-Path -Parent $target) | Out-Null
        if ($entry.relative.EndsWith('.dll')) { Copy-Item -LiteralPath $dll -Destination $target -Force }
        elseif ($entry.relative.EndsWith('.tfa')) { Copy-Item -LiteralPath $tfa -Destination $target -Force }
        else { [IO.File]::WriteAllText($target, $ApplicationRoot, (New-Object Text.UTF8Encoding($false))) }
        if ((Get-AssistantHash $target) -ne $entry.installed_sha256) { throw "Installed payload verification failed: $target" }
    }
    Write-AssistantIni $ini $newBody $format
    $manifest.status = 'installed'; Save-AssistantManifest $manifestPath $manifest
} catch {
    $manifest.status = 'failed'; $manifest['error'] = $_.Exception.Message; Save-AssistantManifest $manifestPath $manifest
    throw "Installation incomplete. Preserve backup and run Rollback.ps1 -BackupPath '$backup'. Error: $($_.Exception.Message)"
}
Write-Host "Installed both Program and API plugin copies. Backup: $backup. Restart T-FLEX. Legacy bridge state was preserved."
