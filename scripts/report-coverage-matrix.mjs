#!/usr/bin/env node
import{readFile,writeFile}from'node:fs/promises';
import path from'node:path';
import{createHash}from'node:crypto';
const folder=path.resolve(process.argv[2]),manifest=JSON.parse(await readFile(path.join(folder,'manifest.json'))),sha=b=>createHash('sha256').update(b).digest('hex');
const rows=[],invocations=new Map();let passed=0,checks=0,unknown=0,pending=0;
for(const chunk of manifest.chunks){
 if(sha(await readFile(path.join(folder,chunk.file)))!==chunk.sha256)throw Error('Changed chunk');
 let state;try{state=JSON.parse(await readFile(path.join(folder,chunk.file.replace('.json','-run'),'state.json')));}catch(e){if(e.code==='ENOENT'){rows.push({file:chunk.file,status:'not_started',passed:0});continue;}throw e;}
 if(state.suite_sha256!==chunk.sha256)throw Error('Evidence suite mismatch');
 const count=state.passes.filter(p=>p.status==='passed').length;passed+=count;checks+=state.checks.length;
 for(const row of Object.values(state.mutations)){if(!row.operation_id)continue;if(row.status==='outcome_unknown')unknown++;if(['intent','running'].includes(row.status))pending++;if(row.status==='succeeded')invocations.set(row.request.id,(invocations.get(row.request.id)||0)+1);}
 rows.push({file:chunk.file,status:state.status,passed:count,planned:chunk.planned_passes,error:state.error||null,instance_id:state.ownership.instance_id});
}
const report={version:1,generated_utc:new Date().toISOString(),planned_passes:manifest.planned_passes,passed_lifecycle_runs:passed,checks,unknown_mutations:unknown,pending_mutations:pending,operation_invocations:Object.fromEntries([...invocations].sort()),not_yet_exercised_operation_ids:manifest.covered_operation_ids.filter(id=>!invocations.has(id)),blocked_uncovered_operations:manifest.uncovered_operations,chunks:rows,note:'Successful invocation is not reviewed operation coverage. A lifecycle run passes only after save/close/reopen/remeasure/close. Pending intent during a running call is distinct from a timed-out unknown outcome. Partial and failed packages remain visible; no promotion occurs.'};
await writeFile(path.join(folder,'summary.json'),JSON.stringify(report,null,2));console.log(JSON.stringify({passed,planned:manifest.planned_passes,checks,unknown,pending,exercised_operations:invocations.size,not_yet_exercised:report.not_yet_exercised_operation_ids,chunks:rows.filter(x=>x.status!=='not_started')}));
