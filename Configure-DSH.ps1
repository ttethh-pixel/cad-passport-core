[CmdletBinding()]
param([string]$NodePath)
$ErrorActionPreference = 'Stop'
# This script writes ONE file in this folder; it never edits the DSH profile.
$root = (Resolve-Path -LiteralPath $PSScriptRoot).Path
foreach ($relative in @('mcp\engineer-server.mjs', 'mcp\pdm\router.mjs', 'mcp\assembly\jobs.mjs', 'mcp\assembly\components.json', 'mcp\vision\compare.mjs', 'mcp\vision\shape.mjs', 'mcp\vision\stage.mjs', 'mcp\vision\analysis.mjs', 'mcp\vision\compiler.mjs', 'mcp\vision\batch.mjs', 'mcp\vision\evidence.mjs', 'mcp\building-instructions.txt', 'mcp\dsh-instructions.txt',
    'mcp\node_modules\z3-solver\build\z3-built.wasm',
    'mcp\node_modules\clipper2-wasm\dist\umd\clipper2z.wasm',
    'mcp\node_modules\@hyzyla\pdfium\dist\pdfium.wasm',
    'mcp\vision\PP-OCRv5_mobile_det.onnx', 'mcp\node_modules\onnxruntime-web\dist\ort.node.min.mjs',
    'mcp\node_modules\@techstark\opencv-js\dist\opencv.js', 'mcp\node_modules\pngjs\package.json', 'mcp\node_modules\jpeg-js\package.json',
    'catalog\operation-intent.json', 'dsh-plugin-bundle\package.json',
    'dsh-plugin-bundle\cordis.patch.yml')) {
    if (!(Test-Path -LiteralPath (Join-Path $root $relative) -PathType Leaf)) {
        throw "Incomplete portable folder: $relative"
    }
}
$skills = Join-Path $root 'dsh-plugin-bundle\skills'
if (!(Test-Path -LiteralPath $skills -PathType Container)) { throw 'Missing bundled skills directory.' }
if ([string]::IsNullOrWhiteSpace($NodePath)) {
    $found = Get-Command node.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if (!$found) { throw 'Node.js not found. Install Node.js or pass -NodePath with the full node.exe path.' }
    $NodePath = $found.Source
}
$node = (Resolve-Path -LiteralPath $NodePath).Path
if (!(Test-Path -LiteralPath $node -PathType Leaf) -or (Split-Path $node -Leaf) -ine 'node.exe') {
    throw 'NodePath must name an existing node.exe executable.'
}
$nodeInfo = & $node -p 'JSON.stringify({version:process.versions.node,platform:process.platform,arch:process.arch})'
if ($LASTEXITCODE -ne 0) { throw 'Node.js validation failed.' }
$info = $nodeInfo | ConvertFrom-Json
if ([int]($info.version.Split('.')[0]) -lt 22 -or $info.platform -ne 'win32' -or $info.arch -ne 'x64') {
    throw 'This kit requires Node.js >=22 for Windows x64 (Node.js 24 LTS recommended).'
}
# YAML single-quoted scalars preserve backslashes; escape apostrophes, reject newlines.
function Quote-Yaml([string]$Value) {
    if ($Value -match '[\r\n\x00]') { throw 'Newlines/NUL are not supported in executable or root paths.' }
    return "'" + $Value.Replace("'", "''") + "'"
}
$nodeYaml = Quote-Yaml $node
$cwdYaml = Quote-Yaml (Join-Path $root 'mcp')
$skillsYaml = Quote-Yaml $skills
$patch = @"
# Generated on this machine by Configure-DSH.ps1. Re-run after moving the folder.
- insert:
    - id: tflex-mcp
      name: '@deepseek-ai/dsh-mcp-client'
      config:
        serverName: tflex
        transport: stdio
        command: $nodeYaml
        args: ['./engineer-server.mjs', '--dsh-vision']
        cwd: $cwdYaml
        toolCallTimeoutMs: 180000
        startupTimeoutMs: 30000
        maxInstructionBytes: 120000
        failOnStartupError: false

    - id: tflex-skills
      name: '@deepseek-ai/dsh-skill-filesystem'
      config:
        providerName: tflex
        includeDefaultRoots: false
        customSkillDirs:
          - $skillsYaml
        watch: true
"@
$target = Join-Path $root 'dsh-plugin-bundle\cordis.patch.yml'
[IO.File]::WriteAllText($target, ($patch + "`n"), (New-Object Text.UTF8Encoding($false)))
Write-Host "Configured bundle: $target"
Write-Host "Node.js $($info.version): $node"
Write-Host 'No profile changes made. Install the configured local bundle explicitly in DSH.'
