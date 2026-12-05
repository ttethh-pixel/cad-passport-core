"""Resolve Windows launch targets without running command or PowerShell wrappers."""
import os
import platform
import re
import winreg
from pathlib import Path
from shutil import which


_CODEX_NATIVE = re.compile(r'codex(?:-(?:x86_64|aarch64)-pc-windows-msvc)?\.exe', re.I)
_CODEX_SHIMS = {'codex.cmd', 'codex.bat', 'codex.ps1'}
_CODEX_PACKAGE = re.compile(r'OpenAI\.Codex_(\d+\.\d+\.\d+\.\d+)_(x64|arm64)__2p2nqsd0c76g0',re.I)
_APP_PACKAGES = r'Software\Classes\Local Settings\Software\Microsoft\Windows\CurrentVersion\AppModel\Repository\Packages'
_PACKAGE_ROOT = Path(__file__).resolve().parents[1]


def _existing_executable(path, valid_name):
    if not path:
        return ''
    candidate = Path(path)
    try:
        if valid_name(candidate.name) and candidate.is_file():
            target = candidate.resolve(strict=True)
            if valid_name(target.name):
                return str(target)
    except OSError:
        pass
    return ''


def _is_node(name):
    return name.lower() == 'node.exe'


def installed_node():
    bundled = _existing_executable(_PACKAGE_ROOT / 'runtime' / 'node.exe', _is_node)
    if bundled:
        return bundled
    # Older packages and source checkouts may use an external Node installation.
    try:
        with winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, r'SOFTWARE\Node.js', 0,
                            winreg.KEY_READ | winreg.KEY_WOW64_64KEY) as key:
            directory, _ = winreg.QueryValueEx(key, 'InstallPath')
            exe = _existing_executable(Path(os.path.expandvars(directory)) / 'node.exe', _is_node)
            if exe:
                return exe
    except OSError:
        pass
    for name in ('ProgramW6432', 'ProgramFiles'):
        if os.environ.get(name):
            exe = _existing_executable(Path(os.environ[name]) / 'nodejs' / 'node.exe', _is_node)
            if exe:
                return exe
    return _existing_executable(which('node.exe'), _is_node)


def resolve_node_executable(configured):
    configured = (configured or '').strip()
    if configured.lower() in ('', 'node', 'node.exe'):
        executable = installed_node()
    else:
        executable = _existing_executable(configured, _is_node)
    if not executable:
        raise RuntimeError('Укажите путь к установленному node.exe в «Подключение».')
    return executable


def _npm_codex_executable(prefix):
    namespace = prefix / 'node_modules' / '@openai'
    package = namespace / 'codex'
    arm = platform.machine().lower() in ('arm64', 'aarch64')
    platforms = [('arm64', 'aarch64')] if arm else []
    platforms.append(('x64', 'x86_64'))
    for arch, triple in platforms:
        distribution = 'codex-win32-' + arch
        for root in (package / 'node_modules' / '@openai' / distribution,
                     namespace / distribution, package):
            vendor = root / 'vendor' / (triple + '-pc-windows-msvc')
            for layout in ('bin', 'codex'):
                executable = _existing_executable(vendor / layout / 'codex.exe', _CODEX_NATIVE.fullmatch)
                if executable:
                    return executable
    return ''


def _registered_codex():
    candidates=[]
    try:
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER,_APP_PACKAGES) as packages:
            count=winreg.QueryInfoKey(packages)[0]
            for i in range(count):
                try:
                    name=winreg.EnumKey(packages,i)
                    if not (package:=_CODEX_PACKAGE.fullmatch(name)):continue
                    with winreg.OpenKey(packages,name) as key:
                        root,_=winreg.QueryValueEx(key,'PackageRootFolder')
                    executable=_existing_executable(Path(root)/'app'/'resources'/'codex.exe',_CODEX_NATIVE.fullmatch)
                    if executable:
                        version=tuple(map(int,package[1].split('.')))
                        candidates.append((version,executable))
                except (OSError,TypeError,ValueError):
                    continue
    except OSError:
        return ''
    return max(candidates)[1] if candidates else ''


def installed_codex():
    executable = _registered_codex()
    if executable:
        return executable
    executable = _existing_executable(which('codex.exe'), _CODEX_NATIVE.fullmatch)
    if executable:
        return executable
    if os.environ.get('LOCALAPPDATA'):
        bundled = Path(os.environ['LOCALAPPDATA']) / 'OpenAI' / 'Codex' / 'bin'
        try:
            candidates = sorted(bundled.glob('*/codex.exe'), key=lambda item: item.stat().st_mtime,
                                reverse=True)
        except OSError:
            candidates = []
        for candidate in candidates:
            executable = _existing_executable(candidate, _CODEX_NATIVE.fullmatch)
            if executable:
                return executable

    prefixes = [Path(entry.strip('"')) for entry in os.get_exec_path() if entry.strip('"')]
    if os.environ.get('APPDATA'):
        prefixes.append(Path(os.environ['APPDATA']) / 'npm')
    for prefix in dict.fromkeys(prefixes):
        executable = _npm_codex_executable(prefix)
        if executable:
            return executable
    return ''


def _is_managed_codex_path(path):
    if not path.is_absolute() or tuple(part.casefold() for part in path.parts[-3:])!=('app','resources','codex.exe'):
        return False
    package=path.parents[2]
    if not _CODEX_PACKAGE.fullmatch(package.name):
        return False
    roots=(os.environ.get(name) for name in ('ProgramW6432','ProgramFiles'))
    return any(root and package.parent==Path(root)/'WindowsApps' for root in roots)


def resolve_codex_executable(configured):
    configured = (configured or '').strip()
    if configured.lower() in ('', 'codex', 'codex.exe'):
        executable = installed_codex()
    elif Path(configured).name.lower() in _CODEX_SHIMS:
        shim = Path(configured)
        if shim.parent == Path('.') and not shim.is_file():
            found = which(configured)
            shim = Path(found) if found else shim
        executable = _npm_codex_executable(shim.parent) if shim.is_file() else ''
    else:
        executable = _existing_executable(configured, _CODEX_NATIVE.fullmatch)
        if not executable and _is_managed_codex_path(Path(configured)):
            executable = _registered_codex()
    if not executable:
        raise RuntimeError('Укажите путь к установленному codex.exe в «Подключение».')
    return executable
