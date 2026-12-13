import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {findPart,verifyPart} from '../mcp/pdm/packages.mjs';

const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const base='_Стенд/Общие детали/';
function fixture({step=false,legacy=false}={}){
  const name='Переходная плита',folder=base+'Пакеты/'+name+'/';
  const files=new Map(),reads=[];
  const paths={png:'Проекты/Общие детали/Чертежи/'+name+'.png',pdf:'Архив/Общие детали/Чертежи/'+name+'.pdf',
    model:'Проекты/Общие детали/Модели/'+name+'.grb',step:'Проекты/Общие детали/Модели/'+name+'.step'};
  const row={task:110,status:step?'step_verified':'prototype_verified',source_sha256:{'input.png':sha('image')},
    pdf_sha256:sha(legacy?'old':'new'),...(!legacy&&{source_pdf_sha256:sha('old')})};
  if(step)Object.assign(row,{route:'step',step_sha256:sha('step'),expected:{size_mm:[5,5,5],volume_mm3:100}});
  const mapping={root:'Z:/Forbidden-CAD-Packages',names:{110:name},files:[]};
  const link={package:'110',passport:folder+'passport.md',name,documents:{}};
  const add=(logical,destination,body,more={})=>{
    files.set(destination,Buffer.from(body));
    const sha256=sha(body);
    mapping.files.push({source:'110/'+logical,destination,sha256,...more});
    if(!destination.startsWith(base))link.documents[destination]=sha256;
  };
  add('source/input.png',paths.png,'image');
  add('drawing/drawing.pdf',paths.pdf,'new',{source_sha256:sha('old')});
  add('model.grb',paths.model,'primary');
  add('reference.step',paths.step,'step');
  add('passport.md',link.passport,'Проверяемый паспорт');
  add('construction-notes.md',folder+'construction-notes.md','Только тест');
  add('workflow-candidate.json',folder+'workflow-candidate.json',JSON.stringify({
    version:2,steps:[{key:'stock',id:'create_cylinder',args:{diameter_mm:6,height_mm:5,axis:'Z',center_mm:[0,0,2.5]}}]}));
  const index=[row];
  const restart=()=>{
    const csv=[name,'110',row.status,paths.model,paths.step,'',paths.png,'','',paths.pdf,link.passport,'Только тест'];
    files.set(base+'Реестр деталей.csv',Buffer.from('header\n'+csv.join(';')));
    files.set(base+'Соответствие файлов.json',Buffer.from(JSON.stringify(mapping)));
    files.set(base+'Связи деталей.json',Buffer.from(JSON.stringify([link])));
    files.set(base+'Служебные материалы/index.json',Buffer.from(JSON.stringify(index)));
    return {
      async read(rel){
        reads.push(rel);
        if(!files.has(rel))throw Object.assign(Error('ENOENT'),{code:'ENOENT'});
        return files.get(rel);
      },
      async list(){return [...files.keys()].filter(k=>!k.startsWith(base));},
      async path(rel){assert.ok(files.has(rel));return '/virtual/'+rel;}
    };
  };
  return {restart,paths,reads,files,index,link,mapping,row};
}
const query={pdfSha256:sha('new'),exactOnly:true};

test('registered current and historic PDF editions select the correct package independently of its GRB',async()=>{
  for(const legacy of [false,true]){
    const f=fixture({legacy});
    f.files.delete(f.paths.model);
    f.files.delete(f.paths.step);
    const result=await findPart(f.restart(),query);
    assert.equal(result.data.route,'operations');
    assert.equal(result.match.id,'pdm:part:110');
    assert.notEqual(result.match.id,'A01/D110');
    assert.equal(result.data.restriction,'Только тест');
    assert.equal(result.steps.length,1);
    const reopened=await verifyPart(f.restart(),result.reference);
    assert.equal(result.package_id,reopened.package_id);
    assert.equal(f.reads.some(p=>p.includes('CAD-Packages')),false);
    assert.equal((await findPart(f.restart(),{...query,pdfSha256:sha('unknown'),sha256:sha('image')})).reason,'NO_MATCH');
    f.files.set(f.paths.pdf,Buffer.from('unrecorded change'));
    await assert.rejects(verifyPart(f.restart(),result.reference));
    assert.equal((await findPart(f.restart(),query)).reason,'PDM_REVISION_CONFLICT');
  }
});
test('missing step, substitution and relocation after selection fail closed',async()=>{
  const f=fixture({step:true}),io=f.restart();
  const first=await findPart(io,query);
  assert.equal(first.data.route,'step');
  assert.equal(first.stepPath,'/virtual/'+f.paths.step);
  f.files.delete(f.paths.step);
  await assert.rejects(verifyPart(io,first.reference));
  assert.equal((await findPart(io,query)).reason,'PDM_SOURCE_MISSING');
  const moved='Проекты/Новый каталог/Та же плита.step';
  f.files.set(moved,Buffer.from('step'));
  const second=await findPart(io,query);
  assert.equal(second.stepPath,'/virtual/'+moved);
  assert.notEqual(second.package_id,first.package_id);
  await assert.rejects(verifyPart(io,first.reference));
  f.files.set(f.paths.step,Buffer.from('another edition'));
  await assert.rejects(verifyPart(io,second.reference));
  assert.equal((await findPart(io,query)).reason,'PDM_REVISION_CONFLICT');
});
test('two editions, registry mismatch, missing passport and forbidden destination cannot authorize a package',async()=>{
  const f=fixture();
  f.index.push({...f.row,task:111});
  assert.equal((await findPart(f.restart(),query)).reason,'AMBIGUOUS_PACKAGE');
  f.index.pop();
  f.row.source_pdf_sha256=sha('unrelated');
  assert.equal((await findPart(f.restart(),query)).reason,'PDM_REVISION_CONFLICT');
  f.row.source_pdf_sha256=sha('old');
  f.files.delete(f.link.passport);
  assert.equal((await findPart(f.restart(),query)).reason,'PDM_SOURCE_MISSING');
  const entry=f.mapping.files.find(x=>x.destination===f.paths.png);
  entry.destination='_Стенд/Временно исключено/Лист.png';
  assert.equal((await findPart(f.restart(),query)).reason,'PDM_PATH_DENIED');
  assert.equal(f.reads.includes(entry.destination),false);
});

test('designation resolves for reporting only and cannot authorize D110 through task 110',async()=>{
  const f=fixture();
  f.row.external_id='ЧР-258';
  const io=f.restart();
  const report=await findPart(io,{designation:'ЧР-258',exactOnly:true});
  assert.equal(report.data.task,110);
  assert.equal(report.match.method,'designation');
  assert.equal(report.package_id,undefined);
  assert.equal(report.steps,undefined);
  assert.equal((await findPart(io,{designation:'A01/D110'})).reason,'NO_MATCH');
  assert.equal((await findPart(io,{...query,designation:'A01/D110'})).reason,'PDM_REVISION_CONFLICT');
});

test('Build requests never read STEP content and distinguish missing passport',async()=>{
  const f=fixture({step:true});
  const lookup=()=>findPart(f.restart(),{...query,operationsOnly:true});
  assert.equal((await lookup()).reason,'OPERATIONS_UNAVAILABLE');
  assert.ok(!f.reads.includes(f.paths.step));
  f.files.delete(f.link.passport);
  assert.equal((await lookup()).missing,'passport');
  assert.ok(!f.reads.includes(f.paths.step));
});
