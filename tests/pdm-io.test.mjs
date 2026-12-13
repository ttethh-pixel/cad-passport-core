import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rename,symlink} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createIO,checkedPath} from '../mcp/pdm/io.mjs';

test('Exclusion, return, directory alias and write protection with synthetic PDM',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'Контроль PDM '));
  const root=join(dir,'PDM'),events=[];
  const projects=join(root,'Проекты'),archive=join(root,'Архив'),hidden=join(root,'_Стенд','Временно исключено');
  for(const p of [projects,archive,hidden])await mkdir(p,{recursive:true});
  const source=join(projects,'Ось.grb'),excluded=join(hidden,'Ось.grb');
  await writeFile(source,'test');
  const opts={root,audit:(verb,p)=>events.push([verb,p]),cache:join(dir,'cache'),output:join(dir,'results')};
  const io=createIO(opts);
  assert.deepEqual(await io.list(),['Проекты/Ось.grb']);
  await rename(source,excluded);
  for(const name of ['Временно исключить','ВРЕМЕННО ИСКЛЮЧЕНО']){
    const sub=join(archive,name);
    await mkdir(sub);
    await writeFile(join(sub,'скрыто.pdf'),'private');
    await assert.rejects(io.input(join(sub,'скрыто.pdf')),/PDM_PATH_DENIED/);
    await assert.rejects(io.read('Архив/'+name+'/скрыто.pdf'),/PDM_PATH_DENIED/);
    await assert.rejects(checkedPath(join(root,'_Стенд',name,'скрыто.pdf')),/PDM_PATH_DENIED/);
  }
  await symlink(hidden,join(projects,'alias'),'junction');
  assert.deepEqual(await io.list(),[]);
  await assert.rejects(checkedPath(excluded),/PDM_PATH_DENIED/);
  await assert.rejects(io.read('Проекты/alias/Ось.grb'),/PDM_PATH_DENIED/);
  await assert.rejects(io.external(source,true),/PDM_PATH_DENIED/);
  await assert.rejects(io.read('Проекты/../Архив/file.pdf'),/PDM_PATH_DENIED/);
  assert.throws(()=>createIO({...opts,output:projects}),/PDM_PATH_DENIED/);
  await rename(excluded,source);
  assert.deepEqual(await createIO(opts).list(),['Проекты/Ось.grb']);
  assert.equal(events.some(([,p])=>p.toLowerCase().includes('временно исключ')||p.includes('alias')),false);
});
