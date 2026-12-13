import {PNG} from 'pngjs';
import jpeg from 'jpeg-js';
import {fingerprint,rank,compareSheet} from '../vision/similarity.mjs';
import {renderPdf} from '../vision/pdf.mjs';

// Only immutable, content-addressed descriptors are cached. Every query enumerates
// live, hash-verified bytes before considering a descriptor; no paths are cached.
const memory=new Map();
const decode=bytes=>{
  if(bytes[0]===0xff)return jpeg.decode(bytes,{maxResolutionInMP:24,maxMemoryUsageInMB:384});
  if(bytes.length<33||bytes.readUInt32BE(16)*bytes.readUInt32BE(20)>24_000_000)throw Error('BAD_IMAGE');
  return PNG.sync.read(bytes);
};
const raster=async(ref,bytes)=>ref.file.endsWith('.pdf')?renderPdf(bytes):decode(bytes);
const candidate=({ref,score})=>({id:'pdm:part:'+ref.id,name:ref.name,score:+score.toFixed(4)});
export async function visualPart(io,refs,png,checkedBytes){
  let input;
  try{input=decode(png);}catch{return {reason:'INVALID_IMAGE'};}
  if(Math.min(input.width,input.height)<560)return {reason:'LOW_RESOLUTION'};
  const query=await fingerprint(input),scores=[];
  for(const ref of refs){
    let bytes;
    try{bytes=await checkedBytes(ref);}
    catch(e){
      if(['PDM_SOURCE_MISSING','ENOENT'].includes(e.code))continue;
      throw e;
    }
    let fp=memory.get(ref.sha256);
    if(!fp){
      try{fp=await fingerprint(await raster(ref,bytes));}catch{continue;}
      if(memory.size>=512)memory.delete(memory.keys().next().value);
      memory.set(ref.sha256,fp);
    }
    const score=rank(fp,query).score;
    if(score>.86)scores.push({fp,ref,score});
  }
  scores.sort((a,b)=>b.score-a.score);
  if(!scores.length)return {reason:'NO_VISUAL_MATCH'};
  const top=scores.slice(0,8);
  for(const s of top){
    s.fit=rank(s.fp,query,3);
    s.score=s.fit.score;
  }
  top.sort((a,b)=>b.score-a.score);
  const unique=top.filter((s,j)=>top.findIndex(t=>t.ref.id===s.ref.id)===j);
  const candidates=unique.slice(0,3).map(candidate);
  const winner=top[0],ref=winner.ref;
  const margin=winner.score-(unique[1]?.score??0);
  if(Math.min(winner.fit.x.score,winner.fit.y.score)<.89)return {reason:'NO_VISUAL_MATCH',candidates};
  const alignment=await compareSheet(await raster(ref,await checkedBytes(ref)),input,winner.fit);
  if(alignment.reason)return {reason:alignment.reason,candidates};
  if(margin<.025||scores[8]?.score>.95)return {reason:'AMBIGUOUS_PACKAGE',candidates};
  return {ref,detail:{score:+winner.score.toFixed(4),margin:+margin.toFixed(4),alignment}};
}
