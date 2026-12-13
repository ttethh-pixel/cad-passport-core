"""Fresh snapshot of a two-root PDM fixture. Python 3.10+."""
from pathlib import Path
import argparse
import hashlib
import json
import os
import stat

DATA = Path(__file__).resolve().parents[1] / 'passports'
FORMATS = {'.grb', '.grs', '.step', '.stp', '.pdf', '.png', '.jpg', '.jpeg'}


def digest(path):
    h = hashlib.sha256()
    with path.open('rb') as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b''):
            h.update(chunk)
    return h.hexdigest()


def linked(p):
    return p.is_symlink() or getattr(p.lstat(), 'st_file_attributes', 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT


def fail(error):
    raise error


def scan(root):
    files = {}
    for branch in ('Проекты', 'Архив'):
        base = root / branch
        if linked(base) or not base.is_dir():
            raise ValueError(base)
        for folder, dirs, names in os.walk(base, onerror=fail):
            d = Path(folder)
            dirs[:] = sorted(x for x in dirs if not linked(d / x))
            for name in sorted(names):
                p = d / name
                if p.suffix.lower() in FORMATS and not linked(p) and p.is_file():
                    files[p.relative_to(root).as_posix()] = digest(p)
    return files


def reconcile(files, spec):
    name = spec['product']
    sources = [p for p, sha in spec['spec_sources'].items() if files.get(p) == sha]
    local = [p for p in files if name in Path(p).parts[:-1]]
    report = dict(product=name, documents=local, sources=sources, items=[])
    if not sources or any(p in files and files[p] != h for p, h in spec['spec_sources'].items()):
        return dict(report, status='review_spec')
    for item in spec['items']:
        paths = [p for p in files if Path(p).stem.casefold() == item['stem'].casefold()]
        native, step, sheets, external = [], [], [], []
        for p in paths:
            ext = Path(p).suffix.lower()
            if p not in local:
                external.append(p)
            elif ext in ('.grb', '.grs'):
                native.append(p)
            elif ext in ('.stp', '.step'):
                step.append(p)
            else:
                sheets.append(p)
        if len(native) > 1 or len(step) > 1:
            action = 'resolve_conflict'
        elif native:
            ext = item.get('reference_ext')
            action = 'check_link' if ext and not native[0].lower().endswith('.'+ext) else 'check_native'
        elif any(Path(p).suffix.lower() in ('.grb', '.grs') for p in external):
            action = 'verify_borrow'
        elif step:
            action = 'check_step'
        elif sheets:
            action = 'read_sheet'
        elif item['code'].startswith('S'):
            action = 'request_library'
        else:
            action = 'request_data'
        report['items'].append(dict(**item, native=native, step=step, sheets=sheets,
                                    external_candidates=external, action=action))
    return dict(report, status='inventory', expected=sum(i['qty'] for i in spec['items']))


def build(files):
    specs = json.loads((DATA / 'catalog.json').read_text(encoding='utf-8-sig'))
    return dict(files=files, products=[reconcile(files, spec) for spec in specs])


def rank(image, root, files):
    from visual import search
    # One view sheet per product on this fixture. Prefer the original raster.
    sheets = {}
    for rel in sorted(files):
        p = root / rel
        if p.parent.name == 'Чертежи' and ' СБ' in p.stem and p.suffix.lower() in ('.pdf', '.png'):
            if p.suffix.lower() == '.png' or p.parents[1].name not in sheets:
                sheets[p.parents[1].name] = p
    return search(image, root, sheets.values())


if __name__ == '__main__':
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('--root', type=Path, default=Path('D:/PDM'))
    cli.add_argument('--image', type=Path)
    cli.add_argument('--out', type=Path, required=True)
    opt = cli.parse_args()
    snapshot = build(scan(opt.root))
    if opt.image:
        snapshot['requires_confirmation'] = True
        snapshot['candidates'] = rank(opt.image, opt.root, snapshot['files'])
        for hit in snapshot['candidates']:
            print(hit['product'], hit['score'])
    for product in snapshot['products']:
        print(product['product'], product['status'], product.get('expected'), [
            (i['code'], i['action']) for i in product['items'] if i['action'] != 'check_native'])
    if opt.out.resolve().is_relative_to(opt.root.resolve()) and opt.out.resolve().relative_to(opt.root.resolve()).parts[0] in ('Проекты','Архив'):
        cli.error('Выберите выходной файл за пределами поисковых каталогов.')
    opt.out.write_text(json.dumps(snapshot, ensure_ascii=False, indent=2)+'\n', encoding='utf8')
