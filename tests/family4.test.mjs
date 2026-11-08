import test from 'node:test';
import assert from 'node:assert/strict';
import {family4Definitions} from '../mcp/family4-definitions.mjs';
import {validateOperation,describeOperation} from '../mcp/catalog.mjs';
test('shell cut and taper expose strict typed examples and keep native evidence separate from acceptance',()=>{
 for(const definition of family4Definitions){
  assert.equal(describeOperation(definition.id).status,'experimental_unverified');
  for(const example of definition.examples)assert.doesNotThrow(()=>validateOperation(definition.id,example.args));
  assert.ok(definition.sources.length);assert.ok(definition.guidance.verification.length);
 }
});
test('invalid shell thickness topology refs and ambiguous cut side are rejected before CAD',()=>{
 const s=structuredClone(family4Definitions[0].examples[0].args);
 assert.throws(()=>validateOperation('shell_body',{...s,thickness_mm:0}));
 assert.throws(()=>validateOperation('shell_body',{...s,remove_face_refs:[{...s.target_ref,kind:'face'}]}));
 const cut=structuredClone(family4Definitions[1].examples[0].args);
 assert.throws(()=>validateOperation('cut_by_plane',{...cut,plane_ref:{...cut.plane_ref,kind:'operation'}}));
 assert.throws(()=>validateOperation('cut_by_plane',{...cut,keep_side:'up'}));
 const taper=structuredClone(family4Definitions[2].examples[0].args);
 assert.throws(()=>validateOperation('taper_face',{...taper,angle_deg:89}));
 assert.throws(()=>validateOperation('taper_face',{...taper,reference_face_ref:taper.target_ref}));
});
