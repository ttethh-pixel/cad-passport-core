import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {spawn,spawnSync} from 'node:child_process';
import {createInterface} from 'node:readline';
import {fileURLToPath} from 'node:url';

const [output,labs,setup,update,incompatible,pnpm,saved,dshExe]=process.argv.slice(2).map(value=>path.resolve(value));
fs.mkdirSync(output,{recursive:false});
const root=path.join(output,'CadPassportCore'), temp=path.join(output,'temp'), local=path.join(output,'local');
fs.mkdirSync(temp);fs.mkdirSync(local);
const env={...process.env,CAD_PASSPORT_CORE_HOME:root,TEMP:temp,TMP:temp,LOCALAPPDATA:local,APPDATA:local,
  TFLEX_DISABLE_OPTIONAL_OCR:'1',TFLEX_CSHARP_RESERVE:'0',CAD_PASSPORT_CORE_TEST:'1'};
const tests=[];
function note(name,details={}){tests.push({name,...details});console.log(JSON.stringify(tests.at(-1)));}
function installer(exe,cmd,args=[],success=true){
  const result=spawnSync(exe,[cmd,'--root',root,...args],{env,encoding:'utf8',timeout:60000});
  assert.equal(result.status,success?0:2,`${cmd}: ${result.stdout} ${result.stderr}`);
  return JSON.parse((result.stdout||result.stderr).trim());
}
function pointer(){return JSON.parse(fs.readFileSync(path.join(root,'active.json'),'utf8'));}
function title(profile){return JSON.parse(fs.readFileSync(path.join(profile,'node_modules','@local','cad-passport-core','locale','ru.json'),'utf8')).meta.title;}
function dshCard(profile,label,expected,selected=true){
  const report=path.join(output,'dsh-card-'+label+'.json');
  const probe=fileURLToPath(new URL('./verify-dsh-card.mjs',import.meta.url));
  const child=spawnSync(dshExe,['--expose-internals',probe,path.join(path.dirname(dshExe),'resources','app.asar'),profile,report],
    {env:{...env,ELECTRON_RUN_AS_NODE:'1'},windowsHide:true,encoding:'utf8',timeout:30000});
  assert.equal(child.status,0,child.stderr);
  const result=JSON.parse(fs.readFileSync(report,'utf8'));
  assert.equal(result.ok,true,JSON.stringify(result));assert.equal(result.title.ru,expected);assert.equal(result.selected,selected);
  assert.deepEqual(result.patches,[]);
}
function makeProfile(name){const folder=path.join(output,name);fs.mkdirSync(folder);const file=path.join(folder,'profile.json');fs.writeFileSync(file,JSON.stringify({schema_version:1,target:{mode:'launch'},passport_required:true}));return file;}
const profiles=[makeProfile('kompas-one'),makeProfile('kompas-two')];
const tflexLaunch=path.join(labs,'tflex','mcp','launch-dsh.mjs');
const kompasPython=path.join(labs,'kompas','python','python.exe'), kompasLaunch=path.join(labs,'kompas','src','kompas_harness.py');
const drawingData=path.join(output,'tflex-passport');
fs.mkdirSync(path.join(drawingData,'drawing-passports'),{recursive:true});
const id=path.basename(saved);
fs.cpSync(saved,path.join(drawingData,'drawing-passports',id),{recursive:true});
function spec(kind,ordinal){
  if(kind==='tflex')return [process.execPath,[tflexLaunch,'--dsh-vision'],{...env,TFLEX_ASSISTANT_DATA:ordinal===0?drawingData:path.join(output,'tflex-'+ordinal),TFLEX_BRIDGE_DATA:path.join(output,'no-native-cad')}];
  return [kompasPython,['-B',kompasLaunch,'--profile',profiles[ordinal]],env];
}
const request={jsonrpc:'2.0',id:1,method:'initialize',params:{protocolVersion:'2025-06-18'}};
function missing(kind,code){const [bin,args,e]=spec(kind,0);const result=spawnSync(bin,args,{env:e,input:JSON.stringify(request)+'\n',encoding:'utf8',timeout:30000});assert.notEqual(result.status,0);assert.match(result.stderr,new RegExp(code));assert(!result.stdout.includes('serverInfo'));}
function client(kind,ordinal){
  const [bin,args,e]=spec(kind,ordinal);const child=spawn(bin,args,{env:e,windowsHide:true,stdio:['pipe','pipe','pipe']});
  const lines=createInterface({input:child.stdout});let id=0,stderr='';const pending=new Map();
  child.stderr.on('data',data=>{stderr+=data;});
  lines.on('line',line=>{let message;try{message=JSON.parse(line);}catch{return;}const f=pending.get(message.id);if(f){pending.delete(message.id);clearTimeout(f.timer);f.resolve(message);}});
  child.on('exit',code=>{for(const f of pending.values()){clearTimeout(f.timer);f.reject(Error(`${kind} exit ${code}: ${stderr}`));}pending.clear();});
  const exited=new Promise(resolve=>child.once('exit',resolve));
  return {request(method,params={}){return new Promise((resolve,reject)=>{const n=++id;const timer=setTimeout(()=>{pending.delete(n);reject(Error(`${kind} timeout: ${stderr}`));},30000);pending.set(n,{resolve,reject,timer});child.stdin.write(JSON.stringify({jsonrpc:'2.0',id:n,method,params})+'\n');});},async close(){if(!child.stdin.destroyed&&!child.stdin.writableEnded)child.stdin.end();await exited;}};
}
const all=[];
async function versions(expected,ordinal){const clients=['tflex','kompas'].map(kind=>client(kind,ordinal));all.push(...clients);for(const c of clients){const r=await c.request('initialize',request.params);assert.equal(r.result?.serverInfo?.passportCoreVersion,expected,JSON.stringify(r));}return clients;}
function linkProfile(name){const folder=path.join(output,name);fs.mkdirSync(folder);fs.writeFileSync(path.join(folder,'package.json'),JSON.stringify({name,version:'0.0.0',private:true,dependencies:{},dsh:{profile:{bundles:[]}}}));assert(installer(setup,'register-card',['--profile',folder,'--pnpm',pnpm]).ok);return folder;}
try{
  assert(!fs.existsSync(path.join(labs,'tflex','mcp','node_modules','cad-passport-core')));
  assert(!fs.existsSync(path.join(labs,'kompas','vendor','shared-passport-core')));
  assert.equal(installer(setup,'status',[],false).code,'CORE_NOT_INSTALLED');
  missing('tflex','CORE_NOT_INSTALLED');missing('kompas','CORE_NOT_INSTALLED');
  note('missing_core_blocks_both_mcp_startups');
  assert.equal(installer(setup,'install').version,'0.4.0');
  for(const product of ['tflex','kompas'])assert(installer(setup,'register-consumer',['--descriptor',path.join(labs,product,'core-consumer.json')]).registered);
  const p1=linkProfile('dsh-card-one'), p2=linkProfile('dsh-card-two');
  assert.equal(title(p1),'CAD Passport Core (0.4.0)');assert.equal(title(p2),title(p1));
  dshCard(p1,'initial','CAD Passport Core (0.4.0)');dshCard(p2,'second','CAD Passport Core (0.4.0)');
  const old=await versions('0.4.0',0);
  const verdict=await old[0].request('tools/call',{name:'tflex_verify_passport',arguments:{drawing_id:id,revision:21}});
  assert.equal(verdict.result?.structuredContent?.ready_for_construction,true,JSON.stringify(verdict));
  const stale=await old[0].request('tools/call',{name:'tflex_verify_passport',arguments:{drawing_id:id,revision:20}});
  assert.notEqual(stale.result?.structuredContent?.ready_for_construction,true);
  note('shared_install_both_mcp_and_saved_tflex',{version:'0.4.0',saved_revision:21,stale_rejected:true,card:title(p1)});
  // Optional information card disabled in a second profile. The Core pointer stays shared.
  const disabledProfile=JSON.parse(fs.readFileSync(path.join(p2,'package.json'),'utf8'));
  disabledProfile.dsh.profile.bundles=[];
  fs.writeFileSync(path.join(p2,'package.json'),JSON.stringify(disabledProfile));
  assert.equal(pointer().active.version,'0.4.0');
  assert.equal(installer(update,'install').version,'0.4.1');
  assert.equal(title(p1),'CAD Passport Core (0.4.1)');
  dshCard(p1,'updated','CAD Passport Core (0.4.1)');dshCard(p2,'disabled','CAD Passport Core (0.4.1)',false);
  for(const c of old)assert.equal((await c.request('initialize',request.params)).result.serverInfo.passportCoreVersion,'0.4.0');
  const newer=await versions('0.4.1',1);await Promise.all(newer.map(c=>c.close()));
  note('compatible_update_without_rebuilding',{old_sessions:'0.4.0',new_sessions:'0.4.1',card:title(p1),second_card_disabled:true});
  const before=fs.readFileSync(path.join(root,'active.json'),'utf8');
  assert.equal(installer(incompatible,'install',[],false).code,'CORE_INCOMPATIBLE');assert.equal(fs.readFileSync(path.join(root,'active.json'),'utf8'),before);
  assert.equal(installer(setup,'rollback').version,'0.4.0');assert.equal(title(p1),'CAD Passport Core (0.4.0)');
  dshCard(p1,'rollback','CAD Passport Core (0.4.0)');
  await Promise.all(old.map(c=>c.close()));
  note('incompatible_rejected_and_rollback',{version:pointer().active.version,previous:pointer().previous.version,card:title(p1)});
  const strict=JSON.parse(fs.readFileSync(path.join(labs,'tflex','core-consumer.json'),'utf8'));
  strict.id='tflex-dsh-1.21.1';strict.maximum_exclusive='0.4.1';const strictFile=path.join(output,'strict-consumer.json');fs.writeFileSync(strictFile,JSON.stringify(strict));
  assert.equal(installer(setup,'register-consumer',['--descriptor',strictFile]).registered,true);
  assert.equal(installer(setup,'activate',['--version','0.4.1'],false).code,'CORE_INCOMPATIBLE');assert.equal(pointer().active.version,'0.4.0');
  note('registered_bridge_requirement_blocks_activation');
  const corrupted=path.join(root,'versions','0.4.0','package','observations.mjs');const original=fs.readFileSync(corrupted);fs.appendFileSync(corrupted,'\n// lab corruption');
  try{assert.equal(installer(setup,'status',[],false).code,'CORE_INTEGRITY');assert.equal(title(p1),'CAD Passport Core (недоступен)');dshCard(p1,'damaged','CAD Passport Core (недоступен)');missing('tflex','CORE_INTEGRITY');missing('kompas','CORE_INTEGRITY');}
  finally{fs.writeFileSync(corrupted,original);}
  assert.equal(installer(setup,'status').version,'0.4.0');
  note('tampered_package_blocks_startup_and_card');
  fs.writeFileSync(path.join(output,'results.json'),JSON.stringify(tests,null,2));
}finally{await Promise.all(all.map(c=>c.close()));}
