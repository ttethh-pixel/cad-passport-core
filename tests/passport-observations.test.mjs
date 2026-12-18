import assert from 'node:assert/strict';
import test from 'node:test';
import {normalizeReading,observationFor,readTypedObservation} from '../mcp/vision/passport-core/observations.mjs';
import {passportOutcome,unsupportedRequirementFields} from '../mcp/vision/passport-core/outcome.mjs';

test('normalizes a legacy kind without promoting the observation to a parameter',()=>{
 const source={text:'5× C 1',role:'count',kind:'count'};
 const normalized=normalizeReading(source);
 assert.deepEqual(normalized,{text:source.text,role:'size',kind:'chamfer'});
 assert.deepEqual(observationFor(normalized),{kind:'chamfer',quantity:5,value_mm:1});
 assert.deepEqual(normalizeReading({text:'4 отв.',role:'count',kind:'count'}),{text:'4 отв.',role:'count'});
 assert.deepEqual(readTypedObservation('4×⌀6 ±0,05'),{kind:'diameter',quantity:4,value_mm:6,tolerance_mm:.05});
 assert.deepEqual(readTypedObservation('1×45°'),{kind:'chamfer',value_mm:1,angle_deg:45});
 assert.deepEqual(readTypedObservation('М6×1‑6H'),{kind:'thread',type:'metric',nominal_diameter_mm:6,pitch_mm:1,fit:'6H'});
 assert.deepEqual(readTypedObservation('M6×1–6H THRU'),{kind:'thread',type:'metric',nominal_diameter_mm:6,pitch_mm:1,fit:'6H',through:true});
 assert.deepEqual(readTypedObservation('М8×1,25-6H сквозное'),{kind:'thread',type:'metric',nominal_diameter_mm:8,pitch_mm:1.25,fit:'6H',through:true});
 assert.equal(readTypedObservation('M6×1-6H THRU depth unknown'),null);
 assert.equal(readTypedObservation('6?'),null);
 assert.equal(source.kind,'count');
});

test('known geometry questions, malformed drafts and unsupported scenarios have separate outcomes',()=>{
 assert.equal(passportOutcome({status:'HUMAN_DIMENSION_REQUIRED',questions:[{id:'hole'}]},'verify').state,'needs_clarification');
 assert.equal(passportOutcome({status:'HUMAN_DIMENSION_REQUIRED'},'verify').issue.code,'CLARIFICATION_CONTEXT_MISSING');
 assert.equal(passportOutcome({status:'PASSPORT_EVIDENCE_REQUIRED',blockers:[{reason:'MISSING_LOCATOR'}]},'assess').state,'technical_error');
 assert.equal(passportOutcome({status:'SCENARIO_BLOCKED',compilation:{scenario:{issues:[{code:'THREAD_NATIVE_FIT_UNSUPPORTED'}]}}},'verify').state,'technical_error');
 assert.equal(passportOutcome({status:'ANSWERS_SAVED',remaining:[{question_id:'hole'}],continuation:{stop:'HUMAN_DIMENSION_UNRESOLVED'}},'answer_dimensions').state,'needs_clarification');
 const [issue]=unsupportedRequirementFields([{id:'r',feature_id:'f',kind:'diameter',sources:['m1'],expected_value:6}]);
 assert.deepEqual(issue.fields,['kind','sources']);
 assert.equal(issue.path,'passport.source_requirements[0]');
});
