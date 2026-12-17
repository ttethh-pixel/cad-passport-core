import {execFile, spawn} from 'node:child_process';
import {stat, readFile} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';
import {promisify} from 'node:util';
import path from 'node:path';

const exec=promisify(execFile);
const registryPath=new URL('../cad-runtime.json',import.meta.url);
const fail=code=>{throw Error(code);};
export function selectCadInstance(instances,requested){
  if(requested!==undefined){
    const match=instances.find(i=>i.pid===requested);
    if(!match)fail('CAD_INSTANCE_NOT_AVAILABLE');
    return match;
  }
  if(instances.length>1)fail('CAD_INSTANCE_CHOICE_REQUIRED');
  return instances[0];
}
async function configuredExecutable(){
  let configured;
  try{configured=JSON.parse(await readFile(registryPath,'utf8')).cad_exe;}
  catch(error){if(error.code!=='ENOENT')fail('CAD_INSTALLATION_CONFIG_INVALID');}
  const programs=process.env.ProgramW6432||process.env.ProgramFiles;
  const file=configured??(programs&&path.join(programs,'T-FLEX CAD 17','Program','TFlexCad.exe'));
  if(typeof file!=='string'||!path.isAbsolute(file)||file.startsWith('\\\\')||
    path.basename(file).toLowerCase()!=='tflexcad.exe')fail('CAD_INSTALLATION_CONFIG_INVALID');
  try{if(!(await stat(file)).isFile())fail('CAD_EXECUTABLE_NOT_FOUND');}
  catch(error){if(error.code==='ENOENT')fail('CAD_EXECUTABLE_NOT_FOUND');throw error;}
  return file;
}
async function cadProcesses(){
  const system=process.env.SystemRoot??process.env.WINDIR;
  if(!system)fail('CAD_PROCESS_CHECK_UNAVAILABLE');
  const {stdout}=await exec(path.join(system,'System32','tasklist.exe'),
    ['/FI','IMAGENAME eq TFlexCad.exe','/FO','CSV','/NH'],{windowsHide:true,timeout:4000});
  return [...stdout.matchAll(/^"TFlexCad\.exe","(\d+)"/gim)].map(m=>Number(m[1]));
}
async function startCad(){
  const executable=await configuredExecutable();
  const child=spawn(executable,[],{cwd:path.dirname(executable),detached:true,stdio:'ignore'});
  await new Promise((resolve,reject)=>{child.once('spawn',resolve);child.once('error',reject);});
  child.unref();
  return child.pid;
}
export function cadStarter(discover,{listProcesses=cadProcesses,launch=startCad,wait=delay,
  waitMs=30000,interval=450,platform=process.platform}={}){
  let starting;
  return async requested=>{
    const found=selectCadInstance((await discover(requested)).instances,requested);
    if(found)return {...found,launched:false};
    if(platform!=='win32')fail('CAD_START_WINDOWS_ONLY');
    if(!starting)starting=(async()=>{
      const running=await listProcesses();
      if(running.length>1)fail('CAD_INSTANCE_CHOICE_REQUIRED');
      const pid=running[0]??await launch();
      for(let elapsed=0;elapsed<=waitMs;elapsed+=interval){
        const match=(await discover(pid)).instances.find(i=>i.pid===pid);
        if(match)return {...match,launched:!running.length};
        if(elapsed+interval<=waitMs)await wait(interval);
      }
      fail('CAD_BRIDGE_TIMEOUT');
    })().finally(()=>{starting=undefined;});
    return starting;
  };
}
