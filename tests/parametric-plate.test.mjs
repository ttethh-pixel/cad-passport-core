import test from 'node:test';
import assert from 'node:assert/strict';
import {describeOperation,validateOperation} from '../mcp/catalog.mjs';

test('parametric plate profile and edit keep separate typed references',()=>{
  const profile='create_parametric_plate_profile';
  const edit='test_edit_parametric_plate_width';
  const dimensions={width_mm:60,length_mm:30,diameter_mm:6,right_offset_mm:10};
  assert.deepEqual(validateOperation(profile,dimensions),dimensions);
  assert.equal(describeOperation(profile).result_kind,'profile');
  assert.throws(()=>validateOperation(profile,{...dimensions,width_mm:0}));
  const target_ref={document_id:'fixture',revision:9,kind:'operation',id:1};
  const profile_ref={...target_ref,kind:'profile',id:2};
  const args={target_ref,profile_ref,expected_width_mm:60,width_mm:75};
  assert.deepEqual(validateOperation(edit,args),args);
  assert.equal(describeOperation(edit).status,'experimental_unverified');
  assert.throws(()=>validateOperation(edit,{...args,profile_ref:target_ref}));
  assert.throws(()=>validateOperation(edit,{...args,expected_width_mm:undefined}));
});
