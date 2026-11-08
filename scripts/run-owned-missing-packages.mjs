#!/usr/bin/env node
/** Fresh visible owned CAD for each new task; a failed live instance is preserved. */
import {readFile,writeFile,open,access} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {launchOwned,validateOwnership} from './coverage-runner.mjs';
import {runMissingTask,validateMissingTask} from './run-matrix-missing-task.mjs';
import {McpClient} from '../tests/mcp-client.mjs';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const exists=async file=>{try{await access(file);return true;}catch(e){if(e.code==='ENOENT')return false;throw e;}};
export async function cadProcesses(){
 const script="$rows=@(Get-Process -Name TFlexCad -ErrorAction SilentlyContinue | ForEach-Object { @{pid=$_.Id;start_ticks=$_.StartTime.ToUniversalTime().Ticks.ToString()} }); ConvertTo-Json -InputObject $rows -Compress";
 const {stdout}=await promisify(execFile)('powershell.exe',['-NoProfile','-EncodedCommand',Buffer.from(script,'utf16le').toString('base64')],{windowsHide:true,timeout:10000});return JSON.parse(stdout.replace(/^\uFEFF/,'').trim());
}
export async function stopEmptyOwned(reg){
 if(reg.acquisition==='explicit_user_designation_empty_instance'&&!reg.process_termination_authorized)throw Error('Designated user process needs separate restart authorization');
 validateOwnership(reg);const c=new McpClient(path.join(root,'mcp/engineer-server.mjs'));
 try{await c.initialize();const connection=await c.tool('tflex_connect',{process_id:reg.process_id});if(connection.instance_id!==reg.instance_id)throw Error('Process lifetime differs');const docs=await c.tool('tflex_list_documents');if(docs.documents.length!==0)throw Error('Refuse cleanup: documents remain');await c.tool('tflex_disconnect');}finally{c.close();}
 const script=`$p=Get-Process -Id ${reg.process_id} -ErrorAction Stop;if($p.StartTime.ToUniversalTime().Ticks.ToString() -ne '${reg.process_start_ticks}'){throw 'Lifetime changed'};Stop-Process -Id $p.Id -ErrorAction Stop;$p.WaitForExit(10000);if(-not $p.HasExited){throw 'Owned process did not exit'}`;
 await promisify(execFile)('powershell.exe',['-NoProfile','-EncodedCommand',Buffer.from(script,'utf16le').toString('base64')],{windowsHide:true,timeout:15000});
}
export async function runOwnedMissingPackages({planDirectory,firstTask,executable,launch=launchOwned,execute=runMissingTask,processes=cadProcesses,stopOwned=stopEmptyOwned}={}){
 const folder=path.resolve(planDirectory),manifest=JSON.parse(await readFile(path.join(folder,'manifest.json')));
 if(manifest.version!==1||manifest.kind!=='tflex-missing-independent-test-runs'||!Number.isSafeInteger(firstTask)||firstTask<1||firstTask>manifest.tasks.length||!path.isAbsolute(executable||'')||! /\.exe$/i.test(executable))throw Error('Audited plan, explicit first unstarted task number and absolute CAD executable required');
 const attempts=[];
 for(let i=firstTask-1;i<manifest.tasks.length;i++){
  const task=manifest.tasks[i];if(!/^task-\d{3}\.json$/.test(task.file))throw Error('Unsafe task filename');
  const stem=task.file.replace('.json',''),registrationFile=path.join(folder,stem+'-owned.json'),runDirectory=path.join(folder,stem+'-run');
  if(await exists(runDirectory)||await exists(registrationFile))throw Error('Task already started; never replay: '+task.file);
  await validateMissingTask({planDirectory:folder,taskFile:task.file});
  if((await processes()).length)throw Error('CAD remains alive; preserve its documents and refuse another launch');
  // An exclusive persistent marker also blocks a repeat when launch never produced evidence.
  const marker=await open(path.join(folder,stem+'-package-started.json'),'wx');await marker.writeFile(JSON.stringify({task:task.file,started_utc:new Date().toISOString()}));await marker.sync();await marker.close();
  const reg=await launch({executable,registrationFile});
  console.log(JSON.stringify({event:'fresh_visible_missing_task',task:task.file,instance_id:reg.instance_id}));
  const result=await execute({planDirectory:folder,taskFile:task.file,registrationFile});
  const row={task:task.file,instance_id:reg.instance_id,status:result.status,passed_missing_keys:result.passed_missing_keys};attempts.push(row);
  console.log(JSON.stringify({event:'missing_task_finished',...row}));
  if(['passed','continued'].includes(result.status)){await stopOwned(reg);row.cleanup='closed_empty_owned_process';}
  else {
   const live=await processes();if(live.some(p=>p.pid===reg.process_id&&p.start_ticks===reg.process_start_ticks)){row.cleanup='failed_live_instance_preserved';await writeFile(path.join(folder,stem+'-package.json'),JSON.stringify(row,null,2));return {status:'stopped_live_failure',attempts};}
   row.cleanup='failed_owned_process_already_exited';
   // Never terminate another process. The next iteration independently requires no live CAD.
  }
  await writeFile(path.join(folder,stem+'-package.json'),JSON.stringify(row,null,2));
 }
 return {status:attempts.every(a=>['passed','continued'].includes(a.status))?'completed':'queue_exhausted_with_failures',attempts};
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{const result=await runOwnedMissingPackages({planDirectory:process.argv[2],firstTask:Number(process.argv[3]),executable:process.argv[4]});console.log(JSON.stringify(result));if(result.status!=='completed')process.exitCode=1;}catch(e){console.error(e.message);process.exitCode=1;}
}

