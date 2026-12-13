import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdtemp,mkdir,copyFile,rm} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {fileURLToPath} from 'node:url';
import {McpClient} from './mcp-client.mjs';
import {intent} from '../mcp/pdm/intent.mjs';
import {createIO} from '../mcp/pdm/io.mjs';

const root=process.env.TFLEX_PDM_TEST_ROOT;
const server=process.env.TFLEX_PDM_TEST_SERVER||fileURLToPath(new URL('../mcp/engineer-server.mjs',import.meta.url));
async function setup(t,base){
  const temp=await mkdtemp(path.join(os.tmpdir(),'Стенд PDM '));
  const config=path.join(temp,'config.json');
  await writeFile(config,JSON.stringify({source:'pdm',root:base}));
  const c=new McpClient(server,{env:{TFLEX_PDM_CONFIG:config,TFLEX_ASSISTANT_DATA:temp},args:['--dsh-vision'],timeout:120000});
  t.after(async()=>{c.close();await rm(temp,{force:true,recursive:true,maxRetries:4});});
  await c.initialize();
  return {temp,c};
}
test('source policy derives from engineer intent only',()=>{
  for(const user_request of ['с нуля по чертежу','восстанови деталь только по PDF','без готового паспорта','составь паспорт'])assert.equal(intent({user_request}).policy,'fresh');
  for(const user_request of ['заново построй по сохранённому паспорту','собери новую сборку из имеющихся деталей'])assert.equal(intent({user_request}).policy,'auto');
  assert.equal(intent({user_request:'построй по готовому паспорту с нуля'}).conflict,true);
  assert.equal(intent({user_request:'покажи паспорт',image_path:'Построй модель'}).action,'report');
});
test('no fallback on unavailable PDM and no library call on benchmark',async t=>{
  const {c}=await setup(t,path.join(os.tmpdir(),'absent-pdm-test'));
  await assert.rejects(c.tool('tflex_pdm_search',{user_request:'Найди',designation:'TEST'}),/PDM_UNAVAILABLE/);
  const blocked=await c.tool('tflex_pdm_search',{source_policy:'benchmark',user_request:'Найди',designation:'TEST'});
  assert.equal(blocked.reason,'PDM_POLICY_DENIED');
});
test('DSH: auto, report, same-chat fresh, isolated benchmark and PDM assembly continuation',{skip:!root},async t=>{
  const {temp,c}=await setup(t,root);
  const names=(await c.request('tools/list')).tools.map(i=>i.name);
  for(const n of ['pdm_search','pdm_resolve','assembly_report','assembly_continue','assembly_verify','assembly_insert','assembly_recover','assembly_reconcile'])assert(names.includes('tflex_'+n));
  const io=createIO({root});
  const parts=await io.json('_Стенд/Общие детали/Соответствие файлов.json');
  const input=async key=>io.path(parts.files.find(f=>f.source===key).destination);
  const prep=(image_path,user_request,extra)=>c.tool('tflex_prepare_drawing_passport',{image_path,user_request,...extra});
  const img=await input('101/source/input.png');
  const original=await prep(img,'Построй модель по чертежу');
  assert.equal(original.cad_package.route,'operations');
  assert.equal(original.build_mode,'auto');
  await assert.rejects(c.tool('tflex_run',{id:'import_step',args:{}}),/STEP_IMPORT_NOT_REQUESTED/);
  assert.equal(original.fragments.length,0);
  assert.equal(original.reading_mode,'cad_package');
  const fresh=await prep(img,'Построй модель с нуля по чертежу');
  assert.notEqual(original.drawing_id,fresh.drawing_id);
  assert.equal(fresh.package_lookup,'SKIPPED_BY_REQUEST');
  assert.equal(fresh.build_mode,'fresh');
  const started=await c.tool(fresh.next_action,{drawing_id:fresh.drawing_id,revision:fresh.revision});
  assert.equal(started.next,'tflex_read_and_continue');
  assert.equal(started.drawing_id,fresh.drawing_id);
  await assert.rejects(c.tool('tflex_build_cad_package',original.model_task.build_ref),/PDM_POLICY_DENIED/);
  assert.equal((await c.tool('tflex_pdm_search',{image_path:img,user_request:'Найди'})).reason,'PDM_POLICY_DENIED');
  const report=await prep(img,'Покажи паспорт');
  assert.equal(report.ready_for_construction,false);
  const pdf=await input('2002/drawing/drawing.pdf');
  const byPdf=await prep(pdf,'Импортируй STEP');
  assert.equal(byPdf.cad_package.route,'step');
  assert.equal(byPdf.cad_package.task,2002);
  const operations=await prep(img,'Построй по паспорту без STEP');
  assert.equal(operations.build_mode,'operations');
  assert.equal(operations.cad_package.route,'operations');
  const onlyStep=await input('1003/source/input.png');
  assert.equal((await prep(onlyStep,'Импортируй STEP')).cad_package.route,'step');
  for(const [file,text] of [[onlyStep,'в t-flex cad построй модель по чертежу'],[onlyStep,'Построй по паспорту без STEP'],[pdf,'Построй параметрическую модель']]){
    const f=await prep(file,text);
    assert.equal(f.fallback_reason,'OPERATIONS_UNAVAILABLE');
    assert.equal(f.source_policy,'fresh');
    assert.equal(f.next_action,'tflex_start_analysis');
    assert.equal(f.cad_package,undefined);
    assert.equal((await c.tool('tflex_pdm_search',{image_path:file,user_request:'Найди'})).reason,'PDM_POLICY_DENIED');
  }
  const direct=await prep(onlyStep,'Построй модель',{build_mode:'fresh'});
  assert.equal(direct.passport_mode,'fresh');
  assert.equal(direct.fallback_reason,undefined);
  assert.equal(direct.next_action,'tflex_start_analysis');
  await prep(img,'Покажи паспорт');
  const common=await c.tool('tflex_pdm_resolve',{user_request:'Покажи паспорт',image_path:pdf});
  assert.equal(common.cad_package.task,2002);
  const axis=await prep(path.join(root,'Архив/Ручной пресс/Чертежи/00.00.06 Ось.pdf'),'Построй модель');
  assert.equal(axis.source_policy,'fresh');
  assert.equal(axis.next_action,'tflex_start_analysis');
  assert.equal(axis.cad_package,undefined);
  assert.equal(axis.review_passport,undefined);
  // Test operator, outside the server, presents a neutral copy.
  const sheet=path.join(temp,'общий вид.png');
  await copyFile(path.join(root,'_Стенд/Входные данные/A01/input.png'),sheet);
  const found=await prep(sheet,'Распознай сборку по PDM',{chat_id:'one'});
  assert.equal(found.expected,13,JSON.stringify(found).slice(0,300));
  assert.equal(found.cad_changed,false);
  const id={assembly_job_id:found.assembly_job_id,chat_id:'one'};
  assert.equal((await c.tool('tflex_assembly_report',{...id,chat_id:'two'})).reason,'CHAT_MISMATCH');
  const again=await c.tool('tflex_assembly_report',id);
  assert.equal(again.items.length,12);
  const answer=await c.tool('tflex_assembly_continue',{...id,proposal_id:again.proposal_id,user_request:'Да, собирай Ручной пресс'});
  assert.equal(answer.code,'UNSUPPORTED_OPERATION');
  assert.equal(answer.cad_changed,false);
  const blind=await c.tool('tflex_pdm_search',{designation:'Ручной пресс',user_request:'Сохрани состав, начни заново',source_policy:'recovery_fresh'});
  assert.equal(blind.proposal.action,'read_sheet');
  assert.ok(blind.items.every(i=>!i.passport.package_id));
  const bench=await prep(sheet,'Построй модель',{source_policy:'benchmark'});
  assert.equal(bench.package_lookup,'SKIPPED_BY_REQUEST');
  assert.equal((await c.tool('tflex_assembly_report',id)).reason,'PDM_POLICY_DENIED');
});

test('DSH screenshot of 1003 cannot route a build to valve silhouette or STEP',{
  skip:!root||!process.env.TFLEX_PDM_DSH_SCREENSHOT,timeout:210000
},async t=>{
  const {c}=await setup(t,root);
  const image_path=process.env.TFLEX_PDM_DSH_SCREENSHOT;
  const ids=new Set();
  for(const user_request of ['в t-flex cad построй модель по чертежу','Построй с нуля']){
    const r=await c.tool('tflex_prepare_drawing_passport',{image_path,user_request});
    assert.equal(r.source_policy,'fresh',r.product||r.reason);
    assert.equal(r.cad_package,undefined);
    if(ids.size===0)assert.equal(r.fallback_reason,'OPERATIONS_UNAVAILABLE');
    else assert.equal(r.fallback_reason,undefined);
    assert.equal(r.next_action,'tflex_start_analysis');
    const first=await c.tool(r.next_action,{drawing_id:r.drawing_id,revision:r.revision});
    assert.equal(first.next,'tflex_read_and_continue');
    ids.add(first.drawing_id);
  }
  assert.equal(ids.size,2);
});
