import test from 'node:test';
import assert from 'node:assert/strict';
import {shapeDraft} from '../mcp/vision/shape.mjs';
import {auditOperations} from '../mcp/vision/operation-audit.mjs';

const run=(ops,size_mm=[40,40,12])=>shapeDraft(
 {source:{width:500,height:300},body:{passport:{views:[]}},ocr:{candidates:[]}},
 {views:[{id:'v',box:[0,0,500,300]}]},
 {ops,size_mm,datum:'center',description:'Заготовка с обработкой'}
);

test('an offset cutter inside the bore points to the previous boolean, a protruding disc does not',()=>{
 const draft=run([['ring',40,20,12],['hole',8,5,0],['hole',8,-7,0]]);
 assert.deepEqual(draft.operation_audit.no_effect,[{key:'op5',reason:'INSIDE_PREVIOUS_CUT',previous_cut:'op3'}]);
 assert.equal(draft.plan.steps.length,7);
 assert.deepEqual(draft.operation_audit.dimensions,[]);
});

test('clipped pocket is in a blind void only when depth, face and corners agree',()=>{
 const pocket=['pocket',2,[[-1,-2],[1,-2],[1,2],[-1,2]],'max'];
 const check=(depth,face)=>run([['block',40,40,12],['blind',6,0,0,3,'max'],[pocket[0],depth,pocket[2],face]]).operation_audit;
 assert.equal(check(2,'max').no_effect[0].reason,'INSIDE_PREVIOUS_CUT');
 assert.deepEqual(check(2,'min').no_effect,[]);
 assert.deepEqual(check(4,'max').no_effect,[]);
});

test('cross-axis drill and re-added material are not marked redundant',()=>{
 const block=['block',40,40,12];
 const {operation_audit:a}=run([block,['hole',6,0,0,'X'],['hole',4,0,0,'Y'],['hole',4,0,0,'X']]);
 assert.deepEqual(a.no_effect,[{key:'op7',reason:'INSIDE_PREVIOUS_CUT',previous_cut:'op3'}]);
 const {operation_audit:b}=run([block,['hole',4,0,0],['boss',2,[[-4,-4],[4,-4],[4,4],[-4,4]],'min'],['hole',4,0,0]]);
 assert.deepEqual(b.no_effect,[]);
});

test('stock envelope provides one-sided limits after a subtraction, partial plans are skipped',()=>{
 const block=['block',40,40,12];
 const {operation_audit:a}=run([block,['hole',3,30,0]],[45,39,12.001]);
 assert.deepEqual(a.no_effect,[{key:'op3',reason:'OUTSIDE_MATERIAL_ENVELOPE'}]);
 assert.deepEqual(a.dimensions.map(d=>[d.axis,d.reason]),[['X','EXCEEDS_ENVELOPE'],['Y','CHECK_TRIM']]);
 assert.equal(run([block,['blind',1,0,0,15,'min']]).operation_audit.incomplete,true);
});

test('absence of sampled material alone is not proof',()=>{
 const {plan}=run([['block',40,40,12],['hole',2,0,0]]);
 const audit=auditOperations({...plan,issues:[{code:'NO_MATERIAL_SAMPLED',key:'op3'}]},[40,40,12]);
 assert.deepEqual(audit.review,[{key:'op3',reason:'NO_MATERIAL_SAMPLED'}]);
 assert.deepEqual(audit.no_effect,[]);
});
