import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

from backend import Mcp
from codex_session import CodexSession
from runtime_executables import installed_codex, resolve_codex_executable, resolve_node_executable


class RuntimeExecutableTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.prefix = Path(directory.name).resolve()

    def executable(self, relative):
        file = self.prefix / relative
        file.parent.mkdir(parents=True, exist_ok=True)
        file.touch()
        return file

    def test_canonical_node_path_and_shell_wrapper_rejection(self):
        node = self.executable('folder with spaces/node.exe')
        self.assertEqual(resolve_node_executable(str(node)), str(node))
        for name in ('node.cmd', 'node.bat', 'node.ps1', 'cmd.exe', 'powershell.exe', 'pwsh.exe'):
            with self.subTest(name=name), self.assertRaisesRegex(RuntimeError, r'node\.exe'):
                resolve_node_executable(str(self.executable(name)))

    def test_default_node_prefers_package_to_registry_and_path(self):
        node = self.executable('runtime/node.exe')
        custom = self.executable('custom/node.exe')
        with patch('runtime_executables._PACKAGE_ROOT', self.prefix), \
             patch('runtime_executables.winreg.OpenKey') as registry, \
             patch('runtime_executables.which') as path_search:
            for setting in (None, '', 'node', 'node.exe'):
                self.assertEqual(resolve_node_executable(setting), str(node))
            self.assertEqual(resolve_node_executable(str(custom)), str(custom))
        registry.assert_not_called()
        path_search.assert_not_called()

    def test_older_package_falls_back_to_external_node(self):
        node = self.executable('external/node.exe')
        with patch('runtime_executables._PACKAGE_ROOT', self.prefix), \
             patch('runtime_executables.winreg.OpenKey', side_effect=FileNotFoundError), \
             patch.dict('runtime_executables.os.environ', {'ProgramW6432': '', 'ProgramFiles': ''}), \
             patch('runtime_executables.which', return_value=str(node)):
            self.assertEqual(resolve_node_executable(''), str(node))

    def test_npm_codex_resolves_only_documented_native_install_layouts(self):
        shim = self.executable('codex.ps1')
        shim.write_text('Test shim must never be opened or executed.', encoding='utf-8')
        with patch('runtime_executables.platform.machine', return_value='AMD64'):
            with self.assertRaisesRegex(RuntimeError, r'codex\.exe'):
                resolve_codex_executable(str(shim))

            layouts = (
                'node_modules/@openai/codex-win32-x64/vendor/x86_64-pc-windows-msvc/bin/codex.exe',
                'node_modules/@openai/codex/node_modules/@openai/codex-win32-x64/'
                'vendor/x86_64-pc-windows-msvc/codex/codex.exe',
                'node_modules/@openai/codex/vendor/x86_64-pc-windows-msvc/codex/codex.exe',
            )
            for layout in layouts:
                with self.subTest(layout=layout):
                    native = self.executable(layout)
                    for wrapper in ('codex.ps1', 'codex.cmd', 'codex.bat'):
                        self.assertEqual(resolve_codex_executable(str(self.executable(wrapper))), str(native))
                    native.unlink()

    def test_path_search_ignores_shims_and_finds_npm_vendor_binary(self):
        shim = self.executable('codex.cmd')
        native = self.executable(
            'node_modules/@openai/codex-win32-x64/vendor/x86_64-pc-windows-msvc/bin/codex.exe')
        with patch('runtime_executables._registered_codex', return_value=''), \
             patch('runtime_executables.which', return_value=str(shim)), \
             patch('runtime_executables.os.get_exec_path', return_value=[str(self.prefix)]), \
             patch('runtime_executables.platform.machine', return_value='AMD64'), \
             patch.dict('runtime_executables.os.environ', {'LOCALAPPDATA': ''}):
            self.assertEqual(installed_codex(), str(native))

    def test_registered_codex_updates_automatic_discovery_but_keeps_manual_path(self):
        from contextlib import nullcontext
        import runtime_executables as runtime

        old=self.executable('id-old/app/resources/codex.exe')
        recent=self.executable('id-recent/app/resources/codex.exe')
        manual=self.executable('custom/codex.exe')
        names=['OpenAI.Codex_26.9.0.0_x64__2p2nqsd0c76g0',
               'OpenAI.Codex_26.10.0.0_x64__2p2nqsd0c76g0',
               'OpenAI.Codex_99.0.0.0_x64__other']
        roots={names[0]:old.parents[2],names[1]:recent.parents[2]}
        with patch.object(runtime.winreg,'OpenKey',side_effect=lambda key,name:nullcontext(name)), \
             patch.object(runtime.winreg,'QueryInfoKey',return_value=(len(names),0,0)), \
             patch.object(runtime.winreg,'EnumKey',side_effect=lambda key,index:names[index]), \
             patch.object(runtime.winreg,'QueryValueEx',side_effect=lambda key,field:(str(roots[key]),0)):
            self.assertEqual(resolve_codex_executable(''),str(recent))
            self.assertEqual(resolve_codex_executable(str(manual)),str(manual))
            manual.unlink()
            with self.assertRaisesRegex(RuntimeError,r'codex\.exe'):
                resolve_codex_executable(str(manual))
            recent.unlink()
            self.assertEqual(resolve_codex_executable(''),str(old))

    def test_stale_desktop_path_recovers_only_from_registered_package(self):
        from contextlib import nullcontext
        from runtime_executables import winreg

        first='OpenAI.Codex_26.9.0.0_x64__2p2nqsd0c76g0'
        second='OpenAI.Codex_26.10.0.0_x64__2p2nqsd0c76g0'
        root=self.prefix/'Program Files'
        old=self.executable(f'Program Files/WindowsApps/{first}/app/resources/codex.exe')
        current=self.executable(f'Program Files/WindowsApps/{second}/app/resources/codex.exe')
        wrapper=self.executable('other/codex.exe')
        names=[first]
        paths={first:old.parents[2],second:current.parents[2]}
        with patch.dict('runtime_executables.os.environ',{'ProgramW6432':str(root),'ProgramFiles':str(root)}), \
             patch.object(winreg,'OpenKey',side_effect=lambda _root,name:nullcontext(name)), \
             patch.object(winreg,'QueryInfoKey',side_effect=lambda _key:(len(names),0,0)), \
             patch.object(winreg,'EnumKey',side_effect=lambda _key,index:names[index]), \
             patch.object(winreg,'QueryValueEx',side_effect=lambda key,_name:(str(paths[key]),0)), \
             patch('runtime_executables.which',return_value=str(wrapper)) as path_search:
            self.assertEqual(resolve_codex_executable(str(old)),str(old))
            names.append(second)
            old.unlink()
            self.assertEqual(resolve_codex_executable(str(old)),str(current))
            for unrelated in (str(self.prefix/first/'app/resources/codex.exe'),
                              str(root/'WindowsApps'/first/'resources/codex.exe')):
                with self.assertRaisesRegex(RuntimeError,r'codex\.exe'):
                    resolve_codex_executable(unrelated)
            current.unlink()
            with self.assertRaisesRegex(RuntimeError,r'codex\.exe'):
                resolve_codex_executable(str(old))
        path_search.assert_not_called()

    def test_codex_launch_rejects_shell_paths_before_starting_mcp(self):
        mcp, factory = Mock(), Mock()
        invalid = self.executable('powershell.exe')
        session = CodexSession({'codex': str(invalid)}, mcp, None, None, factory=factory)
        with self.assertRaisesRegex(RuntimeError, r'codex\.exe'):
            session._launch()
        mcp.start_bridge.assert_not_called()
        factory.assert_not_called()

    def test_codex_launch_passes_native_executable_and_disables_shell(self):
        native = self.executable('folder with spaces/codex-x86_64-pc-windows-msvc.exe')
        factory = Mock()
        session = CodexSession({'codex': str(native)}, None, None, None, factory=factory)
        with patch.object(session, 'request'), patch.object(session, '_write'), \
             patch('codex_session.threading.Thread'), patch('codex_session.inherited_mcp_overrides', return_value={}):
            session._launch()
        self.assertEqual(factory.call_args.args[0][:4], [str(native), 'app-server', '--listen', 'stdio://'])
        self.assertIs(factory.call_args.kwargs['shell'], False)

    def test_mcp_rejects_legacy_host_shell_path_before_process_creation(self):
        with patch('backend.subprocess.Popen') as popen:
            with self.assertRaisesRegex(RuntimeError, r'node\.exe'):
                Mcp({'tflex_pid': '42', 'host': str(self.executable('node.cmd'))})
        popen.assert_not_called()
