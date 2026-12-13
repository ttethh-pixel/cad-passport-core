import test from 'node:test';
import assert from 'node:assert/strict';
import {inspectVariants,comparison,materialCodes} from '../mcp/vision/engineering195.mjs';
import {estimateVolume} from '../mcp/vision/volume195.mjs';

const stock=['block',20,20,8],hole=['hole',5,0,0];
const candidate=(id,ops)=>({variant_id:id,origin:id,ops,preview:{score:.81,status:'review'},guard:{warnings:[],blocked:false}});
function review(){
 const result={summary:{unverified_axes:[]},candidates:[
  candidate('draft',[stock,hole]),candidate('stock',[stock]),candidate('other',[stock,hole,['hole',2,6,6]])]};
 const timings={};
 inspectVariants(result,{},timings);
 for(const key of ['retention','volume','internal'])assert.ok(timings[key]>=0);
 return result;
}
test('defer loss of the last hole, retain manual review and immutable guard blocks',()=>{
 const r=review();
 assert.equal(r.candidates[1].guard.review_only,true);
 assert.equal(r.candidates[1].guard.blocked,false);
 assert.deepEqual(comparison(r).variant_ids,['draft','other']);
 assert.deepEqual(comparison(r,{features:false}).variant_ids,['draft','stock','other']);
 r.candidates[2].guard.blocked=true;
 assert.deepEqual(comparison(r).variant_ids,['draft']);
});
test('material ratio does not confuse a scale change with a cut',()=>{
 const v=estimateVolume([stock]);
 assert.deepEqual(materialCodes(estimateVolume([['block',40,40,16]]),v),[]);
 assert.ok(materialCodes(estimateVolume([stock,['hole',15,0,0]]),v).includes('CHECK_MATERIAL_FRACTION'));
 assert.deepEqual(materialCodes({status:'unsupported'},v),[]);
});
test('only request a fragment when evidence warrants it, and never hide all options',()=>{
 const r=review();
 assert.equal(comparison(r).recheck,null);
 r.summary.unverified_axes=['Y'];
 assert.equal(comparison(r).recheck.axis,'Y');
 for(const c of r.candidates){
  c.engineering.internal={risk:true,codes:['INNER_DEPTH']};
 }
 const q=comparison(r);
 assert.equal(q.all_disputed,true);
 assert.equal(q.recheck.axis,'Z');
 assert.deepEqual(q.variant_ids,['draft','stock','other']);
 assert.equal(comparison({summary:{},candidates:[]}).all_disputed,false);
});
test('a lone draft with an unresolved dimension must compete again',()=>{
 const r=review();
 r.candidates.pop();
 assert.deepEqual(comparison(r).variant_ids,['draft']);
 r.summary.unverified_axes=['Z'];
 const q=comparison(r);
 assert.equal(q.all_disputed,true);
 assert.deepEqual(q.variant_ids,['draft','stock']);
 assert.equal(q.recheck.axis,'Z');
});
test('distinguish a null cut from an unconfirmed loss even if every option is disputed',()=>{
 const r=review();
 r.candidates[0].guard.blocked=true;
 r.candidates[2].engineering.volume_codes=['CHECK_ZERO_CHANGE'];
 const q=comparison(r);
 assert.deepEqual(q.variant_ids,['stock']);
 assert.deepEqual(q.deferred.map(x=>x.variant_id),['other']);
 assert.equal(q.all_disputed,true);
 r.candidates[1].engineering.volume_codes=['CHECK_EMPTY_RESULT'];
 assert.equal(comparison(r).variant_ids.length,2);
});
