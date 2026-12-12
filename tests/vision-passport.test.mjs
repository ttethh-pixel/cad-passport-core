import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtemp, writeFile, rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {DrawingPassports} from '../mcp/drawing-passport.mjs';
import {analyzePassportDrawing} from '../mcp/drawing-review.mjs';

const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aD1sAAAAASUVORK5CYII=';
async function fixture(t, analyze) {
  const root=await mkdtemp(path.join(os.tmpdir(),'tflex-vision-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const file=path.join(root,'drawing.jpg');
  await writeFile(file,'owned mock raster');
  const calls=[];
  const fail=()=>{throw Error('External OCR must not run on the model path');};
  const store=new DrawingPassports(path.join(root,'passports'),fail,undefined,undefined,{
    analyze:analyze??fail,
    worker:async (_file,mode)=>{
      calls.push(mode);
      if(mode==='ink')return JSON.stringify({width:120,height:120,points:[],layout_candidates:[]});
      assert.equal(mode,'overlay');return png;
    },
    fragment:async (_file,box)=>{calls.push(['fragment',box]);return {box,png};},
  });
  return {store,file,calls};
}

test('default preparation returns the whole sheet and an explicit model passport task without external OCR',async t=>{
  const {store,file,calls}=await fixture(t);
  const result=await store.prepare(file);
  assert.equal(result.status,'succeeded');
  assert.equal(result.reading_mode,'model_vision');
  assert.equal(result.engine,'model');
  assert.equal(result.ready_for_construction,false);
  assert.deepEqual(result.candidates,[]);
  assert.deepEqual(calls,['ink','overlay']);
  assert.equal(result.fragments[0].kind,'sheet');
  assert.deepEqual(result.fragments[0].box,[0,0,120,120]);
  assert.deepEqual(result.fragments[0].image_size_px,[1,1]);
  assert.match(result.model_task.instruction,/source_requirements/);
  assert.match(result.model_task.instruction,/equidistant/);
  const saved=await store.get(result.drawing_id,1);
  assert.equal(saved.ocr.reading_mode,'model_vision');
  assert.equal(saved.source.sha256.length,64);
  assert.equal(saved.audit.automatic_review.mode,'review_views');
});

test('explicit model takes precedence over legacy OCR flags and can omit image rendering',async t=>{
  const {store,file,calls}=await fixture(t);
  const result=await store.prepare(file,false,true,true,'model');
  assert.equal(result.reading_mode,'model_vision');
  assert.deepEqual(result.fragments,[]);
  assert.deepEqual(calls,['ink']);
  assert.ok(result.model_task);
});

test('explicit external candidates including numeric provenance appear in the first saved revision',async t=>{
  const candidate={id:'d1',text:'30',box:[40,20,12,9],angle:270,confidence:35,source:'numeric_tesseract'};
  const {store,file}=await fixture(t,async (_file,_recognize,options)=>{
    assert.equal(options.engine,'tesseract');
    return {engine:'tesseract',candidates:[candidate],annotations:[],elapsed_ms:22,warnings:[]};
  });
  const result=await store.prepare(file,false,false,false,'tesseract');
  assert.equal(result.reading_mode,'external_ocr');
  assert.equal(result.ocr_elapsed_ms,22);
  const saved=await store.get(result.drawing_id,1);
  assert.deepEqual(saved.ocr.candidates,[candidate]);
  assert.deepEqual(saved.body.candidate_ids,['d1']);
});

test('actual OCR merge is published atomically in passport revision one',async t=>{
  const row=(text,box)=>({id:'same-local-id',text,box,angle:0});
  const recognize=async (_file,mode)=>({engine:'windows',width:120,height:120,fragments:[],annotations:[],
    candidates:mode==='sheet'?[row('60',[5,5,10,10])]:[row('20',[20,20,10,10])]});
  const analyze=(source,_recognize,options)=>analyzePassportDrawing(source,recognize,{...options,
    readNumeric:async()=>({candidates:[{text:'30',box:[50,50,10,10],angle:270,confidence:35},
      {text:'68',box:[5,5,10,10],angle:90,confidence:90}],truncated:false})});
  const {store,file}=await fixture(t,analyze);
  const prepared=await store.prepare(file,false,false,false,'auto');
  const first=await store.get(prepared.drawing_id,1);
  assert.deepEqual(first.ocr.candidates.map(row=>row.text),['60','20','30','68']);
  assert.deepEqual(first.body.candidate_ids,['d1','d2','d3','d4']);
  assert.deepEqual(first.ocr.candidates,prepared.candidates);
  assert.equal(first.ocr.candidates[2].confidence,35);
  assert.equal(first.ocr.candidates[2].angle,270);
});

test('compound model labels keep printed thread, chamfer and fit without approving geometry',async t=>{
  const {store,file}=await fixture(t);
  const first=await store.prepare(file,false);
  const readings=[['M10×1,5','thread'],['2×45°','chamfer'],['Ø20 H7','diameter']].map(([text,kind],i)=>({
    text,kind,role:'size',box:[5+i*25,5,20,10],
  }));
  const saved=await store.addModelReadings(first.drawing_id,1,readings);
  assert.deepEqual(saved.candidates.map(row=>row.text),readings.map(row=>row.text));
  assert.equal((await store.get(first.drawing_id)).audit.automatic_review.mode,'review_views');
  await assert.rejects(store.addModelReadings(first.drawing_id,2,[{text:'unreadable',kind:'thread',role:'size',box:[1,1,10,10]}]));
});

test('legacy explicit OCR selection remains opt-in and unavailable OCR leaves a model task',async t=>{
  let attempts=0;
  const {store,file}=await fixture(t,async (_file,_recognize,options)=>{
    attempts++;
    assert.equal(options.tesseractFirst,true);
    throw Object.assign(Error('test timeout'),{code:'ocr_timeout'});
  });
  const result=await store.prepare(file,false,false,true);
  assert.equal(attempts,1);
  assert.equal(result.reading_mode,'model_vision');
  assert.match(result.ocr_warning,/OCR/);
  assert.deepEqual((await store.get(result.drawing_id,1)).ocr.candidates,[]);
});

test('model crops, commit and passport save preserve anchors, roles, IDs and revision guards',async t=>{
  const {store,file}=await fixture(t);
  const first=await store.prepare(file,false);
  const label=[40,22,14,9];
  const crop=await store.requestModelOcr(first.drawing_id,1,[[30,10,50,40]]);
  assert.equal(crop.expected_result_shape.readings[0].role,'size');
  await assert.rejects(store.requestModelOcr(first.drawing_id,1,[[0.5,0,10,10]]));
  const committed=await store.addModelReadings(first.drawing_id,1,[{box:label,text:'Ø6',kind:'diameter',role:'size'}]);
  assert.equal(committed.revision,2);
  const id=committed.added_candidate_ids[0];
  assert.equal(committed.candidates[0].id,id);
  assert.equal(committed.candidates[0].source,'model_vision');
  await assert.rejects(store.addModelReadings(first.drawing_id,1,[{box:label,text:'6',role:'size'}]),error=>error.code==='PASSPORT_REVISION_MISMATCH');
  const fragment=await store.fragment(first.drawing_id,2,label);
  assert.equal(fragment.fragments[0].png,png);
  assert.equal(fragment.fragments[0].ocr,undefined);
  const saved=await store.save({drawing_id:first.drawing_id,expected_revision:2,candidate_ids:[id],features:[{
    id:'hole',label:'Hole',view_ids:['top'],required:['diameter'],parameters:{diameter:{
      value:6,status:'confirmed',unit:'mm',candidate_ids:[id],source_box:label,requirement_ids:['hole-size'],
    }},
  }],passport:{views:[{id:'top',kind:'view',label:'Top',reviewed:true,box:[0,0,120,120]}],
    steps:[{id:'cut',operation:'hole',feature_ids:['hole'],check:'diameter and exits'}],gaps:[],
    source_requirements:[{id:'hole-size',feature_id:'hole',description:'Ø6',expected_value:6,box:label}]}});
  assert.equal(saved.revision,3);
  assert.equal(saved.audit.automatic_review.mode,'ready');
});

test('conflicting model readings and equal values at distinct places are retained',async t=>{
  const {store,file}=await fixture(t);
  const first=await store.prepare(file,false);
  const readings=[
    {box:[5,5,12,10],text:'60',role:'size'},
    {box:[5,5,12,10],text:'68',role:'size'},
    {box:[60,60,12,10],text:'60',role:'size'},
    {box:[6,5,12,10],text:'60',role:'size'},
  ];
  const committed=await store.addModelReadings(first.drawing_id,1,readings);
  assert.equal(committed.added_candidate_ids.length,3);
  assert.deepEqual(committed.candidates.map(c=>c.text),['60','68','60']);
});
