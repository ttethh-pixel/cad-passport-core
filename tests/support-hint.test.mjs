import test from 'node:test';
import assert from 'node:assert/strict';
import {supportHint} from '../mcp/vision/coverage.mjs';
test('Штрих внутри текста не является парой геометрических опор',()=>{
 const label=[20,20,70,15],candidate={anchors:[[30,22],[30,32]],extensions:['s',null]};
 const h=supportHint(label,candidate);
 assert.equal(h.anchors,undefined);
 assert.deepEqual(h.rejected_hint.points,candidate.anchors);
 assert.equal(h.rejected_hint.reason,'BOTH_ENDPOINTS_IN_LABEL');
 const external={anchors:[[5,24],[120,24]],extensions:['a','b']};
 assert.deepEqual(supportHint(label,external),external);
 assert.deepEqual(supportHint(label),{});
});
