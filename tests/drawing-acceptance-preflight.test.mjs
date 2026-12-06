import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {preflight} from '../scripts/drawing-acceptance-preflight.mjs';
import {stockFirstSheetName} from '../mcp/drawing-frame-template.mjs';

function managedPe() {
 const b=Buffer.alloc(1024);b.write('MZ');b.writeUInt32LE(0x80,0x3c);b.writeUInt32LE(0x4550,0x80);
 b.writeUInt16LE(1,0x86);b.writeUInt16LE(224,0x94);const opt=0x98;
 b.writeUInt16LE(0x10b,opt);b.writeUInt32LE(16,opt+92);b.writeUInt32LE(0x2000,opt+96+14*8);b.writeUInt32LE(72,opt+96+14*8+4);
 const section=opt+224;b.writeUInt32LE(0x2000,section+12);b.writeUInt32LE(512,section+16);b.writeUInt32LE(512,section+20);b.writeUInt32LE(72,512);return b;
}

test('offline preflight distinguishes matching installation and mismatches', async t=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'drawing-preflight-'));t.after(()=>rm(dir,{recursive:true,force:true,maxRetries:3}));
 const cad=path.join(dir,'cad'),program=path.join(cad,'Program'),api=path.join(cad,'API','TflexAssistantBridge');
 await mkdir(program,{recursive:true});await mkdir(api,{recursive:true});
 const build=path.join(dir,'build.dll'),frame=path.join(dir,stockFirstSheetName);
 for(const f of [build,path.join(program,'TflexAssistantBridge.dll'),path.join(api,'TflexAssistantBridge.dll')])await writeFile(f,managedPe());
 const workspace=path.resolve('');for(const d of [program,api])await writeFile(path.join(d,'TflexAssistant.root'),workspace);
 await writeFile(frame,'frame');
 const args={cadRoot:cad,buildDll:build,frame,outputDir:dir,buildPid:'123',reopenPid:'123',sideSelector:'{"mid_x_mm":228,"mid_y_mm":110,"length_mm":20,"offset_mm":10}'};
 let r=await preflight(args);assert.equal(r.diagnostic_ready,true);assert.equal(r.normative_release_ready,false);assert.equal(r.probes.cylinder.length_dimension_input_ready,true);
 await writeFile(path.join(api,'TflexAssistantBridge.dll'),'different');r=await preflight(args);assert.equal(r.diagnostic_ready,false);assert.equal(r.hashes_match,false);
 await writeFile(path.join(api,'TflexAssistantBridge.dll'),managedPe());await writeFile(path.join(program,'TflexAssistant.root'),dir);r=await preflight(args);assert.equal(r.registered_roots.program.ok,false);
 await writeFile(path.join(program,'TflexAssistant.root'),workspace);r=await preflight({...args,reopenPid:'456'});assert.equal(r.diagnostic_ready,false);
 const otherFrame=path.join(dir,'unverified.grb');await writeFile(otherFrame,'alternate');
 r=await preflight({...args,frame:otherFrame});assert.equal(r.frame.ok,true);assert.equal(r.diagnostic_ready,false);
 r=await preflight({...args,sideSelector:'{}'});assert.equal(r.probes.cylinder.diagnostic_ready,false);assert.equal(r.probes.plate.diagnostic_ready,true);
});

test('matching non-assemblies and malformed PE headers never become ready', async t=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'drawing-preflight-invalid-'));t.after(()=>rm(dir,{recursive:true,force:true,maxRetries:3}));
 const cad=path.join(dir,'cad'),program=path.join(cad,'Program'),api=path.join(cad,'API','TflexAssistantBridge');
 await mkdir(program,{recursive:true});await mkdir(api,{recursive:true});
 const files=[path.join(dir,'build.dll'),path.join(program,'TflexAssistantBridge.dll'),path.join(api,'TflexAssistantBridge.dll')];
 for(const d of [program,api])await writeFile(path.join(d,'TflexAssistant.root'),path.resolve(''));
 const frame=path.join(dir,stockFirstSheetName);await writeFile(frame,'frame');
 const args={cadRoot:cad,buildDll:files[0],frame,outputDir:dir,buildPid:'1',reopenPid:'1'};
 const cases=[['hello','INVALID_DOS_HEADER'],[Buffer.from('MZ'),'INVALID_DOS_HEADER'],[Buffer.alloc(128),'INVALID_DOS_HEADER']];
 const badPe=managedPe();badPe.writeUInt32LE(0,0x80);cases.push([badPe,'INVALID_PE_HEADER']);
 const noClr=managedPe();noClr.writeUInt32LE(0,0x98+96+14*8);cases.push([noClr,'MISSING_CLR_DIRECTORY']);
 const badClr=managedPe();badClr.writeUInt32LE(0x9000,0x98+96+14*8);cases.push([badClr,'INVALID_CLR_HEADER']);
 for(const [data,status] of cases){for(const f of files)await writeFile(f,data);const r=await preflight(args);assert.equal(r.hashes_match,true);assert.equal(r.diagnostic_ready,false);for(const h of Object.values(r.hashes)){assert.equal(h.structure_status,status);assert.equal(h.managed_pe,false);}}
 await rm(files[2]);const missing=await preflight(args);assert.equal(missing.hashes.api.structure_status,'READ_ERROR');assert.equal(missing.hashes.api.managed_pe,false);
});
