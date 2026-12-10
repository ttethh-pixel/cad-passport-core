from pathlib import Path
from hashlib import sha256
from zipfile import ZipFile, ZIP_DEFLATED
import json
import sys

target, output, *bases = map(Path, sys.argv[1:])
base_versions = [json.loads((p / 'PACKAGE.json').read_text(encoding='utf-8-sig'))['app_version'] for p in bases]
inventory = []
with ZipFile(output, 'x', compression=ZIP_DEFLATED, compresslevel=9) as archive:
    for path in sorted(target.rglob('*')):
        if not path.is_file():
            continue
        name = path.relative_to(target).as_posix()
        data = path.read_bytes()
        def same(base):
            earlier = base / name
            return earlier.is_file() and earlier.stat().st_size == len(data) and earlier.read_bytes() == data
        included = not all(same(base) for base in bases)
        if included:
            archive.writestr('files/' + name, data)
        inventory.append({'path':name, 'sha256':sha256(data).hexdigest(), 'included':included})
    archive.writestr('inventory.json', json.dumps({'bases':base_versions,'files':inventory},
                                                 ensure_ascii=False,separators=(',',':')))
print(f'{len(inventory)} files, {sum(row["included"] for row in inventory)} included, bases: {base_versions}')
