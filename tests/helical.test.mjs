import test from 'node:test';
import assert from 'node:assert/strict';
import {helicalDefinitions,validateHelicalArgs,helicalConvergenceEvidence,makeMetricBasicCutterProfile} from '../mcp/helical-definitions.mjs';
const base=()=>structuredClone(helicalDefinitions[0].examples[0].args);
test('helical schema is explicit, experimental and supplies no implicit tolerance',()=>{
 const d=helicalDefinitions[0];assert.equal(d.id,'create_helical_sweep');assert.equal(d.status,'experimental_unverified');
 assert.equal(d.inputSchema.additionalProperties,false);assert.equal(d.inputSchema.properties.max_sampled_deviation_mm.default,undefined);
 for(const example of d.examples)validateHelicalArgs(example.args);
 const a=base();delete a.max_sampled_deviation_mm;assert.throws(()=>validateHelicalArgs(a),/Required/);
 assert.throws(()=>validateHelicalArgs({...base(),unexpected:1}),/Unknown/);
});
test('nominal screw volume uses polygon area and radial centroid',()=>{
 const p=validateHelicalArgs(base());assert.equal(p.sectionCount,481);assert.ok(Math.abs(p.areaMm2-.18)<1e-12);assert.ok(Math.abs(p.centroidRadiusMm-3.9)<1e-12);
 assert.ok(Math.abs(p.nominalVolumeMm3-22.0539804282003)<1e-10);assert.equal(p.globalErrorBoundMm,null);
 const clockwise=base();clockwise.points_mm.reverse();assert.ok(Math.abs(validateHelicalArgs(clockwise).nominalVolumeMm3-p.nominalVolumeMm3)<1e-10);
});
test('resource limits and invalid numeric input fail before a CAD change',()=>{
 for(const patch of [{radius_mm:1001},{pitch_mm:0},{turns:41},{turns:11,sections_per_turn:96},{sections_per_turn:64},{radius_mm:NaN},{max_sampled_deviation_mm:Infinity},{origin_mm:[0,0,1000001]},{radius_mm:'4'}])assert.throws(()=>validateHelicalArgs({...base(),...patch}));
 assert.equal(validateHelicalArgs({...base(),turns:1024/96}).sectionCount,1025);
});
test('self intersections, repeats, zero radius, and intersecting turns are rejected',()=>{
 for(const points of [[[0,0],[1,.1],[0,.1],[1,0]],[[0,0],[1,0],[0,0]],[[-4,0],[.3,0],[-.3,.3]],[[0,-.5],[1,0],[0,.5]],[[0,0],[1,0],[2,0]]])assert.throws(()=>validateHelicalArgs({...base(),points_mm:points}));
});
test('placement and chirality remain explicit, independent of acceptance threshold',()=>{
 for(const axis of ['X','Y','Z'])for(const handedness of ['right','left']){const p=validateHelicalArgs({...base(),axis,handedness,origin_mm:[1,2,3],turns:1.25});assert.equal(p.angularSign,handedness==='right'?1:-1);assert.equal(p.axialAdvanceMm,1.25);}
 for(const patch of [{axis:'-Y'},{handedness:'Right'},{initial_phase_deg:0},{origin_mm:[0,0]}])assert.throws(()=>validateHelicalArgs({...base(),...patch}));
});
test('convergence evidence preserves measured error floor and limited scale',()=>{
 const e=helicalConvergenceEvidence;assert.equal(e.isGlobalBound,false);assert.equal(e.unknownBetweenSamples,true);assert.deepEqual(e.radiusRangeMm,[3.7,4.3]);
 assert.equal(e.rows[2].maxOffgridProjectionMm,.000397098654780971);assert.ok(e.rows[2].maxEdgeRadialMm>.0009);
 for(let i=1;i<e.rows.length;i++)assert.ok(e.rows[i].maxEdgeRadialMm<e.rows[i-1].maxEdgeRadialMm);
});
test('basic metric cutter is separately labelled and does not claim a verified thread',()=>{
 for(const side of ['external','internal']){const p=makeMetricBasicCutterProfile({nominal_diameter_mm:8,pitch_mm:1,side,radial_overlap_mm:.01});assert.equal(p.profile_variant,'iso68_basic_flat_root_no_fits');assert.equal(p.included_angle_deg,60);assert.ok(Math.abs(p.basic_minor_diameter_mm-(8-5*Math.sqrt(3)/8))<1e-12);validateHelicalArgs({...base(),radius_mm:p.radius_mm,points_mm:p.points_mm});assert.ok(p.limitations.some(x=>x.includes('No fit')));}
});
