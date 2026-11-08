import test from 'node:test';
import assert from 'node:assert/strict';
import {family3Definitions,expectedMetricProperties} from '../mcp/family3-definitions.mjs';
import {validateValue} from '../mcp/catalog.mjs';
const defs=new Map(family3Definitions.map(x=>[x.id,x]));
const validate=(id,args)=>validateValue(defs.get(id).inputSchema,args);
const lcs={document_id:'doc',revision:5,id:12,kind:'lcs'},path={...lcs,id:13,kind:'path'};
test('family3 schemas require physical inputs and strict fresh-reference shape',()=>{
 assert.equal(validate('create_polyline_path',{points_mm:[[0,0,0],[3,4,0]],expected:{length_mm:5}}).expected.length_mm,5);
 assert.throws(()=>validate('create_polyline_path',{points_mm:[[0,0,0]]}));
 assert.throws(()=>validate('create_polyline_path',{points_mm:[[0,0,0],[3,4,Infinity]]}));
 assert.equal(validate('create_lcs_plane',{lcs_ref:lcs,orientation:'XY',offset_mm:-3}).offset_mm,-3);
 assert.throws(()=>validate('create_lcs_plane',{lcs_ref:path,orientation:'XY',offset_mm:0}));
 assert.throws(()=>validate('create_lcs_plane',{lcs_ref:lcs,orientation:'XZ',offset_mm:0}));
 assert.throws(()=>validate('create_lcs_plane',{lcs_ref:{kind:'lcs',id:1},orientation:'XY',offset_mm:0}));
 const surface={path_ref:path,axis_start_mm:[0,0,0],axis_end_mm:[0,0,1],depth_mm:4,expected:{area_mm2:12,tolerance_mm2:0.001}};
 assert.equal(validate('extrude_curve_surface',surface).depth_mm,4);
 assert.throws(()=>validate('extrude_curve_surface',{...surface,depth_mm:0}));
 assert.throws(()=>validate('extrude_curve_surface',{...surface,path_ref:lcs}));
 assert.throws(()=>validate('extrude_curve_surface',{...surface,thickness_mm:1}));
});
test('family3 result contracts preserve real geometry distinctions and vendor sources',()=>{
 assert.deepEqual(family3Definitions.map(x=>x.result_kind),['curve','plane','surface']);
 for(const d of family3Definitions){assert.equal(d.status,'experimental_unverified');assert.ok(d.sources.length);assert.ok(d.sources.every(s=>s.kind==='vendor_api'));assert.equal(d.native_evidence,'docs/FAMILY3-NATIVE-EVIDENCE.json');}
 assert.equal(expectedMetricProperties.area_mm2.exclusiveMinimum,0);
});
