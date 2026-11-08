import test from 'node:test';import assert from 'node:assert/strict';
import{mkdtemp,mkdir,writeFile,readFile,rm}from'node:fs/promises';import{tmpdir}from'node:os';import path from'node:path';import{randomUUID,createHash}from'node:crypto';
import{hashValue}from'../scripts/coverage-runner.mjs';import{prepareMissingRuns}from'../scripts/prepare-matrix-missing-runs.mjs';
const sha=v=>createHash('sha256').update(v).digest('hex');
async function fixture(t){
 const folder=await mkdtemp(path.join(tmpdir(),'tflex-missing-'));t.after(()=>rm(folder,{recursive:true,force:true}));const run=path.join(folder,'chunk-001-run');await mkdir(run);
 const scene=id=>({id,steps:[{key:'block',id:'create_block',args:{x_mm:2,y_mm:2,z_mm:2}}],expected:{body_count:1,volume_mm3:8,size_mm:[2,2,2]}});
 const suite=JSON.stringify({version:1,scenes:[scene('a'),scene('b')]}),suiteHash=sha(suite);await writeFile(path.join(folder,'chunk-001.json'),suite);await writeFile(path.join(folder,'manifest.json'),JSON.stringify({kind:'tflex-coverage-matrix',chunks:[{file:'chunk-001.json',sha256:suiteHash}]}));
 const artifact=path.join(run,'a.grb');await writeFile(artifact,'OWN MOCK MODEL');const uuid=randomUUID(),request={id:'create_document',args:{},operation_id:uuid};
 const state={status:'failed',error:'tflex_get_context: fetch failed',suite_sha256:suiteHash,ownership:{instance_id:'123-456'},mutations:{a:{operation_id:uuid,status:'succeeded',request,request_sha256:hashValue(request),result:{operation_id:uuid,status:'succeeded',request_hash:'native-hash'}}},passes:[{key:'1:a',status:'passed',source_closed:true,reopened_closed:true,saved_path:artifact,artifact_sha256:sha('OWN MOCK MODEL')}]};
 const proof=path.join(run,'evidence.json');await writeFile(proof,JSON.stringify(state));const auditFile=path.join(folder,'audit.json');const audit={checks:[{operation_id:uuid,result:{operation_id:uuid,status:'succeeded',instance_id:'123-456',retry_allowed:false,model_reconciled:false,evidence:[{source:'operations.jsonl',persisted_status:'succeeded',request_hash:'native-hash'}]}}]};await writeFile(auditFile,JSON.stringify(audit));
 return{matrixDirectory:folder,auditFile,outputDirectory:path.join(folder,'new-attempts'),state,audit,proof,artifact};
}
test('missing-run plan preserves completed passes and native no-retry result while planning new independent documents',async t=>{
 const f=await fixture(t),r=await prepareMissingRuns(f);assert.equal(r.planned_passes,3);assert.equal(r.tasks.length,2);assert.deepEqual(r.tasks[0].missing_keys,['1:b','2:b']);assert.deepEqual(r.tasks[1].missing_keys,['2:a']);
 const second=JSON.parse(await readFile(path.join(f.outputDirectory,r.tasks[1].file)));assert.deepEqual(second.execution_passes,[2]);assert.equal(second.continuation.source_sha256,sha(await readFile(f.proof)));assert.equal(JSON.parse(await readFile(f.auditFile)).checks[0].result.retry_allowed,false);
});
test('missing-run plan rejects unaudited mutations and changed completed model artifacts',async t=>{
 const f=await fixture(t);await writeFile(f.auditFile,JSON.stringify({checks:[]}));await assert.rejects(prepareMissingRuns(f),/Unconfirmed mutation/);
 await writeFile(f.auditFile,JSON.stringify(f.audit));await writeFile(f.artifact,'changed');await assert.rejects(prepareMissingRuns(f),/Previous completed model changed/);
});
test('unknown package is visibly deferred, never transformed into a replay task',async t=>{
 const f=await fixture(t);f.state.status='outcome_unknown';Object.values(f.state.mutations)[0].status='outcome_unknown';await writeFile(f.proof,JSON.stringify(f.state));const result=await prepareMissingRuns(f);assert.equal(result.tasks.length,0);assert.equal(result.deferred_packages.length,1);assert.equal(result.deferred_packages[0].operation_ids.length,1);
});
test('geometry failures cannot be hidden by planning replacement passing runs',async t=>{
 const f=await fixture(t);f.state.error='2:a:after-open: invalid measurement';await writeFile(f.proof,JSON.stringify(f.state));const result=await prepareMissingRuns(f);assert.equal(result.tasks.length,0);assert.equal(result.deferred_packages.length,1);assert.match(result.deferred_packages[0].reason,/Geometry or semantic failure/);
});
