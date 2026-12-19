import assert from 'node:assert/strict';
import {compiledPlan} from '../mcp/vision/tools.mjs';
import {threadSources,bindThreads} from '../mcp/vision/scenario-trace.mjs';
import {shapeDraft} from '../mcp/vision/shape.mjs';
import {statement} from '../mcp/vision/coverage.mjs';
import test from 'node:test';
test('read a through metric callout without inventing an unprinted standard',()=>{
 const r={ocr:{candidates:[{id:'t',kind:'thread',role:'size',text:'M6×1–6H THRU',box:[1,2,40,10]}]},body:{}};
 const [source]=threadSources(r);
 assert.equal(source.nominal_diameter_mm,6);assert.equal(source.pitch_mm,1);assert.equal(source.fit,'6H');
 assert.equal(source.through,true);assert.equal(source.side,'internal');assert.equal(source.standard,undefined);
 assert.equal(source.unsupported,true);assert.deepEqual(source.missing_fields,['standard']);
 const read=statement(r.ocr.candidates[0]);assert.equal(read.status,'accepted_reading');assert.equal(read.thread_observation.fit,'6H');assert.equal(read.thread_observation.through,true);
 const features=[{id:'f2'}],ops=[{type:'hole',feature_id:'f2',through:true}];
 assert.throws(()=>bindThreads(r,features,ops,[{feature_id:'f2',ref:'t'}]),/THREAD_LINK_SCHEMA/);
 assert.throws(()=>bindThreads(r,features,ops,[{feature_id:'hole1',source_ref:'t'}]),/THREAD_TARGET_UNKNOWN.*f2/);
 assert.throws(()=>bindThreads(r,features,ops,[{feature_id:'f2',source_ref:'t'}]),/THREAD_FIELDS_MISSING.*standard/);
 r.ocr.candidates[0].text='M8×1,25-6H ISO 68-1 THRU';
 const [complete]=threadSources(r);assert.equal(complete.through,true);assert.equal(complete.pitch_mm,1.25);assert(!complete.unsupported);
 assert.throws(()=>bindThreads(r,features,[{...ops[0],through:false}],[{feature_id:'f2',source_ref:'t'}]),/THREAD_THROUGH_MISMATCH/);
 bindThreads(r,features,ops,[{feature_id:'f2',source_ref:'t'}]);assert.equal(ops[0].thread.through,true);
});
test('Проверка резьбы, источника, операции и защитного отказа',()=>{
const {sample,cases}={
  "sample": {
    "fixture": "synthetic approval, isolated compiler input",
    "ocr": {
      "candidates": [
        {
          "id": "m1",
          "role": "size",
          "kind": "thread",
          "text": "M6x1-6H ISO 68-1",
          "box": [
            10,
            0,
            60,
            12
          ]
        },
        {
          "id": "m2",
          "role": "size",
          "kind": "diameter",
          "text": "Ø5",
          "box": [
            10,
            15,
            60,
            12
          ]
        },
        {
          "id": "m3",
          "role": "size",
          "kind": "linear",
          "text": "24",
          "box": [
            10,
            30,
            60,
            12
          ]
        },
        {
          "id": "m4",
          "role": "size",
          "kind": "linear",
          "text": "18",
          "box": [
            10,
            45,
            60,
            12
          ]
        },
        {
          "id": "m5",
          "role": "size",
          "kind": "linear",
          "text": "5",
          "box": [
            10,
            60,
            60,
            12
          ]
        }
      ]
    },
    "body": {
      "features": [
        {
          "id": "blank",
          "parameters": {
            "x": {
              "value": 24,
              "status": "confirmed",
              "unit": "mm",
              "source_ref": "m3",
              "candidate_ids": [
                "m3"
              ]
            },
            "y": {
              "value": 18,
              "status": "confirmed",
              "unit": "mm",
              "source_ref": "m4",
              "candidate_ids": [
                "m4"
              ]
            },
            "z": {
              "value": 5,
              "status": "confirmed",
              "unit": "mm",
              "source_ref": "m5",
              "candidate_ids": [
                "m5"
              ]
            }
          }
        },
        {
          "id": "tap",
          "thread": {
            "source_ref": "m1",
            "feature_id": "tap",
            "standard": "ISO 68-1",
            "type": "metric",
            "nominal_diameter_mm": 6,
            "pitch_mm": 1,
            "fit": "6H",
            "side": "internal"
          },
          "parameters": {
            "pilot": {
              "value": 5,
              "status": "confirmed",
              "unit": "mm",
              "source_ref": "m2",
              "candidate_ids": [
                "m2"
              ]
            }
          }
        }
      ],
      "passport": {
        "views": [],
        "engineering": {
          "body_count": 1,
          "size_mm": [
            24,
            18,
            5
          ],
          "coordinate_system": {
            "origin": "center",
            "axes": "XYZ"
          },
          "construction": [
            {
              "feature_id": "blank",
              "type": "block",
              "size": [
                "blank.x",
                "blank.y",
                "blank.z"
              ]
            },
            {
              "feature_id": "tap",
              "type": "hole",
              "diameter": "tap.pilot",
              "axis": "Z",
              "through": true,
              "center": [
                0,
                0
              ],
              "thread": {
                "source_ref": "m1",
                "feature_id": "tap",
                "standard": "ISO 68-1",
                "type": "metric",
                "nominal_diameter_mm": 6,
                "pitch_mm": 1,
                "fit": "6H",
                "side": "internal"
              }
            }
          ]
        }
      }
    }
  },
  "cases": [
    {
      "name": "correct",
      "input": {
        "feature_id": "tap",
        "type": "hole",
        "diameter": "tap.pilot",
        "axis": "Z",
        "through": true,
        "center": [
          0,
          0
        ],
        "thread": {
          "source_ref": "m1",
          "feature_id": "tap",
          "standard": "ISO 68-1",
          "type": "metric",
          "nominal_diameter_mm": 6,
          "pitch_mm": 1,
          "fit": "6H",
          "side": "internal"
        }
      }
    },
    {
      "name": "smooth",
      "input": {
        "feature_id": "tap",
        "type": "hole",
        "diameter": "tap.pilot",
        "axis": "Z",
        "through": true,
        "center": [
          0,
          0
        ]
      }
    },
    {
      "name": "buttress",
      "input": {
        "feature_id": "tap",
        "type": "hole",
        "diameter": "tap.pilot",
        "axis": "Z",
        "through": true,
        "center": [
          0,
          0
        ],
        "thread": {
          "source_ref": "m1",
          "feature_id": "tap",
          "standard": "ISO 68-1",
          "type": "buttress",
          "nominal_diameter_mm": 6,
          "pitch_mm": 1,
          "fit": "6H",
          "side": "internal"
        }
      }
    },
    {
      "name": "pitch",
      "input": {
        "feature_id": "tap",
        "type": "hole",
        "diameter": "tap.pilot",
        "axis": "Z",
        "through": true,
        "center": [
          0,
          0
        ],
        "thread": {
          "source_ref": "m1",
          "feature_id": "tap",
          "standard": "ISO 68-1",
          "type": "metric",
          "nominal_diameter_mm": 6,
          "pitch_mm": 0.75,
          "fit": "6H",
          "side": "internal"
        }
      }
    },
    {
      "name": "external",
      "input": {
        "feature_id": "tap",
        "type": "hole",
        "diameter": "tap.pilot",
        "axis": "Z",
        "through": true,
        "center": [
          0,
          0
        ],
        "thread": {
          "source_ref": "m1",
          "feature_id": "tap",
          "standard": "ISO 68-1",
          "type": "metric",
          "nominal_diameter_mm": 6,
          "pitch_mm": 1,
          "fit": "6H",
          "side": "external"
        }
      }
    },
    {
      "name": "foreign",
      "input": {
        "feature_id": "tap",
        "type": "hole",
        "diameter": "tap.pilot",
        "axis": "Z",
        "through": true,
        "center": [
          0,
          0
        ],
        "thread": {
          "source_ref": "m1",
          "feature_id": "blank",
          "standard": "ISO 68-1",
          "type": "metric",
          "nominal_diameter_mm": 6,
          "pitch_mm": 1,
          "fit": "6H",
          "side": "internal"
        }
      }
    },
    {
      "name": "fit",
      "input": {
        "feature_id": "tap",
        "type": "hole",
        "diameter": "tap.pilot",
        "axis": "Z",
        "through": true,
        "center": [
          0,
          0
        ],
        "thread": {
          "source_ref": "m1",
          "feature_id": "tap",
          "standard": "ISO 68-1",
          "type": "metric",
          "nominal_diameter_mm": 6,
          "pitch_mm": 1,
          "fit": "6G",
          "side": "internal"
        }
      }
    },
    {
      "name": "standard",
      "input": {
        "feature_id": "tap",
        "type": "hole",
        "diameter": "tap.pilot",
        "axis": "Z",
        "through": true,
        "center": [
          0,
          0
        ],
        "thread": {
          "source_ref": "m1",
          "feature_id": "tap",
          "standard": "other",
          "type": "metric",
          "nominal_diameter_mm": 6,
          "pitch_mm": 1,
          "fit": "6H",
          "side": "internal"
        }
      }
    }
  ]
};
const results=[];
for(const c of [...cases,{name:'no fit',input:{...cases[0].input,thread:{...cases[0].input.thread,fit:undefined}}}]){
 const r=structuredClone(sample);
 r.body.passport.engineering.construction[1]=structuredClone(c.input);
 const before=structuredClone(r);
 const plan=compiledPlan(r);
 assert.deepEqual(r,before);
 assert(!plan.accepted&&!plan.steps.length);
 assert.equal(plan.scenario.parameters_verified,c.name==='correct');
 assert.equal(plan.issues[0].code,c.name==='correct'?'THREAD_NATIVE_FIT_UNSUPPORTED':c.name==='smooth'?'THREAD_MISSING':'THREAD_MISMATCH');
 if(c.name==='correct'){
  const [t]=plan.scenario.operations;
  assert.equal(t.pilot_mm,5);assert.equal(t.after,'op3');
  for(const [k,v] of Object.entries(sample.body.features[1].thread))assert.equal(t[k],v);
 }
 results.push({name:c.name,plan});
}
const r=structuredClone(sample);
delete r.body.features[1].thread;delete r.body.passport.engineering.construction[1].thread;
assert(compiledPlan(r).issues.some(i=>i.code==='THREAD_SOURCE_UNBOUND'));
bindThreads(r,r.body.features,r.body.passport.engineering.construction,[{source_ref:'m1',feature_id:'tap'}]);
assert(compiledPlan(r).scenario.parameters_verified);
r.body.features[1].parameters.pilot.source_ref='m3';
assert.equal(compiledPlan(r).issues[0].code,'THREAD_PILOT_UNVERIFIED');
const other=structuredClone(sample);
other.ocr.candidates[0].text='M8×1,25-6H ISO 68-1';
other.ocr.candidates[1].text='Ø6.8';
other.body.features[1].parameters.pilot.value=6.8;
delete other.body.features[1].thread;
bindThreads(other,other.body.features,other.body.passport.engineering.construction,[{source_ref:'m1',feature_id:'tap'}]);
assert.equal(compiledPlan(other).scenario.operations[0].pitch_mm,1.25);
const through=structuredClone(sample);
through.ocr.candidates[0].text+=' THRU';
delete through.body.features[1].thread;delete through.body.passport.engineering.construction[1].thread;
bindThreads(through,through.body.features,through.body.passport.engineering.construction,[{source_ref:'m1',feature_id:'tap'}]);
const throughPlan=compiledPlan(through);
assert.equal(throughPlan.scenario.operations[0].through,true);
assert(throughPlan.scenario.operations[0].check.includes('through'));
assert(!throughPlan.accepted);
through.body.passport.engineering.construction[1].through=false;
assert(compiledPlan(through).issues.some(i=>i.code==='THREAD_MISMATCH'));
// Fully specified offline contracts for a future native API path. CAD execution
// remains prohibited because this bridge cannot write/read the selected fit.
for(const item of [{d:6,p:1,pilot:5,xy:[0,0]},{d:8,p:1.25,pilot:6.8,xy:[3,-2]}]){
 const fixture=structuredClone(sample),f=fixture.body.features[1],op=fixture.body.passport.engineering.construction[1];
 fixture.ocr.candidates[0].text=`M${item.d}×${item.p}-6H ISO 261 THRU`;
 fixture.ocr.candidates[1].text=`Ø${item.pilot}`;f.parameters.pilot.value=item.pilot;
 delete f.thread;delete op.thread;
 bindThreads(fixture,fixture.body.features,fixture.body.passport.engineering.construction,[{source_ref:'m1',feature_id:'tap'}]);
 if(item.xy[0]){
  for(const [i,k] of ['dx','dy'].entries()){
   const id='m'+(6+i),n=Math.abs(item.xy[i]);fixture.ocr.candidates.push({id,role:'size',kind:'linear',text:String(n),box:[10,80+i*15,60,12]});
   f.parameters[k]={value:n,status:'confirmed',unit:'mm',source_ref:id,candidate_ids:[id]};
  }
  op.center=['tap.dx',['neg','tap.dy']];
 }
 op.thread_target={kind:'internal_cylindrical_wall',feature_id:'tap',axis:'Z',center_mm:item.xy,pilot_diameter_mm:item.pilot,axial_span_mm:[-2.5,2.5]};
 const plan=compiledPlan(fixture),request=plan.scenario.operations[0];
 assert.equal(plan.scenario.parameters_verified,true,JSON.stringify(plan.issues));
 assert.deepEqual(plan.issues.map(i=>i.code),['THREAD_NATIVE_FIT_UNSUPPORTED']);
 assert.deepEqual(plan.steps,[]);assert.equal(plan.accepted,false);
 assert.deepEqual(request.target_face,op.thread_target);assert.equal(request.depth_mm,5);assert.equal(request.fit,'6H');assert.equal(request.pitch_mm,item.p);assert.equal(request.nominal_diameter_mm,item.d);assert.equal(request.through,true);
 for(const patch of [{feature_id:'blank'},{kind:'external_cylindrical_wall'},{center_mm:[item.xy[0]+1,item.xy[1]]},{axial_span_mm:[-2.5,1.5]},{pilot_diameter_mm:item.d}]){
  const wrong=structuredClone(fixture);Object.assign(wrong.body.passport.engineering.construction[1].thread_target,patch);
  const result=compiledPlan(wrong);assert(!result.accepted&&!result.steps.length);assert(result.issues.some(i=>i.code==='THREAD_TARGET_FACE_MISMATCH'));assert.equal(result.scenario.operations.length,0);
 }
 const lost=structuredClone(fixture);delete lost.body.passport.engineering.construction[1].thread.fit;
 const result=compiledPlan(lost);assert(!result.accepted&&!result.steps.length);assert(result.issues.some(i=>i.code==='THREAD_MISMATCH'));
}
const plain=structuredClone(sample);plain.ocr.candidates.shift();delete plain.body.features[1].thread;delete plain.body.passport.engineering.construction[1].thread;
assert(compiledPlan(plain).accepted);
plain.body.features[1].required_operations=[{id:'other',args:{}}];
assert(compiledPlan(plain).issues.some(i=>i.code==='REQUIRED_OPERATION_UNSUPPORTED'));
const draft=shapeDraft(sample,{views:[]},{description:'Синтетическая заготовка',datum:'Центр',size_mm:[24,18,5],ops:[['block','m3','m4','m5'],['hole','m2',0,0]],threads:[{source_ref:'m1',feature_id:'f2'}]});
assert.equal(draft.body.features[1].thread.fit,'6H');
assert.equal(draft.body.passport.engineering.construction[1].thread.pitch_mm,1);
});
