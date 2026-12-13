import test from 'node:test';
import assert from 'node:assert/strict';
import {estimateVolume} from '../mcp/vision/volume195.mjs';
import {retention} from '../mcp/vision/retain195.mjs';
const a=[['block',42,30,4],['pad',8,-9,0,5,'max'],['pad',6,9,0,3,'max'],['hole',2,9,0]];
test('separate circular additions start at stock and bore crosses only local material',()=>{
 const v=estimateVolume(a);
 assert.ok(Math.abs(v.volume_mm3-(42*30*4+Math.PI*(16*5+9*3-7)))<.1);
 assert.equal(retention(a,a).risk,false);
 assert.equal(retention(a,[a[0],a[1],a[3]]).risk,true);
 assert.equal(retention(a,[a[0],a[1],['pad',6,9,0,3,'min'],a[3]]).risk,true);
});
