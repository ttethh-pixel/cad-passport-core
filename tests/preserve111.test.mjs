import test from 'node:test';
import assert from 'node:assert/strict';
import {machiningReview} from '../mcp/vision/preserve111.mjs';
import {compareSheet} from '../mcp/vision/interpret110.mjs';

const block=['block',60,60,10],cylinder=['cylinder',60,10];
const left=['hole',4,-10,0],right=['hole',4,10,0];
const square=[[-5,-5],[5,-5],[5,5],[-5,5]];
const pocket=['pocket',3,square,'max'];
const make=(variant_id,ops,frame)=>({ops,variant_id,frame,origin:frame?'sheet_rims_plan':'possible_bore',
 preview:{status:'review',score:.85},guard:{blocked:false,warnings:[]}});
const check=(a,b,frame='plan')=>machiningReview([make('a',a)],make('b',b,frame));

test('fallback with a complete sequence defers lost machining, including old stock candidates',()=>{
 const alt=make('full',[block,left,right]),stock=make('empty',[block]);
 stock.origin='stock';
 for(const c of [alt,stock])c.engineering={
  features:{risk:true,before_count:2,missing:c===alt?[]:[{op:1}],changed:[],codes:[],after_count:c===alt?2:0},
  volume_codes:[],internal:{risk:false}};
 const result={summary:{},candidates:[alt,stock]};
 assert.deepEqual(compareSheet(result).variant_ids,['full']);
 assert.deepEqual(compareSheet({summary:{},candidates:[stock]}).variant_ids,['empty']);
});

test('sheet merges two independently supported cuts without dropping either reference',()=>{
 const result={summary:{},candidates:[make('a',[block,left]),make('b',[block,right]),
   make('sheet',[block,left,right],'plan'),make('partial',[block,left],'plan')]};
 const copy=structuredClone(result);
 const r=compareSheet(result);
 assert.deepEqual(r.variant_ids,['a','b','sheet']);
 assert.deepEqual(r.retention[0].checks.map(c=>c.matched),[1,1]);
 assert.ok(r.retention[1].codes.includes('FEATURE_CHANGED'));
 assert.deepEqual(result,copy);
 const initial=process.env.TFLEX_LEGACY_RETENTION;
 try{
  process.env.TFLEX_LEGACY_RETENTION='1';
  const old=compareSheet(result);
  assert.deepEqual(old.variant_ids,['a','b']);
  assert.equal('retention' in old,false);
 }finally{
  if(initial===undefined)delete process.env.TFLEX_LEGACY_RETENTION;
  else process.env.TFLEX_LEGACY_RETENTION=initial;
 }
});

test('bolt circle keeps member identity even when decomposed into holes',()=>{
 const pattern=[block,['pattern',4,0,0,4,20]];
 const holes=[block,right,['hole',4,0,10],left,['hole',4,0,-10]];
 assert.equal(check(pattern,holes).held,false);
 const lost=check(pattern,holes.slice(0,-1));
 assert.equal(lost.checks[0].missing[0].member,4);
 assert.ok(lost.codes.includes('PATTERN_CHANGED'));
 assert.ok(check(pattern,[...holes,['hole',4,12,12]]).codes.includes('UNSUPPORTED_ADDITION'));
 assert.ok(check([block,left,left],[block,left]).held);
});

test('pocket winding may change, but floor, contour and material order must agree',()=>{
 const reverse=['pocket',3,square.slice().reverse(),'max'];
 assert.equal(check([block,pocket,left],[block,left,reverse]).held,false);
 for(const [op,field] of [[['pocket',4,square,'max'],'depth'],[['pocket',3,square,'min'],'entry'],
     [['pocket',3,square.slice(0,3),'max'],'contour']]){
  assert.ok(check([block,pocket],[block,op]).checks[0].changed[0].fields.includes(field));
 }
 const boss=['boss',3,square,'max'];
 assert.ok(check([block,boss,left],[block,left,boss]).codes.includes('MATERIAL_ORDER_CHANGED'));
});

test('blind holes retain diameter, axis, entry and depth, ring retains its implicit hole',()=>{
 const blind=['blind',4,10,0,5,'max'];
 const moved=['blind',5,9,0,6,'min','X'];
 assert.deepEqual(check([block,blind],[block,moved]).checks[0].changed[0].fields,
  ['axis','diameter','center','depth','entry']);
 assert.ok(check([block,blind],[block,right]).held);
 assert.equal(check([['ring',60,8,10]],[cylinder,['hole',8,0,0]]).held,false);
});

test('uncertain reference, axis, size, local material or datum keeps the original hold',()=>{
 assert.ok(check([block,left],[block,left],'front').codes.includes('VERIFY_LOCAL_AXES'));
 assert.ok(check([block,['unknown']],[block,left]).held);
 assert.ok(check([block,left],[['block',60,60,15],left]).held);
 const profile=['profile',10,[[-30,-30],[30,-30],[30,30],[-30,30]]];
 const transverse=['hole',4,0,1,'Y'];
 assert.ok(check([block,transverse],[profile,transverse]).held);
 const after=make('s',[block,left],'plan');
 after.guard.warnings.push('NO_MATERIAL_SAMPLED');
 assert.ok(machiningReview([make('r',[block,left])],after).held);
});
