import assert from 'node:assert/strict';
import test from 'node:test';
import {createRequire} from 'node:module';
import {dimension133,initial133,resumeUnit143} from '../mcp/vision/observations133.mjs';
import {unit143, verifiedUnit143, verifyLiteral143} from '../mcp/vision/readings143.mjs';

import {leaderReading143} from '../mcp/vision/leader-reading143.mjs';

const require=createRequire(new URL('../mcp/package.json',import.meta.url));
const {PNG}=require('pngjs');

test('bare numerals require a registered note and explicit unit or value conflicts are rejected', () => {
  const row={value:'12,5',unit:'mm',literal:'12,5'};
  assert.equal(verifyLiteral143(row).error,'READ_SHEET_UNIT');
  const sheetUnit={unit:'mm',frame_id:'note'};
  assert.deepEqual(verifyLiteral143(row,sheetUnit),{literal:'12,5',unit_source:'sheet_note',unit_frame_id:'note'});
  assert.equal(verifyLiteral143({...row,unit:'cm'},sheetUnit).error,'CHECK_LITERAL_UNIT');
  assert.equal(verifyLiteral143({...row,value:125},sheetUnit).error,'CHECK_LITERAL_VALUE');
  assert.equal(verifyLiteral143({...row,literal:'Ø12,5'},sheetUnit).error,'CHECK_LITERAL');
  assert.equal(verifyLiteral143({...row,literal:'12,5 ±0,1'},sheetUnit).error,'CHECK_LITERAL');
  assert.deepEqual(verifyLiteral143({...row,literal:'12,5 mm'}),{
    literal:'12,5 mm',unit_source:'dimension',unit_frame_id:null
  });
});

test('a unit note is tied to the source image and the current drawing revision', () => {
  const context={},ref={drawing_id:'drawing',revision:'revision'};
  const src=new PNG({width:120,height:60});
  src.data.fill(255);
  const box=[15,20,60,12];
  const first=unit143(context,ref,src,{box});
  assert.deepEqual(first.fragments[0].crop,box);
  assert.equal(first.fragments[0].frame_id,first.frame_id);
  assert.throws(()=>unit143(context,ref,src,{frame_id:'foreign',literal:'ALL DIMENSIONS ARE IN MILLIMETERS'}),/WRONG_UNIT_FRAME/);
  assert.equal(unit143(context,ref,src,{frame_id:first.frame_id,literal:'UNREADABLE'}).status,'READ_SHEET_UNIT');
  assert.equal(unit143(context,ref,src,{frame_id:first.frame_id,literal:'ALL DIMENSIONS ARE IN MILLIMITERS',unit_confirmed:'mm'}).status,'SHEET_UNIT_FOR_REVIEW');
  assert.equal(verifiedUnit143(context,ref).unit,'mm');
  assert.equal(verifiedUnit143(context,{...ref,revision:'other'}),undefined);
});

test('a suspect value is retried alone without dropping other checked page records', () => {
  const state={},ref={drawing_id:'drawing',revision:'revision'};
  const items=['first','suspect'].map((label_id,k)=>({label_id,view_id:'view',axis:'x',kind:'step',
    anchors_px:[[k,0],[k+1,0]],bases:['edge','edge']}));
  const plan={instruction:'Read',groups:[{page:1,mode:'first',items}]};
  const render=label_id=>({label_id,crop:[0,0,4,4],rotation:0,png:'example'});
  const check=row=>verifyLiteral143(row,{unit:'mm',frame_id:'unit'});
  const page=args=>dimension133(state,ref,plan,{page:1,...args},render,check);
  const first=page({});
  const read=(item,value,literal)=>({label_id:item.label_id,frame_id:item.frame_id,value,literal,unit:'mm',kind:'linear'});
  const answers=first.items.map((item,k)=>read(item,k?12:10,k?'21':'10'));
  const wrong=answers.map((row,k)=>({...row,frame_id:answers[1-k].frame_id}));
  assert.throws(()=>page({page_id:first.page_id,answers:wrong}),/WRONG_FRAME/);
  const partial=page({page_id:first.page_id,answers});
  assert.deepEqual(partial.accepted.map(row=>row.label_id),['first']);
  assert.deepEqual(partial.reading_questions143.map(row=>row.code),['CHECK_LITERAL_VALUE']);
  assert.equal(partial.observations133.items[0].literal_evidence.unit_frame_id,'unit');
  const retry=page({retry_label:'suspect'});
  assert.equal(retry.items.length,1);
  assert.notEqual(retry.items[0].frame_id,first.items[1].frame_id);
  const result=page({retry_label:'suspect',page_id:retry.page_id,answers:[read(retry.items[0],21,'21')]});
  assert.deepEqual(result.observations133.items[0],partial.observations133.items[0]);
  assert.deepEqual(result.observations133.items.map(row=>row.mm),[10,21]);
});

test('verified bare readings stay pending and reuse their original frame after a unit note', () => {
  const state={}, context={}, ref={drawing_id:'drawing',revision:1};
  const groups=[{page:1,mode:'first',items:[{label_id:'A',view_id:'view',axis:'x',kind:'step',
    anchors_px:[[12,4],[34,4]],bases:['edge','edge']}]}];
  const plan={instruction:'Read',literal_instruction143:'Save the literal before checking the unit.',groups};
  const render=label_id=>({label_id,crop:[0,0,4,4],rotation:0,png:'example'});
  const handling=row=>verifyLiteral143(row,verifiedUnit143(context,ref),true);
  const page=args=>dimension133(state,ref,plan,{page:1,...args},render,handling);
  const issued=page({});
  assert.match(issued.instruction,/before checking the unit/);
  const row={label_id:'A',frame_id:issued.items[0].frame_id,value:2.5,unit:'unknown',kind:'linear',literal:'2,5 ±0,1'};
  const submitted=page({page_id:issued.page_id,answers:[row]});
  assert.deepEqual(submitted.accepted,[]);
  assert.deepEqual(submitted.observations133.unit_question143.label_ids,['A']);
  assert.equal(submitted.observations133.items[0].status,'WAITING_SHEET_UNIT');
  assert.equal(submitted.observations133.items[0].literal,'2,5 ±0,1');
  assert.equal(submitted.observations133.items[0].mm,undefined);
  assert.throws(()=>page({retry_label:'A'}),/RETRY_NOT_ALLOWED/);
  const legacy=initial133(state,ref,plan,[{label_id:'A',kind:'linear',value:70,unit:'mm'}]);
  assert.equal(legacy.items[0].value,2.5);
  assert.equal(legacy.items[0].status,'WAITING_SHEET_UNIT');
  const src=new PNG({width:48,height:24});
  src.data.fill(255);
  const status=unit143(context,ref,src,{},true);
  assert.equal(status.status,'SHEET_UNIT_UNCONFIRMED');
  assert.equal(verifiedUnit143(context,ref),undefined);
  assert.throws(()=>unit143(context,ref,src,{literal:'ALL DIMENSIONS ARE IN INCHES'},true),/WRONG_UNIT_FRAME/);
  const noteFrame=unit143(context,ref,src,{box:[3,5,42,15]});
  const unit=unit143(context,ref,src,{frame_id:noteFrame.frame_id,literal:'ALL DIMENSIONS ARE IN INCHES'});
  assert.equal(unit.status,'SHEET_UNIT_FOR_REVIEW');
  assert.deepEqual(unit143(context,ref,src,{},true),unit);
  assert.equal(unit143(context,{...ref,revision:2},src,{},true).status,'SHEET_UNIT_UNCONFIRMED');
  assert.equal(resumeUnit143(state,{...ref,revision:2},unit.evidence),null);
  const resumed=resumeUnit143(state,ref,unit.evidence);
  assert.deepEqual(resumed.resumed_labels,['A']);
  assert.equal(resumed.observations133.items[0].status,'REVIEW');
  assert.equal(resumed.observations133.items[0].mm,63.5);
  assert.equal(resumed.observations133.items[0].frame_id,row.frame_id);
  assert.equal(resumed.observations133.items[0].literal_evidence.unit_frame_id,noteFrame.frame_id);
  assert.equal(resumed.observations133.items[0].literal_evidence.symmetric_tolerance,0.1);
  assert.equal(resumeUnit143(state,ref,unit.evidence),null);
});

test('the experimental parser preserves a symmetric tolerance without replacing the nominal', () => {
  const row={value:8,unit:'mm',literal:'8 ±0,05 мм'};
  assert.deepEqual(verifyLiteral143(row,undefined,true),{literal:'8 ±0,05 мм',symmetric_tolerance:0.05,unit_source:'dimension',unit_frame_id:null});
  assert.equal(verifyLiteral143({...row,value:.05},undefined,true).error,'CHECK_LITERAL_VALUE');
  assert.equal(verifyLiteral143({...row,literal:'8 ±50 mm'},undefined,true).error,'CHECK_LITERAL_TOLERANCE');
  assert.equal(verifyLiteral143({...row,literal:'8 ±0,05 / 12'},undefined,true).error,'CHECK_LITERAL');
});

test('addressed horizontal crops preserve a prefix supported by a leader shelf', () => {
  const src=new PNG({width:130,height:80});
  src.data.fill(255);
  const mark=(x,y)=>src.data.fill(0,4*(y*src.width+x),4*(y*src.width+x)+3);
  const label={box:[30,20,80,38],reading_box120:[74,27,26,22],rotation:0};
  for(let x=34;x<=101;x++)mark(x,49);
  for(let y=33;y<=45;y++){mark(45,y);mark(46,y);}
  assert.equal(leaderReading143(src,label),null,'a flat line alone is insufficient');
  for(let step=1;step<=12;step++)mark(34-step,49+step);
  assert.deepEqual(leaderReading143(src,label),{box:[32,20,71,31],shelf_y:49,shelf:[34,101]});
  assert.equal(leaderReading143(src,{...label,turn120:90}),null);
  for(let y=33;y<=45;y++)src.data.fill(255,4*(y*src.width+45),4*(y*src.width+47));
  assert.equal(leaderReading143(src,label),null,'an empty prefix field is insufficient');
});

test('a readable bare literal with unknown units survives a null normalized value',()=>{
  const answer={value:null,unit:'unconfirmed',literal:'80'};
  assert.deepEqual(verifyLiteral143(answer,undefined,true,true),{
    error:'READ_SHEET_UNIT',pending:{value:80,literal:'80'}
  });
  assert.deepEqual(verifyLiteral143({...answer,literal:'80 mm'},undefined,true,true),{error:'CHECK_LITERAL_VALUE'});
  assert.deepEqual(verifyLiteral143({...answer,unit:'mm'},undefined,true,true),{error:'UNREADABLE'});
  assert.deepEqual(verifyLiteral143({...answer,literal:''},undefined,true,true),{error:'UNREADABLE'});
  assert.deepEqual(verifyLiteral143(answer,{unit:'mm',frame_id:'unit'},true,true),{error:'UNREADABLE'});
  assert.deepEqual(verifyLiteral143(answer,undefined,true,false),{error:'UNREADABLE'});
});
