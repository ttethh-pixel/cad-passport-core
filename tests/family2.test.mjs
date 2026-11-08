import test from 'node:test';import assert from 'node:assert/strict';import {validateOperation} from '../mcp/catalog.mjs';
const p={document_id:'d',revision:1,id:1,kind:'profile'},path={...p,id:2,kind:'path'},plane={...p,id:3,kind:'plane'};
test('family2 schemas enforce path source, reference kinds and primitive relations before CAD',()=>{
 assert.throws(()=>validateOperation('sweep_profile',{profile_ref:p}),/exactly/);
 assert.throws(()=>validateOperation('sweep_profile',{profile_ref:p,path_ref:path,path_points_mm:[[0,0,0],[0,0,1]]}),/exactly/);
 assert.equal(validateOperation('sweep_profile',{profile_ref:p,path_ref:path}).path_ref.kind,'path');
 assert.throws(()=>validateOperation('revolve_profile',{profile_ref:p,axis_start_mm:[0,0,0],axis_end_mm:[0,0,0],angle_deg:360}),/nonzero/);
 assert.throws(()=>validateOperation('create_torus',{major_diameter_mm:2,minor_diameter_mm:3,center_mm:[0,0,0]}),/major/);
 assert.throws(()=>validateOperation('create_rectangle_profile',{x_mm:1,y_mm:1,plane:'Top',profile_workplane_ref:plane}),/not both/);
 assert.equal(validateOperation('create_rectangle_profile',{x_mm:1,y_mm:1,profile_workplane_ref:plane}).profile_workplane_ref.kind,'plane');
 assert.throws(()=>validateOperation('loft_profiles',{profile_refs:[p,path]}),/allowed|profile/);
});
