import test from 'node:test';
import assert from 'node:assert/strict';
import { validateThreadInspectionSpec, prepareBasicMetricThread, threadInspectionSpecSchema, threadToolDefinitions } from '../mcp/thread-definitions.mjs';

const input=(side='external')=>({nominal_diameter_mm:8,pitch_mm:1,length_mm:5,side,max_sampled_deviation_mm:.005});
const spec=()=>({...input(),profile_variant:'iso68_basic_flat_root_no_fits',axis:'Z',origin_mm:[0,0,0],handedness:'right',initial_phase_deg:180,baseline_volume_mm3:251.3274122871835,baseline_volume_source:'native_target_measurement',baseline_kind:'solid_stock'});

test('D8P1L5 preparation has independently checked basic profile, canonical seven-turn cutter and60degree flanks',()=>{
 const source=input(),before=structuredClone(source);const plan=prepareBasicMetricThread(source);
 assert.deepEqual(source,before);assert.equal(plan.status,'prepared_unverified_plan');assert.equal(plan.mutates,false);assert.equal(plan.creates_document,false);
 assert.equal(plan.nominal.basic_minor_diameter_mm,8-5*Math.sqrt(3)/8);
 const helix=plan.helical_construction;assert.equal(helix.id,'create_helical_sweep');assert.equal(helix.args.turns,7);assert.equal(helix.args.sections_per_turn,96);assert.equal(helix.section_count,673);assert.deepEqual(helix.args.origin_mm,[0,0,-1]);
 assert.deepEqual(plan.required_blank.axial_interval_mm,[0,5]);assert.deepEqual(plan.required_blank.center_mm,[0,0,2.5]);
 const [a,b]=helix.args.points_mm;assert.ok(Math.abs(Math.atan2(Math.abs(b[0]-a[0]),Math.abs(b[1]-a[1]))*180/Math.PI-60)<1e-12);
 assert.equal(plan.global_error_bound_mm,null);assert.equal(plan.rounded_external_root_verified,false);assert.equal(plan.recipe_approved,false);assert.equal(plan.native_evidence_scope.matches_tested_dimensions,true);
});

test('internal planning requires explicit outer size before a canonical blank can be built and uses one two-tool subtract',()=>{
 const missing=prepareBasicMetricThread(input('internal'));assert.equal(missing.required_blank.outside_diameter_mm,null);assert.equal(missing.required_blank.outside_diameter_required,true);assert.equal(missing.native_evidence_scope.matches_tested_dimensions,false);
 const plan=prepareBasicMetricThread({...input('internal'),outer_diameter_mm:12});assert.equal(plan.required_blank.outside_diameter_mm,12);assert.equal(plan.required_blank.bore_diameter_mm,8-5*Math.sqrt(3)/8);
 assert.deepEqual(plan.boolean_plan.second_operands,['helical_cutter','through_bore']);assert.equal(plan.boolean_plan.internal_nested_subtract_supported,false);
 assert.equal(plan.through_bore_construction.args.height_mm,7);assert.equal(plan.native_evidence_scope.matches_tested_dimensions,true);
 assert.throws(()=>prepareBasicMetricThread({...input('internal'),outer_diameter_mm:8}),/exceed/);
 assert.throws(()=>prepareBasicMetricThread({...input(),outer_diameter_mm:12}),/only for internal/);
});

test('preparation refuses unvalidated density fallback and cutter resource overflow',()=>{
 assert.equal(prepareBasicMetricThread({...input(),length_mm:8.5}).helical_construction.args.sections_per_turn,96);
 assert.throws(()=>prepareBasicMetricThread({...input(),length_mm:8.7}),/DENSITY48_NOT_VALIDATED/);
 assert.throws(()=>prepareBasicMetricThread({...input(),length_mm:39}),/overruns exceeds40/);
 assert.throws(()=>prepareBasicMetricThread({...input(),length_mm:41}),/length_mm\/pitch_mm/);
});

test('strict bounded schemas reject missing thresholds, nonfinite values, unknown fields and degenerate basic radii',()=>{
 for(const patch of [{max_sampled_deviation_mm:undefined},{max_sampled_deviation_mm:.006},{nominal_diameter_mm:NaN},{pitch_mm:Infinity},{length_mm:0},{nominal_diameter_mm:2001},{pitch_mm:1001},{length_mm:1001},{nominal_diameter_mm:.5},{side:'left'},{code:'arbitrary C#'},{operation_id:'not-generated'},{name:''}])assert.throws(()=>prepareBasicMetricThread({...input(),...patch}));
 const noThreshold=input();delete noThreshold.max_sampled_deviation_mm;assert.throws(()=>prepareBasicMetricThread(noThreshold),/Required/);
});

test('inspection spec validation does not authenticate baseline provenance from its declaration',()=>{
 const source=spec(),validated=validateThreadInspectionSpec(source);assert.equal(validated.validated,true);assert.equal(validated.baseline_is_caller_supplied,true);assert.equal(validated.native_provenance_verified,false);
 assert.deepEqual(validated.spec,source);validated.spec.origin_mm[0]=99;assert.deepEqual(source.origin_mm,[0,0,0]);
 assert.throws(()=>validateThreadInspectionSpec({...spec(),baseline_volume_source:'nominal_annulus_formula'}),/nominal annulus/);
 assert.throws(()=>validateThreadInspectionSpec({...spec(),baseline_volume_mm3:0}),/positive finite/);
 assert.throws(()=>validateThreadInspectionSpec({...spec(),native_provenance_verified:true}),/Unknown/);
});

test('inspection rejects unsupported placement hand phase profile and ratio while retaining strict required fields',()=>{
 for(const patch of [{axis:'X'},{origin_mm:[0,1,0]},{origin_mm:[0,0]},{origin_mm:[0,'0',0]},{handedness:'left'},{initial_phase_deg:0},{profile_variant:'rounded_external_root'},{length_mm:41},{extra:true}])assert.throws(()=>validateThreadInspectionSpec({...spec(),...patch}));
 for(const key of threadInspectionSpecSchema.required){const missing=spec();delete missing[key];assert.throws(()=>validateThreadInspectionSpec(missing),/Required/);}
});

test('unproven scales and stricter thresholds never inherit native acceptance or recipe approval',()=>{
 const scaled=prepareBasicMetricThread({...input(),nominal_diameter_mm:16});assert.equal(scaled.native_evidence_scope.matches_tested_dimensions,false);assert.equal(scaled.native_evidence_scope.full_parameter_range_verified,false);assert.equal(scaled.native_evidence_scope.mcp_approved,false);
 const strict=prepareBasicMetricThread({...input(),max_sampled_deviation_mm:.0001});assert.equal(strict.native_evidence_scope.requested_threshold_matches_tested,false);assert.equal(strict.recipe_approved,false);
});

test('both exposed descriptors are read-only with strict schemas and no mutation IDs or approval endpoints',()=>{
 assert.deepEqual(threadToolDefinitions.map(t=>t.name),['tflex_prepare_basic_metric_thread','tflex_inspect_thread']);
 for(const tool of threadToolDefinitions){assert.equal(tool.annotations.readOnlyHint,true);assert.equal(tool.annotations.destructiveHint,false);assert.equal(tool.inputSchema.additionalProperties,false);assert.ok(!('operation_id'in tool.inputSchema.properties));}
 const inspect=threadToolDefinitions[1];assert.deepEqual(inspect.inputSchema.required,['target_ref','spec']);assert.deepEqual(inspect.inputSchema.properties.target_ref.properties.kind.enum,['operation']);
});
