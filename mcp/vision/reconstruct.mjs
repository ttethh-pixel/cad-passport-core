import {nominals117} from './nominals117.mjs';
import {operationVariants} from './ops194.mjs';
import {instantiate,faceProfile as stockFor} from './hypotheses110.mjs';
import {annotate} from './interpret110.mjs';
import {inspectVariants} from './engineering195.mjs';
import {traceOutline} from './outline192.mjs';
import {classifyVoids} from './voids192.mjs';
import {reproject} from './reproject192.mjs';
import {namedDimensions} from './shape.mjs';
import {createHash} from 'node:crypto';
import {anchoredProfile,screenVariants} from './correction193.mjs';
import {reviewHoles} from './holes193.mjs';

const round=n=>Math.round(n*1000)/1000;
const finite=n=>Number.isFinite(n)&&n>0;
const triple=a=>Array.isArray(a)&&a.length===3&&a.every(finite);
const scope='Гипотезы без допуска. Проверь масштаб, контур и направление обработки по исходным видам. Не записывай пиксельные оценки как номиналы.';

// A choice is bound to this sheet and the exact operation list. Never
// transplant parameter evidence or approval when the operation order changes.
export function variantId(record,candidate){
 const key=[record.drawing_id,record.revision,candidate.origin,candidate.ops,candidate.size_mm];
 if(candidate.frame)key.push(candidate.frame);
 return createHash('sha256').update(JSON.stringify(key)).digest('hex').slice(0,12);
}
export function changeReview(before,after){
 // Compare a multiset: losing one of two identical cuts is still a change.
 function features(ops){
  const [stock,...operations]=ops;
  return stock[0]==='ring'?[['hole',stock[2],0,0],...operations]:operations;
 }
 const remaining=features(after.ops),missing=[];
 for(const op of features(before.ops)){
  const index=remaining.findIndex(v=>JSON.stringify(v)===JSON.stringify(op));
  if(index===-1)missing.push(op);
  else remaining.splice(index,1);
 }
 const a=namedDimensions(before.size_mm),b=namedDimensions(after.size_mm);
 const changed_axes=a.flatMap((mm,i)=>Math.abs(mm-b[i])>Math.max(.02,.0001*mm)?
   [{axis:'XYZ'[i],from_mm:mm,to_mm:b[i]}]:[]);
 return {changed_axes,not_retained:missing,added:remaining,
   warnings:[...(missing.length?['CHECK_DROPPED_OR_CHANGED_OPERATIONS']:[]),
     ...(changed_axes.length?['VERIFY_CHANGED_DIMENSIONS']:[])]};
}
export function selectedDraft(record,draft,result,id){
 const option=result.candidates.find(c=>variantId(record,c)===id);
 if(!option||option.preview.status!=='review')throw Error('Unknown or unsupported geometry variant');
 if(option.guard?.blocked)throw Error('VARIANT_BLOCKED: '+option.guard.reasons.join(', '));
 if(option.origin==='draft')return structuredClone(draft);
 const proposed={description:draft.description,datum:'Проверить базу профиля, центр XY и ориентацию оси Z',
  size_mm:(option.size_mm??result.scaling.candidate_mm).slice(),ops:structuredClone(option.ops),
  unresolved:[...new Set([...(draft.unresolved??[]),'Проверить масштаб, источники размеров, пропущенные обработки и глубины по исходнику.'])]};
 const changes=changeReview(draft,proposed);
 if(option.frame){
  proposed.datum='Локальная XY по виду '+option.frame+', ось выдавливания параллельна '+option.normal+'. Проверить базу и направление.';
  proposed.unresolved.push('Проверить ориентацию, тип полостей и все оценки по пикселям.');
 }
 proposed.unresolved.push(...changes.warnings);
 if(option.guard?.review_only)proposed.unresolved.push(...(option.guard.review_reasons??option.guard.warnings),'Подтвердить спорную замену по исходному виду.');
 return proposed;
}

export function modelScale(extent,size,scale){
 if(!triple(extent)||!triple(size)||size.some(n=>n>1e6))throw Error('Expected positive XYZ');
 if(scale!==undefined&&!finite(scale))throw Error('Invalid px_per_mm');
 const ppm=scale??Math.max(...extent)/Math.max(...size);
 const estimate=extent.map(n=>n/ppm);
 if(!finite(ppm)||!estimate.every(x=>finite(x)&&x<=1e6&&round(x)>0))throw Error('Invalid physical extent');
 const match=(n,i)=>size.slice().sort((a,b)=>Math.abs(n-a)-Math.abs(n-b))
   .find(s=>Math.abs(s-n)*ppm<=Math.max(2,.006*extent[i]));
 const snapped=estimate.map(match);
 return {source:scale===undefined?'draft_longest_side':'provided',px_per_mm:ppm,
   extent_estimate_mm:estimate.map(round),candidate_mm:estimate.map((n,i)=>snapped[i]??round(n)),
   unmatched_axes:['X','Y','Z'].filter((_,i)=>!snapped[i])};
}

// Only turn one closed loop into a stock. Preserve the Y reversal of sheet coordinates.
export {stockFor};
function numericOps(ops,marks){
 const refs=new Map(marks.map(m=>[m.ref,m.value]));
 function resolve(a,depth=0){
  if(depth>4)throw Error('Invalid command nesting');
  if(Array.isArray(a))return a.map(t=>resolve(t,depth+1));
  return refs.get(a)??a;
 }
 return resolve(ops);
}

export async function reconstruct(src,g,report,draft,scale,marks=[],context={}){
 const timings=context.timings;
 const now=()=>performance.now();
 const mark=(key,t)=>{if(timings)timings[key]=(timings[key]??0)+now()-t;};
 let start=now();
 const layouts=report.layout_candidates.filter(x=>x.status==='candidate');
 const warnings=[...report.warnings,'SILHOUETTE_CANNOT_CONFIRM_VOIDS'];
 if(layouts.length!==1||!triple(layouts[0].extent_px)){
  return {summary:{status:'insufficient',warnings:[...new Set([...warnings,'CHECK_VIEW_ASSIGNMENT'])],scope},candidates:[]};
 }
 const l=layouts[0],plan=report.views.find(v=>v.id===l.plan);
 const scaling=modelScale(l.extent_px,namedDimensions(draft.size_mm),scale);
 if(scale===undefined)warnings.push('SCALE_UNVERIFIED');
 if(scaling.unmatched_axes.length)warnings.push('READ_MISSING_EXTENTS');
 const [w,h,z]=scaling.candidate_mm,ppm=scaling.px_per_mm;
 mark('scale',start);start=now();
 const outlines=context.reading?.sheet.outlines??[];
 if(!outlines.length)for(const id of [l.plan,l.front,l.side]){
  const v=report.views.find(t=>t.id===id);
  if(!v)throw Error('Missing linked view');
  const outline=await traceOutline(src,v,g);
  outlines.push({...outline,view:id,axes:v.axes});
 }
 const outline=outlines[0];
 mark('outlines',start);start=now();
 const voids=context.reading?.sheet.voids??classifyVoids(report,g,src);
 mark('voids',start);
 const candidates=[];
 const add=(origin,ops,limitations=[],size_mm=scaling.candidate_mm,seed)=>{
  if(!ops.length||candidates.length>=(seed?20:12)||candidates.some(t=>
    (t.frame??'plan')===(seed?.frame??'plan')&&JSON.stringify(t.ops)===JSON.stringify(ops)))return;
  const t=now();
  const preview=reproject(ops,report,ppm,src,g,seed?.frame);
  mark('reproject_all',t);
  const changes=origin==='draft'?{warnings:[]}:changeReview(draft,{ops,size_mm});
  candidates.push({origin,ops,size_mm,limitations:[...limitations,...changes.warnings],preview,
   ...(seed&&{frame:seed.frame,normal:seed.normal,family:seed.family,family_match:seed.family_match})});
 };
 const ops=numericOps(draft.ops,marks);
 const originalSize=namedDimensions(draft.size_mm);
 add('draft',ops,[],originalSize);
 start=now();
 const holeReview=reviewHoles(report,g,src,voids,ops,ppm);
 mark('holes',start);
 for(const candidate of holeReview.candidates.slice(0,3))add(candidate.origin,candidate.ops,candidate.warnings,originalSize);
 const stock=stockFor(outline,scaling.candidate_mm);
 start=now();
 const snap=anchoredProfile(stock,plan,context.graph,marks,ppm);
 mark('nominals',start);
 warnings.push(...snap.warnings);
 if(!stock)warnings.push('CHECK_PLAN_CONTOUR');
 if(stock){
  const outer=[stock];
  const cuts=ops.slice(1);
  const inherited=ops[0]?.[0]==='ring'?[['hole',ops[0][2],0,0],...cuts]:cuts;
  if(snap.applied.length){
   const span=[0,1].map(i=>snap.stock[2].map(p=>p[i])).map(a=>round(Math.max(...a)-Math.min(...a)));
   add('anchored_profile',[snap.stock,...inherited],['VERIFY_NOMINAL_SUPPORTS'],[...span,z]);
  }
  if(inherited.length&&['block','cylinder','profile','ring'].includes(ops[0]?.[0])){
   add('outline_with_operations',[stock,...inherited],['CHECK_DATUM_AND_CUTS']);
  }
  add('stock',outer,['STOCK_ONLY']);
  const [x,y,dx,dy]=plan.box;
  const holes=voids.filter(t=>t.view===l.plan&&t.radius>1&&2*t.radius<.95*Math.min(dx,dy)&&
    !t.alternatives.includes('outer_profile')).sort((a,b)=>Number(a.kind==='unknown')-Number(b.kind==='unknown'));
  for(const f of holes.slice(0,4)){
   const diameter=round(2*f.radius/ppm);
   const [cx,cy]=[(f.center[0]-x-dx/2)/ppm,(y+dy/2-f.center[1])/ppm].map(round);
   if(f.kind==='boss'||f.kind==='step')continue;
   if(!finite(diameter)||Math.abs(cx)+diameter/2>=w/2||Math.abs(cy)+diameter/2>=h/2)continue;
   if(f.kind==='blind_bore'){
    const floor=f.evidence.find(e=>e.hint==='blind_bore'&&[l.side,l.front].includes(e.view));
    if(!floor)continue;
    const [,top,,height]=report.views.find(v=>v.id===floor.view).box;
    const [a,b]=floor.interval_px,depth=round((b-a)/ppm);
    if(depth>0&&depth<z)add('possible_blind',[stock,['blind',diameter,cx,cy,depth,
      a-top<top+height-b?'max':'min']],['CHECK_ENTRY_FACE','CHECK_FLOOR','PIXEL_ESTIMATE']);
   }else add('possible_bore',[stock,['hole',diameter,cx,cy]],['CHECK_MATERIAL','CHECK_DEPTH','PIXEL_ESTIMATE']);
  }
 }
 if(context.flags?.patch!==false){
  for(const c of operationVariants(ops,candidates))add(c.origin,c.ops,['CHECK_PATCH_SOURCE'],c.size_mm);
 }
 for(const seed of context.reading?.sheet.seeds??[]){
  if(seed.frame!=='plan'&&context.locks?.length)continue;
  if(seed.frame!=='plan'&&seed.outline.kind==='rectangle'&&!seed.holes.length)continue;
  const local=nominals117(context.reading,seed,instantiate(seed,scaling),context.nominal_answer,ppm,src);
  const family_match=seed.origin.startsWith('family_')||seed.holes.length>0||
    seed.outline.kind==='circle'||seed.family==='plate'&&seed.outline.kind==='profile';
  const before=candidates.length;
  add(seed.origin+'_'+seed.frame,local.ops,['VERIFY_LOCAL_AXES','VERIFY_DEPTH_AND_MATERIAL'],local.size,{...seed,family_match});
  if(local.evidence&&candidates.length>before)candidates.at(-1).nominal117=local.evidence;
 }
 const usable=candidates.filter(c=>c.preview.status==='review'&&Number.isFinite(c.preview.score));
 const ranked=usable.slice().sort((a,b)=>b.preview.score-a.preview.score);
 const suggested=ranked.find(c=>c.origin==='outline_with_operations'||c.origin==='stock');
 const original=candidates[0].preview;
 warnings.push(...original.warnings);
 if(original.status!=='review')warnings.push('DRAFT_PREVIEW_UNAVAILABLE');
 else if(suggested&&suggested.preview.score>original.score+.08)warnings.push('CHECK_STOCK_CONTOUR');
 if(!suggested&&stock)warnings.push('CHECK_STOCK_PREVIEW');
 const summary={status:'review',scale:scaling.source,estimated_XYZ_mm:scaling.extent_estimate_mm,
  plan:outline.kind,extrusion_axis:'Z',depth_estimate_mm:scaling.extent_estimate_mm[2],
  unverified_axes:scaling.unmatched_axes,voids:voids.slice(0,6).map(t=>[t.view,t.kind,t.alternatives]),
  scores:ranked.map(c=>[c.origin,round(c.preview.score)]),
  warnings:[...new Set([...warnings,...(outline.warnings??[])])],scope};
 if(suggested&&stock&&JSON.stringify(stock).length<=900&&
   (original.status!=='review'||suggested.preview.score>original.score+.08))summary.stock_to_check=stock;
 const result={summary,scaling,outlines,voids,candidates,nominal_review:{applied:snap.applied,warnings:snap.warnings},
  hole_review:{circles:holeReview.circles,groups:holeReview.groups,issues:holeReview.issues}};
 start=now();
 const repair=screenVariants(result,draft,context.locks??[],context.flags);
 for(const item of candidates)if(item.nominal117){
  item.guard.review_only=true;
  item.guard.warnings.push('VERIFY_HOLE_NOMINALS');
 }
 mark('guard',start);
 inspectVariants(result,{report,voids,ppm,g,src},timings);
 if(context.reading){
  summary.section_axes=context.reading.roles.views.filter(v=>v.section&&v.axes).map(v=>v.axes);
  annotate(result,context.reading,ppm,timings);
 }
 if(repair&&!repair.guard.review_only)result.recommended_origin=repair.origin;
 summary.hole_issues=[...new Set(holeReview.issues.map(e=>e.code))];
 return result;
}
