import assert from 'node:assert/strict';
import {compiledPlan} from '../mcp/vision/tools.mjs';
import {threadSources,bindThreads} from '../mcp/vision/scenario-trace.mjs';
import {shapeDraft} from '../mcp/vision/shape.mjs';
import test from 'node:test';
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
const plain=structuredClone(sample);plain.ocr.candidates.shift();delete plain.body.features[1].thread;delete plain.body.passport.engineering.construction[1].thread;
assert(compiledPlan(plain).accepted);
plain.body.features[1].required_operations=[{id:'other',args:{}}];
assert(compiledPlan(plain).issues.some(i=>i.code==='REQUIRED_OPERATION_UNSUPPORTED'));
const draft=shapeDraft(sample,{views:[]},{description:'Синтетическая заготовка',datum:'Центр',size_mm:[24,18,5],ops:[['block','m3','m4','m5'],['hole','m2',0,0]],threads:[{source_ref:'m1',feature_id:'f2'}]});
assert.equal(draft.body.features[1].thread.fit,'6H');
assert.equal(draft.body.passport.engineering.construction[1].thread.pitch_mm,1);
});
