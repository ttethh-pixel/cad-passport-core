"""Stage separate, runnable DSH consumer copies from previously verified kits."""
import argparse
import json
from pathlib import Path
import shutil


HERE = Path(__file__).resolve().parent
CAPABILITIES = ['scope','geometry','observations','preparation','exterior-support','source-reconciliation']


def replace(file, old, new):
    text = file.read_text('utf-8')
    if text.count(old) != 1:
        raise ValueError(f'Unexpected source contract in {file.name}: {old[:60]}')
    file.write_text(text.replace(old, new), encoding='utf-8')


def write_json(file, body):
    file.write_text(json.dumps(body, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')


def describe(output, consumer, version):
    write_json(output/'core-consumer.json', {'schema':1,'id':f'{consumer}-dsh-{version}','interface_version':1,
        'minimum_version':'0.4.0','maximum_exclusive':'0.5.0','capabilities':CAPABILITIES})


def tflex(source, output):
    def exclude(folder, names):
        return ['cad-passport-core'] if Path(folder).name == 'node_modules' and 'cad-passport-core' in names else []
    shutil.copytree(source, output, ignore=exclude)
    mcp = output/'mcp'
    for name in ('package.json','package-lock.json'):
        file = mcp/name
        metadata = json.loads(file.read_text('utf-8'))
        if name == 'package.json':
            metadata['dependencies'].pop('cad-passport-core')
            metadata['engines']['node'] = '>=24'
            metadata['scripts']['start'] = 'node launch-dsh.mjs --dsh-vision'
            metadata['bin']['tflex-assistant'] = './launch-dsh.mjs'
        else:
            metadata['packages']['']['dependencies'].pop('cad-passport-core')
            metadata['packages']['']['engines']['node'] = '>=24'
            metadata['packages']['']['bin']['tflex-assistant'] = 'launch-dsh.mjs'
            metadata['packages'].pop('node_modules/cad-passport-core')
        write_json(file, metadata)
    shutil.copyfile(HERE.parent/'installed-core.mjs', mcp/'installed-core.mjs')
    shutil.copyfile(HERE/'tflex-launch-shared.mjs', mcp/'launch-dsh.mjs')
    hidden_lock=mcp/'node_modules'/'.package-lock.json'
    if hidden_lock.is_file():
        hidden=json.loads(hidden_lock.read_text('utf-8'))
        hidden['packages'].pop('node_modules/cad-passport-core',None)
        write_json(hidden_lock,hidden)
    replace(mcp/'engineer-server.mjs', "serverInfo:{name:'tflex-assistant',version:serverVersion}",
            "serverInfo:{name:'tflex-assistant',version:serverVersion,passportCoreVersion:process.env.TFLEX_SHARED_CORE_VERSION}")
    # The public DSH launcher verifies and pins the common version. Direct server
    # invocation would fail module resolution because the Core dependency is absent.
    config=output/'Configure-DSH.ps1'
    text=config.read_text('utf-8')
    text='\n'.join(line for line in text.splitlines() if "'mcp\\node_modules\\cad-passport-core\\package.json'" not in line)+'\n'
    text=text.replace("-lt 22", "-lt 24").replace('Node.js >=22','Node.js >=24')
    config.write_text(text,encoding='utf-8')
    manifest=output/'DSH-BUILD.json'
    body=json.loads(manifest.read_text('utf-8'))
    body['core']={'name':'cad-passport-core','mode':'shared-installation','interface_version':1,'minimum_version':'0.4.0','maximum_exclusive':'0.5.0'}
    write_json(manifest,body)
    describe(output,'tflex',body['version'])


def kompas(source, harness, output):
    def exclude(folder, names):
        if Path(folder).name == 'vendor' and 'shared-passport-core' in names: return ['shared-passport-core']
        return ['node'] if Path(folder).resolve()==source.resolve() and 'node' in names else []
    shutil.copytree(source, output, ignore=exclude)
    src=output/'src'
    shutil.copyfile(harness/'src'/'kompas_harness.py',src/'kompas_harness.py')
    shutil.copyfile(harness/'src'/'configure_kompas_harness.py',src/'configure_kompas_harness.py')
    shutil.copyfile(harness/'HARNESS_VERSION',output/'HARNESS_VERSION')
    describe(output,'kompas',(output/'HARNESS_VERSION').read_text('ascii').strip())
    for name in ('kompas_core_location.py','kompas_shared_core.py','installed-core-check.mjs'):
        shutil.copyfile(HERE/name,src/name)
    shutil.copyfile(HERE.parent/'installed-core.mjs',src/'installed-core.mjs')
    shared=src/'shared_passport_core.py'
    replace(shared,'self.require_evidence = require_evidence','self.require_evidence = require_evidence\n        self.version = CORE_VERSION')
    replace(shared,"shared.get('version') != CORE_VERSION", "shared.get('version') != self.version")
    review=src/'shared_passport_review.mjs'
    replace(review,"version:'0.4.0',revision:document.revision", "version:JSON.parse(readFileSync(join(process.argv[2],'package.json'),'utf8')).version,revision:document.revision")
    entry=src/'kompas_harness.py'
    replace(entry,"self.log_file = profile.state / 'harness-events.jsonl'", "self.log_file = profile.state / 'harness-events.jsonl'\n        from kompas_core_location import resolve_active_core\n        from kompas_shared_core import InstalledSharedPassportCore\n        self.core = resolve_active_core()\n        self.core_guard = InstalledSharedPassportCore(profile.evidence, self.core)")
    replace(entry,"shared_core=SharedPassportCore(self.profile.evidence,\n                    core_dir=self.runtime/'vendor'/'shared-passport-core', node=self.profile.node)", "shared_core=self.core_guard")
    replace(entry,"    def call(self, name, args):\n        bridge = self.connect()", "    def call(self, name, args):\n        if issue := self.core_guard.availability():\n            return result(error=issue)\n        bridge = self.connect()")
    replace(entry,"    def connect(self):\n        if self.bridge is not None:", "    def connect(self):\n        if issue := self.core_guard.availability():\n            raise RuntimeError(issue['code'] + ': ' + issue['message'])\n        if self.bridge is not None:")
    replace(entry,"'serverInfo': {'name':'KompasHarness','version':version}", "'serverInfo': {'name':'KompasHarness','version':version,'passportCoreVersion':harness.core['version']}")
    replace(entry,"'core_sha': CORE_SHA,", "'core_sha': self.core['manifest']['source_commit'], 'core_version': self.core['version'],")


if __name__ == '__main__':
    cli=argparse.ArgumentParser()
    cli.add_argument('--tflex',type=Path,required=True)
    cli.add_argument('--kompas',type=Path,required=True)
    cli.add_argument('--harness',type=Path,required=True)
    cli.add_argument('--output',type=Path,required=True)
    args=cli.parse_args()
    root=args.output.resolve()
    root.mkdir(exist_ok=False,parents=True)
    tflex(args.tflex.resolve(),root/'tflex')
    kompas(args.kompas.resolve(),args.harness.resolve(),root/'kompas')
