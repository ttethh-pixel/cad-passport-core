import test from 'node:test';
import assert from 'node:assert/strict';
import {modelScale,stockFor,reconstruct,variantId,selectedDraft,changeReview} from '../mcp/vision/reconstruct.mjs';

test('a matching bore does not conceal a lost bolt pattern or changed thickness',()=>{
 const p=['pattern',4,0,0,6,27];
 const before={size_mm:{z:9,x:34,y:34},ops:[['ring',34,11,9],p]};
 const after={size_mm:[34,34,5],ops:[['cylinder',34,5],['hole',11,0,0]]};
 const changes=changeReview(before,after);
 assert.deepEqual(changes.not_retained,[p]);assert.deepEqual(changes.added,[]);
 assert.deepEqual(changes.changed_axes,[{axis:'Z',from_mm:9,to_mm:5}]);
 assert.equal(changes.warnings.length,2);
});

test('a selected outline is revision-bound, independent and has no inherited approval',()=>{
 const r={drawing_id:'sheet',revision:9},draft={description:'flat part',size_mm:[8,8,4],ops:[['block',8,8,4]],evidence:[{confirmed:true}]};
 const c={origin:'stock',ops:[['block',8,6,4]],preview:{status:'review'}};
 const result={candidates:[c],scaling:{candidate_mm:[8,6,4]}},id=variantId(r,c);
 const proposal=selectedDraft(r,draft,result,id);
 assert.equal(proposal.evidence,undefined);assert.ok(proposal.unresolved.length);
 assert.throws(()=>selectedDraft({...r,revision:10},draft,result,id));
 proposal.ops[0][1]=33;assert.equal(c.ops[0][1],8);
 c.preview.status='unsupported';assert.throws(()=>selectedDraft(r,draft,result,id));
});

test('one physical scale across three dimensions, disputed thickness not silently accepted',()=>{
 const a=modelScale([300,120,60],[50,20,14],6);
 assert.deepEqual(a.extent_estimate_mm,[50,20,10]);
 assert.deepEqual(a.unmatched_axes,['Z']);
 assert.equal(a.source,'provided');
 assert.equal(modelScale([300,120,60],[50,20,14]).source,'draft_longest_side');
 for(const scale of [-1,NaN,Infinity,0])assert.throws(()=>modelScale([300,120,60],[50,20,14],scale));
});
test('profile preserves concavity and maps the sheet Y axis to top-view coordinates',()=>{
 const p=[[12,8],[52,8],[52,16],[20,16],[20,28],[12,28]];
 const a=stockFor({kind:'profile',points_px:p},[20,10,3]);
 assert.deepEqual(a,['profile',3,[[-10,5],[10,5],[10,1],[-6,1],[-6,-5],[-10,-5]]]);
 assert.equal(stockFor({kind:'profile',points_px:p.concat([p[0]])},[20,10,3]),null);
 assert.equal(stockFor({kind:'circle'},[20,10,3]),null);
 assert.deepEqual(stockFor({kind:'circle'},[20,20,3]),['cylinder',20,3]);
});
test('ambiguous layouts provide no guessed stock or dimension',async()=>{
 const report={warnings:[],layout_candidates:[{status:'candidate'},{status:'candidate'}]};
 const r=await reconstruct(null,null,report,{});
 assert.equal(r.summary.status,'insufficient');assert.deepEqual(r.candidates,[]);
});
