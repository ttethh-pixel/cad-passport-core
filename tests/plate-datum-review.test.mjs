import test from 'node:test';
import assert from 'node:assert/strict';
import {plateDatumCard,answerPlateDatum} from '../mcp/vision/plate-datum-review.mjs';

const proposal={coordinate_system:{origin:'Центр прямоугольной заготовки',axes:'X=вправо, Y=вверх, Z=вдоль оси отверстия'},
 previous:{origin:'model text',axes:'XYZ'},view_id:'main',second_view_id:'edge',sources:['m1','m2','m3','m4','m5','m6'],
 coordinates:[{axis:'x',from:'min',expression:['sub','m5',['half','m1']],value_mm:3}]};
const make=()=>({drawing_id:'sample',revision:4,source:{sha256:'drawing'},body:{features:[{id:'f1'}],passport:{views:[{id:'main'},{id:'edge'}],
 engineering:{coordinate_system:proposal.previous,construction:[{type:'block'}]}}},ocr:{candidates:[],managed_reading:{token:'token'}}});

test('datum question scopes an explicit operator decision to the same source, revision and geometry',async()=>{
 let record=make(),writes=0;
 const store={addModelReadings:async(id,rev,rows,{readingSession})=>{writes++;record={...record,revision:rev+1,ocr:{...record.ocr,managed_reading:readingSession}};return record;},
 save:async(body,_ocr,{readingSession})=>{writes++;const {drawing_id,expected_revision,...newBody}=body;record={...record,body:newBody,revision:expected_revision+1,ocr:{...record.ocr,managed_reading:readingSession}};return record;}};
 const card=()=>plateDatumCard(record,proposal,{},false);
 const args=(choice='Да')=>({...card().answer_scope,question_id:card().question.id,choice,operator_confirmed:true});
 const call=(a,p=proposal)=>answerPlateDatum(store,record,a,{},p);
 assert.equal(card().status,'HUMAN_DIMENSION_REQUIRED');
 assert.equal((await call({...args(),revision:3})).status,'DATUM_QUESTION_STALE');
 assert.equal((await call({...args(),source_sha256:'other'})).status,'DATUM_QUESTION_STALE');
 assert.equal((await call({...args(),operator_confirmed:false})).status,'OPERATOR_CONFIRMATION_REQUIRED');
 assert.equal((await call(args(),{...proposal,sources:['wrong']})).status,'DATUM_QUESTION_STALE');
 assert.equal(writes,0);
 const unknown=await call(args('По чертежу не определить'));
 assert.equal(unknown.status,'DATUM_UNRESOLVED');assert.equal(unknown.ready_for_construction,false);
 assert.equal((await call(args('По чертежу не определить'))).cached,true);assert.equal(writes,1);
 const previous=structuredClone(record.body.passport.engineering.construction);
 const yes=await call(args());assert.equal(yes.status,'DATUM_OPERATOR_CONFIRMED');assert.equal(yes.ready_for_construction,false);
 assert.deepEqual(record.body.passport.engineering.coordinate_system,proposal.coordinate_system);
 assert.deepEqual(record.body.passport.engineering.construction,previous);
 assert.deepEqual(record.ocr.managed_reading.datum_review.proposal.previous,proposal.previous);
});
