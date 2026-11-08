/** Pure data preparation and read-only tool descriptors. No CAD calls, UUIDs or approvals. */
import { makeMetricBasicCutterProfile, validateHelicalArgs } from './helical-definitions.mjs';

export const THREAD_LIMITS=Object.freeze({maxDiameterMm:2000,maxPitchMm:1000,maxLengthMm:1000,maxLengthPitchRatio:40,maxSampledDeviationMm:.005,maxCutterTurns:40,maxSections:1025,metricNativeValidatedDensities:Object.freeze([96])});
const positive=(maximum,description)=>({type:'number',exclusiveMinimum:0,maximum,description});
const origin={type:'array',items:{type:'number',enum:[0]},minItems:3,maxItems:3};
const canonicalProperties={side:{type:'string',enum:['external','internal']},profile_variant:{type:'string',enum:['iso68_basic_flat_root_no_fits']},axis:{type:'string',enum:['Z']},origin_mm:origin,handedness:{type:'string',enum:['right']},initial_phase_deg:{type:'number',enum:[180]}};
const dimensions={nominal_diameter_mm:positive(2000,'Nominal BASIC major diameter, mm; not a fit size.'),pitch_mm:positive(1000,'Positive pitch, mm.'),length_mm:positive(1000,'Nominal axial length, mm; length/pitch <=40.'),max_sampled_deviation_mm:positive(.005,'Explicit sampled acceptance gate. Not a global interpolation bound or fit tolerance.')};
export const threadInspectionSpecSchema={type:'object',additionalProperties:false,properties:{...dimensions,...canonicalProperties,baseline_volume_mm3:{type:'number',exclusiveMinimum:0,description:'Caller-declared previously measured target volume. Inspector cannot prove its provenance.'},baseline_volume_source:{type:'string',enum:['native_target_measurement'],description:'Declaration only. Does not authenticate native measurement provenance.'},baseline_kind:{type:'string',enum:['solid_stock','prebored_body']}},required:[...Object.keys(dimensions),...Object.keys(canonicalProperties),'baseline_volume_mm3','baseline_volume_source','baseline_kind']};
export const basicMetricThreadPreparationSchema={type:'object',additionalProperties:false,properties:{...dimensions,side:canonicalProperties.side,name:{type:'string',minLength:1,maxLength:128},outer_diameter_mm:positive(2000,'Optional explicit internal-thread outer blank diameter. Must exceed nominal major diameter; never inferred.')},required:[...Object.keys(dimensions),'side']};

const object=value=>value&&typeof value==='object'&&!Array.isArray(value);
function requireFields(value,schema){if(!object(value))throw Error('Object arguments required');for(const key of Object.keys(value))if(!Object.hasOwn(schema.properties,key))throw Error('Unknown field: '+key);for(const key of schema.required)if(!Object.hasOwn(value,key))throw Error('Required: '+key);}
function number(value,label,max=Infinity){if(typeof value!=='number'||!Number.isFinite(value)||value<=0||value>max)throw Error(label+': positive finite value <= '+max+' required');return value;}
function validateDimensions(value){const d=number(value.nominal_diameter_mm,'nominal_diameter_mm',2000),p=number(value.pitch_mm,'pitch_mm',1000),l=number(value.length_mm,'length_mm',1000);number(value.max_sampled_deviation_mm,'max_sampled_deviation_mm',.005);if(l/p>40)throw Error('length_mm/pitch_mm exceeds40');if(!['external','internal'].includes(value.side))throw Error('side must be external/internal');if(d/2-5*Math.sqrt(3)*p/16-p/128<=0)throw Error('Nonpositive basic minor/overlap radius');return{d,p,l};}

/** Strict validation; returned provenance flags are declarations, never source authentication. */
export function validateThreadInspectionSpec(spec){
 requireFields(spec,threadInspectionSpecSchema);validateDimensions(spec);
 if(spec.profile_variant!=='iso68_basic_flat_root_no_fits'||spec.axis!=='Z'||spec.handedness!=='right'||spec.initial_phase_deg!==180||!Array.isArray(spec.origin_mm)||spec.origin_mm.length!==3||spec.origin_mm.some(v=>typeof v!=='number'||!Number.isFinite(v)||v!==0))throw Error('Only BASIC flat profile, right-handed +Z, world origin and phase180 are supported');
 number(spec.baseline_volume_mm3,'baseline_volume_mm3');
 if(spec.baseline_volume_source!=='native_target_measurement'||!['solid_stock','prebored_body'].includes(spec.baseline_kind))throw Error('Caller-declared native target baseline required; nominal annulus formula is not a native baseline');
 return{validated:true,spec:structuredClone(spec),baseline_is_caller_supplied:true,native_provenance_verified:false};
}

/** Returns a plan for a canonical blank only. Never modifies an existing model. */
export function prepareBasicMetricThread(input){
 requireFields(input,basicMetricThreadPreparationSchema);const {d,p,l}=validateDimensions(input);
 if(input.name!==undefined&&(typeof input.name!=='string'||!input.name.trim()||input.name.length>128))throw Error('name must be a nonempty string <=128characters');
 if(input.outer_diameter_mm!==undefined){number(input.outer_diameter_mm,'outer_diameter_mm',2000);if(input.side!=='internal'||input.outer_diameter_mm<=d)throw Error('outer_diameter_mm is only for internal blank and must exceed nominal major diameter');}
 const turns=l/p+2;if(turns>40)throw Error('Cutter with two axial overruns exceeds40turns');
 const sectionCount=Math.ceil(turns*96)+1;
 if(sectionCount>1025)throw Error('DENSITY48_NOT_VALIDATED: density96 exceeds1025sections; metric-profile fallback48 has no native acceptance evidence. Do not silently reduce density.');
 const profile=makeMetricBasicCutterProfile({nominal_diameter_mm:d,pitch_mm:p,side:input.side,radial_overlap_mm:p/128});
 const helix={name:input.name||'basic_'+input.side+'_thread_cutter',points_mm:profile.points_mm,radius_mm:profile.radius_mm,pitch_mm:p,turns,sections_per_turn:96,handedness:'right',origin_mm:[0,0,-p],axis:'Z',initial_phase_deg:180,max_sampled_deviation_mm:input.max_sampled_deviation_mm};
 validateHelicalArgs(helix);
 const isInternal=input.side==='internal';const outer=isInternal?(input.outer_diameter_mm??null):d;
 const matchesTestedDimensions=d===8&&p===1&&l===5&&(!isInternal||outer===12);
 return{status:'prepared_unverified_plan',mutates:false,creates_document:false,requires_current_document:true,canonical_blank_only:true,profile_variant:profile.profile_variant,nominal:{major_diameter_mm:d,basic_minor_diameter_mm:profile.basic_minor_diameter_mm,pitch_diameter_mm:profile.pitch_diameter_mm,pitch_mm:p,length_mm:l,side:input.side,included_angle_deg:60},
  required_blank:{outside_diameter_mm:outer,outside_diameter_required:outer===null,length_mm:l,center_mm:[0,0,l/2],axis:'Z',axial_interval_mm:[0,l],...(isInternal?{bore_diameter_mm:profile.basic_minor_diameter_mm}:{})},
  helical_construction:{id:'create_helical_sweep',args:helix,section_count:sectionCount},
  through_bore_construction:isInternal?{id:'create_cylinder',args:{diameter_mm:profile.basic_minor_diameter_mm,height_mm:l+2*p,center_mm:[0,0,l/2],axis:'Z'}}:null,
  boolean_plan:{type:'Subtract',first_operand:'canonical_blank',second_operands:isInternal?['helical_cutter','through_bore']:['helical_cutter'],clip_by_blank_interval_mm:[0,l],internal_nested_subtract_supported:false},
  inspection_requirements:{profile_variant:profile.profile_variant,nominal_diameter_mm:d,pitch_mm:p,length_mm:l,side:input.side,axis:'Z',origin_mm:[0,0,0],handedness:'right',initial_phase_deg:180,max_sampled_deviation_mm:input.max_sampled_deviation_mm,baseline_must_be_captured_before_mutation:true,baseline_is_caller_supplied:true,native_provenance_verified:false},
  native_evidence_scope:{matches_tested_dimensions:matchesTestedDimensions,tested_nominal_diameter_mm:8,tested_pitch_mm:1,tested_length_mm:5,tested_internal_outer_diameter_mm:12,tested_sections_per_turn:96,tested_sampled_threshold_mm:.005,requested_threshold_matches_tested:input.max_sampled_deviation_mm===.005,mcp_approved:false,full_parameter_range_verified:false},
  global_error_bound_mm:null,unknown_between_samples:true,fit_class:null,rounded_external_root_verified:false,recipe_approved:false,
  limitations:['Canonical blank only; arbitrary existing housings, placements and faces need separate construction/verification.','Nominal60degree BASIC flat root; no ISO external rounded-root design, fit class, crest/root fillets, runout or mating-fit certification.','Positive volume is insufficient: inspect native full-length helices, handedness, pitch, major/minor radii and actual axial caps after Boolean and reopen.','Internal route uses one Subtract of both bore and helix from outer stock; sequential nested target produced zero solids in the native MRE.','A native baseline must be captured by the execution layer before mutation; a declared string or nominal annulus formula does not establish provenance.','No density48 fallback is presently validated for this metric-profile route; section count is not a geometric accuracy guarantee.']};
}

const operationRef={type:'object',additionalProperties:false,properties:{document_id:{type:'string',minLength:1},revision:{type:'integer',minimum:0},kind:{type:'string',enum:['operation']},id:{type:'integer'}},required:['document_id','revision','kind','id']};
export const threadToolDefinitions=[
 {name:'tflex_prepare_basic_metric_thread',description:'Pure preparation data for canonical BASIC flat-root metric thread on the current blank. No CAD actions, UUID, document creation or approval. Requires explicit sampled acceptance threshold.',inputSchema:basicMetricThreadPreparationSchema,annotations:{readOnlyHint:true,destructiveHint:false,openWorldHint:false}},
 {name:'tflex_inspect_thread',description:'Read actual post-Boolean native thread BRep in the pinned document: full-length helices, signed pitch, radii, caps and Check. BASIC right+Z at origin only. Baseline provenance remains caller-declared.',inputSchema:{type:'object',additionalProperties:false,properties:{target_ref:operationRef,spec:threadInspectionSpecSchema},required:['target_ref','spec']},annotations:{readOnlyHint:true,destructiveHint:false,openWorldHint:false}}
];
export default threadToolDefinitions;
