import test from 'node:test';
import assert from 'node:assert/strict';
import {anchorBrief,checkReadings} from '../mcp/vision/anchors111.mjs';

const plan=(id,axis='X',span_px=254)=>({label_id:'L'+id,view_id:'P1',axis,span_px,
 kind:'overall',supports:[{side:0},{side:1}],status:'candidate',score:2});
const sheet=(...links)=>({dimensions:{links},roles:{views:[
 {id:'P1',axes:['X','Y']},{id:'P2',axes:['X','Z']}]},
 material:{views:[{id:'P1',box:[0,0,254,180]}]}});
const read=(id,value,kind='overall',unit='mm')=>({label_id:'L'+id,value,kind,unit});
const draft={size_mm:[25.4,18,12],ops:[['block',25.4,18,12],['blind',6,0,0,4,'max']]};
const rim={...plan(3,null,60),kind:'circle_leader',center_px:[127,90]};
const step={...plan(4,'Z',40),view_id:'P2',kind:'step',supports:[{side:1},{edge:'E2'}],segment:'S1'};

test('before draft: favour supported unique axes, cap crops and suppress ambiguous IDs',()=>{
 const s=sheet({...plan(1),status:'review'},plan(2),rim,step,plan(5,'Y'),plan(6,'Z'),plan(7),plan(7));
 s.dimensions.ambiguous=['L6'];
 const copy=structuredClone(s);
 const {label_ids,text}=anchorBrief(s);
 assert.deepEqual(label_ids,['L2','L5','L3','L4']);
 assert.ok(text.includes('readings')&&!text.includes('254'));
 assert.deepEqual(s,copy);
 assert.deepEqual(anchorBrief({}),{label_ids:[],text:''});
});

test('readings normalize explicit units and distinguish envelope from the operation',()=>{
 const s=sheet(plan(1),plan(2,'Y',180));
 const r=checkReadings(s,[read(1,1,'linear','in'),read(2,'1,8','overall','см')],draft);
 assert.deepEqual(r.summary,{total:2,matched:2,review:0,conflicts:0});
 assert.equal(r.advice,'');
 const wrong=checkReadings(s,[read(1,25.4)],{size_mm:{x:25.4,y:18,z:12},ops:[['block',26,18,12]]});
 assert.deepEqual(wrong.checks[0].codes,['OPERATION_CONFLICT']);
 assert.match(wrong.advice,/L1/);
});

test('invalid units, numbers, unknown IDs, ambiguous anchors and repeated readings are never matched',()=>{
 const s=sheet(plan(1),plan(2),plan(3),plan(4),plan(4));
 const {checks,summary}=checkReadings(s,[read(1,5,'linear','px'),read(2,5),read(2,6),read(3,'32±0.1'),read(4,9),read(5,12),null],draft);
 assert.equal(summary.matched,0);
 assert.deepEqual(checks.map(c=>c.codes[0]),['CHECK_UNIT','DUPLICATE_READING','DUPLICATE_READING','CHECK_NUMBER','AMBIGUOUS_ANCHOR','UNKNOWN_LABEL','UNKNOWN_LABEL']);
});

test('conflicting scales warn both labels only within the same view',()=>{
 const s=sheet(plan(1),plan(2,'Y',90),{...plan(3,'Z',24),view_id:'P2'});
 const r=checkReadings(s,[read(1,25.4),read(2,18),read(3,12)],draft);
 assert.deepEqual(r.checks.map(c=>c.codes),[['SCALE_CONFLICT'],['SCALE_CONFLICT'],[]]);
});

test('nominals need opposing supports, a step is not an envelope or a verified floor',()=>{
 const s=sheet({...plan(1),supports:[{side:0},{side:0}]},step);
 assert.deepEqual(checkReadings(s,[read(1,25.4),read(4,12)],draft).checks.map(c=>c.codes),
  [['VERIFY_SUPPORT'],['KIND_CONFLICT']]);
 const r=checkReadings(s,[read(4,5,'depth')],draft).checks[0];
 assert.equal(r.expected_mm,4);
 assert.deepEqual(r.codes,['DEPTH_CONFLICT','VERIFY_FLOOR']);
 assert.equal(checkReadings(s,[read(4,4,'depth')],draft).summary.review,1);
});

test('radial reading uses a unique projected rim and treats R as half a diameter',()=>{
 const s=sheet(plan(1),rim);
 const r=checkReadings(s,[read(1,25.4),read(3,3,'radius')],draft);
 assert.equal(r.summary.matched,2);
 assert.equal(r.checks[1].op,1);
 assert.deepEqual(checkReadings(s,[read(3,3,'diameter')],draft).checks[0].codes,['OPERATION_CONFLICT']);
 const d={...draft,ops:[draft.ops[0],['hole',6,5,0]]};
 assert.deepEqual(checkReadings(s,[read(3,6,'diameter')],d).checks[0].codes,['VERIFY_RIM']);
});

test('pattern rim identifies the hole diameter and not the pitch diameter',()=>{
 const s=sheet({...rim,center_px:[177,90],span_px:20});
 const d={...draft,ops:[draft.ops[0],['pattern',2,0,0,4,10]]};
 assert.equal(checkReadings(s,[read(3,2,'diameter')],d).summary.matched,1);
 assert.deepEqual(checkReadings(s,[read(3,10,'diameter')],d).checks[0].codes,['OPERATION_CONFLICT']);
});
