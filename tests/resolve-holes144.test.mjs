import assert from 'node:assert/strict';
import test from 'node:test';
import {closeBoreQuestions144} from '../mcp/vision/resolve-holes144.mjs';

const centre='The datum at the center requires a coordinate conversion from corner dimensions 15 and 9.';
const walls='The hidden lines in the Front View should represent the through bore.';
const make=(questions=[centre,walls])=>({ocr:{datum:'centred stock'},body:{passport:{
 engineering:{unresolved:questions},gaps:questions.map(question=>({question}))
}}});
const plan={issues:[{code:'ASSUMPTIONS'}],steps:[
 {id:'create_block',args:{center_mm:[0,0,0]}},
 {id:'create_cylinder',args:{axis:'Z',diameter_mm:7,center_mm:[-21,-11,0]}},
 {id:'boolean',args:{type:'Subtract'}}
]};
const proof={leader:{},stock_projection:{},bore_projection:{wall_x_px:[26,40]},callout_ref:'m5',diameter_mm:7,
 coordinates:[{value_mm:-21,offset_ref:'m2'},{value_mm:-11,offset_ref:'m3'}]};
const marks=[{ref:'m2',value:15},{ref:'m3',value:9},{ref:'m5',value:7}];
const answers=[{gap:1,kind:'centre',confirmed:true},{gap:2,kind:'walls',confirmed:true}];

test('resolved questions retain their provenance and do not alter plan geometry',()=>{
 const passport=closeBoreQuestions144(make(),plan,proof,marks,answers);
 assert.deepEqual(passport.gaps,[]);
 assert.deepEqual(passport.engineering.unresolved,[]);
 assert.deepEqual(passport.engineering.resolved_hole_questions.map(x=>x.question),[centre,walls]);
 const partial=closeBoreQuestions144(make(),plan,{...proof,bore_projection:null},marks,answers);
 assert.deepEqual(partial.engineering.unresolved,[walls]);
});

test('unrelated geometry, wrong position and unknown facts cannot be closed by a model vote',()=>{
 const forged=structuredClone(plan);
 forged.steps[1].args.center_mm[0]=-22;
 assert.equal(closeBoreQuestions144(make(),forged,proof,marks,answers),null);
 assert.equal(closeBoreQuestions144(make([centre.replace('15','16'),walls+' There may be a blind hole.']),plan,proof,marks,answers),null);
 const refused=answers.map(a=>({...a,confirmed:false}));
 assert.equal(closeBoreQuestions144(make(),plan,proof,marks,refused),null);
});
