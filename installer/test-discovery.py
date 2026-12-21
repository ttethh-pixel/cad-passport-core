"""Exercise the Windows installer entry point with disposable profile trees."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

exe = Path(sys.argv[1]).resolve(strict=True)
source = Path(sys.argv[2]).resolve(strict=True)
tool = Path('Programs/DeepSeek Harness/resources/runtime/primary-runtime/dependencies/pnpm')
card = '@local/cad-passport-core'


def run(*args, code=0):
    p = subprocess.run([exe, *args], env=env, cwd=base, timeout=100,
                       capture_output=True, encoding='utf-8')
    if p.returncode != code:
        raise RuntimeError((args, p.returncode, p.stdout, p.stderr))
    return json.loads(p.stdout) if p.stdout.strip() else {}


def create(folder, bundles=None):
    folder.mkdir(parents=True)
    manifest = dict(name='dsh-profile-' + folder.name, private=True, dependencies={},
                    dsh=dict(profile=dict(bundles=bundles or [])))
    (folder/'package.json').write_text(json.dumps(manifest), encoding='utf8')
    return folder


def linked(folder):
    manifest = json.loads((folder/'package.json').read_bytes())
    assert manifest['dsh']['profile']['bundles'].count(card) == 1
    assert (folder/'node_modules'/card).resolve(strict=True) == (root/'plugins/cad-passport-core').resolve()


with tempfile.TemporaryDirectory(prefix='DSH Core ') as temp:
    base = Path(temp)
    root = base/'Core'
    local = base/'Local'
    local.mkdir()
    env = dict(os.environ, LOCALAPPDATA=str(local), CAD_PASSPORT_CORE_HOME=str(root),
               APPDATA=str(base/'roaming'), TEMP=temp, TMP=temp, USERPROFILE=str(base),
               HOME=str(base), npm_config_store_dir=str(base/'store'))
    assert run('install')['ok']
    active = (root/'active.json').read_bytes()
    assert run('card-plan')['pnpm'] is None
    assert run('card-plan')['mode'] == 'manual'
    run('card-choice', '--confirm', 'standard', code=2)
    print('no DSH: core retained')
    shutil.copytree(source, local/tool)
    pnpm = local/tool/'bin/pnpm.cjs'
    for case in ['standard','multiple','custom','cancel','other','invalid']:
        home = base/case
        env['USERPROFILE'] = str(home)
        profiles = home/'.dsh/profiles'
        headless = create(profiles/'headless',['@deepseek-ai/dsh-headless'])
        desktop = profiles/'desktop'
        if case != 'custom':
            create(desktop)
        if case == 'invalid':
            (desktop/'package.json').write_text('{"private":true}')
        if case == 'multiple':
            custom = create(profiles/'second')
        if case in ['other','custom']:
            custom = create(home/'Другой каталог'/'custom')
        original = {f:f.read_bytes() for f in home.rglob('package.json')}
        plan = run('card-plan')
        assert not plan['running'], 'Close DSH before qualification'
        assert Path(plan['pnpm']) == pnpm, plan
        expected = dict(multiple='multiple', custom='manual', invalid='manual').get(case,'standard')
        assert plan['mode'] == expected, plan
        assert plan['profile'] == (str(desktop) if expected == 'standard' else None)
        run('card-choice','standard',code=2)
        if expected != 'standard':
            run('card-choice','--confirm','standard',code=2)
        run('card-choice','--cancel')
        assert all(f.read_bytes() == b for f,b in original.items())
        if case not in ['invalid','cancel']:
            chosen = desktop if case == 'standard' else custom
            assert run('card-choice','--confirm','standard' if chosen == desktop else str(chosen))['ok']
            linked(chosen)
            assert all(f.read_bytes() == b for f,b in original.items() if f.parent != chosen)
        assert (root/'active.json').read_bytes() == active
        print(case, 'OK')
    assert run('status')['version'] == '0.4.0'
