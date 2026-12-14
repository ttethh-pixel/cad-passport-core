import assert from 'node:assert/strict';
import test from 'node:test';
import {postReview144,matchesBoreReadings} from '../scripts/pilot-144/post-review.mjs';

const coordinates=[{from:'max',value_mm:8},{from:'min',value_mm:-4}];
const dimensions=[48,30,7];
const opinion={width:48,height:30,dx:16,dy:11,from_x:'max',from_y:'min'};
const proof={coordinates,leader:{},stock_projection:{},bore_projection:{}};
const draft={size_mm:dimensions,unresolved:['Convert to centre.','Read hidden walls.']};

test('confirmed dimension sides and exact offsets are independent of the CAD origin',()=>{
 assert.equal(matchesBoreReadings(opinion,dimensions,proof),true);
 assert.equal(matchesBoreReadings({...opinion,from_x:'min'},dimensions,proof),false);
 assert.equal(matchesBoreReadings({...opinion,dy:12},dimensions,proof),false);
});

test('post-review saves each revision and grants status only after a new verification',async()=>{
 const ref={drawing_id:'sheet',revision:7};
 const state={revision:7,passport_record:{revision:7},hole_datum_review:{adopted:true}};
 const calls=[],snapshots=[];
 const frame={type:'image'};
 await postReview144({state,ref,draft,save:()=>snapshots.push(structuredClone(state)),
  ask:async task=>({
   service_review_m7:{rows:[{id:'m7',role:'nontext',text:'?'}]},
   bore_confirm_dimensions:opinion,bore_confirm_walls:{walls:false},
   bore_classify_open_questions:{answers:[{gap:1,kind:'centre'},{gap:2,kind:'walls'}]}
  })[task],
  call:async(tool,args)=>{
   calls.push([tool,args.revision]);
   if(tool==='verify_passport'){
    const ready=args.revision===9;
    return {body:{ready_for_construction:ready,compilation:{accepted:ready},
     issues:ready?[]:[{code:'GAP'}],
     reread:args.revision===7?{service_items:[{candidate:'m7',tile:1,offset:3}],total:1}:null}};
   }
   if(tool==='read_batch'){assert.equal(args.context,true);return {images:[frame,frame]};}
   if(tool==='shape_evidence')return {body:{hole_datum144:proof},images:[frame,frame]};
   if(tool==='resolve_service_labels144')return {body:{revision:8,drawing_id:'sheet',accepted:[{id:'m7'}]}};
   assert.equal(tool,'resolve_hole_questions144');
   assert.deepEqual(args.answers,[{gap:1,kind:'centre',confirmed:true}]);
   return {body:{revision:9,drawing_id:'sheet',resolved:[{kind:'centre'}]}};
  }});
 assert.deepEqual(calls.filter(([tool])=>tool==='verify_passport').map(([,revision])=>revision),[7,8,9]);
 assert.ok(snapshots.some(s=>s.revision===8&&s.passport_verification.passed===false));
 assert.equal(state.passport_record.revision,9);
 assert.equal(state.passport_verification.passed,true);
});

test('a misread in a valid group is retried once in isolation',async()=>{
 const ref={drawing_id:'sheet',revision:3};
 const state={revision:3,passport_record:{revision:3}};
 let scope=0;
 const queue=['m1','m2'].map((candidate,offset)=>({candidate,offset,tile:1}));
 await postReview144({state,ref,draft,save:()=>{},
  call:async(tool,args)=>{
   if(tool==='verify_passport')return {body:{reread:{service_items:queue,total:2}}};
   if(tool==='read_batch')return {images:[{},{}]};
   assert.equal(tool,'resolve_service_labels144');
   assert.deepEqual(args.rows.map(row=>row.candidate_id),['m2']);
   return {body:{revision:3,drawing_id:'sheet',accepted:[],unresolved:['m2']}};
  },
  ask:async(task,prompt,images)=>{
   scope++;
   if(images.length===4)return {rows:[{id:'m1',role:'unknown',text:'?'},{id:'m2',role:'nontext',text:'?'}]};
   return {rows:[{id:task.split('_').at(-1),role:'unknown',text:'?'}]};
  }});
 assert.equal(scope,3);
 assert.equal(state.post_review.services.length,3);
 assert.equal(state.passport_verification.passed,false);
});
