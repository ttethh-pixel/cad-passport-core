import {pathToFileURL} from 'node:url';
// Resolve only registered PDM documents. The historical mapping.root is never opened.
import {createHash} from 'node:crypto';
import {lookupPackage} from '../cad-packages.mjs';
import {visualPart} from './part-visual.mjs';

const base='_Стенд/Общие детали/';
const files=['Связи деталей.json','Соответствие файлов.json','Служебные материалы/index.json','Реестр деталей.csv'];
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const hash=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
const clean=bytes=>bytes.toString('utf8').replace(/^\uFEFF/,'').trim();
const slash=s=>s.replaceAll('\\','/');
const nameKey=s=>s.trim().toLowerCase().replace(/\s+/g,' ');
const pdf='drawing/drawing.pdf';
const primary='source/input.png';
const fail=code=>{throw Object.assign(Error(code),{code});};
const check=(ok,code='PDM_REVISION_CONFLICT')=>{if(!ok)fail(code);};

function registry(bytes){
  // Semicolon-separated UTF-8 registry. Permit quoted names and doubled quotes.
  return clean(bytes).split(/\r?\n/).slice(1).filter(Boolean).map(line=>{
    const fields=[];
    let cell='',quoted=false;
    for(let i=0;i<line.length;i++){
      if(line[i]==='"'){
        if(quoted&&line[i+1]==='"'){cell+='"';i++;}
        else quoted=!quoted;
      }else if(line[i]===';'&&!quoted){fields.push(cell);cell='';}
      else cell+=line[i];
    }
    fields.push(cell);
    check(!quoted&&fields.length===12,'PDM_INVALID_REGISTRY');
    return {name:fields[0],package:fields[1],status:fields[2],documents:fields.slice(3,10).filter(Boolean).map(slash),
      passport:slash(fields[10]),restriction:fields[11]};
  });
}
function unique(rows,key){
  const result=new Map();
  for(const row of rows){
    const k=key(row);
    check(!result.has(k),'AMBIGUOUS_PACKAGE');
    result.set(k,row);
  }
  return result;
}
async function catalog(io){
  let data;
  try{data=await Promise.all(files.map(f=>io.read(base+f,16*1024*1024)));}
  catch(e){if(e.code==='ENOENT')fail('PDM_UNAVAILABLE');throw e;}
  const [links,mapping,rows]=data.slice(0,3).map(b=>JSON.parse(clean(b)));
  const meta=unique(rows,r=>String(r.task));
  const records=unique(mapping.files,r=>r.source);
  const tab=unique(registry(data[3]),r=>String(r.package));
  const linked=unique(links,r=>String(r.package));
  const index=records.get('index.json');
  if(index)check(index.destination===base+files[2]&&index.sha256===digest(data[2]));
  const refs=[];
  for(const [id,row] of meta){
    check(Number.isSafeInteger(row.task)&&row.task>0&&hash(row.source_sha256?.['input.png']),'PDM_INVALID_REGISTRY');
    const link=linked.get(id);
    const names=[...Object.keys(row.source_sha256).map(n=>'source/'+n),pdf];
    for(const file of names){
      const item=records.get(id+'/'+file);
      if(!item&&file===pdf)continue;
      const sha256=file===pdf?item.sha256:row.source_sha256[file.slice(7)];
      refs.push({id,file,sha256,name:link?.name,designation:row.external_id});
    }
  }
  return {meta,records,tab,linked,refs,names:mapping.names};
}

function binding(cat,id){
  const row=cat.meta.get(id),link=cat.linked.get(id),tab=cat.tab.get(id);
  check(row&&link&&tab,'PDM_SOURCE_MISSING');
  check(tab.name===link.name&&tab.status===row.status&&tab.passport===link.passport);
  check(!cat.names||cat.names[id]===link.name);
  check(link.passport===base+'Пакеты/'+link.name+'/passport.md'&&!/[\\/]/.test(link.name));
  const folder=link.passport.slice(0,-'passport.md'.length);
  const item=file=>{
    const entry=cat.records.get(id+'/'+file);
    check(entry,'PDM_SOURCE_MISSING');
    const {destination:rel,sha256}=entry;
    check(hash(sha256)&&!rel.includes('\\'));
    if(rel.startsWith(folder)){
      check(rel===folder+file);
      check(file!==primary&&file!==pdf&&file!=='reference.step');
    }else{
      check(rel.startsWith('Проекты/')||rel.startsWith('Архив/'),'PDM_PATH_DENIED');
      check(tab.documents.includes(rel)&&link.documents[rel]===sha256);
      if(file===pdf){
        check(rel.endsWith('.pdf'));
        if(row.pdf_sha256!=null){
          if(row.pdf_sha256===sha256){
            check(entry.source_sha256===row.source_pdf_sha256);
          }else{
            check(!row.source_pdf_sha256&&entry.source_sha256===row.pdf_sha256);
          }
        }
        if(entry.source_sha256){
          check(hash(entry.source_sha256)&&row.pdf_sha256);
          const matches=[...cat.meta.values()].filter(r=>[r.pdf_sha256,r.source_pdf_sha256].includes(entry.source_sha256));
          check(matches.length===1&&matches[0]===row,'AMBIGUOUS_PACKAGE');
        }
      }else if(file==='reference.step'){
        check(rel.toLowerCase().endsWith('.step')&&row.step_sha256===sha256);
        if(row.status!=='review_required')check(!rel.split('/').includes('Требуют проверки'),'UNVERIFIED_PACKAGE');
      }else check(file.startsWith('source/'));
    }
    if(file.startsWith('source/'))check(row.source_sha256[file.slice(7)]===sha256);
    return entry;
  };
  return {row,link,tab,item};
}

// Allow a document to move inside the live projects/archive only when its
// original registered path is absent, its hash is unique and its role is stable.
async function locate(io,entry,limit,allowMove=true){
  const {destination,sha256}=entry;
  const read=async rel=>{
    const bytes=await io.read(rel,limit);
    check(digest(bytes)===sha256);
    return {rel,bytes};
  };
  try{return await read(destination);}
  catch(e){
    if(e.code!=='ENOENT')throw e;
    const [branch]=destination.split('/');
    if(!allowMove||branch==='_Стенд'||!io.list)fail('PDM_SOURCE_MISSING');
    const suffix=destination.slice(destination.lastIndexOf('.')).toLowerCase();
    let match;
    for(const rel of await io.list()){
      if(!rel.startsWith(branch+'/')||!rel.toLowerCase().endsWith(suffix)||rel.includes('/Требуют проверки/'))continue;
      let bytes;
      try{bytes=await io.read(rel,limit);}catch(e){if(e.code==='ENOENT')continue;throw e;}
      if(digest(bytes)!==sha256)continue;
      check(!match,'AMBIGUOUS_PACKAGE');
      match={rel,bytes};
    }
    if(!match)fail('PDM_SOURCE_MISSING');
    return match;
  }
}
const short=r=>({id:'pdm:part:'+r.id,name:r.name,designation:r.designation});
function ambiguous(refs){
  const uniqueById=new Map(refs.map(r=>[r.id,short(r)]));
  return {reason:'AMBIGUOUS_PACKAGE',candidates:[...uniqueById.values()].slice(0,3)};
}
async function selected(io,cat,ref,method,detail={},options){
  const {id,file}=ref;
  const {row,link,tab,item}=binding(cat,id);
  const resolved=new Map();
  const read=async(name,limit)=>{
    if(!resolved.has(name))resolved.set(name,await locate(io,item(name),limit));
    return resolved.get(name);
  };
  const selectedFile=await read(file,32*1024*1024);
  check(digest(selectedFile.bytes)===ref.sha256);
  const source={
    read:async(logical,limit=1024*1024)=>{
      if(logical==='index.json')return Buffer.from(JSON.stringify([...cat.meta.values()]));
      check(logical.startsWith(id+'/'));
      if(!cat.records.has(logical))fail('ENOENT'); // optional candidate; try the next admitted JSON recipe
      return (await read(logical.slice(id.length+1),limit)).bytes;
    },
    stepPath:async logical=>io.path((await read(logical.slice(id.length+1),64*1024*1024)).rel)
  };
  const pkg=await lookupPackage(row.source_sha256['input.png'],undefined,source,options);
  if(!pkg.data){
    if(pkg.reason==='PACKAGE_INVALID'&&pkg.detail?.startsWith('PDM_'))fail(pkg.detail);
    if(pkg.reason==='PACKAGE_INVALID'&&['EACCES','EPERM','AMBIGUOUS_PACKAGE'].includes(pkg.detail))fail(pkg.detail);
    return {reason:pkg.reason,task:row.task,...(pkg.missing&&{missing:pkg.missing})};
  }
  check(pkg.data.task===row.task);
  const current=await io.path(selectedFile.rel);
  const passport=await io.path(item('passport.md').destination);
  const revision=digest(JSON.stringify([row,tab,link,[...resolved].map(([name,v])=>[item(name),v.rel])]));
  const match={...short(ref),task:row.task,method,file:current,sha256:ref.sha256,revision,...detail};
  const reference={source:'pdm-part',id,file,sha256:ref.sha256,revision,method};
  const data={...pkg.data,source_id:match.id,revision,passport_path:passport,restriction:tab.restriction};
  // Rebase only registered document links in the response. Never open the
  // original absolute URL from a passport or change the signed source.
  if(data.passport?.includes('file:///')){
    for(const rel of tab.documents){
      if(!link.documents[rel]||!['Проекты/','Архив/'].some(dir=>rel.startsWith(dir)))continue;
      const suffix='/'+rel.replaceAll(' ','%20')+')';
      if(!data.passport.includes(suffix))continue;
      let target;
      try{target=pathToFileURL(await io.path(rel)).href;}catch{target='';}
      data.passport=data.passport.replace(/\]\(file:\/\/\/[A-Za-z]:\/PDM\/[^)\r\n]+\)/gu,
        url=>url.endsWith(suffix)?(target?']('+target+')':'] (файл недоступен)'):url);
    }
  }
  if(pkg.package_id)pkg.package_id=digest(JSON.stringify([match.id,revision,pkg.package_id,pkg.stepPath]));
  return {...pkg,reference,data,match};
}
function reason(e){
  if(e.code==='EACCES'||e.code==='EPERM')return 'PDM_ACCESS_DENIED';
  if(e.code==='ENOENT')return 'PDM_SOURCE_MISSING';
  if(e.code?.startsWith('PDM_')||['INVALID_INDEX_OR_HASH','AMBIGUOUS_PACKAGE','UNVERIFIED_PACKAGE'].includes(e.code))return e.code;
  return 'PDM_INVALID_REGISTRY';
}
export async function findPart(io,{sha256,pdfSha256,png,designation,exactOnly=false,operationsOnly=false}){
  try{
    if(png&&sha256&&!pdfSha256)check(digest(png)===sha256);
    const cat=await catalog(io);
    const wanted=pdfSha256??sha256;
    if(wanted!==undefined){
      check(hash(wanted),'INVALID_INDEX_OR_HASH');
      const hits=cat.refs.filter(r=>(r.file===pdf)===!!pdfSha256&&r.sha256===wanted);
      if(hits.length>1)return ambiguous(hits);
      if(hits.length){
        if(designation&&hits[0].designation&&nameKey(designation)!==nameKey(hits[0].designation)&&
           nameKey(designation)!==nameKey(hits[0].name))return {reason:'PDM_REVISION_CONFLICT',candidates:hits.map(short)};
        return await selected(io,cat,hits[0],pdfSha256?'pdf_sha256':'sha256',undefined,{operationsOnly});
      }
    }
    if(designation?.trim()&&wanted===undefined&&!png){
      const key=nameKey(designation);
      const hits=cat.refs.filter(r=>r.file===primary&&[r.designation,r.name].some(s=>s&&nameKey(s)===key));
      if(hits.length>1)return ambiguous(hits);
      if(hits.length){
        const {match,data,reason}=await selected(io,cat,hits[0],'designation',undefined,{operationsOnly});
        return {reason:reason??'PDM_CONFIRM_DESIGNATION',candidates:hits.map(short),match,data};
      }
    }
    if(exactOnly||!png)return {reason:'NO_MATCH'};
    const result=await visualPart(io,cat.refs,png,async r=>{
      const entry=binding(cat,r.id).item(r.file);
      return (await locate(io,entry,32*1024*1024,false)).bytes;
    });
    if(result.reason)return result;
    if(pdfSha256)return {reason:'PDM_REVISION_CONFLICT',candidates:[short(result.ref)]};
    if(designation&&result.ref.designation&&nameKey(designation)!==nameKey(result.ref.designation)&&nameKey(designation)!==nameKey(result.ref.name))
      return {reason:'PDM_REVISION_CONFLICT',candidates:[short(result.ref)]};
    return await selected(io,cat,result.ref,'visual',result.detail,{operationsOnly});
  }catch(e){return {reason:reason(e)};}
}

export async function verifyPart(io,reference){
  if(reference?.source!=='pdm-part')fail('PACKAGE_CHANGED');
  const cat=await catalog(io);
  const hits=cat.refs.filter(r=>(r.file===pdf)===(reference.file===pdf)&&r.sha256===reference.sha256);
  check(hits.length===1&&hits[0].id===reference.id&&hits[0].file===reference.file,'PACKAGE_CHANGED');
  const pkg=await selected(io,cat,hits[0],reference.method);
  check(pkg.reference?.revision===reference.revision&&pkg.steps,'PACKAGE_CHANGED');
  return pkg;
}
