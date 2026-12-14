import assert from 'node:assert/strict';
import {mkdtemp,readdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {readReadingCheckpoints144,saveReadingCheckpoint144,readUnitCheckpoint144,saveUnitCheckpoint144} from '../mcp/vision/reading-checkpoint144.mjs';

import {restoreUnit143,unit143} from '../mcp/vision/readings143.mjs';

test('durable page receipts preserve only addressed readings on the same source revision',async()=>{
  const directory=await mkdtemp(path.join(tmpdir(),'tflex-reading-144-'));
  try{
    const ref={drawing_id:'drawing',revision:1,source:{sha256:'source'}};
    const page_id='b6eaed53-1e1d-44d2-b32f-9e130cc0a3ae';
    const reading={label_id:'L4',frame_id:'bound-frame',crop:[1,2,3,4],
      status:'WAITING_SHEET_UNIT',literal:'40',value:40};
    const empty={page_id,evidence:[{label_id:'L4'}],observations133:{items:[]}};
    assert.equal(saveReadingCheckpoint144(directory,ref,empty),null);
    assert.deepEqual(await readdir(directory),[]);
    const result={...empty,observations133:{items:[reading,{...reading,label_id:'L5'}]}};
    assert.deepEqual(saveReadingCheckpoint144(directory,ref,result),{receipt_id:page_id,saved_labels:['L4']});
    const report=await readReadingCheckpoints144(directory,ref);
    assert.equal(report.review_only,true);
    assert.deepEqual(report.pages[0].rows,[reading]);
    assert.equal((await readReadingCheckpoints144(directory,{...ref,revision:2})).status,'NO_READING_CHECKPOINT');
    await assert.rejects(readReadingCheckpoints144(directory,{...ref,source:{sha256:'other'}}),/MISMATCH/);
  }finally{await rm(directory,{recursive:true,force:true});}
});

test('unit evidence resumes on the same sheet after a restart and a later OCR revision',async()=>{
  const directory=await mkdtemp(path.join(tmpdir(),'tflex-unit-144-'));
  try{
    const ref={drawing_id:'drawing',revision:1,source:{sha256:'source'}};
    const src={width:80,height:80,data:Buffer.alloc(80*80*4,255)};
    const context={};
    const frame=unit143(context,ref,src,{box:[4,45,50,14]},true);
    const literal='ALL DIMENSIONS ARE IN MILLIMETERS';
    const {evidence}=unit143(context,ref,src,{frame_id:frame.frame_id,literal},true);
    await saveUnitCheckpoint144(directory,ref,evidence);
    await saveUnitCheckpoint144(directory,ref,evidence);
    await assert.rejects(saveUnitCheckpoint144(directory,ref,{...evidence,unit:'in',literal:'ALL DIMENSIONS ARE IN INCHES'}),/ALREADY_REVIEWED/);
    const next={...ref,revision:2};
    const saved=await readUnitCheckpoint144(directory,next);
    const restarted={};
    restoreUnit143(restarted,next,src,saved);
    assert.deepEqual(unit143(restarted,next,src,{},true).evidence,evidence);
    assert.throws(()=>restoreUnit143({},next,src,{...saved,evidence:{...evidence,frame_id:'wrong'}}),/MISMATCH/);
    await assert.rejects(readUnitCheckpoint144(directory,{...ref,source:{sha256:'other'}}),/MISMATCH/);
  }finally{await rm(directory,{recursive:true,force:true});}
});
