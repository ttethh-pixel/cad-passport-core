import {isDeepStrictEqual} from 'node:util';
import {parseMark} from './batch.mjs';

// Typed references are deliberately separate from the scalar mm catalogue.
export function threadSources(record){
 return (record.ocr?.candidates??[]).filter(c=>c.kind==='thread'||/^[МM]\s*\d/iu.test(c.text??'')).map(c=>{
  const raw=c.text.trim();
  const m=/^[MМ]\s*(\d+(?:[.,]\d+)?)\s*[xX×хХ]\s*(\d+(?:[.,]\d+)?)\s*[-−]\s*(\d+[A-Z])\s+((?:ISO|DIN|ГОСТ)\s*[\d.:-]+)$/u.exec(raw);
  const item={source_ref:c.id,raw,box:c.box};
  if(!m||record.body.ignored_ids?.includes(c.id)||c.role!=='size')return {...item,unsupported:true};
  return {...item,type:'metric',nominal_diameter_mm:Number(m[1].replace(',','.')),pitch_mm:Number(m[2].replace(',','.')),fit:m[3],standard:m[4],side:'internal'};
 });
}
const fields=['source_ref','type','standard','nominal_diameter_mm','pitch_mm','fit','side','feature_id'];
const pick=t=>Object.fromEntries(fields.map(k=>[k,t[k]]));
export function bindThreads(record,features,construction,links){
 if(!Array.isArray(links))throw Error('INVALID_THREAD_LINKS');
 for(const link of links){
  const f=features.find(f=>f.id===link.feature_id),op=construction.find(o=>o.feature_id===f?.id);
  const match=threadSources(record).filter(t=>t.source_ref===link.source_ref);
  if(!f||op?.type!=='hole'||f.thread||match.length!==1||match[0].unsupported)throw Error('INVALID_THREAD_LINK');
  const t=pick({...match[0],feature_id:f.id});
  f.thread={...t};op.thread={...t};
 }
}
export function traceScenario(record,ir,trace){
 const issues=[],operations=[],sources=threadSources(record);
 const error=(code,id,fields)=>issues.push({code,feature_id:id,fields,stage:'scenario'});
 const features=record.body.features,ops=ir?.construction??[];
 for(const source of sources){
  const matches=features.filter(f=>f.thread?.source_ref===source.source_ref);
  if(source.unsupported||matches.length!==1)error('THREAD_SOURCE_UNBOUND',matches[0]?.id,[source.source_ref]);
 }
 for(const f of features){
  const linked=trace.filter(t=>t.feature_id===f.id);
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
  if(!isDeepStrictEqual(t,op.thread)){
   error('THREAD_MISMATCH',f.id,[...new Set([...fields,...Object.keys(op.thread)])].filter(k=>t[k]!==op.thread[k]));continue;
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
  operations.push({operation:'internal_metric_thread',...t,pilot_ref:pilot.source_ref,pilot_mm:pilot.value,
   after:cut.key,axis:tool.args.axis,center_mm:tool.args.center_mm,check:[...fields,'pilot_ref','pilot_mm','after','axis','center_mm']});
  // An intent cannot be dispatched as a native command. No supported fit readback in this bridge.
  error('THREAD_NATIVE_FIT_UNSUPPORTED',f.id,['fit','target_face','readback']);
 }
 return {trace,operations,issues,parameters_verified:issues.every(i=>i.code==='THREAD_NATIVE_FIT_UNSUPPORTED')};
}
