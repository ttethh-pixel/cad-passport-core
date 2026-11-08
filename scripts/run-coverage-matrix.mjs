#!/usr/bin/env node
/** Sequential installed-MCP acceptance. No retry of failed or unknown chunks. */
import {readFile,writeFile,open,unlink} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {runCoverage,validateOwnership} from './coverage-runner.mjs';
import {renameWithRetry} from './atomic-rename.mjs';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const sha=b=>createHash('sha256').update(b).digest('hex');
async function readOptional(file){try{return JSON.parse(await readFile(file));}catch(e){if(e.code==='ENOENT')return null;throw e;}}
async function atomic(file,value){const temp=file+'.tmp';await writeFile(temp,JSON.stringify(value,null,2));await renameWithRetry(temp,file);}
export async function runMatrix({matrixDirectory,registrationFile,execute=runCoverage,onProgress=console.log}={}){
 const folder=path.resolve(matrixDirectory),manifestBytes=await readFile(path.join(folder,'manifest.json')),manifest=JSON.parse(manifestBytes);
 if(manifest.version!==1||manifest.kind!=='tflex-coverage-matrix'||!Array.isArray(manifest.chunks)||!manifest.chunks.length)throw Error('Invalid matrix manifest');
 const reg=validateOwnership(JSON.parse(await readFile(registrationFile)));
 for(const row of manifest.source_suites){if(path.basename(row.file)!==row.file||sha(await readFile(path.join(root,'examples',row.file)))!==row.sha256)throw Error('Source suite changed');}
 for(const chunk of manifest.chunks){if(!/^chunk-\d{3}\.json$/.test(chunk.file)||sha(await readFile(path.join(folder,chunk.file)))!==chunk.sha256)throw Error('Matrix chunk changed');}
 const lockPath=path.join(folder,'matrix.lock'),lock=await open(lockPath,'wx');await lock.close();
 const stateFile=path.join(folder,'progress.json');
 try{
  const state=await readOptional(stateFile)||{version:1,manifest_sha256:sha(manifestBytes),instance_id:reg.instance_id,status:'prepared',planned_passes:manifest.planned_passes,chunks:[],passed:0};
  if(state.manifest_sha256!==sha(manifestBytes)||state.instance_id!==reg.instance_id)throw Error('Matrix or owned process lifetime changed; do not resume implicitly');
  if(['failed','outcome_unknown'].includes(state.status))throw Error('Stopped matrix requires reconciliation; failed/unknown chunks are never retried automatically');
  for(const chunk of manifest.chunks){
   const runDirectory=path.join(folder,chunk.file.replace('.json','-run'));
   const previous=state.chunks.find(x=>x.file===chunk.file);
   if(previous){if(previous.status!=='passed')throw Error('Unfinished chunk requires reconciliation');const evidence=await readOptional(path.join(runDirectory,'evidence.json'));if(!evidence||evidence.status!=='passed'||sha(await readFile(path.join(runDirectory,'evidence.json')))!==previous.evidence_sha256)throw Error('Completed evidence changed');for(const p of evidence.passes){if(sha(await readFile(p.saved_path))!==p.artifact_sha256)throw Error('Completed model changed');}continue;}
   // Record orchestration intent before entering the independently journalled runner.
   const row={file:chunk.file,status:'running',started_utc:new Date().toISOString()};state.chunks.push(row);state.status='running';await atomic(stateFile,state);
   onProgress(JSON.stringify({event:'chunk_started',chunk:chunk.file,passed:state.passed,planned:state.planned_passes,pid:reg.process_id}));
   try{
    const result=await execute({registrationFile,scenesFile:path.join(folder,chunk.file),runDirectory});
    row.status=result.status;row.passed=result.passes.filter(p=>p.status==='passed').length;row.evidence_sha256=sha(await readFile(path.join(runDirectory,'evidence.json')));row.error=result.error||null;
   }catch(e){row.status='failed';row.error=e.message;}
   state.passed=state.chunks.reduce((n,c)=>n+(c.passed||0),0);row.finished_utc=new Date().toISOString();
   state.status=row.status==='passed'?'running':row.status;await atomic(stateFile,state);
   onProgress(JSON.stringify({event:'chunk_finished',chunk:chunk.file,status:row.status,passed:state.passed,planned:state.planned_passes,error:row.error}));
   if(row.status!=='passed')return state;
  }
  state.status='passed';state.finished_utc=new Date().toISOString();await atomic(stateFile,state);return state;
 }finally{await unlink(lockPath);}
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{const result=await runMatrix({matrixDirectory:process.argv[2],registrationFile:process.argv[3]});console.log(JSON.stringify({status:result.status,passed:result.passed,planned:result.planned_passes}));if(result.status!=='passed')process.exitCode=1;}catch(e){console.error(e.message);process.exitCode=1;}
}
