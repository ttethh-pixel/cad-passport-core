import test from 'node:test';
import assert from 'node:assert/strict';
import {turnReview,turnBrief} from '../mcp/vision/turn112.mjs';

const intervals=[
 {start_px:110,end_px:188,outer_diameter_px:46},
 {start_px:191,end_px:270,outer_diameter_px:52},
 {start_px:272,end_px:350,outer_diameter_px:46}
];
const sheet={axial:{hypotheses:[{operation:'turn',intervals,from:'left'}]}};
const draft=(stations,size_mm=[30,30,50])=>({ops:[['turn',stations]],size_mm});
const profile=[[-25,20,0],[-5,20,0],[-5,30,0],[10,30,0],[10,20,0],[25,20,0]];
function fails(d,code,s){
 const r=turnReview(s,d);
 assert.equal(r.blocked,true);
 assert.ok(r.checks.some(c=>c.code===code&&c.blocking),JSON.stringify(r));
 assert.ok(r.advice.includes('JSON'));
}

test('turn prepass leaves unrelated stock alone and never rewrites a draft',()=>{
 const d={ops:[['block',30,40,10],['hole',3,0,0]]};
 assert.deepEqual(turnReview(sheet,d),{checks:[],blocked:false,advice:''});
 const valid=draft(profile,{x:30,Y:30,z:50}),before=structuredClone(valid);
 assert.deepEqual(turnReview(sheet,valid),{checks:[],blocked:false,advice:''});
 assert.deepEqual(valid,before);
 assert.equal(turnBrief({}),'');
});
test('raster and vector evidence give qualitative prompts, without coordinates',()=>{
 for(const s of [sheet,{axial:{hypotheses:[{operation:'turn',evidence:[{intervals}]}]}}]){
  assert.match(turnBrief(s),/шире → уже/);
  assert.doesNotMatch(turnBrief(s),/110|188|191|270|350/);
  for(const origin of [110,0]){
   const copied=intervals.map(p=>[p.start_px-origin,p.end_px-origin,p.outer_diameter_px]);
   fails(draft(copied,[350-origin,350-origin,162]),'TURN_PIXELS',s);
  }
 }
});
test('operation schema errors are explicit',()=>{
 for(const ops of [[['revolved',profile]],[{type:'turn',stations:profile}],['turn',profile],
  [['block',4,6,8],['turn',profile]],[['turn',profile],['turn',profile]]]){
  fails({ops},'TURN_SCHEMA');
 }
 for(const s of [null,[],[[0,30,0]],Array(41).fill([0,30,0]),[[0,30,0],[50,30]],[[0,30,0],[50,NaN,0]]]){
  fails(draft(s),'TURN_ROWS');
 }
});
test('no material at a station, invalid order, shoulder and envelope mismatch',()=>{
 for(const d of [-1,30,31])fails(draft([[0,30,0],[50,30,d]]),'TURN_DIAMETERS');
 fails(draft([[20,30,0],[10,30,0]]),'TURN_ORDER');
 fails(draft([[0,30,20],[20,30,20],[20,20,0],[50,20,0]]),'TURN_SHOULDER');
 fails(draft([[0,30,0],[0,20,0],[50,20,0]]),'TURN_SHOULDER');
 fails(draft(profile,[30,50,30]),'TURN_ENVELOPE');
});
test('a valid cone or named catalogue values cannot be rejected by a raster hint',()=>{
 const cone=turnReview(sheet,draft([[0,15,5],[50,30,10]]));
 assert.equal(cone.blocked,false);
 assert.equal(cone.checks[0].code,'TURN_STEPS');
 const linked=turnReview(sheet,draft([[0,'L72',0],[50,'L72',0]]));
 assert.equal(linked.blocked,false);
 assert.equal(linked.checks[0].code,'TURN_REFERENCES');
});
