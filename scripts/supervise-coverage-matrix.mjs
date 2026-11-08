#!/usr/bin/env node
/** Restart ONLY after a child has exited and Windows confirms there is no CAD process. */
import{spawn,execFile}from'node:child_process';
import{promisify}from'node:util';
import{readFile,writeFile,open,unlink,access}from'node:fs/promises';
import{fileURLToPath}from'node:url';
import{createHash}from'node:crypto';
import path from'node:path';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..'),folder=path.resolve(process.argv[2]),first=Number(process.argv[3]),executable=process.argv[4];
if(!Number.isSafeInteger(first)||first<1||!executable)throw Error('Matrix directory, first unstarted package, absolute CAD executable required');
const manifestBytes=await readFile(path.join(folder,'manifest.json')),manifest=JSON.parse(manifestBytes),sha=b=>createHash('sha256').update(b).digest('hex');
if(manifest.kind!=='tflex-coverage-matrix'||first>manifest.chunks.length)throw Error('Invalid matrix');
const lockFile=path.join(folder,'supervisor.lock'),lock=await open(lockFile,'wx');await lock.writeFile(JSON.stringify({pid:process.pid,started_utc:new Date().toISOString()}));await lock.sync();await lock.close();
const state={version:1,manifest_sha256:sha(manifestBytes),status:'running',attempts:[],policy:'No started package or old UUID is replayed. A live CAD after failure requires inspection; only confirmed exit permits a fresh unrelated package.'};
const save=()=>writeFile(path.join(folder,'supervisor-state.json'),JSON.stringify(state,null,2));
const exists=async file=>{try{await access(file);return true;}catch(e){if(e.code==='ENOENT')return false;throw e;}};
async function cadProcesses(){
 const script="$rows=@(Get-Process -Name TFlexCad -ErrorAction SilentlyContinue | ForEach-Object { @{pid=$_.Id;start_ticks=$_.StartTime.ToUniversalTime().Ticks.ToString()} }); ConvertTo-Json -InputObject $rows -Compress";
 const {stdout}=await promisify(execFile)('powershell.exe',['-NoProfile','-EncodedCommand',Buffer.from(script,'utf16le').toString('base64')],{windowsHide:true,timeout:10000});return JSON.parse(stdout.replace(/^\uFEFF/,''));
}
try{
 let next=first;
 while(next<=manifest.chunks.length){
  if((await cadProcesses()).length)throw Error('CAD is still alive; refuse duplicate launch or blind termination');
  const chunk=manifest.chunks[next-1];if(await exists(path.join(folder,chunk.file.replace('.json','-owned.json')))||await exists(path.join(folder,chunk.file.replace('.json','-run'))))throw Error('Refuse replay: package already started');
  const row={first_package:next,started_utc:new Date().toISOString(),status:'running'};state.attempts.push(row);await save();
  const child=spawn(process.execPath,[path.join(root,'scripts/run-owned-matrix-packages.mjs'),folder,String(next),executable],{cwd:root,windowsHide:true,stdio:'inherit',env:process.env});
  const code=await new Promise((resolve,reject)=>{child.once('error',reject);child.once('close',resolve);});row.exit_code=code;row.finished_utc=new Date().toISOString();
  if(code===0){row.status='completed';state.status='completed';await save();break;}
  // The child is terminal. Inspect evidence before advancing to another, unstarted scene package.
  let last=null;for(let i=next-1;i<manifest.chunks.length;i++){const c=manifest.chunks[i];if(await exists(path.join(folder,c.file.replace('.json','-owned.json')))){last=c;next=i+2;}else break;}
  if(!last)throw Error('No owned package registration after failed launch; inspect manually');
  const evidence=JSON.parse(await readFile(path.join(folder,last.file.replace('.json','-run'),'evidence.json')));
  row.last_package=last.file;row.failure_status=evidence.status;row.error=evidence.error;row.status='stopped_instance';
  row.unknown_uuids=Object.values(evidence.mutations).filter(m=>m.operation_id&&['intent','running','outcome_unknown'].includes(m.status)).map(m=>m.operation_id);
  await save();
  if((await cadProcesses()).length)throw Error('Failed instance remains alive; preserve its model and stop for inspection');
  console.log(JSON.stringify({event:'confirmed_cad_exit_next_unstarted_package',last:last.file,next,unknown_uuids_preserved:row.unknown_uuids}));
 }
 if(state.status==='running'){state.status='queue_exhausted_with_failures';await save();}
}catch(error){state.status='stopped';state.error=error.message;await save();console.error(error.message);process.exitCode=1;}finally{await unlink(lockFile);}
