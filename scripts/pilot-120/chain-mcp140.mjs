import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {McpClient} from '../../tests/mcp-client.mjs';
const [file,work,view,unitBounds,captions,observations]=process.argv.slice(2);
assert(file&&work&&view&&unitBounds&&captions);
fs.mkdirSync(work);
const read=f=>JSON.parse(fs.readFileSync(f,'utf8').replace(/^\uFEFF/,''));
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const env={TFLEX_ASSISTANT_DATA:path.resolve(work,'data'),TFLEX_PILOT_CROPS:'1'};
for(let n=118;n<=140;n++)env['TFLEX_STUDY_'+n]=({120:'conflict',121:'joint',124:'guarded',128:'guarded'})[n]??'combined';
const c=new McpClient(fileURLToPath(new URL('../../mcp/engineer-server.mjs',import.meta.url)),{args:['--dsh-vision'],env,timeout:120000});
try{
 await c.initialize();
 const p=await c.tool('tflex_prepare_drawing_passport',{image_path:path.resolve(file),passport_mode:'fresh',user_request:'Составить паспорт с нуля'});
 assert.equal(p.package_lookup,'SKIPPED_BY_REQUEST');
 const ref={drawing_id:p.drawing_id,revision:p.revision};
 const call=(name,args={})=>c.request('tools/call',{name:'tflex_'+name,arguments:{...ref,...args}});
 function result(r){
  assert(!r.isError,r.content[0]?.text);
  assert(!r.structuredContent.ready_for_construction);
  return r.structuredContent;
 }
 await c.tool('tflex_start_analysis',ref);
 const initial=result(await call('interpret_sheet'));
 const question=initial.caption137?.questions.find(q=>q.view_id===view);
 assert.equal(question?.candidates.length,1,'Missing or competing caption in fixture');
 const [{caption_id}]=question.candidates;
 const focused=await call('interpret_sheet',{caption_view137:view,caption_id137:caption_id});
 const focus=result(focused);
 const literal=captions==='CONTROL'?null:read(captions);
 const texts=literal?['crop','context'].map(role=>{
  const matches=literal.observations.filter(obs=>obs.role===role);
  assert.equal(matches.length,1,'Each registered caption image needs one observation');
  const [obs]=matches;
  const purpose=role==='crop'?'caption_literal137':'caption_context137';
  const f=focus.fragments.find(x=>x.purpose===purpose);
  assert.equal(hash(Buffer.from(focused.content[f.image_number].data,'base64')),obs.image_sha256);
  return obs.literal;
 }):['FRONT','FRONT'];
 const began=performance.now();
 const raw=await call('interpret_sheet',{review_scope:'partial',caption_answers:[{view_id:view,caption_id,text:texts[0]}],
  caption_confirm137:[{view_id:view,caption_id,text:texts[1],frame_id:focus.caption137.context_frame_id}],
  chain_view140:view,unit_box140:unitBounds.split(',').map(Number)});
 const issued=result(raw);
 const summary={source:p.source.sha256,drawing_id:ref.drawing_id,view,issued_status:issued.status,
  geometry:initial.chains139??null,frames:[],unit_box_px:issued.unit_box_px,questions:issued.questions,
  seconds:{issue:(performance.now()-began)/1000}};
 if(issued.status==='READ_CHAIN_VALUES'){
  for(const f of issued.fragments){
   const b=Buffer.from(raw.content[f.image_number].data,'base64');
   fs.writeFileSync(path.join(work,f.label_id+'.png'),b);
   summary.frames.push({label_id:f.label_id,purpose:f.purpose,sha256:hash(b),frame_id:f.frame_id,crop:f.crop});
  }
  if(observations){
   const measured=read(observations).observations;
   const observed=f=>{
    const matches=measured.filter(o=>o.image_sha256===f.sha256);
    assert.equal(matches.length,1,'Model observation must match the issued image');
    return matches[0].literal;
   };
   const args={chain_id:issued.chain_id,unit_frame_id:issued.unit_frame_id,
    unit_literal:observed(summary.frames.at(-1)),unit_confirmed:'mm',
    answers:summary.frames.filter(f=>f.purpose==='chain_value140').map(f=>({label_id:f.label_id,frame_id:f.frame_id,literal:observed(f)}))};
   const submit=async a=>result(await call('chain_readings140',a));
   const clock=performance.now();
   summary.checked=await submit(args);
   summary.seconds.submit=(performance.now()-clock)/1000;
   if(summary.checked.status!=='CHAIN_VALUES_FOR_REVIEW')process.exitCode=1;
   else {
    const missing=await submit({...args,answers:args.answers.slice(0,-1)});
    const swapped=await submit({...args,answers:args.answers.map((a,k)=>k? a:{...a,frame_id:args.answers[1].frame_id})});
    const misplaced=await submit({...args,answers:args.answers.map((a,k)=>k===2?{...a,literal:'40'}:a)});
    const compensated=await submit({...args,answers:args.answers.map((a,k)=>
     k===1?{...a,literal:String(Number(a.literal)+5)}:k===2?{...a,literal:String(Number(a.literal)-5)}:a)});
    const total=summary.checked.readings.find(r=>r.kind==='total');
    const span=total?Math.abs(total.stations_px[1]-total.stations_px[0]):0;
    const delta=Math.max(5,span?Math.ceil(total.value*4/span):5);
    const compensatedStrong=await submit({...args,answers:args.answers.map((a,k)=>
     k===1?{...a,literal:String(Number(a.literal)+delta)}:k===2?{...a,literal:String(Number(a.literal)-delta)}:a)});
    const wrongUnit=await submit({...args,unit_frame_id:args.answers[0].frame_id});
    for(const r of [missing,swapped,misplaced,compensatedStrong,wrongUnit])assert.notEqual(r.status,'CHAIN_VALUES_FOR_REVIEW');
    summary.controls={missing,swapped,misplaced,compensatedStrong,wrongUnit};
    if(span&&5*span/total.value>3)summary.controls.compensated=compensated;
    else summary.diagnostics={compensationWithinRasterTolerance:compensated};
   }
  }
 }
 if(captions==='CONTROL'){
  if(issued.status==='READ_CHAIN_VALUES')summary.status='NEEDS_FURTHER_READING_NEGATIVE';
  else assert(issued.questions?.some(q=>q.view_id===view));
 }
 fs.writeFileSync(path.join(work,'report.json'),JSON.stringify(summary,null,2)+'\n');
 console.log(JSON.stringify({status:issued.status,review:summary.checked?.status,frames:summary.frames.map(f=>f.label_id)}));
}finally{
 c.close();
}
