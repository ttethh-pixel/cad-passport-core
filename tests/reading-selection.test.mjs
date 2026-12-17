import {test} from 'node:test';
import assert from 'node:assert/strict';
import {evidenceKey,selectReading,unresolved} from '../mcp/vision/human-review.mjs';
import {effectiveReadings} from '../mcp/reading-source.mjs';
import {review} from '../mcp/vision-sweep.mjs';

function fixture(){
 const viewBox=[0,0,100,100],box=[10,40,15,10];
 const support={ref:'offset',view_id:'V1',axis:'y',source_box:box,datum_endpoint_px:[5,92],centre_endpoint_px:[5,20],
  extensions:['datum','centre'],scale_sources:['height','width'],px_per_mm:6};
 const original={id:'offset',text:'17',role:'location',kind:'linear',box};
 const scales=[{id:'height',text:'20',role:'size',kind:'linear',box:[70,40,15,10]},
  {id:'width',text:'16',role:'size',kind:'linear',box:[35,15,15,10]}];
 const question={id:'q',drawing_id:'drawing',source_sha256:'sha',parameter:'draft.offset.offset',view_id:'V1',box:viewBox,
  unit:'mm',options:[{id:'offset'}],operator_review:support,
  decisions:[{scope:'source_observation',ref:'offset',unit:'mm',value:12,confirmation:'operator_reported'}]};
 const response={question_id:'q',source_ref:'offset',source_sha256:'sha',view_id:'V1',box,text:'12',role:'location',
  kind:'linear',review_only:true};
 const coverage={sha256:'sha',complete:true,zones:[{id:'z',view_id:'V1',raw_box:viewBox,status:'read',inspection:{source_sha256:'sha'}}],
  labels:[{id:'L1',box}],responses:{L1:response}};
 const session={questions:[question],coverage};
 const r={drawing_id:'drawing',revision:9,source:{sha256:'sha',width:100,height:100},
  body:{features:[],candidate_ids:['offset','height','width'],passport:{views:[],steps:[],gaps:[]}},
  ocr:{candidates:[original,...scales],managed_reading:session}};
 question.evidence_key=evidenceKey(r,question);
 const input={drawing_id:r.drawing_id,source_sha256:r.source.sha256,revision:r.revision,question_id:'q',label_id:'L1',ref:'offset'};
 const recheck=async()=>({
  reading_conflicts:[support],items:[{ref:'offset',kind:'linear',field:'value',unit:'mm',value:17,box}],
 });
 return {r,input,recheck,question,response,coverage};
}

test('a selected reading preserves raw readings and carries both observations forward without admission',async()=>{
 const {r,input,recheck}=fixture();
 const raw=structuredClone(r.ocr.candidates);
 const texts=()=>effectiveReadings(r).map(c=>c.text);
 let saves=0;
 const store={save:async({drawing_id,expected_revision,...body},_,{readingSession})=>{
  assert.equal(drawing_id,r.drawing_id);
  assert.equal(expected_revision,r.revision);
  r.body=body;
  r.ocr.managed_reading=readingSession;
  r.revision++;
  saves++;
  return {revision:r.revision};
 }};
 const select=arg=>selectReading(store,r,arg,{revision:r.revision,ready_for_construction:false},recheck);
 assert.deepEqual(texts(),['17','20','16']);
 const result=await select(input);
 assert.equal(result.status,'READING_SELECTED');
 assert.equal(result.ready_for_construction,false);
 assert.equal(saves,1);
 assert.deepEqual(r.ocr.candidates,raw);
 assert.deepEqual(texts(),['12','20','16']);
 assert.equal(unresolved(r),null);
 assert.equal(review(r).unbound.includes(result.candidate_id),true);
 assert.equal((await select({...input,revision:r.revision})).cached,true);
 assert.equal(saves,1);
 r.ocr.managed_reading.coverage.zones[0].status='unreadable';
 assert.deepEqual(texts(),['17','20','16']);
 assert.equal(unresolved(r)?.id,'q');
});

test('a conflicting, absent or stale observation cannot choose an active reading',async()=>{
 for(const [change,status] of [
  [({input})=>{input.ref='other-support'},'ANSWER_SUPPORT_MISMATCH'],
  [({input})=>{input.revision--},'READING_SELECTION_STALE'],
  [({input})=>{input.source_sha256='other-sheet'},'READING_SELECTION_STALE'],
  [({question})=>{question.decisions[0].scope='unknown'},'OPERATOR_READING_REQUIRED'],
  [({question})=>{delete question.decisions[0].confirmation},'OPERATOR_READING_REQUIRED'],
  [({coverage})=>{coverage.responses={}},'INDEPENDENT_READING_REQUIRED'],
  [({response})=>{response.text='13'},'READING_SOURCES_CONFLICT'],
  [({coverage})=>{coverage.complete=false},'SUPPORT_REVIEW_REQUIRED'],
  [({r})=>{r.ocr.candidates.pop()},'SUPPORT_REVIEW_REQUIRED'],
 ]){
  const fixtureData=fixture();
  change(fixtureData);
  const {r,input,recheck}=fixtureData;
  const result=await selectReading({save:()=>assert.fail('unexpected write')},r,input,{ready_for_construction:false},recheck);
  assert.equal(result.status,status);
  assert.equal(result.ready_for_construction,false);
 }
});
