$AssistantGuid = 'CE5F690D-71F4-4F86-84F6-0F4F350E19FC'
$AssistantFiles = @(
    'Program\TflexAssistantBridge.dll',
    'API\TflexAssistantBridge\TflexAssistantBridge.dll',
    'API\TflexAssistantBridge\TflexAssistantBridge.tfa'
)

function Resolve-AssistantTarget([string]$Root, [string]$Relative) {
    if ($Relative -notin $AssistantFiles) { throw "Unexpected installer target: $Relative" }
    $base = [IO.Path]::GetFullPath($Root).TrimEnd('\')
    $target = [IO.Path]::GetFullPath((Join-Path $base $Relative))
    if (-not $target.StartsWith($base + '\', [StringComparison]::OrdinalIgnoreCase)) { throw 'Installer target escaped T-FLEX directory.' }
    return $target
}

function Get-AssistantSection([string]$Text) {
    $pattern = '(?ims)^[ \t]*\[' + [regex]::Escape($AssistantGuid) + '\][^\r\n]*(?:\r?\n|\z).*?(?=^[ \t]*\[|\z)'
    $matches = [regex]::Matches($Text, $pattern)
    if ($matches.Count -gt 1) { throw 'Duplicate T-FLEX Assistant sections in Applications.ini; resolve before installation.' }
    if ($matches.Count -eq 1) { return $matches[0].Value }
    return ''
}

function Set-AssistantSection([string]$Text, [string]$Section) {
    $old = Get-AssistantSection $Text
    if ($old) {
        $index = $Text.IndexOf($old, [StringComparison]::Ordinal)
        $suffix = $Text.Substring($index + $old.Length)
        if ($Section -and $suffix -and -not $Section.EndsWith("`n")) {
            $Section += $(if ($Text.Contains("`r`n")) { "`r`n" } else { "`n" })
        }
        return $Text.Substring(0, $index) + $Section + $suffix
    }
    if (-not $Section) { return $Text }
    $newline = if ($Text.Contains("`r`n")) { "`r`n" } else { "`n" }
    return $Text + $(if ($Text -and -not $Text.EndsWith("`n")) { $newline } else { '' }) + $Section
}

function Read-AssistantIni([string]$Path) {
    $bytes = [IO.File]::ReadAllBytes($Path)
    $offset = 0
    if ($bytes.Length -ge 3 -and $bytes[0] -eq 239 -and $bytes[1] -eq 187 -and $bytes[2] -eq 191) {
        $encoding = New-Object Text.UTF8Encoding($true); $offset = 3
    } elseif ($bytes.Length -ge 2 -and $bytes[0] -eq 255 -and $bytes[1] -eq 254) {
        $encoding = [Text.Encoding]::Unicode; $offset = 2
    } elseif ($bytes.Length -ge 2 -and $bytes[0] -eq 254 -and $bytes[1] -eq 255) {
        $encoding = [Text.Encoding]::BigEndianUnicode; $offset = 2
    } else {
        $encoding = New-Object Text.UTF8Encoding($false, $true)
        try { $null = $encoding.GetString($bytes) }
        catch { $encoding = [Text.Encoding]::GetEncoding(1251) }
    }
    [pscustomobject]@{ Text = $encoding.GetString($bytes, $offset, $bytes.Length - $offset); Encoding = $encoding; Bom = ($offset -gt 0) }
}

function Write-AssistantIni([string]$Path, [string]$Text, $Format) {
    $body = $Format.Encoding.GetBytes($Text)
    if ($Format.Bom) { $body = $Format.Encoding.GetPreamble() + $body }
    [IO.File]::WriteAllBytes($Path, $body)
}

function Get-AssistantHash([string]$Path) {
    $stream = [IO.File]::OpenRead($Path)
    $provider = [Security.Cryptography.SHA256]::Create()
    try { return [BitConverter]::ToString($provider.ComputeHash($stream)).Replace('-', '') }
    finally { $provider.Dispose(); $stream.Dispose() }
}

function Save-AssistantManifest([string]$Path, $Value) {
    [IO.File]::WriteAllText($Path, ($Value | ConvertTo-Json -Depth 12), (New-Object Text.UTF8Encoding($false)))
}

function Test-AssistantX64([string]$Path) {
    try {
        $reader = New-Object IO.BinaryReader([IO.File]::OpenRead($Path))
        try {
            if ($reader.ReadUInt16() -ne 0x5a4d) { return $false }
            $reader.BaseStream.Position = 0x3c
            $reader.BaseStream.Position = $reader.ReadUInt32()
            return ($reader.ReadUInt32() -eq 0x4550 -and $reader.ReadUInt16() -eq 0x8664)
        } finally { $reader.Dispose() }
    } catch { return $false }
}

function Assert-AssistantCadRoot([string]$Root) {
    if (!$Root) { throw 'T-FLEX CAD path is required.' }
    $exe = Get-Item -LiteralPath (Join-Path $Root 'Program\TFlexCad.exe') -ErrorAction SilentlyContinue
    $ini = Join-Path $Root 'Program\Applications.ini'
    if (!$exe -or $exe.VersionInfo.FileMajorPart -ne 17 -or !(Test-AssistantX64 $exe.FullName) -or
        !(Test-Path -LiteralPath $ini -PathType Leaf)) {
        throw "Select a T-FLEX CAD 17 x64 installation: $Root"
    }
}

function Find-AssistantCadRoot {
    param([switch]$InstalledOnly)
    $locations = @(
        Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*',
            'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*',
            'HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*' -ErrorAction SilentlyContinue |
            Where-Object DisplayName -Match 'T[- ]?FLEX.*CAD' | ForEach-Object { $_.InstallLocation }
        if (!$InstalledOnly) {
            Get-Process -Name TFlexCad -ErrorAction SilentlyContinue | ForEach-Object {
                if ($_.Path) { Split-Path (Split-Path $_.Path -Parent) -Parent }
            }
        }
        Get-PSDrive -PSProvider FileSystem | ForEach-Object {
            Get-ChildItem -LiteralPath (Join-Path $_.Root 'Program Files') -Directory -Filter '*FLEX*' -ErrorAction SilentlyContinue |
                Select-Object -ExpandProperty FullName
        }
    )
    $valid = foreach ($raw in $locations) {
        if (!$raw) { continue }
        $candidate = [Environment]::ExpandEnvironmentVariables($raw.Trim().Trim('"'))
        if (![IO.Path]::IsPathRooted($candidate)) { continue }
        if ((Split-Path $candidate -Leaf) -ieq 'Program') { $candidate = Split-Path $candidate -Parent }
        try { Assert-AssistantCadRoot $candidate; (Resolve-Path -LiteralPath $candidate).Path.TrimEnd('\') } catch { }
    }
    $valid | Sort-Object -Unique
}

function Resolve-AssistantCadRoot([string]$Root) {
    if ($Root) {
        Assert-AssistantCadRoot $Root
        return (Resolve-Path -LiteralPath $Root).Path
    }
    $found = @(Find-AssistantCadRoot -InstalledOnly)
    if ($found.Count -ne 1) {
        throw 'Expected exactly one T-FLEX CAD 17 x64 installation. Specify -TflexRoot.'
    }
    return $found[0]
}

function Assert-CadStopped([string]$TflexRoot) {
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
}
