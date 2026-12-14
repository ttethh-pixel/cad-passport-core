import assert from 'node:assert/strict';
import test from 'node:test';
import {bindHole144} from '../scripts/pilot-144/bind-hole.mjs';

const evidence=[
 {ref:'full-x',op:1},{ref:'full-y',op:1},{ref:'thickness',op:1,view:'face'},
 {ref:'bore',op:2},{ref:'from-x',op:2},{ref:'from-y',op:2}
].map(e=>({view:'plan',checked:true,...e}));
const draft={datum:{center:[0,0,0],axes:['X','Y','Z']},size_mm:[70,40,12],ops:[['block',70,40,12],['hole',8,0,0]],
 evidence,unresolved:['Check the unread note.']};
const x={axis:'x',from:'max',offset_ref:'from-x',overall_ref:'full-x',expression:['sub',['half','full-x'],'from-x']};
const y={axis:'y',from:'min',offset_ref:'from-y',overall_ref:'full-y',expression:['sub','from-y',['half','full-y']]};
const proof={leader:{segment_id:'s1'},view_id:'plan',callout_ref:'bore',diameter_mm:8,coordinates:[x,y],
 stock_projection:{thickness_ref:'thickness',pair:{feature_id:'f1',axis:'X',first:{view_id:'plan'},second:{view_id:'face'}}}};
const review={from_x:'max',from_y:'min',through:true,common_width:true};

test('controlled binding carries sources, signs and an independent projection into the existing draft',()=>{
 const bound=bindHole144(draft,proof,review);
 assert.deepEqual(bound.ops,[['block','full-x','full-y','thickness'],
  ['hole','bore',['sub',['half','full-x'],'from-x'],['sub','from-y',['half','full-y']]]]);
 assert.deepEqual(bound.evidence.slice(4).map(r=>[r.ref,r.parameter]),[
  ['from-x','cx_1'],['full-x','cx_0_0'],['from-y','cy_0'],['full-y','cy_1_0']]);
 assert.deepEqual(bound.pairs,[proof.stock_projection.pair]);
 assert.deepEqual(bound.constraints.map(rule=>rule.refs),[
  ['f2.cx_1','f2.diameter','f1.x'],['f2.cy_0','f2.diameter','f1.y']]);
 assert.deepEqual(bound.unresolved,draft.unresolved);
 assert.deepEqual(draft.ops[1],['hole',8,0,0]);
});

test('declined context, missing source and changed radius remain unresolved',()=>{
 assert.equal(bindHole144(draft,proof,{...review,from_x:'min'}),null);
 assert.equal(bindHole144(draft,proof,{...review,through:false}),null);
 assert.equal(bindHole144({...draft,datum:{center:[5,0,0]}},proof,review),null);
 assert.equal(bindHole144(draft,{...proof,leader:null},review),null);
 assert.equal(bindHole144(draft,{...proof,diameter_mm:9},review),null);
 assert.equal(bindHole144({...draft,evidence:evidence.slice(0,-1)},proof,review),null);
 assert.equal(bindHole144({...draft,ops:[...draft.ops,['hole',8,0,0]]},proof,review),null);
});
