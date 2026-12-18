import {test} from 'node:test';
import assert from 'node:assert/strict';
import {humanReview,openSupportQuestions,showSupportQuestions,unboundSources} from '../mcp/vision/human-review.mjs';
import {passportScope} from '../mcp/vision/passport-context.mjs';
import {sameSupportEvidence} from '../mcp/vision/passport-core/v1.mjs';

test('the support pair survives a new ID only while the geometric evidence is unchanged',()=>{
 const pair={id:'rev-1',status:'candidate',ref:'m1',view_id:'V2',projection_view_id:'p2',axis:'X',kind:'overall',
  anchors_px:[[21,90],[74,90]],extension_ids:['left','right'],outer_support:{contacts:[[21,70],[74,70]]}};
 assert(sameSupportEvidence(pair,{...pair,id:'rev-2'}));
 assert(!sameSupportEvidence(pair,{...pair,view_id:'V3'}));
 assert(!sameSupportEvidence(pair,{...pair,axis:'Y'}));
 assert(!sameSupportEvidence(pair,{...pair,ref:'same-value-other-readout'}));
 assert(!sameSupportEvidence(pair,{...pair,status:'review'}));
 assert(!sameSupportEvidence(pair,{...pair,extension_ids:['left','inner']}));
 assert(!sameSupportEvidence(pair,{...pair,outer_support:{contacts:[[21,70],[64,70]]}}));
});

test('an addressed question preserves the reading and never proves the geometry by itself',async()=>{
 const src={width:720,height:480};
 let record={drawing_id:'drawing',revision:2,source:{...src,sha256:'synthetic'},
  body:{features:[],passport:{views:[]}},
  ocr:{reading_mode:'hybrid',candidates:[
   {id:'m1',text:'4×Ø6',kind:'diameter',role:'size',box:[40,60,35,16]},
   {id:'m2',text:'24',kind:'linear',role:'size',box:[555,330,25,15]},
  ]}};
 const original=structuredClone(record);
 assert.deepEqual(unboundSources(record,[{code:'UNBOUND',items:['m1','m2','unknown','m1']}]),['m1','m2']);
 assert.deepEqual(unboundSources(record,[{code:'INVALID_RULES',items:['m1']}]),[]);
 const store={
  get:async()=>structuredClone(record),
  addModelReadings:async(id,revision,rows,{readingSession})=>{
   assert.equal(id,record.drawing_id);
   assert.equal(revision,record.revision);
   assert.deepEqual(rows,[]);
   record.ocr.managed_reading=structuredClone(readingSession);
   return {revision:++record.revision};
  }
 };
 const open=(refs)=>openSupportQuestions(store,record,refs,{views:[{id:'section-candidate',box:[500,0,220,480]}],
  support_options:[{ref:'m2',view_id:'V2',anchors_px:[[515,250],[710,250]],extension_ids:['a','b'],status:'review'}]},
  src,passportScope(record),false);
 const packet=()=>showSupportQuestions(store,record,src,passportScope(record),false);
 const answer=(scope,id,choice,fields={})=>humanReview(store,record,
  {...scope,action:'answer_dimension',question_id:id,choice,operator_confirmed:true,...fields},passportScope(record),{});

 assert.equal((await open(['other'])).status,'QUESTION_SOURCE_NOT_FOUND');
 const issued=await open(['m1','m2']);
 assert.equal(issued.status,'HUMAN_DIMENSION_REQUIRED');
 assert.equal(issued.revision,3);
 const [hole,length]=issued.questions;
 assert.equal(hole.support_review.raw,'4×Ø6');
 assert.equal(hole.support_review.quantity,4);
 assert.equal(hole.support_review.geometry,'unverified');
 assert.deepEqual(hole.answer_choices,['Да','Нет','По чертежу не определить']);
 assert(length.box[0]<=515&&length.box[0]+length.box[2]>=710);
 assert.equal(length.support_review.geometry,'unverified');
 assert.equal((await open(['m1'])).questions[0].id,hole.id);
 assert.equal(record.revision,3);

 assert.equal((await answer(issued.answer_scope,hole.id,'Да',{value:6})).status,'ANSWER_INVALID');
 const result=await answer(issued.answer_scope,hole.id,'Нет');
 assert.equal(result.status,'HUMAN_DECISION_RECORDED');
 assert.equal(result.decision.observation,'does_not_apply');
 assert.equal(result.decision.approval_verified,false);
 assert.equal(result.ready_for_construction,false);
 assert.equal(record.revision,4);
 assert.deepEqual((await packet()).questions.map(q=>q.id),[length.id]);
 assert.equal((await answer(issued.answer_scope,length.id,'Да')).status,'QUESTION_STALE');
 assert.equal(record.revision,4);
 assert.deepEqual(record.ocr.candidates,original.ocr.candidates);
 assert.deepEqual(record.body,original.body);

 record.ocr.candidates[1].text='25';
 assert.equal((await packet()).status,'QUESTION_STALE');
 const refreshed=await open(['m2']);
 assert.notEqual(refreshed.questions[0].id,length.id);
 assert.equal(refreshed.questions[0].support_review.raw,'25');
 assert.equal(record.ocr.managed_reading.history.at(-1).id,length.id);
});
