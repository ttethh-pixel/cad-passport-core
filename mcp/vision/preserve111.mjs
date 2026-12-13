import {isDeepStrictEqual} from 'node:util';
import {retention} from './retain195.mjs';

// Geometry in a front/side extrusion is expressed in a different local XY
// frame. Do not equate numeric offsets, or infer a transformation from size.
const aligned=c=>!c.frame||c.frame==='plan';
const near=(a,b)=>Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<=Math.max(.02,Math.abs(a)*.0001);
const id=f=>f.op+':'+(f.member??0);
const protectedProfile=op=>op[0]==='turn'||op[0]==='profile'&&op[3]?.length;

function check(before,after){
 const against=before.variant_id;
 if(!aligned(before)||!aligned(after))return {against,codes:['VERIFY_LOCAL_AXES']};
 const a=before.ops,b=after.ops;
 const r=retention(a,b);
 if(r.before_count===null||r.after_count===null||!r.before_count)
  return {against,codes:['RETENTION_UNRESOLVED']};
 const codes=[...r.codes];
 if((protectedProfile(a[0])||protectedProfile(b[0]))&&!isDeepStrictEqual(a[0],b[0]))
  codes.push('STOCK_FEATURES_CHANGED');
 // XY offsets in a profile are absolute; matching offsets do not imply
 // matching wall positions if the outline was translated or rescaled.
 if(!isDeepStrictEqual(a[0],b[0])){
  const left=bounds(a[0]),right=bounds(b[0]);
  if(!left||!right||!left.every((v,i)=>near(v,right[i])))codes.push('VERIFY_STOCK_DATUM');
  if((a[0][0]==='profile')!==(b[0][0]==='profile')&&
      a.slice(1).some(op=>['X','Y'].includes(op.at(-1))))codes.push('VERIFY_TRANSVERSE_DATUM');
 }
 const matched=r.before_count-r.missing.length-r.changed.length;
 return {against,matched,required:r.before_count,codes,missing:r.missing,changed:r.changed,added:r.added};
}

function bounds([kind,x,y,z]){
 if(kind==='ring'||kind==='cylinder')return [-x/2,x/2,-x/2,x/2,kind==='ring'?z:y];
 if(kind==='block')return [-x/2,x/2,-y/2,y/2,z];
 if(kind!=='profile'||!Array.isArray(y)||y.length<3||y.length>200||
    !y.every(p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite)))return null;
 const u=y.map(p=>p[0]),v=y.map(p=>p[1]);
 return [Math.min(...u),Math.max(...u),Math.min(...v),Math.max(...v),x];
}

// Check every surviving machined alternative, not just the draft. Each
// reference must survive a one-to-one match, including pattern members.
// A sheet may combine two independently suggested cuts. An addition not
// supported by ANY reference remains deferred. This never transfers locks.
export function machiningReview(references,candidate){
 const checks=references.map(base=>check(base,candidate));
 const codes=new Set(checks.flatMap(x=>x.codes));
 if(!checks.length)codes.add('RETENTION_UNRESOLVED');
 if(!codes.size){
  const extras=checks.map(c=>new Set(c.added.map(id)));
  if(checks[0].added.some(f=>extras.every(set=>set.has(id(f)))))codes.add('UNSUPPORTED_ADDITION');
 }
 if(candidate.guard?.warnings?.some(w=>['CHECK_LOCAL_MATERIAL','NO_MATERIAL_SAMPLED','VERIFY_MATERIAL_CHANGE'].includes(w)))
  codes.add('VERIFY_LOCAL_MATERIAL');
 // Cap explanations only after matching to keep large patterns compact.
 for(const c of checks)for(const key of ['missing','changed','added']){
  if(c[key]?.length>6){
   c[key+'_count']=c[key].length;
   c[key]=c[key].slice(0,6);
  }
 }
 return {variant_id:candidate.variant_id,held:codes.size>0,codes:[...codes],checks};
}
