import assert from 'node:assert/strict';
import test from 'node:test';
import {answerDimensionBatch,evidenceKey} from '../mcp/vision/human-review.mjs';

function fixture(){
 const questions=['x','z'].map(name=>({id:name,parameter:'f1.'+name,box:[0,0,30,30],options:[],unit:'mm',
  drawing_id:'sheet',source_sha256:'sha',decisions:[]}));
 const r={drawing_id:'sheet',revision:2,source:{sha256:'sha'},body:{features:[],passport:{views:[]}},
  ocr:{candidates:[],managed_reading:{questions}}};
 for(const q of questions)q.evidence_key=evidenceKey(r,q);
 const store={get:async()=>r};
 let verifyCalls=0,answerCalls=0;
 const base={drawing_id:r.drawing_id,revision:2};
 const request={...base,source_sha256:'sha',operator_confirmed:true,answers:[{question_id:'x',choice:'А'},{question_id:'z',choice:'А'}]};
 const call=args=>answerDimensionBatch(store,r,{...request,...args},base,{
  answer:a=>{
   answerCalls++;
   assert.equal(a.revision,r.revision);
   const q=questions.find(q=>q.id===a.question_id);
   q.resolved=a.choice!=='По чертежу не определить';
   q.decisions.push({scope:q.resolved?'binding':'unknown'});
   return {status:q.resolved?'BINDING_VALIDATED':'HUMAN_DECISION_RECORDED',revision:++r.revision,decision:q.decisions.at(-1)};
  },verify:revision=>{
   verifyCalls++;
   assert.equal(revision,r.revision);
   return {ready_for_construction:true,compilation:{accepted:true}};
  }
 });
 return {call,counts:()=>[answerCalls,verifyCalls]};
}

test('one packet can revalidate both fields and perform one ordinary admission check',async()=>{
 const {call,counts}=fixture();
 const result=await call();
 assert.equal(result.status,'ANSWERS_VERIFIED');
 assert.equal(result.revision,4);
 assert.equal(result.compilation.accepted,true);
 assert.deepEqual(counts(),[2,1]);
});

test('stale packets, foreign IDs or fields never write and unknown does not authorize construction',async()=>{
 const {call,counts}=fixture();
 assert.equal((await call({revision:1})).status,'QUESTION_BATCH_STALE');
 assert.equal((await call({answers:[{question_id:'foreign',choice:'А'}]})).status,'QUESTION_BATCH_STALE');
 assert.equal((await call({answers:[{question_id:'x',parameter:'f1.z',choice:'А'}]})).status,'QUESTION_BATCH_INVALID');
 assert.equal((await call({operator_confirmed:false})).status,'OPERATOR_CONFIRMATION_REQUIRED');
 assert.deepEqual(counts(),[0,0]);
 const held=await call({answers:[{question_id:'x',choice:'А'},{question_id:'z',choice:'По чертежу не определить'}]});
 assert.equal(held.ready_for_construction,false);
 assert.deepEqual(held.remaining,[{question_id:'z',parameter:'f1.z',decision:'unknown'}]);
 assert.deepEqual(counts(),[2,0]);
});
