import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {runMatrix} from '../scripts/run-coverage-matrix.mjs';
const sha=x=>createHash('sha256').update(x).digest('hex');
async function fixture(t){
 const folder=await mkdtemp(path.join(tmpdir(),'tflex-matrix-'));t.after(()=>rm(folder,{recursive:true,force:true}));
 const chunks=[];for(let i=1;i<=2;i++){const file=`chunk-00${i}.json`,bytes=JSON.stringify({version:1,scenes:[]});await writeFile(path.join(folder,file),bytes);chunks.push({file,sha256:sha(bytes)});}
 await writeFile(path.join(folder,'manifest.json'),JSON.stringify({version:1,kind:'tflex-coverage-matrix',source_suites:[],chunks,planned_passes:2}));
 const registrationFile=path.join(folder,'owned.json');await writeFile(registrationFile,JSON.stringify({version:1,purpose:'tflex-coverage-owned-instance',owned:true,registered_by:'coverage-runner',process_id:123,process_start_ticks:'456',instance_id:'123-456',tflex_version:'17',executable_path:path.resolve(folder,'cad.exe'),executable_sha256:'a'.repeat(64)}));
 return {matrixDirectory:folder,registrationFile,onProgress:()=>{}};
}
test('matrix resumes completed chunks without CAD calls and rejects changed saved artifacts',async t=>{
 const f=await fixture(t);let calls=0;const execute=async({runDirectory})=>{calls++;await mkdir(runDirectory);const model=path.join(runDirectory,'test.grb');await writeFile(model,'own fake artifact');const result={status:'passed',passes:[{status:'passed',saved_path:model,artifact_sha256:sha('own fake artifact')}]};await writeFile(path.join(runDirectory,'evidence.json'),JSON.stringify(result));return result;};
 assert.equal((await runMatrix({...f,execute})).passed,2);assert.equal(calls,2);
 assert.equal((await runMatrix({...f,execute})).status,'passed');assert.equal(calls,2);
 await writeFile(path.join(f.matrixDirectory,'chunk-001-run','test.grb'),'changed');
 await assert.rejects(runMatrix({...f,execute}),/Completed model changed/);assert.equal(calls,2);
});
test('unknown outcome stops the matrix and cannot be automatically retried',async t=>{
 const f=await fixture(t);let calls=0;const execute=async({runDirectory})=>{calls++;await mkdir(runDirectory);const result={status:'outcome_unknown',passes:[],error:'native call timeout'};await writeFile(path.join(runDirectory,'evidence.json'),JSON.stringify(result));return result;};
 assert.equal((await runMatrix({...f,execute})).status,'outcome_unknown');assert.equal(calls,1);
 await assert.rejects(runMatrix({...f,execute}),/requires reconciliation/);assert.equal(calls,1);
 const state=JSON.parse(await readFile(path.join(f.matrixDirectory,'progress.json')));assert.equal(state.chunks.length,1);
});
