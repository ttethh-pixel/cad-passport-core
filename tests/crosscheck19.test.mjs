import test from 'node:test';
import assert from 'node:assert/strict';
import {crosscheck,reviewEvidence} from '../mcp/vision/crosscheck.mjs';
import {shapeDraft} from '../mcp/vision/shape.mjs';
const draft={description:'пластина',datum:'центр',size_mm:[36,36,7],ops:[['block',36,36,7]],views:[{id:'A',kind:'view',reviewed:true}]};
test('Independent dimensions distinguish rotation, wrong envelope and contradictory material',()=>{
 const codes=r=>crosscheck(draft,r).map(x=>x.code);
 assert.deepEqual(codes({}),[]);
 assert.deepEqual(codes({size_mm:[36,7,36]}),['CHECK_AXIS_ORDER']);
 assert.deepEqual(codes({size_mm:[36,36,5],through_bore:true,nonrectangular_outline:true,stepped:true}),['CHECK_OVERALL_DIMENSIONS','CHECK_THROUGH_BORE','CHECK_STEP','CHECK_OUTLINE']);
 assert.throws(()=>codes({size_mm:[1,2,-3]}),/positive/);
 assert.equal(crosscheck({...draft,ops:[['ring',36,25,7]]},{through_bore:false})[0].code,'CHECK_SOLID_SECTION');
});
test('Conflicting anchors remain candidates and cannot promote a parameter',()=>{
 const record={audit:{},source:{width:320,height:200},body:{features:[],passport:{views:[]}},ocr:{candidates:['36','36','7'].map((text,i)=>({text,id:'m'+i,role:'size',box:[30+i*50,20,16,10]}))}};
 const g={views:[{id:'A',box:[0,0,320,200]}],segments:[],circles:[],arcs:[]};
 const q=shapeDraft(record,g,draft),initial=JSON.stringify(q);
 const a=reviewEvidence(record,{},g,draft,q,{},0,1);
 assert.equal(a.total,3);assert.equal(a.next_offset,1);
 assert.deepEqual(a.items[0].candidates.map(x=>x.ref),['m0','m1']);
 assert.equal(a.items[0].candidates[0].anchors,undefined);
 assert.equal(JSON.stringify(q),initial);
 assert.throws(()=>reviewEvidence(record,{},g,draft,q,{},0,17),/page/);
});
