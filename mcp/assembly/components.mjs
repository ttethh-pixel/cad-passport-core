import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {validatePackageSteps} from '../cad-packages.mjs';

// Only a reviewed descriptor permits a passport file read. The registry itself
// contains no instructions, CAD file contents or matrices.
let manifest;
export function registry(){
  return manifest??=JSON.parse(readFileSync(new URL('./components.json',import.meta.url),'utf8'));
}
export const base='_Стенд/Паспорта/passports';
export const digest=b=>createHash('sha256').update(b).digest('hex');
const parse=b=>JSON.parse(b.toString('utf8').replace(/^\uFEFF/,''));
export function allows(policy,recovery=false){
  if(policy!=='auto'&&!(recovery&&policy==='recovery_fresh'))throw Error('PDM_POLICY_DENIED');
}
export function failure(e){
  if(e.code==='ENOENT'||e.message==='ENOENT')return 'NOT_FOUND';
  if(['EACCES','EPERM'].includes(e.code))return 'ACCESS_DENIED';
  if(e.code==='PDM_PATH_DENIED'||e.message==='PDM_PATH_DENIED')return 'PDM_PATH_DENIED';
  return 'INVALID_DOCUMENT';
}
async function pinned(io,entry){
  const rel=base+'/'+entry.dir+'/passport.json';
  const bytes=await io.read(rel,4*1024*1024);
  if(digest(bytes)!==entry.sha256)return {reason:'PASSPORT_REVISION_CONFLICT'};
  return {path:await io.path(rel),doc:parse(bytes)};
}
export async function placements(io,product,{policy='auto'}={}){
  allows(policy);
  const src=registry().assemblies.find(t=>t.product===product);
  if(!src)return {reason:'NO_MOUNTING_DATA'};
  try{
    const {doc,path,reason}=await pinned(io,src);
    if(reason)return {reason};
    if(doc.product!==product||doc.units!=='mm'||!Array.isArray(doc.occurrences)||
      !doc.occurrences.some(o=>o.id===doc.base))return {reason:'INVALID_MOUNTING_DATA'};
    if(new Set(doc.occurrences.map(o=>o.id)).size!==doc.occurrences.length)
      return {reason:'DUPLICATE_OCCURRENCE'};
    for(const o of doc.occurrences){
      const m=o.local_to_world;
      if(!Array.isArray(m)||m.length!==4||m.some(r=>!Array.isArray(r)||r.length!==4||!r.every(Number.isFinite))||
        !m[3].every((n,i)=>n===Number(i===3)))return {reason:'INVALID_MATRIX'};
      for(let i=0;i<3;i++)for(let j=0;j<3;j++)
        if(Math.abs(m[i].slice(0,3).reduce((s,n,k)=>s+n*m[j][k],0)-Number(i===j))>1e-6)
          return {reason:'INVALID_MATRIX'};
      const [[a,b,c],[d,e,f],[g,h,k]]=m;
      if(a*(e*k-f*h)-b*(d*k-f*g)+c*(d*h-e*g)<0)return {reason:'INVALID_MATRIX'};
    }
    // Coordinates are recorded observations. Never load the complete assembly here.
    return {product,base:doc.base,path,sha256:src.sha256,occurrences:doc.occurrences,units:doc.units,
      convention:doc.convention,mates_verified:false};
  }catch(e){return {reason:failure(e)};}
}
export async function componentPackage(io,product,code,{policy='auto'}={}){
  allows(policy);
  const src=registry().components.find(t=>t.product===product&&t.code===code);
  if(!src)return {reason:'NO_COMPONENT_PASSPORT'};
  try{
    const {doc,path,reason}=await pinned(io,src);
    if(reason)return {reason};
    if(doc.meta?.assembly!==product||doc.meta.bom_id!==code||!doc.recipe)
      return {reason:'PASSPORT_IDENTITY_CONFLICT'};
    const reference={kind:'assembly_component',product,code,passport_sha256:src.sha256};
    const data={product,code,path,status:doc.status,route:doc.recipe.route,expected_bodies:doc.geometry?.solids??1,
      task:doc.meta.case_id+'/'+code,revision:doc.meta.revision,step_count:0,
      partial:Boolean(doc.recipe.omitted?.length||doc.recipe.scope?.includes('blank')),
      experimental:doc.status==='review_required',limitations:[doc.recipe.scope,doc.recipe.risk,...doc.recipe.omitted??[]].filter(Boolean)};
    const evidence=[];
    // The model being reconstructed need not exist. At least one unchanged
    // drawing must remain. A changed sheet cannot be masked by a second copy.
    for(const [role,source] of Object.entries(doc.sources)){
      if(!['pdf','png','grb','grs','step'].includes(role))continue;
      try{
        if(!/^(Проекты|Архив)\//.test(source.path)||!source.path.split('/').includes(product))
          return {reason:'PASSPORT_SOURCE_CONFLICT'};
        if(digest(await io.read(source.path,64*1024*1024))!==source.sha256)
          return {reason:'PASSPORT_SOURCE_CONFLICT'};
        evidence.push(role);
      }catch(e){if(failure(e)!=='NOT_FOUND')throw e;}
    }
    if(!evidence.some(t=>t==='pdf'||t==='png'))return {reason:'NO_CONFIRMED_DRAWING',reference,data};
    if(doc.recipe.route!=='operations'||!doc.recipe.file)
      return {reason:'UNSUPPORTED_COMPONENT_ROUTE',reference,data};
    if(!/^[a-z0-9_.-]+\.json$/i.test(doc.recipe.file))return {reason:'PDM_PATH_DENIED'};
    const plan=await io.read(base+'/'+src.dir+'/'+doc.recipe.file,1024*1024);
    if(digest(plan)!==doc.recipe.sha256)return {reason:'PACKAGE_PLAN_CHANGED'};
    const steps=validatePackageSteps(parse(plan));
    if(steps.length!==doc.recipe.step_count)return {reason:'INVALID_COMPONENT_PLAN'};
    data.step_count=steps.length;
    data.expected={size_mm:doc.geometry.size_mm,volume_mm3:doc.geometry.volume_mm3};
    data.evidence=evidence;
    const package_id=digest(JSON.stringify([reference,data,doc.recipe.sha256]));
    const match={method:'pdm_component',product,code,passport:path};
    // No ambient execution permission: even a matching file only allows a
    // separate reviewed trial through the server's explicit consent path.
    return {reason:'PACKAGE_REVIEW_REQUIRED',data,steps,reference,match,package_id};
  }catch(e){return {reason:failure(e)};}
}
