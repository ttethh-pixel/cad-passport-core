import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtemp, mkdir, writeFile, rm, rmdir} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {DrawingPassports, auditPassport} from '../mcp/drawing-passport.mjs';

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

test('publishes one concurrent revision and retains history across store instances',async()=>{
  const root=await mkdtemp(path.join(os.tmpdir(),'tflex-passport-test-'));
  const id='00000000-0000-4000-8000-000000000000';
  const store=new DrawingPassports(root);
  const dir=store.directory(id);
  try {
    await mkdir(dir);
    await writeFile(path.join(dir,'sheet.json'),JSON.stringify(sheet));
    await writeFile(path.join(dir,'revision-1.json'),JSON.stringify({drawing_id:id,revision:1,body}));
    const request={drawing_id:id,expected_revision:1,...body};
    const updates=await Promise.allSettled([store.save(request),store.save(request)]);
    assert.equal(updates.filter(result=>result.status==='fulfilled').length,1);
    assert.match(updates.find(result=>result.status==='rejected').reason.message,/revision changed/);
    const reopened=new DrawingPassports(root);
    assert.deepEqual((await reopened.get(id)).revisions,[1,2]);
    assert.equal((await reopened.get(id,1)).revision,1);
    await assert.rejects(()=>reopened.save(request),/revision changed/);
  } finally {
    for (const file of ['sheet.json','revision-1.json','revision-2.json']) await rm(path.join(dir,file),{force:true});
    await rmdir(dir);
    await rmdir(root);
  }
});
