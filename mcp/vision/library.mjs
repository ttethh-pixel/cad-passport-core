import {realpath,readFile,mkdir,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {PNG} from 'pngjs';
import jpeg from 'jpeg-js';
import {root,lookupPackage,local} from '../cad-packages.mjs';
import {fingerprint,rank,compareSheet} from './similarity.mjs';
import {renderPdf} from './pdf.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
const memory=new Map();
async function decode(bytes,pdf){
  if(pdf)return renderPdf(bytes);
  if(bytes[0]===255)return jpeg.decode(bytes,{maxResolutionInMP:24,maxMemoryUsageInMB:384});
  if(bytes.length<33||bytes.readUInt32BE(16)*bytes.readUInt32BE(20)>24000000)throw Error('PNG over 24 MP');
  return PNG.sync.read(bytes);
}
async function features(cache,bytes,id,pdf){
  if(memory.has(id))return memory.get(id);
  const dest=path.join(cache,id+'.json');
  let fp;
  try{
    const f=JSON.parse(await readFile(dest,'utf8'));
    if(f.hash.length===744&&f.axes.length===2&&f.axes.every(axis=>axis.length===3&&axis.every((v,i)=>v.length===[96,384,1536][i])))
      fp={...f,axes:f.axes.map(axis=>axis.map(v=>Float32Array.from(v)))};
  }catch{}
  if(!fp){
    const img=await decode(bytes,pdf);
    fp=await fingerprint(img);
    const json=JSON.stringify({...fp,axes:fp.axes.map(axis=>axis.map(v=>Array.from(v,x=>+x.toFixed(6))))});
    await writeFile(dest,json).catch(()=>{});
  }
  if(memory.size>500)memory.clear();
  memory.set(id,fp);return fp;
}
export async function storedImage(store,r){
  const dir=store.directory(r.drawing_id);
  const {source_file}=JSON.parse(await readFile(path.join(dir,'sheet.json'),'utf8'));
  if(!/^source\.(png|jpe?g)$/i.test(source_file))throw Error('Invalid sheet');
  const bytes=await readFile(path.join(dir,source_file));
  if(sha(bytes)!==r.source.sha256)throw Error('Source changed');
  return bytes;
}
function refs(rows){
  const list=[];
  for(const row of rows){
    if(!Number.isSafeInteger(row.task)||!row.source_sha256)continue;
    for(const [name,hash] of Object.entries(row.source_sha256)){
      if(!/^[\w.-]+\.(png|jpe?g)$/i.test(name)||!/^[0-9a-f]{64}$/.test(hash))continue;
      list.push({task:row.task,source:hash,file:row.task+'/source/'+name});
    }
    const source=Object.values(row.source_sha256)[0];
    if(source)list.push({task:row.task,source,pdfHash:row.pdf_sha256,rendered:!!row.source_sha256['pdf-page.png'],file:row.task+'/drawing/drawing.pdf',pdf:true});
  }
  return list;
}
async function selected(dir,item,method,details,options){
  const pkg=await lookupPackage(item.source,dir,undefined,options);
  if(pkg.missing==='passport'||pkg.reason==='PACKAGE_PLAN_MISSING')return pkg;
  if(!pkg.data||pkg.data.task!==item.task)return {reason:'PACKAGE_CHANGED'};
  return {...pkg,match:{method,task:item.task,file:item.file,sha256:item.hash,...details},reference:item};
}
export async function verifySelection(store,r,ref,folder=root){
  await storedImage(store,r);
  if(!ref)return lookupPackage(r.source.sha256,folder);
  const dir=await realpath(folder);
  if(sha(await local(dir,ref.file,32*1024*1024))!==ref.hash)throw Error('PACKAGE_REFERENCE_CHANGED');
  const pkg=await lookupPackage(ref.source,dir);
  if(pkg.data?.task!==ref.task)throw Error('PACKAGE_CHANGED');
  return pkg;
}
export async function findPackage(store,r,data,folder=root,options){
  const direct=await lookupPackage(r.source.sha256,folder,undefined,options);
  if(direct.data)return {...direct,match:{method:'sha256',task:direct.data.task}};
  if(direct.reason!=='NO_MATCH')return direct;
  try{
    const dir=await realpath(folder);
    const list=refs(JSON.parse((await local(dir,'index.json',4*1024*1024)).toString('utf8').replace(/^\uFEFF/,'')));
    const cache=path.join(data,'cad-fingerprints-v1');
    await mkdir(cache,{recursive:true}).catch(()=>{});
    const inputBytes=await storedImage(store,r);
    if(r.pdf?.pages===1){
      const exact=[];
      for(const ref of list.filter(x=>x.pdf)){
        const bytes=await local(dir,ref.file,32*1024*1024).catch(()=>null);
        if(bytes&&(!ref.pdfHash||ref.pdfHash===r.pdf.sha256)&&sha(bytes)===r.pdf.sha256)exact.push({...ref,hash:r.pdf.sha256});
      }
      if(exact.length>1)return {reason:'AMBIGUOUS_PACKAGE'};
      if(exact.length===1)return selected(dir,exact[0],'pdf_sha256',undefined,options);
    }
    const input=await decode(inputBytes,false);
    if(Math.min(input.width,input.height)<560)return {reason:'LOW_RESOLUTION'};
    const query=await fingerprint(input),scores=[];
    for(const ref of list){
      try{
        // A rendered page already participates as a pinned PNG.
        if(ref.pdf&&ref.rendered&&ref.pdfHash)continue;
        let hash=ref.pdf?ref.pdfHash:ref.source,fp=memory.get(hash);
        if(!fp){
          const bytes=await local(dir,ref.file,32*1024*1024);
          if(hash&&sha(bytes)!==hash)continue;
          hash??=sha(bytes);
          fp=await features(cache,bytes,hash,ref.pdf);
        }
        const coarse=rank(fp,query);
        if(coarse.score>.86)scores.push({ref:{...ref,hash},fp,score:coarse.score});
      }catch{continue;}
    }
    scores.sort((a,b)=>b.score-a.score);
    if(!scores.length)return {reason:'NO_VISUAL_MATCH'};
    const matches=[];
    let review;
    for(const {ref,fp} of scores.slice(0,6)){
      const fit=rank(fp,query,3);
      if(Math.min(fit.x.score,fit.y.score)<.89)continue;
      const bytes=await local(dir,ref.file,32*1024*1024);
      if(sha(bytes)!==ref.hash)return {reason:'PACKAGE_CHANGED'};
      const diff=await compareSheet(await decode(bytes,ref.pdf),input,fit);
      if(diff.reason){review??={reason:diff.reason,task:ref.task};continue;}
      matches.push({ref,fit,diff});
    }
    if(!matches.length)return review??{reason:'NO_VISUAL_MATCH'};
    if(new Set(matches.map(x=>x.ref.task)).size!==1||scores.length>6&&scores[6].score>.95)
      return {reason:'AMBIGUOUS_PACKAGE'};
    const {ref,fit,diff}=matches[0];
    return selected(dir,ref,'visual',{alignment:diff,score:+fit.score.toFixed(4)},options);
  }catch{return {reason:'VISUAL_INDEX_UNAVAILABLE'};}
}
