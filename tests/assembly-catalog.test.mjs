import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {createIO} from '../mcp/pdm/io.mjs';
import {findAssembly,findComponent,inventory,componentPackage,placements} from '../mcp/assembly/catalog.mjs';

const sha=b=>createHash('sha256').update(b).digest('hex');
const filesIndex='_Стенд/Паспорта/pdm-index.json',catalog='_Стенд/Паспорта/passports/catalog.json';
const root=process.env.TFLEX_PDM_TEST_ROOT;
const gated={skip:!root};

function synthetic(names){
  const files=new Map(),rows=[];
  for(const name of names){
    const base='Архив/'+name+'/Чертежи/';
    const spec=base+'Спецификация.pdf';
    files.set(spec,Buffer.from(name+' спецификация'));
    files.set(base+name+' СБ.pdf',Buffer.from('одинаковые листы'));
    files.set(base+'Вал.pdf',Buffer.from(name+' вал'));
    files.set('Проекты/Цех/'+name+'/Модели/Вал.grb',Buffer.from(name+' тело'));
    rows.push({product:name,spec_sources:{[spec]:sha(files.get(spec))},
      items:[{code:'P1',row:1,stem:'Вал',qty:2}]});
  }
  const hashes=Object.fromEntries([...files].map(([p,b])=>[p,sha(b)]));
  const json=async p=>p===catalog?rows:{files:hashes};
  const list=async()=>Array.from(files.keys());
  const read=async p=>{
    if(files.has(p))return files.get(p);
    throw Object.assign(Error('ENOENT'),{code:'ENOENT'});
  };
  return {files,io:{json,list,read,path:async p=>'/data/'+p}};
}
test('assembly catalog separates the same stem across projects and blocks a changed revision',async()=>{
  const {io,files}=synthetic(['Вариант А','Вариант Б']);
  const hash=sha('одинаковые листы');
  const found=await findAssembly(io,{pdfSha256:hash,exactOnly:true});
  assert.equal(found.reason,'AMBIGUOUS_ASSEMBLY');
  assert.equal(found.candidates.length,2);
  const plan=await inventory(io,'Вариант А');
  assert.equal(plan.expected,2);
  assert.equal(plan.items[0].actual,null);
  assert.equal(plan.items[0].native.length,1);
  assert.equal(plan.items[0].borrowed.length,0);
  assert.equal(plan.items[0].occurrences.length,2);
  assert.equal(plan.cad_changed,false);
  const model='Проекты/Цех/Вариант А/Модели/Вал.grb';
  files.delete(model);
  const removed=await inventory(io,'Вариант А');
  assert.deepEqual(removed.missing,['P1']);
  assert.notEqual(removed.revision,plan.revision);
  assert.ok(!removed.table.includes('Вал.grb'));
  files.set(model,Buffer.from('изменённый вал'));
  const changed=await inventory(io,'Вариант А');
  assert.equal(changed.items[0].action,'resolve_conflict');
  assert.equal(changed.items[0].native.length,0);
  files.set('Архив/Вариант А/Чертежи/Спецификация.pdf',Buffer.from('изменено'));
  assert.equal((await inventory(io,'Вариант А')).reason,'SPEC_REVISION_CONFLICT');
});
test('fresh and benchmark reject access before touching the catalog',async()=>{
  const closed=new Proxy({},{get(){throw Error('unexpected I/O');}});
  for(const policy of ['fresh','benchmark']){
    for(const p of [findAssembly(closed,{policy}),findComponent(closed,{policy}),inventory(closed,'a',{policy}),
      placements(closed,'a',{policy}),componentPackage(closed,'a','b',{policy})]){
      await assert.rejects(p,/PDM_POLICY_DENIED/);
    }
  }
});

// Exclusions are a new read-only overlay per scenario. The server receives
// no control directory or path to the input picture.
function isolate(io,excluded,extra=new Map()){
  const live=p=>!excluded(p);
  const read=async(p,limit)=>{
    if(!live(p))throw Object.assign(Error('ENOENT'),{code:'ENOENT'});
    return extra.get(p)??io.read(p,limit);
  };
  return {
    path:async p=>extra.has(p)?'/fixture/'+p:io.path(p),
    read,json:async p=>JSON.parse((await read(p)).toString('utf8').replace(/^\uFEFF/,'')),
    list:async()=>[...(await io.list()).filter(live),...extra.keys()]
  };
}
test('near-identical assembly views do not authorize an automatic choice',gated,async()=>{
  const io=createIO({root}), files=(await io.json(filesIndex)).files;
  const key=Object.keys(files).find(k=>k.endsWith('/Ручной пресс СБ.png'));
  const other=key.replaceAll('Ручной пресс','Исполнение Б');
  const rows=await io.json(catalog);
  const row=rows.find(x=>x.product==='Ручной пресс');
  const isolated={
    async read(p){return io.read(p===other?key:p);},
    async path(p){return io.path(p===other?key:p);},
    async json(k){
      if(k===catalog)return [row,{...row,product:'Исполнение Б',spec_sources:{}}];
      return {files:{[key]:files[key],[other]:files[key]}};
    }
  };
  const png=await readFile(join(root,'_Стенд','Входные данные','A01','input.png'));
  const r=await findAssembly(isolated,{png});
  assert.equal(r.reason,'AMBIGUOUS_ASSEMBLY');
  assert.equal(r.product,undefined);
  assert.equal(r.candidates.length,2);
});
test('S01 silhouette ranking, PDF-only fallback, exact references and unknown input',gated,async t=>{
  const io=createIO({root});
  const sheets=await io.json(filesIndex);
  const blank=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64');
  assert.equal((await findAssembly(io,{png:blank})).reason,'NO_MATCH');
  for (const [i,product] of ['Ручной пресс','Клапан проходной','Плоскогубцы'].entries()){
    const png=await readFile(join(root,'_Стенд','Входные данные','A0'+(i+1),'input.png'));
    for(const papers of [false,true]){
      const trial=isolate(io,p=>!p.endsWith(papers?'.pdf':'.png')&&!p.startsWith('_Стенд/'));
      const start=performance.now();
      const result=await findAssembly(trial,{png});
      t.diagnostic(JSON.stringify({product,papers,seconds:(performance.now()-start)/1000,
        ranked:result.candidates.map(v=>[v.product,v.score])}));
      assert.equal(result.product,product);
      assert.equal(result.match.method,'silhouette');
      assert.equal(result.requires_confirmation,true);
    }
    for(const [rel,hash] of Object.entries(sheets.files)){
      if(rel.includes('/'+product+'/Чертежи/')&&/ СБ|Спецификация/.test(rel)){
        const result=await findAssembly(io,{sha256:hash,exactOnly:true});
        assert.equal(result.product,product);
      }
    }
    const report=await inventory(io,product);
    assert.equal(report.expected,[13,13,12][i]);
    assert.equal(report.top_level,[13,11,12][i]);
    if(i===1){
      assert.deepEqual(report.warnings[0].missing,['D102','D111','S111','S112']);
      assert.deepEqual(report.nested,['Шпиндель в сборе']);
      assert.equal(report.items.filter(x=>x.action==='check_link').length,2);
    }
  }
});
test('S02–S08 inventory and plan checks only, without CAD mutations',gated,async t=>{
  const product='Ручной пресс',io=createIO({root});
  const base='Проекты/НПК-1/Ручной пресс/',archive='Архив/Ручной пресс/';
  const bodies=['00.00.06 Ось','00.00.07 Матрица'];
  const [axis,die]=bodies;
  const model=stem=>base+'Модели/'+stem+'.grb';
  const step=stem=>archive+'Модели/'+stem+'.step';
  const png=stem=>base+'Чертежи/'+stem+'.png';
  const pdf=stem=>archive+'Чертежи/'+stem+'.pdf';
  const pair=[base+'Сборка/Ручной пресс СБ.grb',step('Ручной пресс СБ')];
  const s03=[...pair,model(axis)],s04=[...s03,step(axis),png(axis)];
  const s05=[...s04,model(die),step(die),png(die)];
  const s06=[...pair,...bodies.flatMap(b=>[png(b),pdf(b)])];
  const files=await io.list();
  const s08=files.filter(p=>p.startsWith(base)||p.startsWith(archive+'Модели/'));
  const borrowed='Проекты/НПК-3/Заимствованные/Модели/'+axis+'.grb';
  const control=await io.read(model(axis));
  const table=await io.json(filesIndex);
  const original=await inventory(io,product);
  const plans=await placements(io,product);
  assert.equal(plans.occurrences.length,13);
  assert.equal(plans.mates_verified,false);
  const resolved=await findComponent(io,{pdfSha256:sha(await io.read(pdf(axis)))});
  assert.equal(resolved.code,'D110');
  assert.equal(resolved.product,product);
  assert.equal(new Set(original.items.find(i=>i.qty===2).occurrences.map(o=>o.label)).size,2);
  assert.equal((await componentPackage(io,product,'D121')).data.expected_bodies,2);
  const conflict=isolate(io,()=>false,new Map([[pdf(axis),Buffer.from('изменённая редакция')]]));
  assert.equal((await componentPackage(conflict,product,'D110')).reason,'PASSPORT_SOURCE_CONFLICT');
  const withoutPassport=isolate(io,p=>p.endsWith('/axis/passport.json'));
  assert.equal((await componentPackage(withoutPassport,product,'D110')).reason,'NOT_FOUND');
  assert.equal((await componentPackage(io,product,'D124')).reason,'UNSUPPORTED_COMPONENT_ROUTE');
  for(const code of ['D104','D107'])assert.ok((await componentPackage(io,product,code)).data.partial);
  for(const [ix,hidden] of [pair,s03,s04,s05,s06,s04,s08].entries()){
    const id=ix+2,extra=new Map();
    if(id===7)extra.set(borrowed,control);
    const view=isolate(io,p=>hidden.includes(p),extra);
    const plan=await inventory(view,product);
    const row=code=>plan.items.find(i=>i.code===code);
    assert.equal(plan.expected,13);assert.equal(plan.assembly_files.filter(f=>/\.grb|\.step/.test(f)).length,0);
    assert.equal(row('D110').action,['check_native','check_step','request_trial','request_trial','check_native','verify_borrow','request_trial'][ix]);
    if(id===4||id===5){
      assert.equal(row('D110').passport.step_count,16);
      if(id===5){
        assert.equal(row('D127').passport.step_count,18);
        assert.deepEqual(plan.missing,['D110','D127']);
      }
    }
    if(id===6)assert.ok(!row('D110').sheets.length&&!row('D127').sheets.length);
    if(id===7)assert.equal(row('D110').borrowed.length,1);
    if(id===8)assert.equal(plan.files_found,0);
    if([4,5,8].includes(id)){
      const clean={
        ...view,
        async json(p){assert.equal(p,catalog);return view.json(p);},
        async read(p){assert.ok(p.endsWith('Спецификация.pdf'));return view.read(p);}
      };
      const blind=await inventory(clean,product,{policy:'recovery_fresh'});
      assert.ok(blind.items.every(i=>!i.passport.path&&!i.native.length&&!i.step.length));
      assert.equal(blind.items.find(i=>i.code==='D110').action,'read_sheet');
    }
    t.diagnostic(JSON.stringify({id,before:original.revision,after:plan.revision,missing:plan.missing,
      excluded:hidden.map(x=>[x,table.files[x]]),borrow:extra.size?sha(control):undefined}));
  }
});
