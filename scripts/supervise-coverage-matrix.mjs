#!/usr/bin/env node
/** Restart ONLY after a child has exited and Windows confirms there is no CAD process. */
import{spawn}from'node:child_process';
import{readFile,writeFile,open,unlink,access}from'node:fs/promises';
import{fileURLToPath}from'node:url';
import{createHash}from'node:crypto';
import path from'node:path';
import{cadProcesses}from'./run-owned-missing-packages.mjs';
const scriptPath=fileURLToPath(import.meta.url);
const root=path.resolve(path.dirname(scriptPath),'..');
function runWorker(folder,next,executable){
 const child=spawn(process.execPath,[path.join(root,'scripts/run-owned-matrix-packages.mjs'),folder,String(next),executable],{cwd:root,windowsHide:true,stdio:'inherit',env:process.env});
 return new Promise((resolve,reject)=>{child.once('error',reject);child.once('close',resolve);});
}
export async function superviseCoverageMatrix({directory,first,executable,processes=cadProcesses,execute=runWorker}){
if(!directory)throw Error('Matrix directory required');
const folder=path.resolve(directory);
if(!Number.isSafeInteger(first)||first<1||!executable)throw Error('Matrix directory, first unstarted package, absolute CAD executable required');
const manifestBytes=await readFile(path.join(folder,'manifest.json')),manifest=JSON.parse(manifestBytes),sha=b=>createHash('sha256').update(b).digest('hex');
if(manifest.kind!=='tflex-coverage-matrix'||first>manifest.chunks.length)throw Error('Invalid matrix');
const lockFile=path.join(folder,'supervisor.lock'),lock=await open(lockFile,'wx');await lock.writeFile(JSON.stringify({pid:process.pid,started_utc:new Date().toISOString()}));await lock.sync();await lock.close();
const state={version:1,manifest_sha256:sha(manifestBytes),status:'running',attempts:[],policy:'No started package or old UUID is replayed. A live CAD after failure requires inspection; only confirmed exit permits a fresh unrelated package.'};
const save=()=>writeFile(path.join(folder,'supervisor-state.json'),JSON.stringify(state,null,2));
const exists=async file=>{try{await access(file);return true;}catch(e){if(e.code==='ENOENT')return false;throw e;}};
try{
 let next=first;
 while(next<=manifest.chunks.length){
  if((await processes()).length)throw Error('CAD is still alive; refuse duplicate launch or blind termination');
  const chunk=manifest.chunks[next-1];if(await exists(path.join(folder,chunk.file.replace('.json','-owned.json')))||await exists(path.join(folder,chunk.file.replace('.json','-run'))))throw Error('Refuse replay: package already started');
  const row={first_package:next,started_utc:new Date().toISOString(),status:'running'};state.attempts.push(row);await save();
  const code=await execute(folder,next,executable);row.exit_code=code;row.finished_utc=new Date().toISOString();
  if(code===0){row.status='completed';state.status=state.attempts.some(attempt=>attempt.status==='stopped_instance')?'queue_exhausted_with_failures':'completed';await save();break;}
  // The child is terminal. Inspect evidence before advancing to another, unstarted scene package.
  let last=null;for(let i=next-1;i<manifest.chunks.length;i++){const c=manifest.chunks[i];if(await exists(path.join(folder,c.file.replace('.json','-owned.json')))){last=c;next=i+2;}else break;}
  if(!last)throw Error('No owned package registration after failed launch; inspect manually');
  const evidence=JSON.parse(await readFile(path.join(folder,last.file.replace('.json','-run'),'evidence.json')));
  row.last_package=last.file;row.failure_status=evidence.status;row.error=evidence.error??null;row.status='stopped_instance';
  row.unknown_uuids=Object.values(evidence.mutations).filter(m=>m.operation_id&&['intent','running','outcome_unknown'].includes(m.status)).map(m=>m.operation_id);
  await save();
  if((await processes()).length)throw Error('Failed instance remains alive; preserve its model and stop for inspection');
  console.log(JSON.stringify({event:'confirmed_cad_exit_next_unstarted_package',last:last.file,next,unknown_uuids_preserved:row.unknown_uuids}));
 }
 if(state.status==='running'){state.status='queue_exhausted_with_failures';await save();}
}catch(error){state.status='stopped';state.error=error.message;await save();}finally{await unlink(lockFile);}
return state;
}
if(process.argv[1]&&path.resolve(process.argv[1])===scriptPath){
 try{
  const state=await superviseCoverageMatrix({directory:process.argv[2],first:Number(process.argv[3]),executable:process.argv[4]});
  if(state.status!=='completed'){console.error(state.error||state.status);process.exitCode=1;}
 }catch(error){console.error(error.message);process.exitCode=1;}
}
