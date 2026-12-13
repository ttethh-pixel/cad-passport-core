import test from 'node:test';
import assert from 'node:assert/strict';
import {expand114,guardRescue114,recoverable114} from '../mcp/vision/recovery114.mjs';
const draft={size_mm:[30,30,10],ops:[['block',30,30,10],['hole',3,40,10]]};
const audit={blocked:true,blockers:['WALL_NO_CUT']};
test('only allow review for isolated hole blockers',()=>{
 assert.ok(recoverable114(draft,audit));
 assert.equal(recoverable114(draft,{...audit,blockers:['WALL_DEPTH','WALL_SPLIT']}),false);
 assert.equal(recoverable114({...draft,ops:[...draft.ops,['boss']]},audit),false);
});
test('never recover to stock or a blocked original',()=>{
 const result={candidates:['draft','stock','alternative'].map(origin=>({origin,ops:origin==='stock'?draft.ops.slice(0,1):draft.ops,
 preview:{status:'review'},guard:{blocked:false,reasons:[],warnings:[]}}))};
 guardRescue114(result,draft,audit);
 assert.deepEqual(result.candidates.map(x=>x.guard.blocked),[true,true,false]);
 assert.equal(result.candidates[2].guard.review_only,true);
});
test('short response cannot lose operations or infer truncated rows',()=>{
 const short={size_mm:[3,3,6],stations:[[0,3,0],[6,3,0]],cuts:[['hole',1,0,0]],unresolved:[]};
 assert.deepEqual(expand114(JSON.stringify(short)).ops,[['turn',short.stations],...short.cuts]);
 for(const item of [{...short,ops:[]},{...short,stations:[[0,3,0],[6,3]]},{...short,cuts:null}])
  assert.equal(expand114(JSON.stringify(item)),null);
 assert.equal(expand114('{"stations":['),null);
});
