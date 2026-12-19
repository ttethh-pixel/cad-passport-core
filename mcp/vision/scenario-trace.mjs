import {isDeepStrictEqual} from 'node:util';
import {parseMark} from './batch.mjs';
import {readTypedObservation} from './passport-core/observations.mjs';

// Typed references are deliberately separate from the scalar mm catalogue.
export function threadSources(record){
 return (record.ocr?.candidates??[]).filter(c=>c.kind==='thread'||/^[МM]\s*\d/iu.test(c.text??'')).map(c=>{
  const raw=c.text.trim();
  const m=readTypedObservation(raw);
  const item={source_ref:c.id,raw,box:c.box};
  if(m?.kind!=='thread')return {...item,unsupported:true,reason:'THREAD_SYNTAX_UNRECOGNIZED'};
  const {kind,...thread}=m;
  const side=/^[0-9]+[A-Z]$/u.test(m.fit??'')?'internal':/^[0-9]+[a-z]$/u.test(m.fit??'')?'external':undefined;
  const missing_fields=['pitch_mm','fit','standard'].filter(field=>!thread[field]);
  const unsupported=missing_fields.length||side!=='internal'||record.body.ignored_ids?.includes(c.id)||c.role!=='size';
  return {...item,...thread,...(side&&{side}),...(unsupported&&{unsupported:true,missing_fields,
   reason:missing_fields.length?'THREAD_FIELDS_MISSING':side!=='internal'?'THREAD_SIDE_UNSUPPORTED':'THREAD_SOURCE_NOT_CONFIRMED'})};
 });
}
const fields=['source_ref','type','standard','nominal_diameter_mm','pitch_mm','fit','side','feature_id'];
const pick=t=>({...Object.fromEntries(fields.map(k=>[k,t[k]])),...(t.through!==undefined&&{through:t.through})});
export function bindThreads(record,features,construction,links){
 if(!Array.isArray(links))throw Error('INVALID_THREAD_LINKS');
 for(const link of links){
  if(!link||typeof link.feature_id!=='string'||typeof link.source_ref!=='string')throw Error('THREAD_LINK_SCHEMA: expected feature_id and source_ref');
  const f=features.find(f=>f.id===link.feature_id),op=construction.find(o=>o.feature_id===f?.id);
  const match=threadSources(record).filter(t=>t.source_ref===link.source_ref);
  if(!f||op?.type!=='hole')throw Error('THREAD_TARGET_UNKNOWN: '+link.feature_id+'; hole feature IDs: '+construction.filter(o=>o.type==='hole').map(o=>o.feature_id).join(', '));
  if(f.thread)throw Error('THREAD_TARGET_ALREADY_BOUND: '+f.id);
  if(match.length!==1)throw Error('THREAD_SOURCE_UNKNOWN: '+link.source_ref);
  if(match[0].unsupported)throw Error((match[0].reason??'THREAD_SOURCE_UNSUPPORTED')+': '+link.source_ref+
   (match[0].missing_fields?.length?'; missing: '+match[0].missing_fields.join(', '):''));
  if(match[0].through===true&&op.through!==true)throw Error('THREAD_THROUGH_MISMATCH: '+link.source_ref+' -> '+f.id);
  const t=pick({...match[0],feature_id:f.id});
  f.thread={...t};op.thread={...t};
 }
}
// A target is a geometric locator for a future native face, never a guessed face ID.
// The native bridge must resolve and independently measure the actual face after cutting.
function threadTarget(trace,cut,tool,op,pilot){
 const stock=trace.flatMap(t=>t.steps).find(s=>s.key===cut.args.target_ref?.$step);
 if(stock?.id!=='create_block'||tool.args.axis!=='Z'||op.through!==true)return undefined;
 const {center_mm,diameter_mm}=tool.args;
 const z=stock.args.center_mm[2],h=stock.args.z_mm;
 if(!Array.isArray(center_mm)||center_mm.length!==3||!Number.isFinite(z)||!Number.isFinite(h)||h<=0||
   diameter_mm!==pilot||Math.abs(center_mm[2]-z)>1e-6||Math.abs(tool.args.height_mm-h-2)>1e-6)return undefined;
 return {kind:'internal_cylindrical_wall',feature_id:op.feature_id,axis:'Z',center_mm:center_mm.slice(0,2),
  pilot_diameter_mm:pilot,axial_span_mm:[z-h/2,z+h/2]};
}

export function traceScenario(record,ir,trace){
 const issues=[],operations=[],sources=threadSources(record);
 const error=(code,id,fields)=>issues.push({code,feature_id:id,fields,stage:'scenario'});
 const features=record.body.features,ops=ir?.construction??[];
 for(const source of sources){
  const matches=features.filter(f=>f.thread?.source_ref===source.source_ref);
  const intent=matches.length===1&&ops.some(o=>o.feature_id===matches[0].id&&o.type==='thread_hole');
  if(matches.length!==1||source.unsupported&&!intent)error('THREAD_SOURCE_UNBOUND',matches[0]?.id,[source.source_ref]);
 }
 for(const f of features){
  const linked=trace.filter(t=>t.feature_id===f.id);
  const intent=ops.find(o=>o.feature_id===f.id&&o.type==='thread_hole');
  if(intent){
   const source=sources.find(s=>s.source_ref===f.thread?.source_ref);
   const fields=['type','nominal_diameter_mm','pitch_mm','fit','side','through','standard'];
   if(!source||!isDeepStrictEqual(f.thread,intent.thread)||fields.some(k=>source[k]!==f.thread[k])||
      f.parameters.designation?.value!==source.raw)error('THREAD_SOURCE_MISMATCH',f.id,[f.thread?.source_ref]);
   else{
    operations.push({operation:'internal_metric_thread',...f.thread,axis:intent.axis,center:intent.center,execution:'blocked'});
    if(source.missing_fields?.length)error('THREAD_FIELDS_MISSING',f.id,source.missing_fields);
    error('THREAD_PILOT_UNVERIFIED',f.id,['pilot_diameter_mm']);
    error('THREAD_NATIVE_FIT_UNSUPPORTED',f.id,['fit','target_face','readback']);
   }
   continue;
  }
  if(f.thread&&features.filter(x=>x.id===f.id).length!==1)error('DUPLICATE_FEATURE',f.id);
  if(!linked.length||linked.some(t=>!t.steps.length))error('FEATURE_OPERATION_MISSING',f.id);
  for(const key of f.required??[]){
   if(f.parameters[key]?.status==='confirmed'&&!linked.some(t=>t.parameters.includes(f.id+'.'+key)))
    error('REQUIRED_PARAMETER_NOT_EMITTED',f.id,[key]);
  }
  for(const req of f.required_operations??[]){
   if(!linked.some(t=>t.steps.some(step=>step.id===req.id&&isDeepStrictEqual(step.args,req.args))))
    error('REQUIRED_OPERATION_UNSUPPORTED',f.id,[req.id]);
  }
  const matching=ops.filter(op=>op.feature_id===f.id),op=matching[0],t=f.thread;
  if(!t){if(matching.some(o=>o.thread))error('THREAD_NOT_IN_PASSPORT',f.id);continue}
  const marks=sources.filter(s=>s.source_ref===t.source_ref);
  if(marks.length!==1||marks[0].unsupported||!isDeepStrictEqual(t,pick({...marks[0],feature_id:f.id}))){
   error('THREAD_SOURCE_MISMATCH',f.id,[t.source_ref]);continue;
  }
  if(matching.length!==1||op.type!=='hole'||!op.thread){error('THREAD_MISSING',f.id);continue}
  if(!isDeepStrictEqual(t,op.thread)||t.through===true&&op.through!==true){
   error('THREAD_MISMATCH',f.id,[...new Set([...fields,...Object.keys(t),...Object.keys(op.thread)])].filter(k=>t[k]!==op.thread[k]||k==='through'&&t.through===true&&op.through!==true));continue;
  }
  const pilot=Object.entries(f.parameters).find(([k])=>op.diameter===f.id+'.'+k)?.[1];
  const raw=record.ocr.candidates.filter(c=>c.id===pilot?.source_ref);
  const mark=raw.length===1?parseMark(raw[0].text):null;
  const tool=linked[0]?.steps.find(s=>s.id==='create_cylinder'),cut=linked[0]?.steps.find(s=>s.id==='boolean'&&s.args.type==='Subtract');
  if(!pilot||pilot.status!=='confirmed'||!['mm','мм'].includes(pilot.unit)||mark?.kind!=='diameter'||raw[0].role!=='size'||
   record.body.ignored_ids?.includes(pilot.source_ref)||!isDeepStrictEqual(pilot.candidate_ids,[pilot.source_ref])||
   mark.value_mm!==pilot.value||pilot.value!==tool?.args.diameter_mm||!(pilot.value>0&&pilot.value<t.nominal_diameter_mm&&t.pitch_mm>0)||
   !cut||cut.args.tool_ref?.$step!==tool.key){
   error('THREAD_PILOT_UNVERIFIED',f.id);continue;
  }
  let target;
  if(op.thread_target!==undefined){
   target=threadTarget(trace,cut,tool,op,pilot.value);
   if(t.through!==true||!target||!isDeepStrictEqual(target,op.thread_target)){
    error('THREAD_TARGET_FACE_MISMATCH',f.id,['thread_target']);continue;
   }
  }
  operations.push({operation:'internal_metric_thread',...t,pilot_ref:pilot.source_ref,pilot_mm:pilot.value,
   ...(target&&{target_face:target,depth_mm:target.axial_span_mm[1]-target.axial_span_mm[0],execution:'blocked'}),
   after:cut.key,axis:tool.args.axis,center_mm:tool.args.center_mm,check:[...fields,...(t.through!==undefined?['through']:[]),'pilot_ref','pilot_mm','after','axis','center_mm',...(target?['target_face','depth_mm']:[])]});
  // An intent cannot be dispatched as a native command. No supported fit readback in this bridge.
  error('THREAD_NATIVE_FIT_UNSUPPORTED',f.id,['fit','target_face','readback']);
 }
 return {trace,operations,issues,parameters_verified:issues.every(i=>i.code==='THREAD_NATIVE_FIT_UNSUPPORTED')};
}
