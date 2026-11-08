#!/usr/bin/env node
/** A fresh, visible owned CAD per package. Never replays a package with evidence. */
import {readFile,writeFile,access} from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {launchOwned,runCoverage,validateOwnership} from './coverage-runner.mjs';
import {McpClient} from '../tests/mcp-client.mjs';
const folder=path.resolve(process.argv[2]),first=Number(process.argv[3]),executable=process.argv[4];
if(!Number.isInteger(first)||first<1||!executable)throw Error('Matrix directory, explicit first unstarted chunk number and CAD executable required');
const manifest=JSON.parse(await readFile(path.join(folder,'manifest.json'))),sha=b=>createHash('sha256').update(b).digest('hex');
if(manifest.version!==1||manifest.kind!=='tflex-coverage-matrix'||!Array.isArray(manifest.chunks)||first>manifest.chunks.length)throw Error('Invalid matrix or package number');
for(const row of manifest.source_suites){if(path.basename(row.file)!==row.file||sha(await readFile(path.resolve('examples',row.file)))!==row.sha256)throw Error('Original scene source changed');}
const exists=async f=>{try{await access(f);return true;}catch(e){if(e.code==='ENOENT')return false;throw e;}};
async function stopEmptyOwned(reg){
 if(reg.acquisition==='explicit_user_designation_empty_instance'&&!reg.process_termination_authorized)throw Error('Designated user process needs separate restart authorization');
 validateOwnership(reg);const c=new McpClient(path.resolve('mcp/engineer-server.mjs'));
 try{await c.initialize();const connection=await c.tool('tflex_connect',{process_id:reg.process_id});if(connection.instance_id!==reg.instance_id)throw Error('Process lifetime differs');const docs=await c.tool('tflex_list_documents');if(docs.documents.length!==0)throw Error('Refuse cleanup: documents remain');await c.tool('tflex_disconnect');}finally{c.close();}
 // Shell controls only a proven owned empty process; it does not operate the CAD UI.
 const script=`$p=Get-Process -Id ${reg.process_id} -ErrorAction Stop;if($p.StartTime.ToUniversalTime().Ticks.ToString() -ne '${reg.process_start_ticks}'){throw 'Lifetime changed'};Stop-Process -Id $p.Id -ErrorAction Stop;$p.WaitForExit(10000)`;
 await promisify(execFile)('powershell.exe',['-NoProfile','-EncodedCommand',Buffer.from(script,'utf16le').toString('base64')],{windowsHide:true,timeout:15000});
}
for(let i=first-1;i<manifest.chunks.length;i++){
 const chunk=manifest.chunks[i];if(!/^chunk-\d{3}\.json$/.test(chunk.file)||sha(await readFile(path.join(folder,chunk.file)))!==chunk.sha256)throw Error('Chunk changed');
 const runDirectory=path.join(folder,chunk.file.replace('.json','-run')),registrationFile=path.join(folder,chunk.file.replace('.json','-owned.json'));
 if(await exists(runDirectory)||await exists(registrationFile))throw Error('Package already started; never replay automatically: '+chunk.file);
 const reg=await launchOwned({executable,registrationFile});
 console.log(JSON.stringify({event:'fresh_visible_package',chunk:chunk.file,pid:reg.process_id}));
 const result=await runCoverage({registrationFile,scenesFile:path.join(folder,chunk.file),runDirectory});
 console.log(JSON.stringify({event:'package_finished',chunk:chunk.file,status:result.status,passed:result.passes.length,checks:result.checks.length,error:result.error}));
 await writeFile(path.join(folder,chunk.file.replace('.json','-package.json')),JSON.stringify({chunk:chunk.file,status:result.status,instance_id:reg.instance_id,evidence_sha256:sha(await readFile(path.join(runDirectory,'evidence.json'))),error:result.error||null},null,2));
 if(result.status!=='passed'){process.exitCode=1;break;}
 await stopEmptyOwned(reg);
}
