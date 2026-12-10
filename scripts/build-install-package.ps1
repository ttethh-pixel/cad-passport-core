param(
    [Parameter(Mandatory=$true)][string]$NodeExe,
    [string]$NodeLicense,
    [string]$BridgeDll,
    [Parameter(Mandatory=$true)][string]$OutputZip
)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
. (Join-Path $root 'InstallerCommon.ps1')
$appVersion = Assert-AssistantAppVersion ((Get-Content -Raw -LiteralPath (Join-Path $root 'VERSION')).Trim())
$nodeSource = (Resolve-Path -LiteralPath $NodeExe).Path
if (!$NodeLicense) { $NodeLicense = Join-Path (Split-Path $nodeSource -Parent) 'LICENSE' }
$licenseSource = (Resolve-Path -LiteralPath $NodeLicense).Path
$zip = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($OutputZip)
$parent = Split-Path $zip -Parent
if ((Test-Path -LiteralPath $zip) -or (Test-Path -LiteralPath "$zip.sha256")) { throw 'Choose a new output archive.' }
$stage = Join-Path $parent ('package-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $stage | Out-Null
foreach ($entry in @('src','mcp','catalog','docs','examples','tasks','scripts','tests','python')) {
    robocopy.exe (Join-Path $root $entry) (Join-Path $stage $entry) /E /XD __pycache__ node_modules .runtime .git /XF *.pyc *.ps1 *.psm1 *.cmd *.bat /NJH /NJS /NFL /NDL /NP | Out-Null
    if ($LASTEXITCODE -ge 8) { throw "Cannot stage $entry (robocopy $LASTEXITCODE)." }
}
foreach ($entry in @('LICENSE','README.md','START-HERE.md','AGENTS.md')) {
    Copy-Item -LiteralPath (Join-Path $root $entry) -Destination $stage
}
$bridgeStage = Join-Path $stage 'bridge'
robocopy.exe (Join-Path $root 'bridge') $bridgeStage /E /XD bin obj /XF *.ps1 *.psm1 *.cmd *.bat /NJH /NJS /NFL /NDL /NP | Out-Null
if ($LASTEXITCODE -ge 8) { throw "Cannot stage bridge source (robocopy $LASTEXITCODE)." }
$release = Join-Path $bridgeStage 'Bin\Release'
$runtime = Join-Path $stage 'runtime'
New-Item -ItemType Directory -Path $release,$runtime | Out-Null
if (!$BridgeDll) { $BridgeDll = Join-Path $root 'bridge\Bin\Release\TflexAssistantBridge.dll' }
Copy-Item -LiteralPath $BridgeDll -Destination (Join-Path $release 'TflexAssistantBridge.dll')
$node = Join-Path $runtime 'node.exe'
$license = Join-Path $runtime 'LICENSE.txt'
Copy-Item -LiteralPath $nodeSource -Destination $node
Copy-Item -LiteralPath $licenseSource -Destination $license
if ((Get-Item -LiteralPath $license).Length -eq 0) { throw 'Expected the official Node.js LICENSE file.' }
$signature = Get-AuthenticodeSignature -LiteralPath $node
if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch '(?:^|,\s*)O=OpenJS Foundation(?:,|$)') {
    throw 'Expected the signed OpenJS Foundation Node.js executable.'
}
$nodeReader = [IO.BinaryReader]::new([IO.File]::OpenRead($node))
try {
    if ($nodeReader.ReadUInt16() -ne 0x5a4d) { throw 'Expected a Node.js x64 PE executable.' }
    $nodeReader.BaseStream.Position = 0x3c
    $nodeReader.BaseStream.Position = $nodeReader.ReadUInt32()
    if ($nodeReader.ReadUInt32() -ne 0x4550 -or $nodeReader.ReadUInt16() -ne 0x8664) {
        throw 'Expected a Node.js x64 PE executable.'
    }
}
finally { $nodeReader.Dispose() }
$nodeVersion = [Diagnostics.FileVersionInfo]::GetVersionInfo($node)
if ($nodeVersion.FileMajorPart -ne 24 -or $nodeVersion.OriginalFilename -ne 'node.exe') {
    throw 'Expected the official Node.js 24 executable.'
}
foreach ($required in @('python\pythonw.exe','python\Lib\site-packages\PIL','mcp\ocr-runtime\tesseract.exe','mcp\TflexDrawingOcr.exe','mcp\TflexAssistantGuide.exe')) {
    if (!(Test-Path -LiteralPath (Join-Path $stage $required))) { throw "Missing bundled dependency: $required" }
}
& (Join-Path $stage 'python\python.exe') -I -B -c 'import ssl; assert ssl.create_default_context().verify_mode == ssl.CERT_REQUIRED'
if ($LASTEXITCODE -ne 0) { throw 'The bundled Python cannot initialize verified TLS.' }
Save-AssistantManifest (Join-Path $stage 'PACKAGE.json') ([ordered]@{
    version=4; app_version=$appVersion; architecture='x64'; cad_major=17
    bridge_sha256=Get-AssistantHash (Join-Path $release 'TflexAssistantBridge.dll')
    ocr_sha256=Get-AssistantHash (Join-Path $stage 'mcp/TflexDrawingOcr.exe')
    guide_sha256=Get-AssistantHash (Join-Path $stage 'mcp/TflexAssistantGuide.exe')
    node_sha256=Get-AssistantHash $node
    node_license_sha256=Get-AssistantHash $license
    node_payload='runtime/node.exe'
})
tar.exe -a -cf $zip -C $stage .
if ($LASTEXITCODE -ne 0) { throw 'Creating the installation archive failed.' }
"$(Get-AssistantHash $zip)  $([IO.Path]::GetFileName($zip))" | Set-Content -LiteralPath "$zip.sha256" -Encoding ASCII
Write-Host "Archive: $zip"
Write-Host "Staged files: $stage"
