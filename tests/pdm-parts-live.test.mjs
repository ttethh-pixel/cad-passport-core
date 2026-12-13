import {createIO} from '../mcp/pdm/io.mjs';
import {findPart,verifyPart} from '../mcp/pdm/packages.mjs';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile} from 'node:fs/promises';
const base='_Стенд/Общие детали/';
const sha=b=>createHash('sha256').update(b).digest('hex');

test('read-only PDM snapshot: all registered PNGs and PDFs, with no CAD-Packages access',{skip:!process.env.TFLEX_PDM_TEST_ROOT}, async t=>{
  const root=process.env.TFLEX_PDM_TEST_ROOT;
  const io=createIO({root});
  const map=await io.json(base+'Соответствие файлов.json');
  const route={operations:0,step:0,review:0};
  const counts={png:0,pdf:0,reformatted:0,additional:0};
  const times=[];
  const expected=new Map();
  for(const entry of map.files){
    const m=entry.source.match(/^(\d+)\/(source\/(input2?|asme|pdf-page)\.png|drawing\/drawing\.pdf)$/);
    if(!m||Number(m[1])>=3000)continue;
    const id=Number(m[1]);
    const bytes=await io.read(entry.destination);
    assert.equal(sha(bytes),entry.sha256);
    const pdf=!m[3];
    const start=performance.now();
    const pkg=await findPart(io,{[pdf?'pdfSha256':'sha256']:sha(bytes),exactOnly:true});
    times.push((performance.now()-start)/1000);
    assert.equal(pkg.data?.task,id,entry.source+' '+pkg.reason);
    assert.equal(pkg.match.method,pdf?'pdf_sha256':'sha256');
    if(pkg.data.route==='review'){
      assert.equal(pkg.reason,'PACKAGE_REVIEW_REQUIRED');assert.equal(pkg.steps,undefined);
    }else{
      assert.ok(pkg.package_id);
      if(pdf||m[3]==='input'){
        const second=await verifyPart(createIO({root}),JSON.parse(JSON.stringify(pkg.reference)));
        assert.equal(pkg.package_id,second.package_id);
      }
      if(pkg.stepPath)assert.equal(sha(await readFile(pkg.stepPath)),pkg.data.step_sha256);
    }
    if(pdf){counts.pdf++;if(entry.source_sha256)counts.reformatted++;}
    else if(m[3]==='input'){counts.png++;route[pkg.data.route]++;}
    else counts.additional++;
    if(expected.has(id))assert.equal(expected.get(id),pkg.data.route);
    expected.set(id,pkg.data.route);
  }
  const cold=times[0];
  times.sort((a,b)=>a-b);
  t.diagnostic(JSON.stringify({route,counts,requests:times.length,cold,mean:times.reduce((a,b)=>a+b,0)/times.length,median:times[Math.floor(times.length/2)]}));
  assert.deepEqual(route,{operations:66,step:57,review:5});
  assert.deepEqual(counts,{png:128,pdf:63,reformatted:14,additional:82});
});

test('Registered primary passports and reference STEP files remain intact',{skip:!process.env.TFLEX_PDM_TEST_ROOT}, async()=>{
  const io=createIO({root:process.env.TFLEX_PDM_TEST_ROOT});
  const {files}=await io.json(base+'Соответствие файлов.json');
  for(const [name,count] of [['passport.md',128],['reference.step',79]]){
    const primary=files.filter(f=>Number(f.source.split('/')[0])<3000&&/^[0-9]+$/.test(f.source.split('/')[0])&&f.source.split('/').slice(1).join('/')===name);
    assert.equal(primary.length,count);
    for(const row of primary)assert.equal(sha(await io.read(row.destination)),row.sha256,row.source);
  }
});

test('Local scan packages: both raster sources, archive and review passports',{skip:!process.env.TFLEX_PDM_TEST_ROOT},async t=>{
  const io=createIO({root:process.env.TFLEX_PDM_TEST_ROOT});
  const {files}=await io.json(base+'Соответствие файлов.json');
  const scans=files.filter(f=>/^300[12]\//.test(f.source));
  if(!scans.length)return t.skip('Snapshot before local scans');
  for(const task of [3001,3002]){
    for(const name of ['source/input.png','source/input.jpg','drawing/drawing.pdf','passport.md','passport.json','construction-notes.md']){
      const record=scans.find(f=>f.source===task+'/'+name);
      const hash=sha(await io.read(record.destination));
      assert.equal(hash,record.sha256);
      if(!name.startsWith('source/')&&!name.endsWith('.pdf'))continue;
      const pkg=await findPart(io,{[name.endsWith('.pdf')?'pdfSha256':'sha256']:hash,exactOnly:true});
      assert.equal(pkg.data.task,task);
      assert.equal(pkg.reason,'PACKAGE_REVIEW_REQUIRED');
      assert.equal(pkg.steps,undefined);
    }
  }
});
