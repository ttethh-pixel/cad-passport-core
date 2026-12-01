param(
    [Parameter(Mandatory=$true)][string]$NodeMsi,
    [Parameter(Mandatory=$true)][string]$OutputZip
)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
. (Join-Path $root 'InstallerCommon.ps1')
$msi = (Resolve-Path -LiteralPath $NodeMsi).Path
$signature = Get-AuthenticodeSignature -LiteralPath $msi
if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch '(?:^|,\s*)O=OpenJS Foundation(?:,|$)') {
    throw 'Expected the signed OpenJS Foundation Node.js MSI.'
}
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
Copy-Item -LiteralPath (Join-Path $root 'bridge\Bin\Release\TflexAssistantBridge.dll') -Destination $release
Copy-Item -LiteralPath $msi -Destination (Join-Path $runtime 'node-x64.msi')
foreach ($required in @('python\pythonw.exe','python\Lib\site-packages\PIL','mcp\ocr-runtime\tesseract.exe','mcp\TflexDrawingOcr.exe')) {
    if (!(Test-Path -LiteralPath (Join-Path $stage $required))) { throw "Missing bundled dependency: $required" }
}
& (Join-Path $stage 'python\python.exe') -I -B -c 'import ssl; assert ssl.create_default_context().verify_mode == ssl.CERT_REQUIRED'
if ($LASTEXITCODE -ne 0) { throw 'The bundled Python cannot initialize verified TLS.' }
Save-AssistantManifest (Join-Path $stage 'PACKAGE.json') ([ordered]@{
    version=3; architecture='x64'; cad_major=17
    bridge_sha256=Get-AssistantHash (Join-Path $release 'TflexAssistantBridge.dll')
    ocr_sha256=Get-AssistantHash (Join-Path $stage 'mcp/TflexDrawingOcr.exe')
    node_sha256=Get-AssistantHash (Join-Path $runtime 'node-x64.msi')
    node_payload=(Split-Path $msi -Leaf)
})
tar.exe -a -cf $zip -C $stage .
if ($LASTEXITCODE -ne 0) { throw 'Creating the installation archive failed.' }
"$(Get-AssistantHash $zip)  $([IO.Path]::GetFileName($zip))" | Set-Content -LiteralPath "$zip.sha256" -Encoding ASCII
Write-Host "Archive: $zip"
Write-Host "Staged files: $stage"
