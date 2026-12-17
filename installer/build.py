"""Developer packaging. The Windows installer itself is a managed executable."""
import hashlib, os, subprocess, sys, zipfile
from pathlib import Path
root = Path(__file__).resolve().parent
kit, node, out = map(lambda p: Path(p).resolve(), sys.argv[1:])
out.mkdir()
tracked = set(subprocess.check_output(['git','-C',root.parent,'ls-files','-z'],encoding='utf8').split('\0'))
dest = out / 'T-FLEX-Harness-Setup.exe'
payload = out / 'payload.zip'
with zipfile.ZipFile(payload, 'x', compression=zipfile.ZIP_DEFLATED, compresslevel=5) as z:
    for f in sorted(kit.rglob('*')):
        rel = f.relative_to(kit)
        if len(rel.parts)>1 and rel.parts[0]=='mcp' and rel.parts[1]!='node_modules' and rel.as_posix() not in tracked:
            continue
        if not f.is_file() or f.suffix.lower() in ('.ps1', '.cmd', '.bat', '.psm1', '.vbs'):
            continue
        if rel.parts[0] in ('docs','native') and f.name not in ('selection-edit.md','selection-api.md','LICENSE.txt'):
            continue
        if f.name in ('README.md','HARNESS-README.md') and len(rel.parts)==1:
            continue
        # Setup writes the selected root. A blank selection means no PDM.
        if rel.as_posix() == 'pdm.config.json':
            continue
        z.write(f,rel.as_posix())
    z.write(node/'bin/node.exe','runtime/node.exe')
    z.write(node/'LICENSE','runtime/LICENSE')
with zipfile.ZipFile(payload) as z:
    if z.testzip() or not {'bridge/TflexAssistantBridge.dll','bridge/TflexAssistantBridge.tfa','mcp/engineer-server.mjs'} <= set(z.namelist()):
        raise ValueError('Incomplete payload')
csc=Path(os.environ['WINDIR'])/'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
subprocess.run([csc,'/nologo','/optimize+','/target:winexe','/platform:x64','/codepage:65001',
    '/reference:System.Windows.Forms.dll,System.Drawing.dll,System.IO.Compression.dll,System.Web.Extensions.dll',
    '/win32manifest:'+str(root/'Setup.manifest'),'/resource:'+str(payload)+',payload',
    '/out:'+str(dest),root/'Bridge.cs',root/'DshProfiles.cs',root/'Setup.cs'],check=True)
print(dest, dest.stat().st_size, hashlib.sha256(dest.read_bytes()).hexdigest())
