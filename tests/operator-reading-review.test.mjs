import test from 'node:test';
import assert from 'node:assert/strict';
import {humanReview,operatorReadingQuestion} from '../mcp/vision/human-review.mjs';

test('Оператор подтверждает наблюдение на выбранной опоре, чужой одинаковый номинал отклоняется',async()=>{
 const src={width:100,height:80};
 let record={drawing_id:'sheet',revision:3,source:{...src,sha256:'fixture'},body:{features:[],passport:{views:[],steps:[]}},
  ocr:{sweep:{1:{more:false}},candidates:[
   {id:'a',text:'20',role:'location',box:[15,20,12,14]},
   {id:'b',text:'20',role:'location',box:[40,20,12,14]}
  ],managed_reading:{token:'fixture',coverage:{complete:true,zones:[{view_id:'view',status:'read'}]}}}};
 const store={get:async()=>record,addModelReadings:async(id,revision,rows,{readingSession})=>{
  assert.equal(revision,record.revision);
  assert.deepEqual(rows,[]);
  record={...record,revision:revision+1,ocr:{...record.ocr,managed_reading:readingSession}};
  return {revision:record.revision};
 }};
 const conflict={code:'OFFSET_READING_SUPPORT_CONFLICT',axis:'y',view_id:'view',ref:'a',near_tip_refs:['b'],
  crop:[0,0,70,70],datum_endpoint_px:[10,63],centre_endpoint_px:[10,14]};
 const q=await operatorReadingQuestion(store,record,conflict,src,{},false);
 assert.deepEqual(q.question.choices.map(x=>[x.letter,x.value]),[['А',20],['Б',20]]);
 assert.equal(q.ready_for_construction,false);
 assert.doesNotMatch(q.question.text,/\b20\b/);
 const answer=(choice,revision,observed_value,extra={})=>humanReview(store,record,{
  action:'answer_dimension',question_id:q.question.id,choice,revision,observed_value,operator_confirmed:true,...extra
 },{revision:record.revision},{local:()=>assert.fail('operator observation must not be verified here')});
 assert.equal((await answer('А',4,15,{operator_confirmed:false})).status,'OPERATOR_CONFIRMATION_REQUIRED');
 assert.equal((await answer('А',4,15,{drawing_id:'another'})).status,'QUESTION_STALE');
 assert.equal(record.revision,4);
 assert.equal((await answer('Б',4,20)).status,'ANSWER_SUPPORT_MISMATCH');
 assert.equal((await answer('А',3,15)).status,'QUESTION_STALE');
 const a=await answer('А',4,15);
 assert.equal(a.decision.approval_verified,false);
 assert.equal(a.decision.check,'OBSERVATION_ONLY');assert.equal(a.decision.ref,'a');
 assert.equal(a.ready_for_construction,false);assert.equal(a.revision,5);
 assert.equal((await answer('А',5,15)).revision,5);
 assert.equal((await answer('А',5,16)).status,'QUESTION_ALREADY_ANSWERED');
 assert.deepEqual(record.ocr.candidates.map(c=>c.text),['20','20']);
 assert.deepEqual(record.body.features,[]);
});
