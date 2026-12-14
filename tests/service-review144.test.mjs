import assert from 'node:assert/strict';
import test from 'node:test';
import {serviceEvidence144,closedServiceQuestions144} from '../mcp/vision/service-review144.mjs';

const question='Перечитать неразборчивые надписи этого участка. Число фрагментов в пакете 1.';
const note={literal:'ALL DIMENSIONS ARE IN MILLIMETERS',crop:[10,105,160,16],frame_id:'frame'};
const stamp={id:'m1',box:[12,106,156,14],text:note.literal,role:'note',source:'model_vision'};
const record={source:{width:250,height:140},ocr:{candidates:[stamp],sweep:{1:{more:false,question}}},
 body:{features:[],passport:{views:[]}}};
const row={candidate_id:'m1',role:'note',text:note.literal};
const src={width:250,height:140,data:Buffer.alloc(250*140*4,255)};

test('service notes require an independent source receipt and consistent printed text',()=>{
 assert.deepEqual(serviceEvidence144(record,src,[],note,row),{kind:'sheet_unit',literal:note.literal,frame_id:'frame'});
 assert.equal(serviceEvidence144(record,src,[],null,row),null);
 assert.equal(serviceEvidence144(record,src,[],note,{...row,text:'ALL DIMENSIONS ARE IN INCHES'}),null);
 const bound={...record,body:{...record.body,features:[{parameters:{length:{candidate_ids:['m1']}}}]}};
 assert.equal(serviceEvidence144(bound,src,[],note,row),null);
 assert.equal(serviceEvidence144(record,src,[],note,{...row,text:'?',role:'nontext'}),null);
});

test('generic tile questions close only when the remaining crop set also clears',()=>{
 const accepted=[{id:'m1'}],known={box:stamp.box},unknown={box:[20,30,16,8]};
 assert.deepEqual(closedServiceQuestions144(record,[known],accepted),[1]);
 assert.deepEqual(closedServiceQuestions144(record,[known,unknown],accepted),[]);
 const extra={...record,ocr:{...record.ocr,candidates:[stamp,{id:'m2',text:'?',box:unknown.box}]}};
 assert.deepEqual(closedServiceQuestions144(extra,[known,unknown],accepted),[]);
 const specific={...record,ocr:{...record.ocr,sweep:{1:{more:false,question:'Check the depth of the hole.'}}}};
 assert.deepEqual(closedServiceQuestions144(specific,[known],accepted),[]);
});
