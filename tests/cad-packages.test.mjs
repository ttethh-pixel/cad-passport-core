import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,mkdir,rm} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {createHash} from 'node:crypto';
import {root,lookupPackage,validatePackageSteps} from '../mcp/cad-packages.mjs';

test('library is a sibling of the plugin regardless of folder name or cwd',()=>{
  assert.equal(path.resolve(root),path.resolve(import.meta.dirname,'..','..','CAD-Packages'));
});

test('portable local library checks unique match, all sheets, plan identity and allowed actions',async t=>{
  const root=await mkdtemp(path.join(os.tmpdir(),'пакеты '));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const put=(f,s)=>writeFile(path.join(root,f),s);
  const hash=s=>createHash('sha256').update(s).digest('hex');
  const row={task:8,status:'prototype_verified',source_sha256:{'a.png':hash('a'),'b.png':hash('b')}};
  await mkdir(path.join(root,'8/source'),{recursive:true});
  await put('8/source/a.png','a');await put('8/source/b.png','b');
  await put('8/passport.md','Деталь');await put('8/construction-notes.md','Размеры');
  await put('8/workflow-candidate.json',JSON.stringify({version:2,steps:[{key:'body',id:'create_cylinder',
    args:{diameter_mm:15,height_mm:20,center_mm:[0,0,10],axis:'Z'}}]}));
  await put('index.json',JSON.stringify([row]));
  assert.equal((await lookupPackage(hash('other'),root)).reason,'NO_MATCH');
  const first=await lookupPackage(hash('b'),root);
  assert.equal(first.data.task,8);
  await put('8/passport.md','Правка');
  assert.notEqual((await lookupPackage(hash('b'),root)).package_id,first.package_id);
  await put('8/source/a.png','modified');
  assert.equal((await lookupPackage(hash('b'),root)).reason,'PACKAGE_SHEET_CHANGED');
  await put('index.json',JSON.stringify([row,row]));
  assert.equal((await lookupPackage(hash('b'),root)).reason,'AMBIGUOUS_PACKAGE');
  assert.throws(()=>validatePackageSteps({version:2,steps:[{id:'open_document',key:'file',args:{}}]}));
});
test('axial package conversion preserves the final reference and rejects offset axes',()=>{
  const plan={version:2,steps:[
    {key:'wall',id:'create_polygon_profile',args:{plane:'Front',points_mm:[[20,0],[20,40],[10,40],[10,0]]}},
    {key:'housing',id:'revolve_profile',args:{profile_ref:{$step:'wall'},axis_start_mm:[0,0,0],axis_end_mm:[0,0,40],angle_deg:360}}
  ]};
  const steps=validatePackageSteps(plan);
  assert.equal(steps.at(-1).key,'housing');
  assert.deepEqual(steps.map(s=>s.id),['create_cylinder','create_cylinder','boolean']);
  assert.equal(steps[0].args.diameter_mm,40);
  plan.steps[1].args.axis_start_mm[0]=1;
  assert.throws(()=>validatePackageSteps(plan),/AXIS_NOT_SUPPORTED/);
});

test('STEP packages require verified route, pinned geometry and positive measurements, review is read-only',async t=>{
  const dir=await mkdtemp(path.join(os.tmpdir(),'step '));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const hash=s=>createHash('sha256').update(s).digest('hex');
  const write=(f,s)=>writeFile(path.join(dir,f),s);
  await mkdir(path.join(dir,'1/source'),{recursive:true});
  await write('1/source/a.png','a');
  await write('1/passport.md','size');
  await write('1/construction-notes.md','notes');
  await write('1/reference.step','part');
  const row={task:1,status:'step_verified',route:'step',source_sha256:{'a.png':hash('a')},
    expected:{size_mm:[1,2,3],volume_mm3:6},step_sha256:hash('part')};
  const check=async()=>{await write('index.json',JSON.stringify([row]));return lookupPackage(hash('a'),dir)};
  const match=await check();
  assert.equal(match.data.route,'step');
  assert.equal(path.basename(match.stepPath),'reference.step');
  row.expected.volume_mm3=0;
  assert.equal((await check()).reason,'INVALID_STEP_MEASUREMENT');
  row.expected.volume_mm3=5;
  assert.notEqual((await check()).package_id,match.package_id);
  await write('1/reference.step','altered');
  assert.equal((await check()).reason,'PACKAGE_STEP_CHANGED');
  row.status='prototype_verified';
  assert.equal((await check()).reason,'UNVERIFIED_PACKAGE');
  row.status='review_required';
  const review=await check();
  assert.equal(review.reason,'PACKAGE_REVIEW_REQUIRED');
  assert.equal(review.data.passport,'size');
  assert.equal(review.steps,undefined);
  assert.equal(review.package_id,undefined);
});
