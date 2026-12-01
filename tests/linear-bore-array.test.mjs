import assert from 'node:assert/strict';
import test from 'node:test';
import {describeOperation,validateOperation} from '../mcp/catalog.mjs';

const cut={document_id:'fixture',revision:12,kind:'operation',id:4};
const array={...cut,id:3};

test('new linear arrays allow an explicit non-separated operand',()=>{
  const args={target_ref:cut,axis:'X',count:4,step_mm:12,include_source:true};
  assert.deepEqual(validateOperation('linear_array',args),args);
  assert.deepEqual(validateOperation('linear_array',{...args,separated:false}),{...args,separated:false});
  assert.throws(()=>validateOperation('linear_array',{...args,separated:'false'}));
});

test('array edits require both current and requested pitch and count',()=>{
  const id='test_edit_linear_bore_array';
  assert.equal(describeOperation(id).status,'experimental_unverified');
  const args={target_ref:cut,tool_ref:array,expected_count:4,expected_step_mm:12,count:5,step_mm:10};
  assert.deepEqual(validateOperation(id,args),args);
  for(const invalid of [{...args,expected_count:undefined},{...args,expected_count:4.5},
    {...args,expected_step_mm:0},{...args,count:33},{...args,step_mm:Infinity}])
    assert.throws(()=>validateOperation(id,invalid));
});
