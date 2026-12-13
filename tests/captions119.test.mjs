import test from 'node:test';
import assert from 'node:assert/strict';
import {captions119} from '../mcp/vision/captions119.mjs';
test('Caption review skips dimension chains, off-centre and competing labels',()=>{
 const report={parallel118:{},views:[{id:'P1',box:[10,10,300,90]}]};
 const labels=[[130,120,50,10],[200,120,40,10],[130,170,60,12],[30,140,40,10],[130,210,40,10]]
   .map((box,id)=>({box,id}));
 const proposal=captions119(report,labels);
 assert.deepEqual(proposal.candidates[0].labels,[labels[2]]);
 assert.equal(proposal.review_only,true);
 assert.equal(captions119({...report,parallel118:null},labels),undefined);
 assert.equal(captions119({...report,layout_candidates:[{status:'candidate'}]},labels),undefined);
});
