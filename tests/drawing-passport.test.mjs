import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtemp, mkdir, readFile, writeFile, truncate, rm, rmdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import {DrawingPassports, auditPassport} from '../mcp/drawing-passport.mjs';
import {scopedAxialPassportSection} from '../mcp/axial-section-plan.mjs';

const sheet={width:120,height:120,name:'test.png',points:[
  ...Array.from({length:15},(_,i)=>[2+i,5]),
  ...Array.from({length:15},(_,i)=>[102+i,105])
]};
const body={candidate_ids:[],features:[],passport:{views:[],steps:[],gaps:[]}};

test('reviewed views cover their ink while the page frame does not hide omitted areas',()=>{
  const report=auditPassport(sheet,{...body,passport:{...body.passport,views:[
    {id:'main',kind:'view',reviewed:true,box:[0,0,20,20]},
    {id:'frame',kind:'frame',reviewed:true,box:[0,0,120,120]}
  ]}});
  assert.equal(report.unclassified_count,1);
  assert.ok(report.unclassified_regions[0].box[0]>80);
});

test('automatic review skips crops for complete views and targets ambiguous dimensions',()=>{
  const views=[{id:'main',kind:'view',reviewed:true,box:[0,0,120,120]}];
  const steps=[{id:'step',operation:'hole',feature_ids:['hole'],check:'diameter'}];
  const hole={id:'hole',label:'Hole',view_ids:['main'],required:['diameter'],parameters:{
    diameter:{status:'confirmed',value:8,source_box:[65,60,6,9]}
  }};
  const request={...body,features:[hole],passport:{views,steps,gaps:[]}};
  const ready=auditPassport(sheet,request).automatic_review;
  assert.equal(ready.mode,'ready');
  assert.equal(ready.independent_requirements_review,'required');
  assert.match(ready.scope,/does not establish completeness/);
  hole.parameters.diameter.status='ambiguous';
  const report=auditPassport(sheet,request).automatic_review;
  assert.equal(report.mode,'targeted');
  assert.deepEqual(report.targets[0].reasons,[{reason:'parameter',feature_id:'hole',
    parameter:'diameter',status:'ambiguous'}]);
  assert.equal(auditPassport(sheet,body).automatic_review.mode,'review_views');
});

test('an independent bore entry targets the omitted hole inside an already reviewed top view',async()=>{
  const png=await readFile(new URL('../docs/RECIPE-DRAWING-FIXTURE.png',import.meta.url));
  const image={width:png.readUInt32BE(16),height:png.readUInt32BE(20),points:[]};
  const boreBox=[247,207,463,92];
  const passport={
    views:[{id:'top',kind:'view',reviewed:true,box:[110,110,650,430]}],
    steps:[{id:'outline',operation:'profile',feature_ids:['plate'],check:'extent'}],gaps:[],
    source_requirements:[{id:'bore-size',feature_id:'hole',description:'Диаметр отверстия Ø6',expected_value:6,box:boreBox}]
  };
  const plate={id:'plate',view_ids:['top'],required:['width'],parameters:{
    width:{status:'confirmed',value:40,source_box:[676,506,63,28]}
  }};
  const audit=features=>auditPassport(image,{candidate_ids:[],ignored_ids:[],features,passport});
  const partial=audit([plate]);
  assert.equal(partial.complete_for_listed_features,true);
  assert.equal(partial.automatic_review.mode,'targeted');
  assert.deepEqual(partial.automatic_review.targets[0].reasons,[{reason:'source_requirement',requirement_id:'bore-size',feature_id:'hole'}]);
  plate.parameters.width.requirement_ids=['bore-size'];
  assert.ok(audit([plate]).issues.some(i=>i.code==='REQUIREMENT_LINK_MISMATCH'));
  delete plate.parameters.width.requirement_ids;
  passport.steps.push({id:'cut',operation:'hole',feature_ids:['hole'],check:'diameter and center'});
  const hole={id:'hole',view_ids:['top'],required:['diameter'],parameters:{
    diameter:{status:'confirmed',value:6,requirement_ids:['bore-size'],source_box:boreBox}
  }};
  assert.equal(audit([plate,hole]).automatic_review.mode,'ready');
  hole.parameters.diameter.value=66;
  const wrongValue=audit([plate,hole]);
  assert.equal(wrongValue.automatic_review.mode,'targeted');
  assert.equal(wrongValue.issues.find(i=>i.code==='SOURCE_REQUIREMENT_VALUE_MISMATCH').observed_value,66);
  passport.source_requirements[0].box=[2000,0,10,10];
  passport.views.push({id:'side',kind:'view',reviewed:true,box:[-10,-5,6,10]});
  assert.throws(()=>audit([plate,hole]),error=>{
    assert.match(error.message,/outside the source drawing/);
    assert.ok(error.message.includes('["views","side","box"],"box":[-10,-5,6,10]'));
    assert.ok(error.message.includes('["source_requirements","bore-size","box"],"box":[2000,0,10,10]'));
    return true;
  });
});

test('a confirmed number cannot contradict the exact OCR label used as evidence',()=>{
  const view={id:'top',kind:'view',reviewed:true,box:[0,0,120,120]};
  const step={id:'cut',operation:'hole',feature_ids:['hole'],check:'diameter'};
  const box=[40,22,14,9];
  const measure={status:'confirmed',value:40,candidate_ids:['d1']};
  const feature={id:'hole',view_ids:['top'],required:['diameter'],parameters:{diameter:measure}};
  const request={...body,candidate_ids:['d1'],features:[feature],
    passport:{views:[view],steps:[step],gaps:[]}};
  const candidate={id:'d1',text:'Ø6,0 мм',box};
  const audit=(text=candidate.text)=>auditPassport(sheet,request,{candidates:[{...candidate,text}]});
  const mismatch=audit();
  assert.equal(mismatch.needs_review,true);
  assert.deepEqual(mismatch.issues,[{code:'OCR_VALUE_MISMATCH',feature_id:'hole',parameter:'diameter',
    candidate_id:'d1',recognized:6,observed_value:40,box}]);
  assert.equal(mismatch.automatic_review.targets[0].reasons[0].reason,'ocr_value_mismatch');
  measure.value=6;
  assert.equal(audit().needs_review,false);
  measure.value=40;
  assert.equal(audit('4 x Ø6').issues.length,0);
  measure.status='derived';
  measure.note='Расчёт по исходным размерам';
  assert.equal(audit().issues.length,0);
  measure.status='confirmed';
  measure.source_box=box;
  delete measure.candidate_ids;
  assert.equal(audit().issues.length,0);
});

test('short axial checkpoint is incomplete and its provisional stations can be replaced after inspection',async t=>{
  const root=await mkdtemp(path.join(os.tmpdir(),'tflex-axial-checkpoint-'));
  t.after(()=>rm(root,{recursive:true,force:true,maxRetries:3,retryDelay:50}));
  const id='00000000-0000-4000-8000-000000000017';
  const store=new DrawingPassports(root);
  const dir=store.directory(id);
  await mkdir(dir);
  await writeFile(path.join(dir,'sheet.json'),JSON.stringify(sheet));
  await writeFile(path.join(dir,'revision-1.json'),JSON.stringify({drawing_id:id,revision:1,source:sheet,body}));
  const request={drawing_id:id,expected_revision:1,axial_checkpoint:{
    box:[5,5,80,70],stations_mm:[[0,32,12],[8,32,12],[20,26,12]],
  }};
  const status=await store.saveAxialCheckpoint(request);
  assert.equal(status.revision,2);
  assert.equal(status.ready_for_construction,false);
  const draft=await store.get(id);
  assert.equal(draft.audit.complete_for_listed_features,false);
  assert.equal(draft.body.features[0].parameters.outer_2.status,'estimated');
  await assert.rejects(store.saveAxialCheckpoint(request),/Паспорт обновился/);
  const reviewed=await store.save({drawing_id:id,expected_revision:2,...body,features:[{
    id:'revised',label:'Revised profile',required:['diameter'],parameters:{
      diameter:{status:'confirmed',value:24,source_box:[20,25,18,15]},
    },
  }],passport:{...body.passport,views:[{id:'section',kind:'section',reviewed:true,box:[5,5,80,70]}]}});
  assert.equal(reviewed.revision,3);
  assert.deepEqual(reviewed.body.features.map(feature=>feature.id),['revised']);
  assert.equal((await store.get(id,2)).body.features[0].parameters.outer_2.value,32);
  await assert.rejects(store.save({drawing_id:id,expected_revision:3,...body}),/Preserve/);
});

test('an independently reviewed axial section stays scoped while the rest of the sheet is open',async t=>{
  const root=await mkdtemp(path.join(os.tmpdir(),'tflex-passport-axial-review-'));
  t.after(()=>rm(root,{recursive:true,force:true,maxRetries:3,retryDelay:50}));
  const id='00000000-0000-4000-8000-000000000021';
  const store=new DrawingPassports(root);
  const folder=store.directory(id);
  await mkdir(folder);
  await writeFile(path.join(folder,'sheet.json'),JSON.stringify(sheet));
  await writeFile(path.join(folder,'revision-1.json'),JSON.stringify({drawing_id:id,revision:1,source:sheet,body}));
  const box=[5,5,80,70];
  await store.saveAxialCheckpoint({drawing_id:id,expected_revision:1,axial_checkpoint:{
    box,stations_mm:[[0,32,12],[8,32,12],[20,26,12]],
  }});
  assert.equal(scopedAxialPassportSection(await store.get(id)),null);
  const rows=[
    {station_mm:[0,32,12],status:'confirmed',box},
    {station_mm:[8,32,12],status:'confirmed',box},
    {station_mm:[8,26,12],status:'derived',note:'The 26 mm land starts on the same axial shoulder.'},
    {station_mm:[20,26,12],status:'assumed',note:'Test extension of the land.'},
  ];
  const request={drawing_id:id,expected_revision:2,axial_review:{rows}};
  await assert.rejects(store.saveAxialReview(request),/допустимое допущение/);
  const result=await store.saveAxialReview({...request,allow_assumptions:true});
  assert.equal(result.ready_for_construction,false);
  const reviewed=await store.get(id);
  assert.equal(reviewed.revision,3);
  assert.deepEqual(reviewed.audit.issues.map(issue=>issue.code),['GAP']);
  assert.equal(reviewed.body.features[0].parameters.z_3.status,'derived');
  assert.deepEqual(scopedAxialPassportSection(reviewed).stations_mm,rows.map(row=>row.station_mm));
});

test('checks a draft without publishing, then saves one concurrent revision and retains history',async()=>{
  const root=await mkdtemp(path.join(os.tmpdir(),'tflex-passport-test-'));
  const id='00000000-0000-4000-8000-000000000000';
  const store=new DrawingPassports(root);
  const dir=store.directory(id);
  try {
    await mkdir(dir);
    const layout=[[1,1,20,20],[100,100,20,20]];
    await writeFile(path.join(dir,'sheet.json'),JSON.stringify({...sheet,layout_candidates:layout}));
    const original={...body,candidate_ids:['d1','d2']};
    await writeFile(path.join(dir,'revision-1.json'),JSON.stringify({drawing_id:id,revision:1,body:original}));
    const request={drawing_id:id,expected_revision:1,...body,candidate_ids:['d2']};
    const draft=await store.checkUpdate(request);
    assert.equal(draft.revision,1);
    assert.equal(draft.ready_for_construction,false);
    assert.deepEqual(draft.issues,[{code:'NO_GEOMETRY_VIEW'}]);
    const frame=[0,0,120,120];
    const complete={...request,features:[{
      id:'base',label:'Base',view_ids:['top'],required:['width'],
      parameters:{width:{status:'confirmed',value:40,source_box:frame,requirement_ids:['width']}},
    }],passport:{
      views:[{id:'top',kind:'view',label:'Top',reviewed:true,box:frame}],
      steps:[{id:'outer',operation:'profile',feature_ids:['base'],check:'extent'}],
      gaps:[],source_requirements:[{id:'width',feature_id:'base',description:'Width',expected_value:40}],
    }};
    assert.equal((await store.checkUpdate(complete)).ready_for_construction,true);
    assert.deepEqual((await store.get(id)).revisions,[1]);
    const updates=await Promise.allSettled([store.save(request),store.save(request)]);
    assert.equal(updates.filter(result=>result.status==='fulfilled').length,1);
    assert.match(updates.find(result=>result.status==='rejected').reason.message,/revision changed/);
    const reopened=new DrawingPassports(root);
    assert.deepEqual((await reopened.get(id)).revisions,[1,2]);
    assert.equal((await reopened.get(id,1)).revision,1);
    assert.deepEqual((await reopened.get(id)).body.candidate_ids,['d1','d2']);
    assert.deepEqual((await reopened.get(id)).audit.unassigned_candidate_ids,['d1','d2']);
    assert.deepEqual((await reopened.get(id)).source.layout_candidates,layout);
    await assert.rejects(()=>reopened.checkUpdate(request),/revision changed/);
    await assert.rejects(()=>reopened.save(request),/revision changed\. Current revision is 2; received expected_revision=1/);
  } finally {
    for (const file of ['sheet.json','revision-1.json','revision-2.json']) await rm(path.join(dir,file),{force:true});
    await rmdir(dir);
    await rmdir(root);
  }
});

test('legacy reads hash the immutable copied raster and later revisions preserve the digest',async t=>{
  const root=await mkdtemp(path.join(os.tmpdir(),'tflex-passport-hash-'));
  t.after(()=>rm(root,{recursive:true,force:true,maxRetries:3,retryDelay:50}));
  const id='00000000-0000-4000-8000-000000000022';
  const store=new DrawingPassports(root);
  const dir=store.directory(id);
  await mkdir(dir);
  const bytes=Buffer.from([0,255,228,17,56,0]);
  const hash=createHash('sha256').update(bytes).digest('hex');
  const original=path.join(root,'test.png');
  const cached=path.join(dir,'source.png');
  const legacy={drawing_id:id,revision:1,source:{name:'test.png',width:120,height:120},body};
  await writeFile(original,bytes);
  await writeFile(cached,bytes);
  await writeFile(path.join(dir,'sheet.json'),JSON.stringify({...sheet,source_file:'source.png',sha256:[hash]}));
  await writeFile(path.join(dir,'revision-1.json'),JSON.stringify(legacy));
  await writeFile(original,'changed original');

  assert.equal((await store.get(id,1)).source.sha256,hash);
  const revised=await store.save({drawing_id:id,expected_revision:1,...body});
  assert.equal(revised.source.sha256,hash);
  const restarted=new DrawingPassports(root);
  assert.equal((await restarted.get(id)).source.sha256,hash);
  assert.equal((await restarted.get(id,1)).source.sha256,hash);
  assert.equal(JSON.parse(await readFile(path.join(dir,'revision-2.json'),'utf8')).source.sha256,hash);
  assert.deepEqual(JSON.parse(await readFile(path.join(dir,'revision-1.json'),'utf8')),legacy);
  assert.deepEqual(await readFile(cached),bytes);
});

test('legacy hash reads reject unsafe stored names and oversized cached rasters',async t=>{
  const root=await mkdtemp(path.join(os.tmpdir(),'tflex-passport-hash-limit-'));
  t.after(()=>rm(root,{recursive:true,force:true,maxRetries:3,retryDelay:50}));
  const id='00000000-0000-4000-8000-000000000023';
  const store=new DrawingPassports(root);
  const dir=store.directory(id);
  await mkdir(dir);
  await writeFile(path.join(dir,'revision-1.json'),JSON.stringify({drawing_id:id,revision:1,source:sheet,body}));
  const metadata=path.join(dir,'sheet.json');
  await writeFile(path.join(root,'outside.png'),'unrelated fixture');
  await writeFile(metadata,JSON.stringify({...sheet,source_file:'../outside.png'}));
  await assert.rejects(store.get(id),/Invalid cached drawing source filename/);

  const source=path.join(dir,'source.png');
  await writeFile(source,Buffer.from([0]));
  await truncate(source,32*1024*1024+1);
  await writeFile(metadata,JSON.stringify({...sheet,source_file:'source.png'}));
  await assert.rejects(store.get(id),/regular file no larger than 32 MiB/);
});

test('rereads deduplicate numeric OCR across engines and revisions of the same source',async()=>{
  const root=await mkdtemp(path.join(os.tmpdir(),'tflex-ocr-cache-'));
  const id='6de43b97-10af-495c-a151-6b8e8372f31e';
  const directory=path.join(root,id);
  let calls=0;
  try {
    await mkdir(directory);
    await writeFile(path.join(directory,'sheet.json'),JSON.stringify({...sheet,source_file:'source.png'}));
    await writeFile(path.join(directory,'source.png'),'immutable source fixture');
    const store=new DrawingPassports(root,async (_source,box,engine,reading,rotation)=>{
      calls++;
      return {engine,reading,rotation,candidates:[{text:'42',box}]};
    });
    store.get=async (_id,revision)=>({revision});
    const box=[1,2,10,11];
    const first=await store.readRegion(id,1,box,'windows','digits');
    const second=await store.readRegion(id,2,box,'tesseract','digits');
    assert.equal(first.cached,undefined);
    assert.equal(second.revision,2);
    assert.equal(second.cached,true);
    assert.equal(second.ocr.engine,'tesseract');
    assert.equal(calls,1);
    await store.readRegion(id,2,box,'windows','text');
    const focused=await store.readRegion(id,2,box,'windows','text',-45);
    assert.equal(focused.cached,undefined);
    assert.equal(focused.ocr.rotation,-45);
    assert.equal(focused.ocr.engine,'tesseract');
    assert.equal((await store.readRegion(id,1,box,'auto','text',-45)).cached,true);
    assert.equal((await store.readRegion(id,1,box,'auto','text',45)).cached,undefined);
    await assert.rejects(store.readRegion(id,1,box,'auto','text',181),/rotation/);
    assert.equal(calls,4);
  } finally {
    await rm(root,{recursive:true,force:true});
  }
});

test('raster stroke reads pin the source and revision and share an immutable region cache',async()=>{
  const root=await mkdtemp(path.join(os.tmpdir(),'tflex-drawing-strokes-'));
  const id='7de43b97-10af-495c-a151-6b8e8372f31e';
  const directory=path.join(root,id);
  const calls=[];
  try {
    await mkdir(directory);
    await writeFile(path.join(directory,'sheet.json'),JSON.stringify({...sheet,source_file:'source.png'}));
    await writeFile(path.join(directory,'source.png'),'immutable source fixture');
    const circle={center_px:[23,32],radius_px:14,samples:48,exact_samples:44};
    const store=new DrawingPassports(root,undefined,async (source,box,includeCircles)=>{
      calls.push({source,box,includeCircles});
      return {strokes:[{axis:'horizontal',start_px:[10,10],end_px:[43,10],thickness_px:1}],truncated:false,
        ...(includeCircles&&{circles:[circle]})};
    });
    store.get=async (_id,revision)=>({revision});
    const box=[4,7,50,60];
    const first=await store.readStrokes(id,1,[box]);
    const second=await store.readStrokes(id,2,[box]);
    assert.equal(first.drawing_id,id);
    assert.deepEqual(first.regions[0].strokes[0].end_px,[43,10]);
    assert.equal(second.revision,2);
    assert.equal(second.regions[0].cached,true);
    assert.equal(first.regions[0].circles,undefined);
    const withCircles=await store.readStrokes(id,2,[box],true);
    const cachedCircles=await store.readStrokes(id,2,[box],true);
    assert.deepEqual(withCircles.regions[0].circles,[circle]);
    assert.equal(cachedCircles.regions[0].cached,true);
    assert.deepEqual(calls,[false,true].map(includeCircles=>({source:path.join(directory,'source.png'),box,includeCircles})));
    await assert.rejects(()=>store.readStrokes(id,1,[[4,7,200,60]]),/integer boxes/);
    await assert.rejects(()=>store.readStrokes(id,1,[box,box,box,box]),/integer boxes/);
    await assert.rejects(()=>store.readStrokes(id,1,[[4.5,7,50,60]]),/integer boxes/);
  } finally {
    await rm(root,{recursive:true,force:true});
  }
});

test('numeric candidates are read-only, cached by source, and retain competing readings',async()=>{
  const root=await mkdtemp(path.join(os.tmpdir(),'tflex-drawing-numeric-'));
  const id='7de43b97-10af-495c-a151-6b8e8372f31e';
  const directory=path.join(root,id);
  const candidates=[
    {text:'60',angle:0,box:[20,20,12,8],confidence:55},
    {text:'68',angle:0,box:[20,20,12,8],confidence:40},
  ];
  const reads=[];
  try {
    await mkdir(directory);
    await writeFile(path.join(directory,'sheet.json'),JSON.stringify({...sheet,source_file:'source.png'}));
    await writeFile(path.join(directory,'source.png'),'source snapshot');
    const store=new DrawingPassports(root,undefined,undefined,async (source,size)=>{
      reads.push({source,size});
      return {candidates,truncated:false};
    });
    store.get=async (_id,revision)=>({revision});
    const read=await store.readDimensionCandidates(id,1);
    const later=await store.readDimensionCandidates(id,2);
    assert.equal(read.verification_required,true);
    assert.equal(read.revision,1);
    assert.equal(later.revision,2);
    assert.equal(later.cached,true);
    assert.deepEqual(later.candidates,candidates);
    assert.deepEqual(reads,[{source:path.join(directory,'source.png'),
      size:{width:sheet.width,height:sheet.height}}]);
    assert.equal(await readFile(path.join(directory,'source.png'),'utf8'),'source snapshot');
  } finally {
    await rm(root,{recursive:true,force:true});
  }
});
