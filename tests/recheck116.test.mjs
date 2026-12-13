import test from 'node:test';
import assert from 'node:assert/strict';
import {coverage116,repairTask116,repair116} from '../mcp/vision/recheck116.mjs';
import {wall113} from '../mcp/vision/wall113.mjs';

test('Unassigned drawing cluster is flagged while known projections are masked',()=>{
 const src={width:256,height:256,data:Buffer.alloc(256*256*4,255)};
 const sheet={roles:{layout:{status:'candidate',front:'a',side:'b',plan:'c'}},
  material:{views:['a','b','c'].map((id,i)=>({id,box:[i*80,2,65,70]}))}};
 assert.equal(coverage116(sheet,src).advice,'');
 for(const y of [10,125])for(let i=0;i<=48;i++)for(const [u,v] of [[i,0],[0,i],[48,i],[i,48]]){
  const k=4*((y+v)*256+8+u);src.data.fill(0,k,k+3);
 }
 assert.equal(coverage116(sheet,src).check.length,1);
 assert.equal(coverage116({},src).incomplete,true);
});
test('One local correction preserves every other operation and unresolved notes',()=>{
 const plan={ops:[['block',30,30,9],['pocket',2,[[2,2]],'max'],['hole',1,-5,-5]],unresolved:['base']};
 const audit={blocked:true,wall:wall113(plan),advice:'Check perimeter'};
 const task=repairTask116(plan,audit);
 assert.equal(task.op,2);
 const row=['pocket',2,[[2,2],[2,4],[4,4],[4,2]],'max'];
 const corrected=repair116(plan,task,{op:2,row,ops:[]});
 assert.deepEqual(corrected,{...plan,ops:[plan.ops[0],row,plan.ops[2]]});
 assert.equal(plan.ops[1][2].length,1);
 for(const a of [{op:1,row},{op:2,row:null},{op:2,row:['hole',1,0,0]},{op:2,row:['pocket',22,row[2],'max']}])
  assert.equal(repair116(plan,task,a),undefined);
 audit.wall.issues.push({op:3});
 assert.equal(repairTask116(plan,audit),undefined);
});

test('Unconfirmed experiments require explicit opt-in',async()=>{
 const saved=process.env.TFLEX_STUDY_116;
 try{
  for(const [key,want] of [['',false],['unknown',false],['local',false],['grid',true],['combined',true]]){
   process.env.TFLEX_STUDY_116=key;
   const {enabled116}=await import('../mcp/vision/recheck116.mjs?test='+key);
   assert.equal(enabled116('grid'),want);
   assert.equal(enabled116('unknown'),false);
  }
 }finally{
  if(saved===undefined)delete process.env.TFLEX_STUDY_116;
  else process.env.TFLEX_STUDY_116=saved;
 }
});
