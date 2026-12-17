import test from 'node:test';
import assert from 'node:assert/strict';
import {ledger,semantic} from '../mcp/vision/coverage.mjs';
import {catalogue} from '../mcp/vision/shape.mjs';
import {repairReadClaim} from '../mcp/vision/claim-repair.mjs';

function setup(){
 const box=[20,10,12,8],otherBox=[40,14,12,8],viewBox=[0,0,100,100];
 const claim={id:'read-width',refs:['L1'],kind:'scalar',origin:'read',value:17};
 const map={sha256:'sheet',complete:true,claims:[claim],evidence:[],
  labels:[{id:'L1',box,zone:'z1'},{id:'L7',box:otherBox,zone:'z1'}],
  zones:[{id:'z1',raw_box:viewBox,view_id:'V1',status:'read',inspection:{source_sha256:'sheet'}}]};
 const r={drawing_id:'drawing',revision:6,source:{sha256:'sheet'},body:{features:[
  {id:'stock',view_ids:['V1'],parameters:{x:{candidate_ids:['m1'],status:'confirmed',value:17,unit:'mm'}}}
 ],passport:{views:[{id:'V1',kind:'view',reviewed:true,box:viewBox}],engineering:{size_mm:[17,20,2]}}},
 ocr:{candidates:[{id:'m1',text:'17',role:'size',kind:'linear',box},{id:'m7',text:'17',role:'location',kind:'linear',box:otherBox}],
  managed_reading:{coverage:map}}};
 const proof={view_id:'V1',leader:{},stock_projection:{pair:{second:{view_id:'V2'}}},bore_projection:{},
  coordinates:[{axis:'x',overall_ref:'m1',supports:{overall:[[20,14],[60,14]]}}]};
 const check=async()=>({proofs:{plate:proof},bindings:[],analysis:{edges:[]}});
 const input={drawing_id:'drawing',source_sha256:'sheet',revision:r.revision,claim_id:claim.id};
 return {r,claim,map,proof,check,input};
}

test('read claim recovers the exact prior label and remains pending when its geometry changes',async()=>{
 const {r,claim,map,check,input}=setup();
 const original=structuredClone(claim),candidates=structuredClone(r.ocr.candidates);
 let writes=0;
 const store={addModelReadings:async(id,rev,rows,{readingSession})=>{
  assert.equal(id,r.drawing_id);assert.equal(rev,r.revision);assert.deepEqual(rows,[]);
  r.ocr.managed_reading=readingSession;r.revision++;writes++;
  return {revision:r.revision};
 }};
 const go=a=>repairReadClaim(store,r,a,{revision:r.revision,ready_for_construction:false},ledger(r,r.ocr.managed_reading.coverage),catalogue(r),check);
 assert.deepEqual(semantic(r).map(i=>i.code),['UNPROVED_CLAIM']);
 const after=await go(input);
 assert.equal(after.status,'CLAIM_LINK_REPAIRED');
 assert.equal(after.source_ref,'m1');
 assert.equal(after.ready_for_construction,false);
 assert.deepEqual(after.repair.before,original);
 assert.deepEqual(r.ocr.candidates,candidates);
 assert.deepEqual(map.claims,[original]);
 assert.deepEqual(semantic(r),[]);
 assert.equal((await go({...input,revision:r.revision})).cached,true);
 assert.equal((await go(input)).status,'CLAIM_CONTEXT_STALE');
 assert.equal(writes,1);
 r.body.passport.engineering.size_mm[0]=18;
 assert.deepEqual(semantic(r),[{code:'UNPROVED_CLAIM',id:claim.id,reason:'CLAIM_PROOF_CHANGED'}]);
});

test('foreign position, value mismatch, calculations and unreviewed view cannot recover a claim',async()=>{
 for(const [mutate,expected] of [
  [({claim})=>{claim.refs=['L7']},'CLAIM_SUPPORT_REQUIRED'],
  [({claim})=>{claim.value=14},'CLAIM_VALUE_OR_KIND_MISMATCH'],
  [({claim})=>{claim.origin='computed';claim.refs=['circle1']},'CLAIM_REPAIR_UNSUPPORTED'],
  [({claim})=>{claim.kind='diameter'},'CLAIM_VALUE_OR_KIND_MISMATCH'],
  [({input})=>{input.source_sha256='foreign'},'CLAIM_CONTEXT_STALE'],
  [({r})=>{r.body.passport.views[0].reviewed=false},'CLAIM_VIEW_MISMATCH'],
 ]){
  const f=setup();mutate(f);
  const {r,input,map,check}=f;
  const result=await repairReadClaim({addModelReadings:()=>assert.fail('unexpected write')},r,input,{},ledger(r,map),catalogue(r),check);
  assert.equal(result.status,expected);
 }
});
