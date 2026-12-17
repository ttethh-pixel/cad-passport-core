import test from 'node:test';
import assert from 'node:assert/strict';
import {catalogue,shapeDraft} from '../mcp/vision/shape.mjs';
import {compareNative} from '../mcp/vision/compare.mjs';
import {createRequire} from 'node:module';
const {PNG}=createRequire(new URL('../mcp/package.json',import.meta.url))('pngjs');
const record={audit:{},source:{width:300,height:300},body:{passport:{views:[]}},ocr:{candidates:['Ø72','15','6×Ø4 THRU PCD Ø54','Ø12↧7'].map((text,i)=>({text,id:'m'+(i+1),role:'size',box:[20*i,30,10,10]}))}};
const g={views:[{id:'A',box:[0,0,300,300]}]};
const base={description:'фланец',datum:'торец',views:[{id:'A',kind:'view',reviewed:true}],size_mm:[72,72,15],
 ops:[['cylinder','m1','m2'],['pattern','m3',0,0,'m3.count','m3.pcd'],['blind','m4',0,0,'m4.depth','max']]};
test('catalogue separates hole count, depth, PCD and generates unique references',()=>{
 const items=catalogue(record);
 assert.deepEqual(items.map(x=>x.value),[72,15,4,6,54,12,7]);
 assert.deepEqual(items.filter(x=>x.through).map(x=>x.ref),['m3']);
 const q=shapeDraft(record,g,base);
 assert.deepEqual(q.body.features.map(f=>f.id),['f1','f2','f3']);
 assert.equal(q.plan.hole_count,7);assert.equal(q.plan.accepted,false);
 assert.ok(q.problems.some(x=>x.code==='CHECK_ANCHOR'));
 assert.equal(q.body.passport.engineering.rejected_rules[0].rule.kind,'blind_depth');
 const evidence=items.map(t=>({op:t.ref.startsWith('m4')?3:t.ref.startsWith('m3')?2:1,ref:t.ref,checked:true,view:'A',locator:'стенки на разрезе'}));
 const bound=shapeDraft(record,g,{...base,evidence});
 assert.equal(bound.problems.length,0);assert.equal(bound.body.passport.engineering.constraints[0].kind,'blind_depth');
 assert.deepEqual(bound.plan.issues,[]);
});
test('numeric guesses remain unresolved even with an exact candidate and invalid references fail',()=>{
 const q=shapeDraft(record,g,{...base,ops:[['cylinder',72,15]]});
 assert.ok(q.problems.some(x=>x.code==='CHECK_LITERAL'));assert.equal(q.plan.accepted,false);
 assert.throws(()=>shapeDraft(record,g,{...base,ops:[['cylinder','wrong','m2']]}),/UNKNOWN_DIMENSION/);
 assert.throws(()=>shapeDraft(record,g,{...base,ops:[['save_document','foo']]}),/UNKNOWN_COMMAND/);
 assert.throws(()=>shapeDraft(record,g,{...base,ops:[['ring',72,15]]}),/ARITY/);
});
test('missing orientation preserves available views but a document change aborts comparison',async()=>{
 const p=new PNG({width:60,height:60});p.data.fill(255);
 const result=await compareNative(p,[],[],{document_id:'doc',expected_revision:1},async a=>{
  if(a.view==='right')throw Error('MODEL_PREVIEW_UNKNOWN_VIEW');
  return {document_id:'doc',revision:1,png:PNG.sync.write(p).toString('base64')};
 });
 assert.equal(result.complete,false);assert.equal(result.matches.length,2);
 assert.equal(result.unavailable[0].view,'right');
 await assert.rejects(()=>compareNative(p,[],[],{document_id:'doc',expected_revision:1},async()=>{throw Error('DOCUMENT_CLOSED')}),/DOCUMENT_CLOSED/);
});

test('explicit through diameter cannot confirm the diameter of a blind operation',()=>{
 const draft={...base,ops:[['cylinder','m1','m2'],['blind','m3',0,0,'m4.depth','max']]};
 draft.evidence=[{op:1,ref:'m1'},{op:1,ref:'m2'},{op:2,ref:'m3'},{op:2,ref:'m4.depth'}]
  .map(e=>({...e,checked:true,view:'A',locator:'located along the corresponding wall'}));
 const result=shapeDraft(record,g,draft);
 assert.ok(result.problems.some(p=>p.detail?.reason==='THROUGH_CALL_OUT_CONFLICT'));
 assert.equal(result.plan.accepted,false);
});
test('Two textual witnesses are accepted without accepting identical or nominal-only entries',()=>{
 const draft={...base,ops:[['cylinder','m1','m2']]};
 const rows=[
  {op:1,ref:'m1',checked:true,view:'A',locator:['левая касательная','правая касательная']},
  {op:1,ref:'m2',checked:true,view:'A',locator:'верхний и нижний торцы'}
 ];
 assert.equal(shapeDraft(record,g,{...draft,evidence:rows}).links[0].confirmed,true);
 for(const locator of [['левая касательная','ЛЕВАЯ КАСАТЕЛЬНАЯ'],['Ø72','m1']]){
  const assessed=shapeDraft(record,g,{...draft,evidence:[{...rows[0],locator},rows[1]]});
  assert.equal(assessed.links[0].confirmed,false);
  assert.equal(assessed.plan.accepted,false);
 }
});
