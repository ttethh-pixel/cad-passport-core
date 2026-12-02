import test from 'node:test';
import assert from 'node:assert/strict';
import {describeOperation,validateOperation} from '../mcp/catalog.mjs';

test('sheet metal stock accepts a profile and bend accepts two node references',()=>{
  const ref=(kind,id)=>({document_id:'fixture',revision:12,kind,id});
  const stock={profile_ref:ref('profile',1),thickness_mm:1.5};
  assert.deepEqual(validateOperation('create_sheet_metal_stock',stock),stock);
  const bend={
    target_ref:ref('operation',4),face_ref:{...ref('face',4),body_index:0,face_index:3},
    first_node_ref:ref('node',6),second_node_ref:ref('node',7),
    angle_deg:90,radius_mm:2,k_factor:.4,reverse_angle:false,
  };
  assert.deepEqual(validateOperation('bend_sheet_metal',bend),bend);
  assert.throws(()=>validateOperation('bend_sheet_metal',{...bend,first_node_ref:bend.target_ref}));
  assert.throws(()=>validateOperation('bend_sheet_metal',{...bend,face_ref:ref('face',4)}));
  assert.throws(()=>validateOperation('bend_sheet_metal',{...bend,k_factor:1.1}));
  assert.equal(describeOperation('bend_sheet_metal').status,'experimental_unverified');
});
