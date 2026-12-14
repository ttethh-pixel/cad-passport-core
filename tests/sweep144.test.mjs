import test from 'node:test';
import assert from 'node:assert/strict';
import {sweep144} from '../scripts/pilot-144/sweep.mjs';

test('a short OCR reply narrows the batch and later readings still reach disk',async()=>{
 const state={questions:[],first_reading_record_s:null};
 const ref={drawing_id:'drawing',revision:1},snapshots=[],writes=[];
 let offset=0;
 const crop=(count,limit=count)=>({body:{status:'needs_model_ocr',tile:1,offset,limit,batch_id:'id-'+offset+'-'+limit},
  images:Array.from({length:count},()=>({}))});
 await sweep144({state,ref,elapsed:()=>10,save:()=>snapshots.push(structuredClone(state)),
  ask:async()=>offset===0?{rows:[]}:{rows:[{text:'Ø13 THRU',role:'size',kind:'diameter'}]},
  call:async(tool,args)=>{
   if(tool==='next_analysis_step')return offset===2?{body:{status:'succeeded',next:'tflex_prepare_parameters'}}:
    crop(2-offset,8);
   assert.equal(tool,'read_batch');
   assert.equal(args.offset,offset);
   assert.equal(args.revision,ref.revision);
   if(!args.rows){
    assert.equal(args.limit,1);
    return crop(1);
   }
   assert.equal(args.batch_id,'id-'+offset+'-'+args.limit);
   const [row]=args.rows;
   writes.push(row.text);
   offset++;
   return {body:{status:'succeeded',revision:ref.revision+1,
    items:[{text:row.text,role:row.role,status:'read'}],more:offset<2}};
  }});
 assert.deepEqual(writes,['?','Ø13 THRU']);
 assert.deepEqual(state.sweep_retries.map(r=>r.expected_rows),[2,1]);
 assert.equal(state.questions[0].kind,'SWEEP_RESPONSE');
 assert.equal(state.first_reading_record_s,10);
 assert.equal(state.revision,3);
 assert.equal(state.sweep_review.next,'tflex_prepare_parameters');
 assert.ok(snapshots.some(s=>s.revision===2&&s.sweep_batches[0].items[0].text==='?'));
 assert.ok(snapshots.some(s=>s.revision===3&&s.sweep_batches[1].items[0].text==='Ø13 THRU'));
});
