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

test('sheet development binds five distinct inner faces, a 3D node and a developed profile',()=>{
  const ref=(kind,id)=>({document_id:'fixture',revision:12,kind,id});
  const target_ref=ref('operation',4);
  const face_refs=[0,1,2,3,4].map(face_index=>({...ref('face',4),body_index:0,face_index}));
  const neutral={target_ref,face_refs,thickness_mm:1.5,k_factor:.4};
  assert.deepEqual(validateOperation('create_sheet_neutral_surface',neutral),neutral);
  const automatic={target_ref,thickness_mm:1.5,k_factor:.4};
  assert.deepEqual(validateOperation('create_sheet_neutral_surface',automatic),automatic);
  assert.throws(()=>validateOperation('create_sheet_neutral_surface',{...neutral,face_refs:face_refs.slice(1)}));
  assert.throws(()=>validateOperation('create_sheet_neutral_surface',{...neutral,face_refs:[face_refs[1],...face_refs.slice(1)]}),/Duplicate sheet face/);
  assert.throws(()=>validateOperation('create_sheet_neutral_surface',{...neutral,face_refs:[{...face_refs[0],revision:11},...face_refs.slice(1)]}),/Fresh inner face/);
  assert.throws(()=>validateOperation('create_sheet_neutral_surface',{...neutral,face_refs:[{...face_refs[0],id:5},...face_refs.slice(1)]}),/folded source/);
  assert.deepEqual(validateOperation('create_sheet_development_profile',{target_ref}),{target_ref});
  const profile={target_ref,node_ref:ref('node',7)};
  assert.deepEqual(validateOperation('create_sheet_development_profile',profile),profile);
  assert.throws(()=>validateOperation('create_sheet_development_profile',{...profile,node_ref:target_ref}));
  const flat={profile_ref:ref('profile',8),thickness_mm:1.5};
  assert.deepEqual(validateOperation('create_sheet_flat_body',flat),flat);
  assert.deepEqual(['create_sheet_neutral_surface','create_sheet_development_profile','create_sheet_flat_body']
    .map(id=>describeOperation(id).result_kind),['surface','profile','solid']);
});
