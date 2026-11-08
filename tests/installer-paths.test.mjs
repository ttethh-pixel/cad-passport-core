import test from 'node:test';import assert from 'node:assert/strict';
import{mkdtemp,mkdir,writeFile,readFile,copyFile,readdir,rm}from'node:fs/promises';import{tmpdir}from'node:os';import path from'node:path';import{execFile}from'node:child_process';import{promisify}from'node:util';import{fileURLToPath}from'node:url';
const project=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
test('installer takes a separate tested DLL while preserving explicit application root and backups',{skip:process.platform!=='win32'},async t=>{
 const folder=await mkdtemp(path.join(tmpdir(),'tflex-installer-paths-'));t.after(()=>rm(folder,{recursive:true,force:true}));
 const pkg=path.join(folder,'package'),cad=path.join(folder,'OWNED-FAKE-CAD'),app=path.join(folder,'application'),build=path.join(folder,'separate-build');
 for(const p of [pkg,path.join(pkg,'bridge'),path.join(cad,'Program'),path.join(app,'src'),path.join(app,'mcp'),build])await mkdir(p,{recursive:true});
 for(const file of ['Install.ps1','InstallerCommon.ps1'])await copyFile(path.join(project,file),path.join(pkg,file));
 await writeFile(path.join(pkg,'bridge','TflexCodexBridge.tfa'),'<owned-test-descriptor/>');await writeFile(path.join(cad,'Program','Applications.ini'),'[PRESERVE]\r\nValue=unchanged\r\n');await writeFile(path.join(cad,'Program','TflexAssistantBridge.dll'),'OLD MOCK DLL');
 await writeFile(path.join(app,'src','app.py'),'# owned fixture');await writeFile(path.join(app,'mcp','engineer-server.mjs'),'// owned fixture');await writeFile(path.join(build,'TflexAssistantBridge.dll'),'NEW MOCK DLL');
 const harness=path.join(folder,'harness.ps1');
 // The mock hides real processes only inside this child and targets only the fresh FAKE CAD directory.
 await writeFile(harness,"param($Package,$FakeCad,$AppRoot,$BuildRoot)\n$ErrorActionPreference='Stop'\nif((Split-Path -Leaf $FakeCad) -ne 'OWNED-FAKE-CAD'){throw 'Fixture target invalid'}\nfunction Get-Process { [CmdletBinding()] param([string]$Name) return @() }\n& (Join-Path $Package 'Install.ps1') -TflexRoot $FakeCad -BridgeBuildDir $BuildRoot -ApplicationRoot $AppRoot\n");
 await promisify(execFile)('powershell.exe',['-NoProfile','-ExecutionPolicy','Bypass','-File',harness,'-Package',pkg,'-FakeCad',cad,'-AppRoot',app,'-BuildRoot',build],{windowsHide:true,timeout:20000});
 assert.equal(await readFile(path.join(cad,'Program','TflexAssistantBridge.dll'),'utf8'),'NEW MOCK DLL');assert.equal(await readFile(path.join(cad,'API','TflexAssistantBridge','TflexAssistantBridge.dll'),'utf8'),'NEW MOCK DLL');
 for(const f of [path.join(cad,'Program','TflexAssistant.root'),path.join(cad,'API','TflexAssistantBridge','TflexAssistant.root')])assert.equal(await readFile(f,'utf8'),app);
 assert.match(await readFile(path.join(cad,'Program','Applications.ini'),'utf8'),/\[PRESERVE\]\r?\nValue=unchanged/);
 const backups=await readdir(path.join(pkg,'backups'));assert.equal(backups.length,1);const manifest=JSON.parse(await readFile(path.join(pkg,'backups',backups[0],'manifest.json')));assert.equal(manifest.status,'installed');assert.equal(manifest.application_root,app);assert.equal(manifest.bridge_build_dir,build);assert.ok(manifest.files.some(f=>f.existed&&f.before_sha256!==f.installed_sha256));
});
