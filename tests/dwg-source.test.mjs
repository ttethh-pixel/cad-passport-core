import test from 'node:test';
import assert from 'node:assert/strict';
import {validateDwgSourceArgs,validateOperation} from '../mcp/catalog.mjs';
import {call,tools} from '../mcp/engineer-server.mjs';

test('DWG inspection requires a drive-qualified DWG path without extra options',async()=>{
  for(const path of ['C:/Models/source.dwg','D:\\Drawings\\SOURCE.DWG'])
    assert.deepEqual(validateDwgSourceArgs({path}),{path});
  for(const path of ['source.dwg','C:source.dwg','C:/Models/source.dxf','C:/Models/source.dwg.exe','\\\\share\\source.dwg'])
    await assert.rejects(call('tflex_inspect_dwg_source',{path}),/DWG_ABSOLUTE_PATH_REQUIRED/);
  await assert.rejects(call('tflex_inspect_dwg_source',{path:'C:/source.dwg',overwrite:true}),/DWG_ABSOLUTE_PATH_REQUIRED/);
  await assert.rejects(call('tflex_inspect_dwg_source',{path:'C:/source.dwg'}),/NOT_CONNECTED/);
});

test('bound vector inspection needs a fixed document revision',async()=>{
  const tool=tools.find(entry=>entry.name==='tflex_inspect_bound_vector_document');
  assert.deepEqual(tool.inputSchema.required,['document_id','expected_revision']);
  await assert.rejects(call(tool.name,{document_id:'example'}),/DWG_VECTOR_REVISION_REQUIRED/);
  await assert.rejects(call(tool.name,{document_id:'example',expected_revision:0}),/NOT_CONNECTED/);
});

test('standalone rectangle accepts two lengths and no thickness',()=>{
  const id='create_parametric_rectangle_sheet';
  const args={page_name:'Rectangle',width_mm:40,height_mm:25};
  assert.deepEqual(validateOperation(id,args),args);
  assert.throws(()=>validateOperation(id,{...args,height_mm:0}));
  assert.throws(()=>validateOperation(id,{...args,thickness_mm:2}));
  const circles=[{center_mm:[10,10],diameter_mm:6},{center_mm:[30,15],diameter_mm:8}];
  assert.deepEqual(validateOperation(id,{...args,circles}),{...args,circles});
  assert.throws(()=>validateOperation(id,{...args,circles:[{center_mm:[10],diameter_mm:6}]}));
  assert.throws(()=>validateOperation(id,{...args,circles:[{...circles[0],through:true}]}));
});

test('document creation keeps the 3D default and supports explicit 2D',()=>{
  assert.deepEqual(validateOperation('create_document',{}),{});
  assert.deepEqual(validateOperation('create_document',{prototype:'empty_2d'}),{prototype:'empty_2d'});
  assert.throws(()=>validateOperation('create_document',{prototype:'custom'}));
});

test('DWG inspection and test fixture advertise the correct side effects',()=>{
  const inspection=tools.find(tool=>tool.name==='tflex_inspect_dwg_source');
  const fixture=tools.find(tool=>tool.name==='tflex_test_export_dwg_fixture');
  assert.deepEqual(inspection.inputSchema.required,['path']);
  assert.equal(inspection.annotations.readOnlyHint,true);
  assert.equal(fixture.annotations.readOnlyHint,false);
  assert.equal(inspection.inputSchema.properties.include_circles,undefined);
  assert.equal(fixture.inputSchema.properties.include_circles.type,'boolean');
  assert.deepEqual(fixture.inputSchema.required,['path']);
});
