import test from 'node:test';import assert from 'node:assert/strict';import {validateOperation,describeOperation}from'../mcp/catalog.mjs';
const ref=id=>({document_id:'owned',revision:4,kind:'operation',id});
test('Boolean preserves single tool contract and supports explicit simultaneous subtraction',()=>{
 assert.doesNotThrow(()=>validateOperation('boolean',{target_ref:ref(1),tool_ref:ref(2),type:'Unite'}));
 assert.doesNotThrow(()=>validateOperation('boolean',{target_ref:ref(1),tool_refs:[ref(2),ref(3)],type:'Subtract'}));
 assert.ok(describeOperation('boolean').inputSchema.properties.tool_refs.description.includes('резьбы'));
});
test('multiple-tool subtraction rejects ambiguous operands duplicates self target and unsupported modes',()=>{
 const base={target_ref:ref(1),tool_refs:[ref(2),ref(3)],type:'Subtract'};
 for(const patch of [{tool_ref:ref(4)},{tool_refs:[]},{tool_refs:[ref(1)]},{tool_refs:[ref(2),ref(2)]},{type:'Unite'},{tool_refs:[{...ref(2),kind:'profile'}]}])assert.throws(()=>validateOperation('boolean',{...base,...patch}));
 assert.throws(()=>validateOperation('boolean',{target_ref:ref(1),type:'Subtract'}));
});
