#!/usr/bin/env node
/** Execute exactly one audited new task in an already explicitly registered owned CAD. */
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {runCoverage,validateScenes} from './coverage-runner.mjs';
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
export async function validateMissingTask({planDirectory,taskFile}={}){
 if(!/^task-\d{3}\.json$/.test(taskFile||''))throw Error('Explicit safe task filename required');
 const folder=path.resolve(planDirectory),manifest=JSON.parse(await readFile(path.join(folder,'manifest.json')));
 if(manifest.version!==1||manifest.kind!=='tflex-missing-independent-test-runs')throw Error('New independent attempt manifest required');
 if(sha(await readFile(path.join(manifest.original_matrix,'manifest.json')))!==manifest.original_manifest_sha256||sha(await readFile(manifest.native_audit_file))!==manifest.native_audit_sha256)throw Error('Original matrix or native audit changed');
 const matches=manifest.tasks.filter(t=>t.file===taskFile);if(matches.length!==1)throw Error('Task is not uniquely present in audited plan');const task=matches[0];
 const original=JSON.parse(await readFile(path.join(manifest.original_matrix,'manifest.json'))),chunk=original.chunks.find(c=>c.file===task.original_chunk);
 if(!chunk||path.basename(chunk.file)!==chunk.file||sha(await readFile(path.join(manifest.original_matrix,chunk.file)))!==chunk.sha256)throw Error('Original scene suite changed');
 if(sha(await readFile(task.source_evidence))!==task.source_evidence_sha256)throw Error('Historical evidence changed');
 const scenesFile=path.join(folder,taskFile),bytes=await readFile(scenesFile);if(sha(bytes)!==task.sha256)throw Error('Planned task changed');
 const suite=validateScenes(JSON.parse(bytes)),expected=suite.scenes.flatMap(s=>(suite.execution_passes||[1,2]).map(p=>p+':'+s.id)).sort();
 if(JSON.stringify(expected)!==JSON.stringify([...task.missing_keys].sort())||expected.length!==task.planned_passes)throw Error('Task does not exactly match planned missing pass keys');
 return {folder,task,scenesFile,expected};
}
export async function runMissingTask({planDirectory,taskFile,registrationFile,execute=runCoverage}={}){
 const {folder,task,scenesFile,expected}=await validateMissingTask({planDirectory,taskFile});
 if(!registrationFile)throw Error('Explicit owned registration file required');
 // Reserve before any CAD call. Even an interrupted attempt requires fresh review and a new plan.
 const runDirectory=path.join(folder,taskFile.replace('.json','-run'));await mkdir(runDirectory,{recursive:false});
 const result=await execute({registrationFile:path.resolve(registrationFile),scenesFile,runDirectory});
 const passedKeys=result.passes.filter(p=>p.status==='passed').map(p=>p.key);
 if(new Set(passedKeys).size!==passedKeys.length||passedKeys.some(k=>!expected.includes(k))||(['passed','continued'].includes(result.status)&&JSON.stringify([...passedKeys].sort())!==JSON.stringify(expected)))throw Error('Result does not match the planned missing pass keys');
 const summary={version:1,kind:'tflex-new-independent-attempt-result',task:taskFile,original_chunk:task.original_chunk,historical_status:task.historical_status,historical_error:task.historical_error,status:result.status,passed_missing_keys:passedKeys,historical_evidence_unchanged:sha(await readFile(task.source_evidence))===task.source_evidence_sha256,policy:'Independent test result only; historical failure and model outcome are not replaced or reconciled.'};
 if(!summary.historical_evidence_unchanged)throw Error('Historical evidence changed during task');
 await writeFile(path.join(folder,taskFile.replace('.json','-result.json')),JSON.stringify(summary,null,2));return summary;
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{const result=await runMissingTask({planDirectory:process.argv[2],taskFile:process.argv[3],registrationFile:process.argv[4]});console.log(JSON.stringify(result));if(!['passed','continued'].includes(result.status))process.exitCode=1;}catch(e){console.error(e.message);process.exitCode=1;}
}


