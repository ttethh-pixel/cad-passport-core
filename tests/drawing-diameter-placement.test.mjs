import test from 'node:test';
import assert from 'node:assert/strict';
import {describeOperation,validateOperation} from '../mcp/catalog.mjs';

test('diameter placement requires native identifiers and a bounded local anchor',()=>{
  const id='adjust_drawing_outer_diameter';
  const args={view_id:'0x3000001',object_id:'0x4000002',angle_deg:135,offset_mm:36};
  assert.deepEqual(validateOperation(id,args),args);
  assert.equal(describeOperation(id).result_kind,'document');
  assert.equal(describeOperation(id).status,'experimental_unverified');
  assert.throws(()=>validateOperation(id,{...args,view_id:'end view'}),/NATIVE_IDS/);
  assert.throws(()=>validateOperation(id,{...args,object_id:'40'}),/NATIVE_IDS/);
  assert.throws(()=>validateOperation(id,{...args,angle_deg:360}));
  assert.throws(()=>validateOperation(id,{...args,offset_mm:0}));
});
