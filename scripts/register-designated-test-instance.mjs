#!/usr/bin/env node
/** Explicit user-designated EMPTY CAD only. Does not authorize terminating its process. */
import{McpClient}from'../tests/mcp-client.mjs';
import{readFile,writeFile}from'node:fs/promises';
import{execFile}from'node:child_process';
import{promisify}from'node:util';
import{createHash}from'node:crypto';
import path from'node:path';
import{validateOwnership}from'./coverage-runner.mjs';
const [flag,pidString,registrationFile]=process.argv.slice(2),pid=Number(pidString);
if(flag!=='--user-designated-empty'||!Number.isSafeInteger(pid)||pid<1||!registrationFile)throw Error('Explicit --user-designated-empty PID NEW-registration.json required; only use following user instruction');
const ps=`$p=Get-Process -Id ${pid} -ErrorAction Stop;@{pid=$p.Id;start_ticks=$p.StartTime.ToUniversalTime().Ticks.ToString();path=$p.MainModule.FileName;version=$p.MainModule.FileVersionInfo.FileVersion}|ConvertTo-Json -Compress`;
const {stdout}=await promisify(execFile)('powershell.exe',['-NoProfile','-EncodedCommand',Buffer.from(ps,'utf16le').toString('base64')],{windowsHide:true,timeout:10000});
const identity=JSON.parse(stdout.replace(/^\uFEFF/,'')),client=new McpClient(path.resolve('mcp/engineer-server.mjs'));
try{
 await client.initialize();const connection=await client.tool('tflex_connect',{process_id:pid});
 if(connection.instance_id!==`${pid}-${identity.start_ticks}`)throw Error('Process lifetime differs');
 const docs=await client.tool('tflex_list_documents');if(docs.documents.length)throw Error('Refuse designation: existing documents; user models must not be used');
 const record={version:1,purpose:'tflex-coverage-owned-instance',owned:true,registered_by:'coverage-runner',acquisition:'explicit_user_designation_empty_instance',process_termination_authorized:false,process_id:pid,process_start_ticks:identity.start_ticks,instance_id:connection.instance_id,tflex_version:identity.version,executable_path:identity.path,executable_sha256:createHash('sha256').update(await readFile(identity.path)).digest('hex'),registered_utc:new Date().toISOString()};
 validateOwnership(record);await writeFile(registrationFile,JSON.stringify(record,null,2),{flag:'wx'});await client.tool('tflex_disconnect');console.log(JSON.stringify({instance_id:record.instance_id,empty:true,termination_authorized:false}));
}finally{client.close();}
