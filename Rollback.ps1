param([string]$TflexRoot = 'D:\Program Files\T-FLEX CAD', [string]$BackupPath)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'InstallerCommon.ps1')
if (Get-Process TFlexCad -ErrorAction SilentlyContinue) { throw 'Close T-FLEX normally before rolling back the plugin.' }
$TflexRoot = (Resolve-Path -LiteralPath $TflexRoot).Path
if (-not $BackupPath) {
    $choice = Get-ChildItem -LiteralPath (Join-Path $PSScriptRoot 'backups') -Directory | Where-Object { $_.Name -like 'install-*' -and (Test-Path -LiteralPath (Join-Path $_.FullName 'manifest.json')) } | Sort-Object Name -Descending | Select-Object -First 1
    if (-not $choice) { throw 'No installer manifest found. Supply -BackupPath for a backup made by this installer.' }
    $BackupPath = $choice.FullName
}
$BackupPath = (Resolve-Path -LiteralPath $BackupPath).Path
$manifestPath = Join-Path $BackupPath 'manifest.json'
$manifest = Get-Content -LiteralPath $manifestPath -Raw | ConvertFrom-Json
if ($manifest.version -ne 1 -or $manifest.kind -ne 'install' -or $manifest.tflex_root -ne $TflexRoot) { throw 'Backup manifest does not match this T-FLEX installation.' }
if (@($manifest.files).Count -ne $AssistantFiles.Count -or @($manifest.files.relative | Select-Object -Unique).Count -ne $AssistantFiles.Count) { throw 'Incomplete or duplicate file entries in rollback manifest.' }
if ($manifest.status -eq 'rolled_back') { Write-Host 'This installation was already rolled back.'; return }
$ini = Join-Path $TflexRoot 'Program\Applications.ini'
$format = Read-AssistantIni $ini
$currentSection = Get-AssistantSection $format.Text
if ($currentSection -ne $manifest.installed_section -and $currentSection -ne $manifest.before_section) { throw 'Assistant INI section was changed after installation. Review it before rollback; other sections are preserved.' }
foreach ($entry in $manifest.files) {
    $target = Resolve-AssistantTarget $TflexRoot $entry.relative
    if ($entry.backup -notmatch '^\d+\.bak$') { throw 'Unexpected backup file name in rollback manifest.' }
    if ($entry.existed) {
        $saved = Join-Path $BackupPath $entry.backup
        if (-not (Test-Path -LiteralPath $saved -PathType Leaf) -or (Get-AssistantHash $saved) -ne $entry.before_sha256) { throw "Backup missing or changed: $saved" }
    }
    if (Test-Path -LiteralPath $target -PathType Leaf) {
        $hash = Get-AssistantHash $target
        if ($hash -ne $entry.before_sha256 -and $hash -ne $entry.installed_sha256) { throw "File changed after installation; refusing to overwrite: $target" }
    }
}
$safety = Join-Path $PSScriptRoot ('backups\rollback-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
New-Item -ItemType Directory -Path $safety | Out-Null
Copy-Item -LiteralPath $ini -Destination (Join-Path $safety 'Applications.ini')
$index = 0
foreach ($entry in $manifest.files) {
    $target = Resolve-AssistantTarget $TflexRoot $entry.relative
    if (Test-Path -LiteralPath $target -PathType Leaf) { Copy-Item -LiteralPath $target -Destination (Join-Path $safety (($index.ToString()) + '.bak')) }
    if ($entry.existed) { New-Item -ItemType Directory -Force -Path (Split-Path -Parent $target) | Out-Null; Copy-Item -LiteralPath (Join-Path $BackupPath $entry.backup) -Destination $target -Force }
    elseif (Test-Path -LiteralPath $target -PathType Leaf) { Remove-Item -LiteralPath $target }
    $index++
}
Write-AssistantIni $ini (Set-AssistantSection $format.Text ([string]$manifest.before_section)) $format
$manifest.status = 'rolled_back'; $manifest | Add-Member -Force NoteProperty rolled_back_utc ([DateTime]::UtcNow.ToString('o'))
Save-AssistantManifest $manifestPath $manifest
Write-Host "Restored both plugin locations and only the Assistant INI section. Current-state backup: $safety. Disabled legacy GUID remains disabled."
