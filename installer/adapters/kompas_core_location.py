"""Locate the shared Core for one Kompas Harness process without a fallback."""
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess


class CoreUnavailable(RuntimeError):
    def __init__(self, code, message):
        self.code = code
        super().__init__(code + ': ' + message)


def sha(path):
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def resolve_active_core(root=None):
    if root is None:
        root = os.environ.get('CAD_PASSPORT_CORE_HOME') or (Path(os.environ['LOCALAPPDATA']) / 'CadPassportCore')
    root = Path(root).resolve()
    try:
        pointer = json.loads((root/'active.json').read_text('utf-8'))
    except FileNotFoundError as exc:
        raise CoreUnavailable('CORE_NOT_INSTALLED', 'Установите CAD Passport Core. Активная версия не найдена.') from exc
    except (OSError, ValueError) as exc:
        raise CoreUnavailable('CORE_POINTER_INVALID', 'Невозможно прочитать active.json.') from exc
    reference = pointer.get('active', {})
    version = reference.get('version', '')
    if (pointer.get('schema') != 1 or pointer.get('interface_version') != 1
            or not isinstance(version, str) or not re.fullmatch(r'(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)', version)):
        raise CoreUnavailable('CORE_POINTER_INVALID', 'Недопустимый указатель версии Core.')
    directory = root / 'versions' / version
    node = directory / 'runtime' / 'node.exe'
    # Authenticate the executable against the captured manifest before running
    # the common JavaScript contract validator with the same captured reference.
    try:
        manifest_file = directory / 'manifest.json'
        if directory.resolve() != directory or node.resolve() != node or manifest_file.resolve() != manifest_file:
            raise ValueError('Каталог или файл заменён ссылкой.')
        if sha(manifest_file) != reference.get('manifest_sha256'):
            raise ValueError('Контрольная сумма манифеста не совпадает.')
        manifest = json.loads(manifest_file.read_text('utf-8'))
        if sha(node) != manifest['files']['runtime/node.exe']:
            raise ValueError('Контрольная сумма Node.js не совпадает.')
        child = subprocess.run([str(node), str(Path(__file__).with_name('installed-core-check.mjs')), str(root), json.dumps(reference)],
                               capture_output=True, text=True, encoding='utf-8', timeout=30,
                               creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
        checked = json.loads(child.stdout)
        if child.returncode:
            raise CoreUnavailable(checked.get('error', 'CORE_INTEGRITY'), checked.get('message', 'Проверка Core не прошла.'))
        return checked
    except CoreUnavailable:
        raise
    except (OSError, ValueError, KeyError, subprocess.SubprocessError) as exc:
        raise CoreUnavailable('CORE_INTEGRITY', 'Не удалось проверить общий Core: ' + str(exc)) from exc
