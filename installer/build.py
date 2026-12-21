"""Build an offline Windows installer from a fixed Core source revision."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import subprocess
from zipfile import ZIP_DEFLATED, ZipFile


SOURCE = 'bc10bb255242ce6be5b61d8a7600f0a335f1b805'
FILES = ('package.json', 'LICENSE', 'index.js', 'v1.mjs', 'geometry.mjs', 'typed-contours.js',
         'observations.mjs', 'preparation.mjs', 'source-observations.mjs', 'coordinate-geometry.mjs',
         'exterior-support.mjs', 'source-reconciliation.mjs')
CAPABILITIES = ['scope', 'geometry', 'observations', 'preparation', 'exterior-support', 'source-reconciliation']
HERE = Path(__file__).resolve().parent


def sha(data):
    return hashlib.sha256(data).hexdigest()


def build(node, output, test_version=None):
    node = node.resolve(strict=True)
    license_file = node.with_name('LICENSE')
    if not license_file.is_file():
        license_file = node.with_name('LICENSE.txt')
    info = json.loads(subprocess.check_output([str(node), '-p', 'JSON.stringify({version:process.versions.node,platform:process.platform,arch:process.arch})']))
    if info['platform'] != 'win32' or info['arch'] != 'x64' or int(info['version'].split('.')[0]) < 24:
        raise ValueError('Node.js Windows x64 24+ required')
    contents = {'package/' + name: subprocess.check_output(['git', '-C', str(HERE.parent), 'show', SOURCE + ':' + name]) for name in FILES}
    metadata = json.loads(contents['package/package.json'])
    if test_version:
        metadata['version'] = test_version
        contents['package/package.json'] = (json.dumps(metadata, indent=2) + '\n').encode()
    version = metadata['version']
    contents['runtime/node.exe'] = node.read_bytes()
    contents['runtime/LICENSE'] = license_file.read_bytes()
    manifest = {'schema': 1, 'version': version, 'interface_version': 1, 'source_commit': SOURCE,
                'capabilities': CAPABILITIES, 'test_only': bool(test_version), 'files': {name: sha(data) for name, data in contents.items()}}
    output.mkdir(parents=True, exist_ok=False)
    archive = output / 'payload.zip'
    with ZipFile(archive, 'w', ZIP_DEFLATED, compresslevel=5) as bundle:
        for name, data in contents.items():
            bundle.writestr('payload/' + name, data)
        bundle.writestr('payload/manifest.json', json.dumps(manifest, indent=2) + '\n')
        for name in ('installed-core.mjs', 'manager.mjs'):
            bundle.write(HERE / name, name)
    name = f"CadPassportCore-{version}{'-LAB-DO-NOT-PUBLISH' if test_version else ''}-Setup-win-x64.exe"
    exe = output / name
    compiler = Path(os.environ['SystemRoot']) / 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
    subprocess.run([str(compiler), '/nologo', '/target:exe', '/platform:x64', '/codepage:65001',
                    '/reference:System.IO.Compression.dll', '/reference:System.IO.Compression.FileSystem.dll', '/reference:System.Windows.Forms.dll', '/reference:System.Web.Extensions.dll',
                    '/out:' + str(exe.resolve()), '/resource:' + str(archive.resolve()) + ',CadPassportCore.zip',
                    str(HERE / 'Setup.cs')], check=True)
    checksum = sha(exe.read_bytes())
    exe.with_suffix('.exe.sha256').write_text(f'{checksum}  {exe.name}\n', encoding='ascii')
    print(exe, checksum)


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--node', type=Path, required=True)
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--test-version', choices=['0.4.1', '0.5.0'])
    args = parser.parse_args()
    build(args.node, args.output, args.test_version)
