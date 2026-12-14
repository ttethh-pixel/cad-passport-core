import assert from 'node:assert/strict';
import test from 'node:test';
import {compactPassport143} from '../scripts/pilot-120/compact-passport143.mjs';

const source={drawing_id:'current',revision:2,source:{width:1000,height:800}};
const metadata=[{compact_evidence:[
  {drawing_id:'current',revision:2,view_ids:['P1'],label_ids:['L2']},
  {drawing_id:'current',revision:1,view_ids:['P2'],label_ids:['L1']},
  {drawing_id:'other',revision:2,view_ids:['P3'],label_ids:['L3']},
]}];
const payload={
  status:'NEEDS_EVIDENCE',views:[{view_id:'P1',role:'front'}],
  features:[{name:'Заготовка',view_id:'P1',parameters:[{name:'Длина',literal:'40',label_id:'L2'}]}],
  unresolved:[{view_id:'P1',question:'Какова единица?',label_id:'L2'}],
};

test('compact passport resolves references only on the current revision',()=>{
  const check=(p,m=metadata)=>compactPassport143(p,m,source);
  assert.deepEqual(check(payload),{ok:true,issues:[],parameters:1,issued_labels:1,issued_views:1});
  for(const label_id of ['L1','L3','missing']){
    const copy=structuredClone(payload);
    copy.features[0].parameters[0].label_id=label_id;
    assert.deepEqual(check(copy).issues,['UNBOUND_PARAMETER']);
  }
  assert.ok(check({...payload,views:[{view_id:'P2',role:'front'}]}).issues.includes('UNKNOWN_OR_REPEATED_VIEW'));
  assert.ok(check(payload,[]).issues.includes('MISSING_RECEIPTS'));
});

test('compact needs-evidence outcomes require an addressed question within the source',()=>{
  const unresolved=(box_px)=>[{view_id:'P1',question:'Уточните глубину',box_px}];
  assert.equal(compactPassport143({...payload,unresolved:unresolved([930,750,70,50])},metadata,source).ok,true);
  assert.deepEqual(compactPassport143({...payload,unresolved:unresolved([930,750,70,51])},metadata,source).issues,['UNBOUND_QUESTION']);
  assert.deepEqual(compactPassport143({...payload,unresolved:[]},metadata,source).issues,['INCOMPLETE_OUTCOME']);
  assert.deepEqual(compactPassport143({...payload,status:'PASSPORT_FOR_REVIEW'},metadata,source).issues,['INCOMPLETE_OUTCOME']);
});
