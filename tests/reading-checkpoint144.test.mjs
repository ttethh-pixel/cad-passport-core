import assert from 'node:assert/strict';
import {mkdtemp,readdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {readReadingCheckpoints144,saveReadingCheckpoint144} from '../mcp/vision/reading-checkpoint144.mjs';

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
