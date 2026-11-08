import test from 'node:test';import assert from 'node:assert/strict';
import {operations} from '../mcp/catalog.mjs';
import {enrichParameterGuidance} from '../mcp/parameter-guidance.mjs';
const withoutDescriptions=value=>Array.isArray(value)?value.map(withoutDescriptions):value&&typeof value==='object'?Object.fromEntries(Object.entries(value).filter(([k])=>k!=='description').map(([k,v])=>[k,withoutDescriptions(v)])):value;
const schema=id=>enrichParameterGuidance(operations).find(o=>o.id===id).inputSchema;
test('description enrichment leaves every validation/execution field, type, enum and required list unchanged',()=>{
 const before=structuredClone(operations),after=enrichParameterGuidance(operations);
 assert.deepEqual(operations,before);assert.deepEqual(withoutDescriptions(after),withoutDescriptions(operations));
 assert.deepEqual(after.map(o=>o.examples),operations.map(o=>o.examples));
 for(const operation of after)for(const [key,p]of Object.entries(operation.inputSchema.properties)){assert.ok(typeof p.description==='string'&&p.description.trim().length>=20,operation.id+'.'+key);}
});
test('clone breaks shared vector/reference aliases both across operations and within one schema',()=>{
 const shared={type:'array',items:{type:'number'},minItems:3,maxItems:3};
 const input=[{id:'revolve_profile',inputSchema:{type:'object',properties:{axis_start_mm:shared,axis_end_mm:shared}}},{id:'create_sphere',inputSchema:{type:'object',properties:{center_mm:shared}}}];
 const output=enrichParameterGuidance(input);const a=output[0].inputSchema.properties;
 assert.notEqual(a.axis_start_mm,a.axis_end_mm);assert.notEqual(a.axis_start_mm,output[1].inputSchema.properties.center_mm);
 assert.match(a.axis_start_mm.description,/Первая/);assert.match(a.axis_end_mm.description,/Вторая/);assert.equal(shared.description,undefined);
 a.axis_start_mm.items.type='string';assert.equal(a.axis_end_mm.items.type,'number');assert.equal(shared.items.type,'number');
});
test('geometry guidance distinguishes centerline torus diameter, local profile coordinates, global transfers and reference revisions',()=>{
 const torus=schema('create_torus').properties;assert.match(torus.major_diameter_mm.description,/Диаметр центровой окружности/);assert.match(torus.major_diameter_mm.description,/не наружный/);assert.match(torus.major_diameter_mm.description,/major\+minor/);
 assert.match(schema('create_polygon_profile').properties.points_mm.description,/Локальные/);assert.match(schema('extrude').properties.start_mm.description,/глобальной Z/);
 assert.match(schema('shell_body').properties.side.description,/отрицательный\/положительный/);
 assert.match(schema('cut_by_plane').properties.keep_side.description,/нормали/);
 const ref=schema('boolean').properties.target_ref;assert.match(ref.description,/TopLevel/);assert.match(ref.properties.revision.description,/После мутации/);
});
test('experimental guidance does not manufacture verification or service examples',()=>{
 const output=enrichParameterGuidance(operations);const spiral=output.find(o=>o.id==='create_spiral');assert.match(spiral.inputSchema.properties.profile_ref.description,/экспериментальный/);assert.match(spiral.inputSchema.properties.handedness.description,/требует проверки/);
 for(const id of ['create_document','open_document','save_document','close_test_document','activate_test_document','create_spiral'])assert.deepEqual(output.find(o=>o.id===id)?.examples,operations.find(o=>o.id===id)?.examples);
 assert.deepEqual(enrichParameterGuidance([]),[]);assert.throws(()=>enrichParameterGuidance(null),/array/);
 const x={id:'future_operation',inputSchema:{type:'object',properties:{custom:{type:'number',description:'Existing future parameter description'}}}};assert.deepEqual(enrichParameterGuidance([x]),[x]);
});
