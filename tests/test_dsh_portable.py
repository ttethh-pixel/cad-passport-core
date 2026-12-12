"""Portable packaging tests with owned temporary fixtures; never touch CAD/profile."""
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location('portable_pack', ROOT / 'scripts/pack-dsh-portable.py')
PACK = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(PACK)


class PortableKitTests(unittest.TestCase):
    def fixture(self, root):
        for relative in PACK.REQUIRED:
            target = root / relative
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text('{}' if target.suffix == '.json' else 'fixture', encoding='utf-8')
        for relative, content in {
            'dist/TflexAssistantBridge.dll': 'owned fake DLL (pack test, not executable)',
            'dsh-plugin-bundle/skills/test/SKILL.md': '# fixture skill',
            'dsh-plugin-bundle/cordis.patch.yml': 'command: C:/developer-only/node.exe',
            'mcp/node_modules/onnxruntime-common/package.json': '{}',
            'mcp/node_modules/onnxruntime-web/package.json': '{}',
            'mcp/node_modules/@techstark/opencv-js/package.json': '{}',
            'mcp/node_modules/pngjs/package.json': '{}',
            'mcp/node_modules/jpeg-js/package.json': '{}',
            'mcp/helper.mjs': 'export const value=1;',
            'mcp/tflex-docs.js': 'export {};',
            'mcp/release-recipes/owned/recipe.json': '{}',
            'src/chat_helper.py': '# fixture',
            '.git/config': 'PRIVATE',
            'mcp/scratch/private.mjs': 'PRIVATE',
            'mcp/instances/123.json': 'PRIVATE',
            'catalog/batches/private.json': 'PRIVATE',
            'dsh-plugin-bundle/auth.json': 'PRIVATE',
            'src/__pycache__/private.py': 'PRIVATE',
        }.items():
            target = root / relative
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text(content, encoding='utf-8')

    def test_complete_allowlist_and_clean_configuration(self):
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)
            source = base / 'Source с пробелом'
            source.mkdir()
            self.fixture(source)
            output = base / 'Target с пробелом'
            result = PACK.build(source, output)
            self.assertTrue((output / 'mcp/helper.mjs').is_file())
            self.assertTrue((output / 'mcp/tflex-docs.js').is_file())
            self.assertTrue((output / 'mcp/release-recipes/owned/recipe.json').is_file())
            self.assertTrue((output / 'src/chat_helper.py').is_file())
            for relative in ('.git/config', 'mcp/scratch/private.mjs', 'mcp/instances/123.json',
                             'catalog/batches/private.json', 'dsh-plugin-bundle/auth.json',
                             'src/__pycache__/private.py'):
                self.assertFalse((output / relative).exists(), relative)
            patch = (output / 'dsh-plugin-bundle/cordis.patch.yml').read_text(encoding='utf-8')
            self.assertNotIn('developer-only', patch)
            self.assertIn('__RUN_CONFIGURE_DSH_PS1_FIRST__', patch)
            manifest = json.loads((output / 'PORTABLE-MANIFEST.json').read_text(encoding='utf-8'))
            self.assertEqual(manifest, result)
            for record in result['files']:
                self.assertFalse(Path(record['path']).is_absolute())
                self.assertEqual(PACK.hashlib.sha256((output / record['path']).read_bytes()).hexdigest(), record['sha256'])
            with self.assertRaises(ValueError):
                PACK.build(source, output)

    def test_missing_payload_and_unsafe_destination_fail_before_output(self):
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)
            source = base / 'source'
            source.mkdir()
            self.fixture(source)
            # Owned fixture only; simulate incomplete source without deleting anything.
            (source / 'mcp/dsh-raster.mjs').rename(source / 'mcp/worker-not-present.exe')
            with self.assertRaises(ValueError):
                PACK.build(source, base / 'output')
            self.assertFalse((base / 'output').exists())
            with self.assertRaises(ValueError):
                PACK.build(source, source / 'nested-output')

    def test_node_needs_license_and_template_has_no_developer_path(self):
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)
            source = base / 'source'
            source.mkdir()
            self.fixture(source)
            with self.assertRaises(ValueError):
                PACK.build(source, base / 'output', node='nonexistent.exe')
            self.assertFalse((base / 'output').exists())
        self.assertNotIn('C:/Users/', PACK.UNCONFIGURED_PATCH)
        self.assertNotIn('C:\\Users\\', PACK.UNCONFIGURED_PATCH)
        self.assertNotIn('!!js', PACK.UNCONFIGURED_PATCH)

    def test_configure_contract(self):
        configure = (ROOT / 'Configure-DSH.ps1').read_text(encoding='utf-8-sig')
        self.assertIn('$PSScriptRoot', configure)
        self.assertIn('Get-Command node.exe', configure)
        self.assertIn('$Value.Replace("\'", "\'\'")', configure)
        self.assertEqual(configure.count('[IO.File]::WriteAllText('), 1)
        for forbidden in ('setx ', 'Install.ps1', 'plugin_manager', 'C:\\Users\\', 'TFLEX_MCP_ROOT'):
            self.assertNotIn(forbidden, configure)


if __name__ == '__main__':
    unittest.main()
