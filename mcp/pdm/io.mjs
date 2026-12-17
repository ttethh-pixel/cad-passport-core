import path from 'node:path';
import {lstat,realpath,readdir,open,readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import os from 'node:os';

const fail=(code='PDM_PATH_DENIED')=>{throw Object.assign(Error(code),{code});};
const fold=s=>s.normalize('NFC').toLowerCase().replaceAll('\\','/');
const inside=(a,b)=>fold(b)===fold(a)||fold(b).startsWith(fold(a).replace(/\/$/,'')+'/');
const denied=/(^|\/)временно исключ(?:ено|ить)(\/|$)/;
const safeName=s=>s && !/[\\/:*?"<>|\x00-\x1f]|[. ]$/.test(s)&&!s.includes('~')&&!/^(con|nul|prn|aux|com\d|lpt\d)(\.|$)/i.test(s);
export function lexical(s){
  if(typeof s!=='string'||!path.isAbsolute(s)||/^[/\\]{2}/.test(s)||denied.test(fold(s)))fail();
  const p=path.resolve(s);
  if(denied.test(fold(p))||p.slice(path.parse(p).root.length).split(path.sep).some(x=>!safeName(x)))fail();
  return p;
}
// Reject junctions before traversing them, including intermediate directories.
export async function checkedPath(s,{mayCreate=false}={}){
  const p=lexical(s);
  let cursor=path.parse(p).root;
  for(const name of p.slice(cursor.length).split(path.sep)){
    cursor=path.join(cursor,name);
    let st;
    try{st=await lstat(cursor);}catch(e){if(mayCreate&&e.code==='ENOENT')return p;throw e;}
    if(st.isSymbolicLink()||st.isFile()&&st.nlink>1)fail();
  }
  if(fold(await realpath(p))!==fold(p))fail();
  return p;
}
const roots={'Проекты':'projects','Архив':'archive','_Стенд/Общие детали':'registry','_Стенд/Паспорта':'passports','_Стенд/T-FLEX-20':'stand'};
const permitted=(k,sub)=>{
  if(k==='stand')return /^(?:index|manifest|parts\/S(?:0[1-9]|1[0-9]|20))\.json$|^drawings\/S(?:0[1-9]|1[0-9]|20)\.png$/.test(sub);
  if(k==='registry')return /^Пакеты\/[^/]+\/source\/pdf-page\.png$/u.test(sub)|| /^(Связи деталей\.json|Соответствие файлов\.json|Реестр деталей\.csv|Служебные материалы\/index\.json|Пакеты\/[^/]+\/(?:[\w-]+\/)?[\w.-]+\.(?:md|json|cs))$/u.test(sub);
  if(k==='passports')return /^(pdm-index\.json|passports\/catalog\.json|passports\/[\w-]+\/[\w.-]+\.(?:json|csv|md))$/.test(sub);
  return !sub.split('/').some(x=>fold(x)==='_стенд');
};
export function createIO(config){
  const root=lexical(config.root),entries=Object.entries(roots).map(([rel,key])=>{
    const p=lexical(config[key]??path.join(root,rel));
    if(inside(path.join(root,'_Стенд'),p)&&(!key.match(/^(registry|passports|stand)$/)||!inside(path.join(root,rel),p)))fail();
    if(inside(p,root)||path.dirname(p)===path.parse(p).root&&fold(p).endsWith('/_стенд'))fail();
    return {rel,key,p};
  });
  const cache=lexical(config.cache??path.join(os.tmpdir(),'tflex-pdm-cache'));
  const output=lexical(config.output??path.join(os.homedir(),'T-FLEX-PDM-Output'));
  for(const item of [cache,output]){
    if(inside(root,item)||entries.some(e=>inside(e.p,item)||inside(item,e.p)))fail();
  }
  function resolve(rel){
    if(typeof rel!=='string'||!rel.split('/').every(safeName))fail();
    const entry=entries.find(e=>rel.startsWith(e.rel+'/'));
    if(!entry)fail();
    const rest=rel.slice(entry.rel.length+1);
    if(!permitted(entry.key,rest))fail();
    const result=lexical(path.join(entry.p,rest));
    if(!inside(entry.p,result))fail();
    return result;
  }
  async function file(rel){
    const p=await checkedPath(resolve(rel));
    if(!(await lstat(p)).isFile())fail();
    return p;
  }
  async function read(rel,max=64*1024*1024){
    const p=await file(rel),f=await open(p,'r');
    try{
      const st=await f.stat(), current=await lstat(p);
      if(!st.isFile()||st.ino!==current.ino||st.dev!==current.dev||st.nlink>1||current.isSymbolicLink())fail();
      if(st.size>max)fail('PDM_FILE_TOO_LARGE');
      config.audit?.('read',p);
      return await f.readFile();
    }finally{await f.close();}
  }
  async function list(){
    const out=[];
    async function walk(dir,rel){
      await checkedPath(dir);
      config.audit?.('list',dir);
      for(const item of await readdir(dir,{withFileTypes:true})){
        if(!safeName(item.name)||denied.test(fold(item.name))||fold(item.name)==='_стенд'||item.isSymbolicLink())continue;
        const child=rel+'/'+item.name;
        if(item.isDirectory())await walk(path.join(dir,item.name),child);
        else if(item.isFile()&&/\.(gr[bs]|stp|step|png|jpe?g|pdf)$/i.test(item.name)){
          try{await file(child);out.push(child);}catch(e){if(!['ENOENT','PDM_PATH_DENIED'].includes(e.code))throw e;}
        }
      }
    }
    for(const {rel,p} of entries.slice(0,2))await walk(p,rel);
    return out.sort();
  }
  async function input(raw,policy='auto'){
    const p=await checkedPath(raw);
    if(inside(path.join(root,'_Стенд'),p)||inside(cache,p)||inside(output,p))fail();
    if(entries.slice(2).some(e=>inside(e.p,p)))fail();
    if(policy!=='auto'&&(inside(root,p)||entries.some(e=>inside(e.p,p))))fail('PDM_POLICY_DENIED');
    return p;
  }
  async function external(raw,mayCreate){
    const p=await checkedPath(raw,{mayCreate});
    if(inside(root,p)||entries.some(e=>inside(e.p,p))||inside(cache,p))fail();
  }
  return {root,cache,output,input,external,path:file,read,list,
    async json(rel){return JSON.parse((await read(rel)).toString('utf8').replace(/^\uFEFF/,''));},
    async ready(){
      try{for(const e of entries.slice(0,2))if(!(await lstat(await checkedPath(e.p))).isDirectory())fail('PDM_UNAVAILABLE');}
      catch(e){fail(e.code==='EACCES'?'PDM_ACCESS_DENIED':e.code==='PDM_PATH_DENIED'?e.code:'PDM_UNAVAILABLE');}
      await checkedPath(cache,{mayCreate:true});
    }};
}
export async function configuration(data){
  const explicit=process.env.TFLEX_PDM_CONFIG;
  const file=explicit||fileURLToPath(new URL('../../pdm.config.json',import.meta.url));
  let c;
  try{c=JSON.parse((await readFile(await checkedPath(file),'utf8')).replace(/^\uFEFF/,''));}
  catch(e){if(!explicit&&e.code==='ENOENT')return {source:'legacy'};fail('PDM_CONFIG_ERROR');}
  if(c.source==='legacy'||c.source==='disabled')return {source:c.source};
  if(c.source!=='pdm'||!c.root)fail('PDM_CONFIG_ERROR');
  const io=createIO({cache:path.join(data,'pdm-cache'),output:path.join(data,'pdm-output'),...c});
  return {source:'pdm',io,experimental:c.experimental===true};
}
