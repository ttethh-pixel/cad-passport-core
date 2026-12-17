import {createHash} from 'node:crypto';
import {open} from 'node:fs/promises';
import {PNG} from 'pngjs';
import {validatePackageSteps} from '../cad-packages.mjs';

const root='_Стенд/T-FLEX-20/';
const marker=Buffer.from('89504e470d0a1a0a','hex');
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const digest=/^[a-f0-9]{64}$/;
const part=/^S(?:0[1-9]|1[0-9]|20)$/;
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const absent=e=>e.code==='ENOENT';
const reject=()=>{throw Error('STAND_INTEGRITY');};
export const isPng=bytes=>bytes.subarray(0,8).equals(marker);
export function pixelHash(bytes){
  if(!isPng(bytes)||bytes.length<24)return;
  const w=bytes.readUInt32BE(16),h=bytes.readUInt32BE(20);
  if(!w||!h||w*h>16000000)return;
  try{
    const png=PNG.sync.read(bytes);
    return sha(Buffer.concat([bytes.subarray(16,24),png.data]));
  }catch{return;}
}
export async function attachmentBytes(file){
  const input=await open(file,'r');
  try{
    const info=await input.stat();
    if(!info.isFile()||info.size>32*1024*1024)throw Error('INVALID_ATTACHMENT');
    const bytes=await input.readFile();
    if(bytes.length!==info.size)throw Error('ATTACHMENT_CHANGED');
    return bytes;
  }finally{await input.close();}
}
export async function findStand(io,bytes){
  let index;
  try{index=await io.json(root+'index.json');}
  catch(e){if(absent(e))return {reason:'STAND_UNAVAILABLE'};return reject();}
  if(index?.version!==1||!Array.isArray(index.parts)||index.parts.length!==20||
     index.parts.some(r=>!part.test(r?.id)||![r.sha256,r.pixels,r.plan].every(v=>typeof v==='string'&&digest.test(v)))||
     new Set(index.parts.map(r=>r.id)).size!==20)reject();
  const raw=sha(bytes);
  let hits=index.parts.filter(r=>r.sha256===raw),method='sha256';
  if(!hits.length){
    const pixels=pixelHash(bytes);
    hits=pixels?index.parts.filter(r=>r.pixels===pixels):[];
    method='png_pixels_sha256';
  }
  if(hits.length!==1)return {reason:hits.length?'AMBIGUOUS_STAND_ATTACHMENT':'STAND_NO_MATCH'};
  const row=hits[0],id=row.id;
  const [png,scenario]=await Promise.all([
    io.read(root+'drawings/'+id+'.png',32*1024*1024),io.read(root+'parts/'+id+'.json')]);
  if(sha(png)!==row.sha256||pixelHash(png)!==row.pixels||sha(scenario)!==row.plan)reject();
  const plan=JSON.parse(scenario.toString('utf8'));
  const measured=Array.isArray(plan.expected?.size_mm)&&plan.expected.size_mm.length===3&&
    [...plan.expected.size_mm,plan.expected.volume_mm3].every(n=>Number.isFinite(n)&&n>0);
  const prototype=plan.qualification==='registered_prototype'&&plan.expected===undefined;
  if(plan.id!==id||plan.source_sha256!==row.sha256||typeof plan.name!=='string'||!measured&&!prototype)reject();
  const steps=validatePackageSteps(plan);
  const reference={source:'pdm-stand',id,sha256:raw,plan:row.plan,method};
  return {reference,package_id:sha(Buffer.from(JSON.stringify(reference))),steps,
    data:{task:id,route:'operations',status:measured?'stand_expected':'stand_prototype',expected_bodies:1,...(measured&&{expected:plan.expected})},
    match:{id,name:plan.name,method}};
}
export async function verifyStand(io,bytes,reference){
  const pkg=await findStand(io,bytes);
  if(!same(reference,pkg.reference))throw Error('PACKAGE_CHANGED');
  return pkg;
}
