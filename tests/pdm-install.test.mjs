import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {McpClient} from './mcp-client.mjs';

test('Installed Harness uses C drive without an environment override, fresh bypasses PDM',
  {skip:!process.env.TFLEX_PDM_TEST_SERVER,timeout:120000},async t=>{
    const dir=await mkdtemp(path.join(os.tmpdir(),'Harness-C-'));
    const c=new McpClient(process.env.TFLEX_PDM_TEST_SERVER,{args:['--dsh-vision'],
      env:{TFLEX_PDM_CONFIG:'',TFLEX_ASSISTANT_DATA:dir},timeout:90000});
    t.after(()=>c.close());
    await c.initialize();
    const root='C:/PDM/';
    const files=JSON.parse(await readFile(root+'_Стенд/Общие детали/Соответствие файлов.json','utf8')).files;
    const image_path=root+files.find(f=>f.source==='101/source/input.png').destination;
    const prepare=user_request=>c.tool('tflex_prepare_drawing_passport',{image_path,user_request});
    const known=await prepare('Построй модель');
    assert.equal(known.cad_package.route,'operations');
    assert.equal(known.cad_package.task,101);
    assert.ok(known.cad_package.passport_path.replaceAll('\\','/').startsWith(root));
    for(const name of ['Опора','Корпус подшипника']){
      const part=await c.tool('tflex_pdm_search',{image_path:root+'Архив/Общие детали/Чертежи/'+name+'.pdf',user_request:'Покажи паспорт'});
      assert.match(part.cad_package.passport,/file:\/\/\/C:\/PDM\//);
      assert.doesNotMatch(part.cad_package.passport,/file:\/\/\/D:\/PDM\//);
    }
    const report=await c.tool('tflex_pdm_search',{designation:'Ручной пресс',user_request:'Покажи состав сборки'});
    assert.equal(report.expected,13);
    assert.ok(!/временно исключ|D:[\\/]PDM/i.test(JSON.stringify(report)));
    const fresh=await prepare('Построй с нуля модель');
    assert.equal(fresh.package_lookup,'SKIPPED_BY_REQUEST');
    assert.equal(fresh.next_action,'tflex_start_analysis');
    assert.equal(fresh.cad_package,undefined);
    assert.notEqual(fresh.drawing_id,known.drawing_id);
    assert.equal((await c.tool('tflex_pdm_search',{image_path,user_request:'Найди'})).reason,'PDM_POLICY_DENIED');
  });
