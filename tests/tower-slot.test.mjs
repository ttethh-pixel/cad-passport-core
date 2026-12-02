import test from 'node:test';
import assert from 'node:assert/strict';
import {describeOperation,validateOperation} from '../mcp/catalog.mjs';

test('tower slot edit requires two typed operands and measured source depth',()=>{
  const id='test_resize_tower_slot';
  const target_ref={document_id:'fixture',revision:10,kind:'operation',id:4};
  const tool_ref={...target_ref,id:3};
  const args={target_ref,tool_ref,expected_floor_z_mm:70,depth_mm:25};
  assert.deepEqual(validateOperation(id,args),args);
  assert.equal(describeOperation(id).status,'experimental_unverified');
  assert.throws(()=>validateOperation(id,{...args,expected_floor_z_mm:'70'}));
  assert.throws(()=>validateOperation(id,{...args,depth_mm:0}));
  assert.throws(()=>validateOperation(id,{...args,tool_ref:{...tool_ref,kind:'face'}}));
});
