import test from 'node:test';
import assert from 'node:assert/strict';
import {structural117,checkReplacement117} from '../mcp/vision/schema117.mjs';
test('reject a flat or malformed repair before compilation',()=>{
 for(const ops of [['hole',1,0,0],[],[['ring',20,10]],[['block',30,40,5],['pocket',1,[[3,4]],'max']],[['cylinder',12,8],['pattern',1,0,0,3,0]]])
  assert.ok(structural117({ops}));
});
test('preserve a conflicting stock until verified and allow a local repair',()=>{
 const base=['block',40,30,4],before={ops:[base,['cylinder',8,6]]};
 assert.equal(structural117(before).code,'STOCK_ORDER');
 assert.equal(checkReplacement117({ops:[['cylinder',8,6]]},before).code,'BASE_REMOVED');
 assert.equal(checkReplacement117({ops:[base,['pad',8,0,0,6,'max'],['hole',2,0,0]]},before),undefined);
 assert.equal(structural117({ops:[['ring',15,4,2],['pattern',1,0,0,4,10]]}),undefined);
});
