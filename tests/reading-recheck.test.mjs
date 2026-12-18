import {test} from 'node:test';
import assert from 'node:assert/strict';
import {suspiciousReadings,readbackPacket,scopedReadback} from '../mcp/vision/reading-recheck.mjs';
import {effectiveReadings} from '../mcp/reading-source.mjs';

function fixture(){
 const entries=[
  ['m1','83','size'],['m2','2x99 THRU','note'],['m3','49 |','note'],
  ['m4','A','note'],['m5','A-A','note'],['m6','O22','note'],['m7','mm','note'],
 ];
 const labels=entries.map((_,i)=>({id:'L'+(i+1),box:[20+i*30,40,25,20],context:[0,0,270,180],
  ...(i===2||i===3||i===4?{anchors:[[10,160],[250,160]],extensions:['left','right']}:{}),zone:'z1'}));
 labels.push({id:'L8',box:[250,40,15,20],context:[0,0,270,180],
  anchors:[[10,160],[250,160]],extensions:['left','right'],zone:'z1'});
 const candidates=entries.map(([id,text,role],i)=>({id,text,role,kind:role==='size'?'linear':'note',box:labels[i].box}));
 return {drawing_id:'drawing',revision:2,source:{sha256:'source',width:270,height:180},body:{ignored_ids:[],passport:{views:[]},features:[]},
  ocr:{candidates,managed_reading:{coverage:{sha256:'source',complete:true,labels,evidence:[],claims:[],retries:[],
   zones:[{id:'z1',box:[0,0,270,180],status:'read'}]}}}};
}

test('one addressed readback tracks malformed symbols and missing text without guessing a value',()=>{
 const r=fixture();
 const targets=suspiciousReadings(r);
 assert.deepEqual(targets.map(t=>t.label_id),['L2','L6','L3','L4','L8']);
 assert.equal(targets.find(t=>t.label_id==='L8').original,null);
 const packet=readbackPacket(r,{},[],{revision:2},false);
 assert.equal(packet.status,'READING_RECHECK_REQUIRED');
 assert.equal(packet.ticket,readbackPacket(r,{},[],{revision:2},false).ticket);
 assert.equal(scopedReadback(r,packet,{ticket:'foreign',readings:[['L2','Ø9']]}).status,'READBACK_CONTEXT_STALE');
 const result=scopedReadback(r,packet,{ticket:packet.ticket,readings:[['L2','2x99 THRU'],['wrong','22'],['L6','Ø22']]});
 assert.equal(result.errors.length,1);
 assert.equal(result.rows[0].normalization,null);
 assert.equal(result.rows[1].normalization.value_mm,22);
 r.ocr.managed_reading.reading_rechecks=result.rows;
 assert.deepEqual(effectiveReadings(r),r.ocr.candidates);
 assert(!readbackPacket(r,{},[],{revision:2},false).reading_targets.some(t=>t.label_id==='L2'||t.label_id==='L6'));
 const proof={...result.rows[1],actor:'human',operator_confirmed:true,revision:3};
 r.ocr.managed_reading.reading_confirmations=[proof];
 assert.equal(effectiveReadings(r).find(row=>row.id==='m6').text,'Ø22');
 assert.equal(r.ocr.candidates.find(row=>row.id==='m6').text,'O22');
 assert(!suspiciousReadings(r).some(row=>row.label_id==='L6'));
 r.ocr.managed_reading.reading_confirmations=[{...proof,source_sha256:'foreign'}];
 assert.equal(effectiveReadings(r).find(row=>row.id==='m6').text,'O22');
 r.ocr.managed_reading.reading_confirmations=[{...proof,actor:'reader'}];
 assert.equal(effectiveReadings(r).find(row=>row.id==='m6').text,'O22');
});
