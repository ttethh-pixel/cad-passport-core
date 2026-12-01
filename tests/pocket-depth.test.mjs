import assert from 'node:assert/strict';
import test from 'node:test';
import {describeOperation,validateOperation} from '../mcp/catalog.mjs';

const id = 'test_resize_pocket_depth';
const target = {document_id:'fixture',revision:7,kind:'operation',id:7};
const cutter = {...target,id:6};
const valid = {target_ref:target,tool_ref:cutter,expected_floor_z_mm:0,depth_mm:5};

test('pocket depth uses two operation references, an explicit world floor, and positive depth', () => {
  const description = describeOperation(id);
  assert.equal(description.status,'experimental_unverified');
  assert.deepEqual(validateOperation(id,valid),valid);
  for (const invalid of [
    {...valid,expected_floor_z_mm:undefined}, {...valid,expected_floor_z_mm:'0'},
    {...valid,depth_mm:0}, {...valid,depth_mm:Infinity},
    {...valid,tool_ref:{...cutter,kind:'face'}}
  ]) assert.throws(() => validateOperation(id,invalid));
});
