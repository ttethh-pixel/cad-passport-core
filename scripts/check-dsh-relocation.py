#!/usr/bin/env python3
"""Owned temporary relocation check; does not install DSH/CAD or alter the source patch."""
import argparse
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile

ROOT=Path(__file__).resolve().parents[1]

def load(name, filename):
    spec=importlib.util.spec_from_file_location(name,ROOT/'scripts'/filename)
    module=importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--node',required=True)
    parser.add_argument('--report',required=True)
    args=parser.parse_args()
    node=Path(args.node).resolve(strict=True)
    source_patch=ROOT/'dsh-plugin-bundle/cordis.patch.yml'
    original=source_patch.read_bytes()
    pack=load('relocation_pack','pack-dsh-portable.py')
    smoke=load('relocation_smoke','smoke-dsh-portable.py')
    with tempfile.TemporaryDirectory(prefix='tflex-relocation-') as temporary:
        destination=Path(temporary)/'Harness с пробелом'
        manifest=pack.build(ROOT,destination)
        configured=subprocess.run(['powershell.exe','-NoProfile','-ExecutionPolicy','Bypass','-File',
            str(destination/'Configure-DSH.ps1'),'-NodePath',str(node)],cwd=destination,
            capture_output=True,encoding='utf-8',errors='replace',timeout=30)
        if configured.returncode:
            raise RuntimeError(configured.stdout+'\n'+configured.stderr)
        patch=(destination/'dsh-plugin-bundle/cordis.patch.yml').read_text(encoding='utf-8-sig')
        if str(destination/'mcp') not in patch or str(node) not in patch:
            raise AssertionError('Configured patch does not contain the relocated executable/root.')
        if str(ROOT/'mcp') in patch:
            raise AssertionError('Relocated patch still points at the source checkout.')
        result=smoke.smoke(destination,node)
        if source_patch.read_bytes()!=original:
            raise AssertionError('Relocation changed the source bundle patch.')
        report={'status':'passed','packaged_files':len(manifest['files']),
                'packaging_warnings':manifest['warnings'],'configure':'passed',
                'source_patch_unchanged':True,'source_patch_sha256':hashlib.sha256(original).hexdigest(),
                'smoke':result,'cad_installed':False,'profile_changed':False,
                'note':'Temporary relocated copy with Cyrillic/spaces; actual other-PC DSH/CAD check remains separate.'}
    Path(args.report).resolve().write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
    print(json.dumps(report,ensure_ascii=False,indent=2))

if __name__=='__main__':
    try:
        main()
    except Exception as error:
        print('ERROR: '+str(error),file=sys.stderr)
        sys.exit(1)
