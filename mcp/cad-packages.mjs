import {selectorRef} from './build-plan.mjs';
import {planAxialSection} from './axial-section-plan.mjs';
import {readFile,stat,realpath} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {describeOperation,validateOperation} from './catalog.mjs';
import {simulateStepBindings} from './workflows.mjs';

export const root=fileURLToPath(new URL('../../CAD-Packages/',import.meta.url));
const digest=data=>createHash('sha256').update(data).digest('hex');
const allowed=new Set(['create_arc_line_profile','extrude','fillet_edges','boolean','create_cylinder',
  'chamfer_edges','create_polygon_profile','transform_operation','create_block','revolve_profile','create_cone']);
const verified=new Set(['native_verified','step_verified','prototype_verified','verified_prototype','verified_prototype_format_3']);
const clean=b=>b.toString('utf8').replace(/^\uFEFF/,'').trim();
export async function local(dir,file,limit=1024*1024){
  const rel=path.relative(dir,await realpath(path.join(dir,file)));
  if(rel.startsWith('..')||path.isAbsolute(rel))throw Error('PACKAGE_PATH');
  const target=path.join(dir,rel),info=await stat(target);
  if(!info.isFile()||info.size>limit)throw Error('PACKAGE_SIZE');
  return readFile(target);
}
export function validatePackageSteps(plan){
  if(![2,3].includes(plan.version)||!Array.isArray(plan.steps)||!plan.steps.length||plan.steps.length>128)throw Error('PACKAGE_STEPS');
  if(plan.steps.some(t=>t?.id==='revolve_profile')){
    if(plan.steps.filter(t=>t.id==='revolve_profile').length!==1)throw Error('PACKAGE_MULTIPLE_AXES');
    const i=plan.steps.findIndex(t=>t.id==='revolve_profile');
    const p=plan.steps[i-1],turn=plan.steps[i],a=turn.args;
    if(p?.id!=='create_polygon_profile'||p.args.plane!=='Front'||a.profile_ref?.$step!==p.key||
      a.angle_deg!==360||![a.axis_start_mm,a.axis_end_mm].every(v=>v[0]===0&&v[1]===0)||a.axis_start_mm[2]===a.axis_end_mm[2]||
      Object.keys(p.args).some(k=>!['plane','name','points_mm'].includes(k))||
      Object.keys(a).some(k=>!['name','profile_ref','axis_start_mm','axis_end_mm','angle_deg'].includes(k)))
      throw Error('PACKAGE_AXIS_NOT_SUPPORTED');
    validateOperation(p.id,p.args);
    const points=p.args.points_mm;
    if(points.length>256||points.some(([r])=>r<0))throw Error('PACKAGE_RADII');
    const levels=[...new Set(points.map(v=>v[1]))].sort((a,b)=>a-b);
    const stations=[];
    // Intersect every open Z interval with both boundaries of the same wall.
    for(let j=1;j<levels.length;j++){
      const lo=levels[j-1],hi=levels[j],mid=(lo+hi)/2,edges=[];
      for(let k=0;k<points.length;k++){
        const [r,z]=points[k],[r2,z2]=points[(k+1)%points.length];
        if((z<mid)!==(z2<mid))edges.push(t=>2*(r+(r2-r)*(t-z)/(z2-z)));
      }
      if(edges.length!==2)throw Error('PACKAGE_MULTIPLE_WALLS');
      edges.sort((a,b)=>b(mid)-a(mid));
      for(const t of [lo,hi]){
        const row=[t,...edges.map(f=>+f(t).toFixed(9))];
        if(!stations.at(-1)?.every((v,n)=>v===row[n]))stations.push(row);
      }
    }
    const replacement=planAxialSection(stations,{primitives:true}).suggested_steps;
    replacement.at(-1).key=turn.key;
    return validatePackageSteps({version:2,steps:[...plan.steps.slice(0,i-1),...replacement,...plan.steps.slice(i+1)]});
  }
  const outputs=new Map();
  for(const step of plan.steps){
    if(!allowed.has(step?.id)||typeof step.key!=='string'||!/^[a-z][a-z0-9_-]{0,63}$/.test(step.key)||
       outputs.has(step.key)||Object.keys(step).some(k=>!['id','key','args'].includes(k))||
       !step.args||typeof step.args!=='object'||Array.isArray(step.args))throw Error('PACKAGE_STEP_INVALID '+step?.key);
    const def=describeOperation(step.id);
    if(!def.mutates||def.status.startsWith('experimental'))throw Error('PACKAGE_OPERATION_UNAVAILABLE '+step.id);
    validateOperation(step.id,simulateStepBindings(step.args,def.inputSchema,step.key,outputs,selectorRef));
    outputs.set(step.key,{id:outputs.size+1,kind:def.result_kind||'operation'});
  }
  return plan.steps;
}
export async function lookupPackage(sha,folder=root,source,{operationsOnly=false}={}){
  try{
    const dir=source?undefined:await realpath(folder);
    const read=source?(file,max)=>source.read(file,max):(file,max)=>local(dir,file,max);
    const index=JSON.parse(clean(await read('index.json',4*1024*1024)));
    if(!Array.isArray(index)||!/^[0-9a-f]{64}$/.test(sha))return {reason:'INVALID_INDEX_OR_HASH'};
    const hits=index.filter(row=>Object.values(row.source_sha256??{}).includes(sha));
    if(hits.length!==1)return {reason:hits.length?'AMBIGUOUS_PACKAGE':'NO_MATCH'};
    const {task,status,source_sha256:sheets}=hits[0];
    if(!Number.isSafeInteger(task)||task<=0||(!verified.has(status)&&status!=='review_required'))return {reason:'UNVERIFIED_PACKAGE'};
    const files=Object.entries(sheets);
    if(files.length>16)throw Error('PACKAGE_SHEETS');
    for(const [name,hash] of files){
      if(!/^[\w.-]+\.(png|jpe?g)$/i.test(name)||digest(await read(task+'/source/'+name,32*1024*1024))!==hash)
        return {reason:'PACKAGE_SHEET_CHANGED'};
    }
    let passport;
    try{passport=clean(await read(task+'/passport.md',96000));}
    catch(e){
      if(['ENOENT','PDM_SOURCE_MISSING'].includes(e.code))return {reason:'PDM_SOURCE_MISSING',missing:'passport',task};
      throw e;
    }
    const notes=clean(await read(task+'/construction-notes.md',96000));
    if(!passport||!notes)throw Error('PACKAGE_EMPTY');
    const meta=hits[0];
    if(status==='review_required')return {reason:'PACKAGE_REVIEW_REQUIRED',task,
      data:{task,status,sheets,passport,notes,route:'review',step_count:0}};
    if(meta.route==='step'&&status!=='step_verified'||status==='step_verified'&&meta.route!=='step')
      return {reason:'UNVERIFIED_PACKAGE'};
    if(meta.route==='step'){
      if(operationsOnly)return {reason:'OPERATIONS_UNAVAILABLE',task,
        data:{task,status,route:'step',step_count:0}};
      const filename=task+'/reference.step';
      if(digest(await read(filename,64*1024*1024))!==meta.step_sha256)return {reason:'PACKAGE_STEP_CHANGED'};
      const m=meta.expected;
      if(!Array.isArray(m?.size_mm)||m.size_mm.length!==3||![...m.size_mm,m.volume_mm3].every(v=>Number.isFinite(v)&&v>0))
        return {reason:'INVALID_STEP_MEASUREMENT'};
      const data={task,status,sheets,passport,notes,route:'step',step_count:1,step_sha256:meta.step_sha256,expected:m};
      return {data,steps:[],stepPath:source?await source.stepPath(filename):path.join(dir,filename),package_id:digest(JSON.stringify([sha,data]))};
    }
    let steps,plan_file,converted_axis=false;
    for(const file of ['workflow-candidate.json','codemode/source.cs','experimental-codemode/source.cs']){
      let raw;
      try{raw=await read(task+'/'+file);}catch(e){if(e.code==='ENOENT')continue;throw e;}
      const plan=JSON.parse(clean(raw));
      steps=validatePackageSteps(plan);
      converted_axis=plan.steps.some(t=>t.id==='revolve_profile');
      plan_file=file;
      break;
    }
    if(!steps)return {reason:'PACKAGE_PLAN_MISSING'};
    const data={task,status,sheets,passport,notes,route:'operations',plan_file,converted_axis,step_count:steps.length};
    if(meta.expected&&status==='native_verified')data.expected=meta.expected;
    return {data,steps,package_id:digest(JSON.stringify([sha,data,steps]))};
  }catch(e){
    return {reason:e.code==='ENOENT'?'PACKAGE_NOT_AVAILABLE':'PACKAGE_INVALID',detail:e.code??String(e.message).slice(0,180)};
  }
}
