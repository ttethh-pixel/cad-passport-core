#!/usr/bin/env node
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {createHash,randomUUID} from 'node:crypto';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {McpClient} from '../tests/mcp-client.mjs';

const [cad,source,folder]=process.argv.slice(2).map(value=>path.resolve(value));
const here=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
await mkdir(folder);
const report={status:'started',steps:[]};
const persist=()=>writeFile(path.join(folder,'report.json'),JSON.stringify(report,null,2));
let child, client, document, ownedId, file;
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function run(id,args={}){
  const operation_id=randomUUID(), row={id,operation_id,status:'submitted'};
  report.steps.push(row);
  await persist();
  const result=await client.tool('tflex_run',{id,args,operation_id,
    ...(document&&{document_id:document.document_id,expected_revision:document.revision})});
  assert.equal(result.status,'succeeded');
  document=result.context?.document??null;
  if(id==='create_document')ownedId=document.document_id;
  row.status='succeeded';
  return result;
}

try {
  const started=Date.now();
  child=spawn(cad,[],{cwd:path.dirname(cad),stdio:'ignore'});
  await once(child,'spawn');
  report.pid=child.pid;
  const data=path.join(process.env.LOCALAPPDATA,'TflexAssistant');
  let instance;
  for(let i=0;i<120;i++){
    if(child.exitCode!==null)throw Error('Owned installation did not start a distinct CAD process.');
    try {
      const registry=JSON.parse(await readFile(path.join(data,'instances',child.pid+'.json'),'utf8'));
      const parts=registry.instance_id?.match(/^(\d+)-(\d+)$/);
      const registeredStart=parts?Number((BigInt(parts[2])-621355968000000000n)/10000n):0;
      if(registry.pid===child.pid&&Number(parts?.[1])===child.pid&&registeredStart>=started-1000&&registeredStart<=Date.now()){
        instance=registry.instance_id;
        break;
      }
    } catch { }
    await delay(250);
  }
  assert.ok(instance,'Installed CAD did not register the bridge.');
  client=new McpClient(path.join(here,'mcp','engineer-server.mjs'),{env:{TFLEX_RESEARCH_MODE:'1'}});
  await client.initialize();
  const connection=await client.tool('tflex_connect',{process_id:child.pid});
  assert.equal(connection.instance_id,instance);
  report.bridge_sha256=connection.versions.bridge_sha256;
  assert.equal((await client.tool('tflex_list_documents')).documents.length,0);
  const log=await readFile(path.join(data,'plugin-'+child.pid+'.log'),'utf8');
  assert.ok(log.includes('Открыть чат / Инструкции'),'Embedded guide ribbon command was not registered.');
  const prepared=await client.tool('tflex_prepare_drawing_passport',{image_path:source,include_fragments:true});
  assert.equal(prepared.status,'succeeded');
  report.ocr={engine:prepared.engine,candidates:prepared.candidates.length,fragments:prepared.fragments.length};
  const marks=prepared.candidates;
  const values=[40,30,10];
  const readMark=(candidates,value)=>candidates.find(mark=>mark.text.trim()===String(value));
  const supplemental=values.some(value=>!readMark(marks,value))?
    await client.tool('tflex_analyze_drawing',{image_path:source,mode:'sheet',engine:'tesseract'}):null;
  const proofOf=value=>readMark(marks,value)||readMark(supplemental?.candidates??[],value);
  if(supplemental)report.ocr.supplemental=supplemental.engine;
  const [l,w,t]=values.map(value=>Number(proofOf(value)?.text));
  assert.deepEqual([l,w,t],[40,30,10],'OCR must read the three printed dimensions.');
  const used=new Set();
  const dimension=value=>{
    const candidate=proofOf(value);
    const primary=marks.includes(candidate);
    if(primary)used.add(candidate.id);
    return {value,unit:'mm',status:'confirmed',
      ...(primary?{candidate_ids:[candidate.id]}:{source_box:candidate.box})};
  };
  const base={id:'base',label:'Плита',view_ids:['top'],required:['length','width','thickness'],
    parameters:{length:dimension(l),width:dimension(w),thickness:dimension(t)}};
  const hole=(id,diameter,box)=>({id,label:'Сквозное отверстие',view_ids:['top'],required:['diameter'],
    parameters:{diameter:{value:diameter,unit:'mm',status:'confirmed',source_box:box}}});
  const features=[base,hole('hole_1',6,[300,448,80,46]),hole('hole_2',8,[638,457,80,46])];
  const passport=await client.tool('tflex_save_drawing_passport',{
    drawing_id:prepared.drawing_id,expected_revision:prepared.revision,
    candidate_ids:marks.map(mark=>mark.id),ignored_ids:marks.filter(mark=>!used.has(mark.id)).map(mark=>mark.id),features,
    passport:{views:[{id:'top',kind:'view',label:'Вид сверху и поясняющие размеры',reviewed:true,box:[75,45,1075,780]}],
      gaps:[],steps:[{id:'shape',operation:'Выдавливание и вычитание двух цилиндров',
        feature_ids:features.map(feature=>feature.id),check:'одно тело, отверстия, габариты и объём'}]}
  });
  assert.equal(passport.revision,2);
  report.passport={id:prepared.drawing_id,revision:passport.revision};
  await run('create_document',{prototype:'stock_3d_part'});
  await run('activate_test_document');
  const stock=(await run('create_block',{x_mm:l,y_mm:w,z_mm:t,center_mm:[0,0,t/2]})).created_ref;
  const drill=[];
  for(const [x,diameter] of [[-10,6],[10,8]])drill.push((await run('create_cylinder',{
      diameter_mm:diameter,height_mm:t+2,axis:'Z',center_mm:[x,0,t/2]})).created_ref);
  const context=await client.tool('tflex_get_context');
  const ref=previous=>context.operations.find(o=>o.ref.id===previous.id).ref;
  const result=await run('boolean',{target_ref:ref(stock),tool_refs:drill.map(ref),type:'Subtract'});
  const verify=async target=>{
    const measurement=(await client.tool('tflex_measure',{target_ref:target})).measurement;
    assert.equal(measurement.body_count,1);
    assert.deepEqual(measurement.size_mm,[l,w,t]);
    assert.ok(Math.abs(measurement.volume_mm3-(l*w*t-25*Math.PI*t))<.001);
    return measurement.volume_mm3;
  };
  report.volume_mm3=await verify(result.created_ref);
  file=path.join(folder,'ocr-plate.grb');
  await run('save_document',{path:file});
  await run('close_test_document');
  await run('open_document',{path:file});
  const after=await client.tool('tflex_get_context');
  report.reopened_volume_mm3=await verify(after.operations.find(o=>o.top_level).ref);
  report.grb_sha256=createHash('sha256').update(await readFile(file)).digest('hex');
  await run('close_test_document');
  assert.equal((await client.tool('tflex_list_documents')).documents.length,0);
  await client.tool('tflex_disconnect');
  client.close();
  client=null;
  child.kill();
  await once(child,'exit');
  report.status='passed';
} catch(error) {
  report.status='failed';
  report.error=error.message;
  if(client){
    try {
      if(ownedId===document?.document_id&&report.steps.at(-1)?.status==='succeeded'){
        await run('save_document',{path:path.join(folder,'failed-test.grb')});
        await run('close_test_document');
      }
      const docs=await client.tool('tflex_list_documents');
      if(docs.documents.length===0&&child.exitCode===null){
        await client.tool('tflex_disconnect');
        child.kill();
        await once(child,'exit');
      }
    }catch(cleanup){report.cleanup=cleanup.message;}
  }
  process.exitCode=1;
} finally {
  client?.close();
  await persist();
  console.log(JSON.stringify({...report,steps:report.steps.length}));
}
