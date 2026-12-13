import test from 'node:test';
import assert from 'node:assert/strict';
import {innerReview} from '../mcp/vision/inner195.mjs';

const report={layout_candidates:[{status:'candidate',plan:'top',front:'end'}],
 views:[{id:'top',box:[10,10,100,100]},{id:'end',box:[10,150,100,40]}]};
const stock=['block',50,50,20],hole=['hole',10,0,0];
const rim={view:'top',center:[60,60],radius:10,kind:'blind_bore',
 evidence:[{view:'end',hint:'blind_bore',interval_px:[150,166],floor_segment:'f'}]};
const ctx={report,voids:[rim],ppm:2};
test('a paired floor contradicts through drilling and distinguishes entry and depth',()=>{
 assert.deepEqual(innerReview([stock,hole],ctx).codes,['INNER_FLOOR_VS_THROUGH']);
 assert.deepEqual(innerReview([['ring',50,10,20]],ctx).codes,['INNER_FLOOR_VS_THROUGH']);
 assert.deepEqual(innerReview([stock,['blind',10,0,0,8,'max']],ctx).codes,[]);
 assert.deepEqual(innerReview([stock,['blind',10,0,0,12,'min']],ctx).codes,['INNER_DEPTH','INNER_ENTRY']);
});
test('reverse check needs linked walls and a unique layout, a lone rim is inconclusive',()=>{
 assert.deepEqual(innerReview([stock],ctx).codes,['INNER_UNEXPLAINED_BORE']);
 for(const config of [{...ctx,voids:[{...rim,evidence:[]}]},{...ctx,report:{...report,layout_candidates:report.layout_candidates.concat(report.layout_candidates)}}]){
  assert.equal(innerReview([stock],config).status,'insufficient');
  assert.equal(innerReview([stock,hole],config).risk,false);
 }
});
test('a projected pocket needs two walls and a transverse floor',()=>{
 const pocket=['pocket',4,[[-5,-3],[-5,3],[5,3],[5,-3]],'max'];
 const segments=[{axis:'x',a:[50,166],b:[70,166],layer:'inner'},
  ...[50,70].map(x=>({axis:'y',a:[x,150],b:[x,166],layer:'hidden'}))];
 const review=s=>innerReview([stock,pocket],{report,g:{segments:s},ppm:2});
 assert.deepEqual(review(segments).codes,['INNER_DEPTH']);
 assert.equal(review(segments.slice(0,2)).risk,false);
 assert.equal(review(segments.map(s=>({...s,layer:'dimension'}))).status,'insufficient');
});
test('project the individual drills of a circular array and ignore a possible exterior',()=>{
 const voids=[{...rim,center:[80,60]},{...rim,center:[40,60],kind:'unknown',evidence:[{view:'end',barrier_segment:'b'}]},
  {...rim,alternatives:['outer_profile']}];
 const r=innerReview([stock,['pattern',10,0,0,2,20]],{...ctx,voids});
 assert.equal(r.checks.length,2);
 assert.deepEqual(r.codes,['INNER_FLOOR_VS_THROUGH','INNER_BARRIER']);
 assert.equal(r.omitted.length,0);
});
test('solid hatch across an apparent bore is a warning, blank paper is not',()=>{
 const src={width:120,height:210,data:new Uint8Array(120*210*4).fill(255)};
 const inspect=()=>innerReview([stock,hole],{report,ppm:2,src});
 assert.equal(inspect().risk,false);
 for(let y=150;y<190;y++)for(let x=50;x<=70;x++){
  if(x===50||x===70||(x+y)%7===0)src.data.fill(0,(120*y+x)*4,(120*y+x)*4+3);
 }
 assert.deepEqual(inspect().codes,['INNER_SOLID_VS_CUT']);
});
