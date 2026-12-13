import test from 'node:test';
import assert from 'node:assert/strict';
import {anchoredProfile,screenVariants,operationLocks,keepBindings} from '../mcp/vision/correction193.mjs';
test('retain only evidence attached to the locked operation',()=>{
 const draft={ops:[['box',1,2,3]],datum:{x:0},evidence:[{op:1,ref:'A'},{op:1,ref:'B'}]};
 const result=keepBindings(draft,{ops:structuredClone(draft.ops)},[{op:0,ref:'A'}]);
 assert.deepEqual(result.evidence,[draft.evidence[0]]);
 assert.notEqual(result.ops[0],draft.ops[0]);
 assert.deepEqual(result.datum,draft.datum);
});
import {selectedDraft,variantId} from '../mcp/vision/reconstruct.mjs';

const stock=['profile',5,[[-25,-9.99],[25,-9.99],[25,9.99],[-25,9.99]]];
const plan={source_view:'v1',axes:['X','Y'],box:[50,20,500,200]};
const marks=[{candidate_id:'A',ref:'A',kind:'linear',unit:'mm',field:'value',value:20}];
const graph={conflicts:[],edges:[{id:'A',flags:[],view_id:'v1',mm:20,line:{
 axis:'y',extensions:['left','right'],arrow_evidence:[true,true],anchors:[[600,20],[600,220]]}}]};
test('two extension lines select actual levels of the matching XY outline',()=>{
 const r=anchoredProfile(stock,plan,graph,marks,10);
 assert.equal(r.applied.length,1);
 assert.equal(r.stock[2][0][1],-10);
 assert.equal(stock[2][0][1],-9.99);
});
test('no snap with conflict, unknown anchor, scale, unmatched mark, or competing level',()=>{
 for(const change of [
  g=>g.conflicts.push({ids:['A','B']}),g=>g.edges[0].flags.push('CHECK_VIEW'),
  g=>g.edges[0].line.arrow_evidence[1]=false,g=>g.edges[0].view_id='other',
  g=>g.edges[0].line.anchors[0][1]=70,g=>g.edges[0].line.extensions[1]='left']){
  const g=structuredClone(graph);change(g);
  assert.equal(anchoredProfile(stock,plan,g,marks,10).applied.length,0);
 }
 assert.equal(anchoredProfile(stock,plan,graph,marks,1).applied.length,0);
 assert.equal(anchoredProfile(stock,plan,graph,[],10).applied.length,0);
});
test('variant veto applies even to a caller providing the exact id',()=>{
 const src={ops:[['block',50,20,5],['hole',3,0,0]],size_mm:[50,20,5]};
 const c=(origin,ops,score)=>({origin,ops,preview:{status:'review',warnings:[],score}});
 const dropped=c('stock',[stock],1);
 const result={candidates:[c('draft',src.ops,.5),dropped],summary:{stock_to_check:stock},scaling:{candidate_mm:src.size_mm}};
 const sheet={drawing_id:'x',revision:2};
 screenVariants(result,src,[{op:1,ref:'hole'}]);
 assert.ok(dropped.guard.blocked);
 assert.equal(result.summary.stock_to_check,undefined);
 assert.throws(()=>selectedDraft(sheet,src,result,variantId(sheet,dropped)),/VARIANT_BLOCKED/);
});
test('a better contour can be proposed but a confirmed base is locked',()=>{
 const src={ops:[['block',50,20,5],['hole',3,0,0]],size_mm:[50,20,5]};
 const better={origin:'outline_with_operations',ops:[['profile',5,[[-25,-10],[25,-10],[25,10],[-21,10],[-25,6]]],src.ops[1]],preview:{status:'review',warnings:[],score:.99}};
 const result={candidates:[{origin:'draft',ops:src.ops,preview:{status:'review',warnings:[],score:.7}},better],summary:{},scaling:{candidate_mm:src.size_mm}};
 assert.equal(screenVariants(result,src,[]),better);
 const locks=operationLocks({links:[{confirmed:true,parameter:'f1.x',ref:'A'},{confirmed:false,parameter:'f2.diameter'}]});
 assert.deepEqual(locks,[{op:0,ref:'A'}]);
 assert.equal(screenVariants(result,src,locks),null);
 assert.ok(better.guard.reasons.includes('CONFIRMED_OPERATION_CHANGED'));
});
