import assert from 'node:assert/strict';
import test from 'node:test';
import {reviewReadingSupports} from '../mcp/vision/managed-reading.mjs';
import {validateSupportSelections} from '../mcp/vision/support-options.mjs';

const observation={label_id:'label',ref:'m1',box:[10,10,20,10],text:'18',zone_id:'side',source_sha256:'sheet'};
const coverage={zones:[{id:'side',view_id:'V2'}]};
const correct={id:'current',ref:'m1',view_id:'V2',axis:'Z',kind:'overall',status:'candidate',anchors_px:[[16,10],[16,65]]};
const sameNumber={...correct,id:'foreign',ref:'m2'};
const otherView={...correct,id:'front',view_id:'V1'};

test('Досверка показывает только опоры прочитанной надписи и её вида',()=>{
 const support_options=[sameNumber,otherView,correct];
 const result=reviewReadingSupports(observation,{support_options},coverage);
 assert.equal(result.status,'SUPPORT_CANDIDATE');
 assert.deepEqual(result.options,[correct]);
 assert.doesNotThrow(()=>validateSupportSelections([{parameter:'f1.z',ref:'m1',view:'V2',support_id:'current'}],support_options));
 for(const support_id of ['foreign','front','previous-revision'])
  assert.throws(()=>validateSupportSelections([{parameter:'f1.z',ref:'m1',view:'V2',support_id}],support_options),/SUPPORT_SELECTION_MISMATCH/);
});

test('Без доказанных однозначных опор чтение остаётся наблюдением с адресным вопросом',()=>{
 for(const [support_options,reason] of [[[sameNumber,otherView],'SUPPORT_NOT_ESTABLISHED'],
  [[{...correct,status:'review'}],'SUPPORT_AMBIGUOUS'],[[correct,{...correct,id:'other'}],'SUPPORT_AMBIGUOUS']]){
  const result=reviewReadingSupports(observation,{support_options},coverage);
  assert.equal(result.status,'SUPPORT_REVIEW_REQUIRED');
  assert.equal(result.reason,reason);
  assert.equal(result.view_id,'V2');
  assert.match(result.question,/двум геометрическим опорам/);
 }
});
