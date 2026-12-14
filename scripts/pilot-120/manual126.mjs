// Human transcriptions of the original drawing. Only used after the
// unassisted analysis has finished, in a separate MCP process.
import assert from 'node:assert/strict';
const readings=[
 ['L59','bottom','X','250','slot-left','slot-right'],
 ['L10','bottom','Y','Ø200','journal-near','journal-far'],
 ['L9','bottom','Y','Ø115','stem-near','stem-far'],
 ['L7','bottom','X','15','slot-right','end'],
 ['L68','front','X','38','bore-floor','end'],
 ['L88','front','X','40','shoulder','flange-left'],
 ['L89','front','X','250','slot-left','slot-right'],
 ['L91','front','X','595','start','flange-left'],
 ['L92','front','X','45','flange-left','flange-right'],
 ['L93','front','X','280','flange-right','end'],
 ['L94','front','X','920','start','end'],
 ['L24','front','Z','Ø250','flange-top','flange-bottom'],
 ['L75','front','Z','Ø200','journal-top','journal-bottom'],
 ['L26','front','Z','Ø140','shoulder-top','shoulder-bottom'],
 ['L27','front','Z','Ø115','stem-top','stem-bottom'],
 ['L38','front','X','15','slot-right','end'],
 ['L28','front','Z','Ø16','bore-top','bore-bottom']
];
export async function manual126(client,ref,caption_answers,tasks){
 assert.equal(tasks.items.length,readings.length);
 const answers=readings.map(([label_id,role,axis,text,from,to])=>{
   const {view_id,caption_id}=tasks.items.find(q=>q.label_id===label_id);
   return {label_id,role,axis,text,from,to,view_id,caption_id,unit:'mm',kind:text.startsWith('Ø')?'diameter':'linear'};
 });
 const check=async local_answers=>{
   const res=await client.tool('tflex_interpret_sheet',{...ref,caption_answers,local_answers});
   assert(!res.ready_for_construction&&res.local_review126.review_only);
   if(['local','combined','guarded'].includes(process.env.TFLEX_STUDY_128)){
     assert(res.local_review128?.review_only);
     return {...res.local_review126,geometry128:res.local_review128,alignment129:res.local_review129,...(res.local131&&{observations133:res.observations133,views132:res.views132,local131:res.local131,transferred:res.dimensions.links.filter(l=>l.origin==='local_chain131')})};
   }
   return res.local_review126;
 };
 const good=await check(answers);
 assert(!good.missing.length&&good.rows.every(r=>!r.codes.length));
 assert(good.chains.some(c=>c.total_id==='L94'&&c.sum_mm===920&&!c.conflict));
 const trial=await check(answers.map(a=>a.label_id==='L92'?{...a,text:'47'}:
   a.label_id==='L9'?{...a,text:'115'}:a.label_id==='L28'?{...a,axis:'Y'}:a));
 assert(trial.chains.some(c=>c.total_id==='L94'&&c.conflict));
 assert(trial.rows.find(a=>a.label_id==='L9').codes.includes('VERIFY_SYMBOL'));
 assert(trial.rows.find(a=>a.label_id==='L28').codes.includes('VERIFY_DIRECTION'));
 const checks128=[];
 if(good.geometry128){
   const path=r=>r.geometry128.chains.find(c=>c.total_id==='L94');
   assert(path(good).consistent&&!path(trial).consistent);
   for(const [patch,code] of [[{unit:'cm'},'VERIFY_UNITS'],[{axis:'Z'},'VERIFY_DIRECTION'],
     [{text:'Ø45',kind:'diameter'},'NON_LINEAR'],[{from:'other'},'VERIFY_JOINTS']]){
     const bad=await check(answers.map(a=>a.label_id==='L92'?{...a,...patch}:a));
     assert(!path(bad).consistent&&path(bad).codes.includes(code));
     checks128.push({patch,result:path(bad)});
   }
 }
 let mismatch129;
 if(['align','combined'].includes(process.env.TFLEX_STUDY_129)){
   const pairs=good.alignment129.pairs;
   assert(pairs.length===2&&pairs.every(p=>p.result==='CONSISTENT'));
   mismatch129=(await check(answers.map(a=>a.label_id==='L89'?{...a,text:'249'}:a))).alignment129;
   assert(mismatch129.pairs.find(p=>p.labels.includes('L89')).result==='VALUE_CONFLICT');
 }
 let recovery134;
 if(['combined','correction'].includes(process.env.TFLEX_STUDY_134)){
  const offset=await check(answers.map(a=>a.label_id==='L92'?{...a,text:'46'}:a.label_id==='L91'?{...a,text:'594'}:a));
  for(const r of [trial,offset]){
   assert.equal(r.transferred.length,0);
   assert.equal(r.observations133.items.filter(t=>t.status==='CHECK_CHAIN').length,4);
  }
  const literal=await client.tool('tflex_interpret_sheet',{...ref,caption_answers:caption_answers.map(a=>a.text==='BOTTOM'?{...a,text:'BOTTON'}:a)});
  const pending=literal.caption_evidence124.pending.find(a=>a.text==='BOTTON');
  assert.equal(pending.reason,'UNKNOWN_CAPTION');
  assert(!literal.local_tasks125.items.some(a=>a.view_id===pending.view_id));
  const restored=await check(answers);
  assert.deepEqual(restored.observations133,good.observations133);
  let partial135;
  if(['review','combined'].includes(process.env.TFLEX_STUDY_135)){
   const caption_answers=[{view_id:pending.view_id,caption_id:pending.caption_id,text:pending.text}];
   const part=await client.tool('tflex_interpret_sheet',{...ref,caption_answers,review_scope:'partial'});
   assert.deepEqual(part.observations133,restored.observations133);
   assert.equal(part.confirm135.requests.length,1);
   assert.equal(part.confirm135.requests[0].fragment.label_id,pending.caption_id);
   assert(!part.caption_evidence124.accepted.length);
   const full=await client.tool('tflex_interpret_sheet',{...ref,caption_answers,review_scope:'full'});
   assert(full.observations133.items.every(r=>r.status==='CHECK_CHAIN'));
   const back=await check([...answers].reverse());
   assert.deepEqual(back.observations133,restored.observations133);
   partial135={request:part.confirm135,partial:part.observations133,full:full.observations133,reverse:back.observations133};
  }
  recovery134={partial135,trial:trial.observations133,offset:offset.observations133,pending,restored:restored.observations133};
 }
 return {recovery134,review:good,mismatch129,...(checks128.length&&{checks128}),negative:trial.rows.filter(r=>r.codes.length).map(r=>[r.label_id,r.codes])};
}
