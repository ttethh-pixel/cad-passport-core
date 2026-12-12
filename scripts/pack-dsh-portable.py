#!/usr/bin/env python3
"""Build a new, allowlisted DSH portable folder; stdlib only, no install/build actions."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import sys

SKIP_DIRS = {'.git', 'node_modules', '__pycache__', 'scratch', 'logs', 'backups',
             'test-artifacts', 'instances', 'sessions', 'drawing-passports', 'obj', 'bin'}
SKIP_FILES = {'credentials.json', 'auth.json', 'tokens.json', '.env'}
REQUIRED = ('LICENSE', 'VERSION', 'AGENTS.md', 'Configure-DSH.ps1', 'Install.ps1', 'InstallerCommon.ps1',
            'Rollback.ps1', 'bridge/TflexCodexBridge.tfa', 'src/app.py',
            'mcp/package.json', 'mcp/engineer-server.mjs', 'mcp/building-instructions.txt',
            'mcp/dsh-instructions.txt', 'mcp/package-lock.json', 'mcp/dsh-raster.mjs', 'catalog/operation-intent.json',
            'catalog/checked-recipes/index.json', 'catalog/recipe-search-phrases.json',
            'catalog/eskd-flange.json', 'catalog/eskd-drawing-recipes.json',
            'dsh-plugin-bundle/package.json', 'dsh-plugin-bundle/cordis.patch.yml',
            'docs/DSH-PORTABLE.md', 'scripts/smoke-dsh-portable.py',
            'scripts/pack-dsh-portable.py')


def beneath(path, root):
    try:
        path.relative_to(root)
        return True
    except ValueError:
        return False


def collect_tree(root, relative, suffixes):
    base = root / relative
    if not base.is_dir():
        return []
    result = []
    for folder, dirs, names in os.walk(base, followlinks=False):
        current = Path(folder)
        # Reject reparse-point escapes, including Windows directory junctions.
        dirs[:] = sorted(d for d in dirs if d.lower() not in SKIP_DIRS
                         and not (current / d).is_symlink()
                         and beneath((current / d).resolve(), base.resolve()))
        for name in sorted(names):
            source = current / name
            if (name.lower() in SKIP_FILES or name.startswith('.') or source.is_symlink()
                    or not beneath(source.resolve(), base.resolve())):
                continue
            if source.suffix.lower() in suffixes:
                result.append(source.relative_to(root))
    return result


def build(root, output, bridge=None, node=None, node_license=None, ocr_runtime=None):
    root = Path(root).resolve(strict=True)
    output = Path(output).resolve()
    if output.exists() or beneath(output, root):
        raise ValueError('Choose a NEW destination outside the source tree; nothing is overwritten.')
    for relative in REQUIRED:
        source = root / relative
        if not source.is_file() or source.is_symlink() or not beneath(source.resolve(), root):
            raise ValueError('Required file missing/unsafe: ' + relative)
    skills = root / 'dsh-plugin-bundle/skills'
    if not skills.is_dir() or not any(skills.rglob('SKILL.md')):
        raise ValueError('Bundled skills are missing.')
    bridge = Path(bridge).resolve(strict=True) if bridge else root / 'dist/TflexAssistantBridge.dll'
    if not bridge.is_file():
        raise ValueError('Prebuilt bridge missing: supply --bridge or build it explicitly before packaging.')
    if bool(node) != bool(node_license):
        raise ValueError('--node and --node-license must be supplied together.')
    optional_copies = []
    if node:
        for value, destination in ((node, 'runtime/node.exe'), (node_license, 'runtime/LICENSE.txt')):
            source = Path(value).resolve(strict=True)
            if not source.is_file() or source.stat().st_size == 0:
                raise ValueError('Optional Node executable/license must be nonempty files.')
            optional_copies.append((source, destination))
    # Do not auto-copy a developer runtime: explicit opt-in and complete licenses are required.
    ocr_files = []
    if ocr_runtime:
        ocr = Path(ocr_runtime).resolve(strict=True)
        for relative in ('tesseract.exe', 'tessdata/eng.traineddata', 'tessdata/rus.traineddata'):
            if not (ocr / relative).is_file():
                raise ValueError('Incomplete optional OCR runtime: ' + relative)
        if not any(p.is_file() and ('license' in p.name.lower() or 'copying' in p.name.lower())
                   for p in ocr.rglob('*')):
            raise ValueError('Include the OCR distribution licenses/notices before redistributing it.')
        # A selected OCR distribution can have extensionless notices and DLLs; reject links/escapes.
        for p in sorted(ocr.rglob('*')):
            if p.is_symlink() or not beneath(p.resolve(), ocr):
                raise ValueError('Links/escapes are not allowed in the optional OCR distribution.')
            if p.is_file():
                rel = p.relative_to(ocr)
                if any(part.lower() in SKIP_DIRS for part in rel.parts) or p.name.lower() in SKIP_FILES or p.name.startswith('.'):
                    continue
                ocr_files.append((p, 'mcp/ocr-runtime/' + rel.as_posix()))
    files = {Path(p) for p in REQUIRED}
    files.update(collect_tree(root, 'mcp', {'.mjs', '.js'}))
    files.update(collect_tree(root, 'mcp/vision', {'.txt','.onnx'}))
    for name in ('pngjs','jpeg-js','onnxruntime-web','onnxruntime-common','@techstark/opencv-js'):
        folder = 'mcp/node_modules/' + name
        if not (root / folder / 'package.json').is_file():
            raise ValueError('Run npm ci --prefix mcp --ignore-scripts before packaging')
        files.update(collect_tree(root, folder, {'.js', '.json', '.mjs', '.wasm', ''}))
    # Reviewed bundled recipe material, never machine-local candidate/verified registries.
    files.update(collect_tree(root, 'mcp/release-recipes', {'.json', '.cs', '.md'}))
    files.update(collect_tree(root, 'catalog', {'.json'}))
    # Historical machine-specific acceptance batches are not portable acceptance evidence.
    files = {p for p in files if p.parts[:2] != ('catalog', 'batches')}
    # Published docs include referenced evidence JSON and image assets; not runtime logs/state.
    files.update(collect_tree(root, 'docs', {'.md', '.json', '.png', '.jpg', '.jpeg', '.svg', '.gif', '.webp', '.pdf'}))
    files.update(collect_tree(root, 'dsh-plugin-bundle', {'.json', '.md', '.svg', '.yml'}))
    # Install.ps1 validates src/app.py and stores this application root in CAD; ship actual sources.
    files.update(collect_tree(root, 'src', {'.py', '.ico'}))
    warnings = []
    for optional in ('mcp/inventory.jsonl', 'mcp/coverage-registry.json', 'docs/documentation-union-summary.json'):
        if (root / optional).is_file():
            files.add(Path(optional))
        else:
            warnings.append(optional + ' is absent; corresponding documentation/coverage tools are unavailable.')
    if not node:
        warnings.append('Node.js is not bundled; install Node.js >=18 Windows x64 (24 LTS recommended).')
    if not ocr_runtime:
        warnings.append('Tesseract is not bundled; numeric/rotated OCR is optional; use vision round-trip tools.')
    warnings.append('No CAD/DSH/Python runtime is bundled. The native chat GUI needs its own Python dependencies; use DSH for this kit.')
    # Validate source containment for every discovered/explicit required payload before any write.
    for relative in files:
        source = root / relative
        if source.is_symlink() or not beneath(source.resolve(), root):
            raise ValueError('Unsafe source: ' + relative.as_posix())
    output.mkdir(parents=True, exist_ok=False)
    def copy(source, destination):
        target = output / destination
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(source, target)
    try:
        for relative in sorted(files):
            copy(root / relative, relative)
        copy(bridge, 'dist/TflexAssistantBridge.dll')
        for source, relative in optional_copies + ocr_files:
            copy(source, relative)
        # Never export machine-specific configured paths. Configure ONLY on the target PC.
        (output / 'dsh-plugin-bundle/cordis.patch.yml').write_text(UNCONFIGURED_PATCH, encoding='utf-8')
        copy(root / 'docs/DSH-PORTABLE.md', 'README-DSH.md')
        records = []
        for file in sorted(output.rglob('*')):
            if file.is_file():
                records.append({'path': file.relative_to(output).as_posix(),
                                'sha256': hashlib.sha256(file.read_bytes()).hexdigest(),
                                'bytes': file.stat().st_size})
        manifest = {'schema_version': 1, 'kind': 'dsh-portable-kit', 'files': records,
                    'warnings': warnings,
                    'note': 'File hashes are integrity checks, not CAD acceptance or signatures. Configure modifies only the local patch.'}
        (output / 'PORTABLE-MANIFEST.json').write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    except Exception:
        print('Packaging failed; partial output left for inspection (not deleted): ' + str(output), file=sys.stderr)
        raise
    return manifest


UNCONFIGURED_PATCH = "# Portable template: run Configure-DSH.ps1 on the destination PC BEFORE installation.\n# No developer-machine fallback and no ambient relative cwd are used.\n- insert:\n    - id: tflex-mcp\n      name: '@deepseek-ai/dsh-mcp-client'\n      config:\n        serverName: tflex\n        transport: stdio\n        command: '__RUN_CONFIGURE_DSH_PS1_FIRST__'\n        args: ['./engineer-server.mjs', '--dsh-vision']\n        cwd: '__RUN_CONFIGURE_DSH_PS1_FIRST__'\n        toolCallTimeoutMs: 180000\n        startupTimeoutMs: 30000\n        maxInstructionBytes: 120000\n        failOnStartupError: false\n\n    - id: tflex-skills\n      name: '@deepseek-ai/dsh-skill-filesystem'\n      config:\n        providerName: tflex\n        includeDefaultRoots: false\n        customSkillDirs:\n          - '__RUN_CONFIGURE_DSH_PS1_FIRST__'\n        watch: true\n"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', required=True, help='New destination folder outside this source tree')
    parser.add_argument('--bridge', help='Prebuilt bridge DLL; default: dist/TflexAssistantBridge.dll')
    parser.add_argument('--node', help='Optional explicitly selected Windows x64 node.exe (verify publisher before copying)')
    parser.add_argument('--node-license', help='Official Node.js license; required with --node')
    parser.add_argument('--ocr-runtime', help='Optional complete redistributable Tesseract directory with licenses')
    args = parser.parse_args()
    result = build(Path(__file__).resolve().parents[1], args.output, args.bridge,
                   args.node, args.node_license, args.ocr_runtime)
    print('Portable folder: ' + str(Path(args.output).resolve()))
    print('Files: ' + str(len(result['files'])))
    for warning in result['warnings']:
        print('WARNING: ' + warning)


if __name__ == '__main__':
    try:
        main()
    except Exception as error:
        print('ERROR: ' + str(error), file=sys.stderr)
        sys.exit(1)
