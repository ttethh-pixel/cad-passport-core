import test from 'node:test';
import assert from 'node:assert/strict';
import {batch,mapRows,pages,parseMark,renderBatch,rotatedReadingFrame} from '../mcp/vision/batch.mjs';
import {parameters,classifyRegions} from '../mcp/vision/evidence.mjs';
import {PNG} from '../mcp/node_modules/pngjs/lib/png.js';

const src=new PNG({width:392,height:256}),found=[{id:'L7',box:[0,0,22,72]},{id:'L3',box:[312,235,80,21]}];
test('crops retain both boundaries, rotate vertical dimensions, and preserve context pairing',()=>{
 const imgs=renderBatch(src,found,true);
 assert.deepEqual(imgs.map(x=>x.rotation),[90,0,0,0]);
 assert.deepEqual(imgs.map(x=>x.label_id),['L7','L7','L3','L3']);
 assert.ok(imgs[0].png&&imgs[1].png);
 for(const [i,{crop:[x,y,w,h]}] of imgs.entries()){
   const [a,b,c,d]=found[i>>1].box;
   assert.ok(x<=a&&y<=b&&x+w>=a+c&&y+h>=b+d&&x+w<=src.width&&y+h<=src.height);
 }
});
test('Only the caption bracketed by vertical endpoints gets an alternate rotation',()=>{
 const caption={id:'lettering',box:[55,62,72,47]};
 const above={id:'above',box:[89,40,19,21]};
 const below={id:'below',box:[91,137,15,15]};
 const glyph={id:'small',box:[210,110,12,13]};
 const labels=[above,caption,below,glyph];
 const [tight]=renderBatch(src,[caption]);
 const alternate=rotatedReadingFrame(src,{labels},caption,tight);
 assert.equal(alternate.length,1);
 assert.equal(alternate[0].rotation,90);
 assert.equal(alternate[0].purpose,'rotated_reading');
 assert.equal(alternate[0].label_id,caption.id);
 assert.deepEqual(alternate[0].crop,tight.crop);
 assert.deepEqual(rotatedReadingFrame(src,{labels:[above,caption]},caption,tight),[]);
 const [small]=renderBatch(src,[glyph]);
 assert.deepEqual(rotatedReadingFrame(src,{labels},glyph,small),[]);
});
test('overlapping tiles assign each crop just once',()=>{
 const items=Array.from({length:80},(_,i)=>({id:String(i),box:[i*30,i*20,12,18]}));
 const flat=pages({width:2450,height:1700},items).flat();
 assert.equal(flat.length,items.length);
 assert.equal(new Set(flat).size,items.length);
});
test('batch holds source IDs and rejects wrong crop count or injected coordinates',()=>{
 const row={text:'R12',role:'size'};
 for(const bad of [[row],[row,{...row,box:[0,0,1,1]}],[row,{...row,label_id:'L7'}],[row,[]],[row,{...row,kind:'diameter'}]])assert.throws(()=>mapRows(found,bad));
 const result=mapRows(found,[row,{role:'unknown',text:'?'}]);
 assert.deepEqual(result.map(v=>v.verifiedBox),found.map(l=>l.box));
 assert.equal(result[0].kind,'radius');
});
test('page token cannot be reused on a different revision, window or context',async()=>{
 const r={drawing_id:'a',revision:2},a={tile:1,limit:1},b=await batch(null,r,src,found,a);
 assert.equal(b.next_offset,1);
 const submit={...a,batch_id:b.batch_id,rows:[{text:'R12',role:'size'}]};
 for(const params of [{offset:1},{limit:2},{context:true}])await assert.rejects(batch(null,r,src,found,{...submit,...params}),/MISMATCH/);
 await assert.rejects(batch(null,{...r,revision:3},src,found,submit),/MISMATCH/);
});
test('quantity, depth and tolerance stay separate from nominal',()=>{
 assert.deepEqual(parseMark('6х ⌀12,3 ±0,08 ↧ 18'),{kind:'diameter',quantity:6,value_mm:12.3,tolerance_mm:.08,depth_mm:18});
 assert.deepEqual(parseMark('8× С 0,7'),{kind:'chamfer',quantity:8,value_mm:.7});
 for(const label of ['ISO 123','9:1','3x9','M8x1','Ø−7'])assert.equal(parseMark(label),null);
});
const rec={ocr:{candidates:[{id:'m21',role:'size',text:'6×Ø12',box:[47,38,81,16]}]}};
const row={candidate_id:'m21',feature:'flange',parameter:'diameter',view:'V2',locator:'выноска окружности',value:12};
test('parameters require explicit check and source, reject repeated keys and short rows',()=>{
 const result=parameters(rec,[row]);
 assert.equal(result.features[0].parameters.diameter.status,'ambiguous');
 assert.throws(()=>parameters(rec,[row,row]),/DUPLICATE_PARAMETER/);
 for(const bad of [{locator:''},{value:'12'},{candidate_id:'m1'},{parameter:'__proto__'}])assert.throws(()=>parameters(rec,[{...row,...bad}]));
 const checked={...row,checked:true};
 const {features:[f]}=parameters(rec,[checked,{...checked,field:'quantity',parameter:'number',value:6}]);
 assert.equal(f.parameters.number.unit,'pcs');
 assert.equal(f.parameters.diameter.locator,row.locator);
 assert.equal(f.parameters.diameter.status,'confirmed');
 assert.equal(parameters(rec,[{...checked,value:6}]).issues.length,1);
});
test('repeated border pattern is a hint only; isolated digit stays available',()=>{
 const a=Array.from({length:5},(_,i)=>({id:i,text:String(i+1),box:[15+92*i,5,11,13]}));
 const b=classifyRegions([...a,{id:6,text:'3',box:[42,96,20,12]},{id:7,text:'ISO 286',box:[84,122,66,14]}]);
 assert.equal(b.length,7);
 assert.equal(b[0].hint,'possible_grid');
 assert.equal(b[5].hint,'inspect');
 assert.equal(b[6].hint,'metadata');
});

test('explicit drawing marks survive a mistaken note role without promoting plain digits',()=>{
 const items=mapRows(found,[{text:'9×C0,4',role:'note',kind:'note'},{text:'12',role:'note'}]);
 assert.equal(items[0].kind,'chamfer');
 assert.equal(items[0].role,'size');
 assert.equal(items[0].mark.quantity,9);
 assert.equal(items[1].role,'note');
});
test('reordering does not change requirement identities or overwrite repeated sources',()=>{
 const other={...row,feature:'other'};
 const ids=rs=>parameters(rec,rs).source_requirements.map(r=>r.id).sort();
 assert.deepEqual(ids([row,other]),ids([other,row]));
 assert.throws(()=>parameters(rec,[{...row,unknown:true}]));
});

test('optional draft mode preserves every conflicting row but cannot confirm any of them',()=>{
 const v={...row,checked:true},r=parameters(rec,[v,v,{...v,parameter:'conflict_1_diameter'}],true);
 assert.equal(r.issues.length,2);
 assert.equal(r.features[0].required.length,3);
 assert.equal(Object.values(r.features[0].parameters).filter(v=>v.status==='ambiguous').length,2);
 assert.equal(new Set(r.source_requirements.map(r=>r.id)).size,3);
});

import {validateOperation} from '../mcp/catalog.mjs';
test('reject repeated vertices and straight arcs before sending a CAD operation',()=>{
 const arc=segments=>validateOperation('create_arc_line_profile',{segments});
 assert.throws(()=>arc([{start_mm:[17,-3]},{start_mm:[17,-3],via_mm:[21,5]}]),/DUPLICATE_VERTEX/);
 assert.throws(()=>arc([{start_mm:[0,0],via_mm:[.5,.5]},{start_mm:[1,1]}]),/DEGENERATE_ARC/);
 assert.throws(()=>arc([{start_mm:[0,0]},{start_mm:[1,1]},{start_mm:[1,0]}]),/REQUIRES_ARC/);
 assert.doesNotThrow(()=>arc([{start_mm:[-11,7],via_mm:[0,18]},{start_mm:[11,7],via_mm:[0,-4]}]));
 assert.throws(()=>validateOperation('create_polygon_profile',{plane:'Top',points_mm:[[0,0],[2,0],[2,2],[0,0]]}),/DUPLICATE_VERTEX/);
});

import {preflight} from '../mcp/vision/preflight.mjs';
test('preflight checks axis bounds and circular extrema without assuming box intersection proves a cut',()=>{
 const steps=[
   {key:'stock',id:'create_block',args:{x_mm:2,y_mm:2,z_mm:4,center_mm:[0,5,2]}},
   {key:'profile',id:'create_arc_line_profile',args:{segments:[{start_mm:[-6,0],via_mm:[0,6]},{start_mm:[6,0]}]}},
   {key:'cutter',id:'extrude',args:{profile_ref:{$step:'profile'},depth_mm:3}},
   {key:'cut',id:'boolean',args:{target_ref:{$step:'stock'},tool_ref:{$step:'cutter'},type:'Subtract'}}
 ];
 assert.deepEqual(preflight(steps).issues,[]);
 steps[0].args.center_mm=[0,-5,2];
 assert.equal(preflight(steps).issues[0].code,'NO_CUT_OVERLAP');
 steps[1].args.segments[1].start_mm=[-6,0];
 assert.equal(preflight(steps).issues[0].code,'PLAN_SCHEMA');
});

test('a short page offers an atomic smaller retry without advancing the revision',async()=>{
 const r={drawing_id:'q',revision:14};
 const b=await batch(null,r,src,found,{tile:1});
 const retry=await batch(null,r,src,found,{tile:1,batch_id:b.batch_id,rows:[]});
 assert.equal(retry.retry.limit,1);
 assert.equal(retry.retry.revision,14);
 assert.equal((await batch(null,r,src,found,retry.retry)).fragments.length,1);
});

test('compound pocket stays visible for manual interpretation even as a note',()=>{
 const [r]=mapRows([found[0]],[{role:'note',text:'12 × 17 ↧ 4,2'}]);
 assert.equal(r.role,'size');
 assert.equal(r.mark,undefined);
});
import {DrawingPassports} from '../mcp/drawing-passport.mjs';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
test('nested detections keep separate candidates without pagination loops',async t=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'nested-labels-'));
 t.after(()=>rm(dir,{recursive:true,force:true}));
 const image=path.join(dir,'page.png');
 await writeFile(image,PNG.sync.write(src));
 const store=new DrawingPassports(dir,undefined,undefined,undefined,{guided:true,
   worker:async()=>JSON.stringify({width:src.width,height:src.height,points:[]})});
 const record=await store.save({image_path:image,candidate_ids:[],features:[],passport:{views:[],steps:[],gaps:[]}},
   {engine:'model',reading_mode:'model_vision',geometry_review:true,candidates:[],sweep:{}});
 const items=[{id:'L1',box:[5,12,70,58]},{id:'L2',box:[21,21,14,7]},{id:'L3',box:[210,23,55,19]}];
 let ref={drawing_id:record.drawing_id,revision:1};
 for(const offset of [0,1,2,0]){
   const req={tile:1,offset,limit:1};
   const page=await batch(store,ref,src,items,req);
   const saved=await batch(store,await store.get(ref.drawing_id),src,items,{...req,observation:'review',batch_id:page.batch_id,rows:[{text:'?',role:'unknown'}]});
   ref.revision=saved.revision;
   if(ref.revision>=4)assert.equal(saved.next_offset,null);
 }
 assert.equal((await store.get(ref.drawing_id)).ocr.candidates.length,3);
});
test('retain numeric leaders with trailing text and keep pattern quantities separate',()=>{
 const rows=mapRows(found,[{text:'7× ⌀6,2 EQUALLY SPACED ON Ø98 PCD',role:'note'},{text:'M14×1,5-6H',role:'note'}]);
 assert.deepEqual(rows.map(x=>x.role),['size','size']);
 assert.deepEqual(rows[0].mark,{kind:'diameter',quantity:7,value_mm:6.2,pitch_diameter_mm:98});
 assert.equal(rows[1].kind,'thread');
 assert.equal(rows[1].mark,undefined);
 assert.equal(parseMark('12хØ8 PCD 136').pitch_diameter_mm,136);
 assert.equal(parseMark('9×Ø3 по Ø42 БЦД').quantity,9);
});
test('a tolerance on repeated holes preserves the pitch circle and does not become a nominal diameter',()=>{
 const expected={kind:'diameter',quantity:7,value_mm:3.2,tolerance_mm:.08,pitch_diameter_mm:58};
 const rows=mapRows(found,[
  {text:'7× ⌀3,2 ±0,08 EQUALLY SPACED ON Ø58 PCD',role:'size'},
  {text:'7xØ3.2±0.08 по БЦД 58',role:'note'}
 ]);
 for(const row of rows){
  assert.equal(row.role,'size');
  assert.deepEqual(row.mark,expected);
 }
 assert.equal(parseMark('7xØ3.2 ± ON Ø58 PCD'),null);
 assert.equal(parseMark('7xØ3.2 ON Ø58 ±0.08 PCD'),null);
});

test('explicit through callouts retain the nominal, quantity and pitch circle',()=>{
 assert.deepEqual(parseMark('Ø13 THRU'),{kind:'diameter',quantity:1,value_mm:13,through:true});
 assert.deepEqual(parseMark('4× ⌀8 THROUGH ON Ø52 PCD'),{
  kind:'diameter',quantity:4,value_mm:8,pitch_diameter_mm:52,through:true
 });
 for(const text of ['R13 THRU','13 THRU','Ø13 THRUST','Ø13 THRU ↧ 8'])assert.equal(parseMark(text),null);
});

test('contextual reread recovers an unread candidate while preserving history and other questions',async t=>{
 const enabled=process.env.TFLEX_CHECKPOINT_144;
 process.env.TFLEX_CHECKPOINT_144='1';
 t.after(()=>{if(enabled===undefined)delete process.env.TFLEX_CHECKPOINT_144;else process.env.TFLEX_CHECKPOINT_144=enabled;});
 const dir=await mkdtemp(path.join(os.tmpdir(),'reread-144-'));
 t.after(()=>rm(dir,{recursive:true,force:true}));
 const image=path.join(dir,'page.png');
 await writeFile(image,PNG.sync.write(src));
 const store=new DrawingPassports(dir,undefined,undefined,undefined,{guided:true,
  worker:async()=>JSON.stringify({width:src.width,height:src.height,points:[]})});
 let record=await store.save({image_path:image,candidate_ids:[],features:[],passport:{views:[],steps:[],gaps:[]}},
  {engine:'model',reading_mode:'model_vision',geometry_review:true,candidates:[],sweep:{}});
 const items=[{id:'L1',box:[5,12,70,58]},{id:'L2',box:[21,21,14,7]}];
 async function submit(rows,{offset=0,limit=1,context=false,question}={}){
  const req={tile:1,offset,limit,context};
  const page=await batch(store,record,src,items,req);
  const saved=await batch(store,record,src,items,{...req,observation:'review',batch_id:page.batch_id,rows,question});
  record=await store.get(record.drawing_id);
  return saved;
 }
 const unknown={text:'?',role:'unknown'};
 const original=await submit([unknown,unknown],{limit:2,question:'Check the second crop.'});
 const before=record;
 const resolved=await submit([{text:'Ø18 THRU',role:'size'}],{context:true});
 assert.equal(resolved.items[0].candidate_id,original.items[0].candidate_id);
 assert.equal(resolved.items[0].recovered_unread,true);
 assert.deepEqual(record.ocr.candidates.map(c=>c.text),['Ø18 THRU','?']);
 assert.equal(record.ocr.sweep[1].question,'Check the second crop.');
 assert.deepEqual((await store.get(record.drawing_id,before.revision)).ocr.candidates.map(c=>c.text),['?','?']);
 const conflict=await submit([{text:'Ø16 THRU',role:'size'}],{context:true});
 assert.equal(conflict.items[0].recovered_unread,undefined);
 assert.deepEqual(record.ocr.candidates.map(c=>c.text),['Ø18 THRU','?','Ø16 THRU']);
});

test('explicit through-array callouts stay readable after a mistaken reference label',()=>{
 const [pattern,reference]=mapRows(found,[
  {text:'5 × Ø6 THRU ON Ø64 PCD',role:'reference'},
  {text:'5 × Ø6 THRU ON Ø64 PCD REF',role:'reference'}
 ]);
 assert.equal(pattern.role,'size');
 assert.deepEqual(pattern.mark,{kind:'diameter',quantity:5,value_mm:6,pitch_diameter_mm:64,through:true});
 assert.equal(reference.role,'reference');
 assert.equal(reference.mark,undefined);
});
