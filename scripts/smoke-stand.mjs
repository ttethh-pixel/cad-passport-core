import assert from 'node:assert/strict';
import {copyFile,mkdir,mkdtemp,readFile,rename,writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {McpClient} from '../tests/mcp-client.mjs';
const {PNG}=createRequire(new URL('../mcp/package.json',import.meta.url))('pngjs');
if(!process.argv[2])throw Error('Pass the unpacked stand root');
const stand=path.resolve(process.argv[2]);
const assets=path.join(stand,'_Стенд','T-FLEX-20');
const temp=await mkdtemp(path.join(os.tmpdir(),'tflex-stand-check-'));
const config=path.join(temp,'pdm.json'),source=path.join(temp,'uploads');
await writeFile(config,JSON.stringify({source:'pdm',root:stand}));
await mkdir(source);
const {parts}=JSON.parse(await readFile(path.join(assets,'index.json'),'utf8'));
assert.equal(parts.length,20);
const projectRoot=path.resolve(process.argv[3]??'.');
const client=async name=>{
  const c=new McpClient(path.join(projectRoot,'mcp','engineer-server.mjs'),{args:['--dsh-vision'],
    env:{TFLEX_PDM_CONFIG:config,TFLEX_ASSISTANT_DATA:path.join(temp,name)}});
  await c.initialize();return c;
};
const prepare=(c,args)=>c.tool('tflex_prepare_drawing_passport',{user_request:'Построй модель по приложенному чертежу',include_fragments:false,...args});
const results=await Promise.all([0,1,2,3].map(async worker=>{
  const c=await client('data'+worker);
  try{
    const batch=[];
    for(const row of parts.slice(worker*5,worker*5+5)){
      const file=path.join(source,'attachment-'+row.id);
      await copyFile(path.join(assets,'drawings',row.id+'.png'),file);
      const result=await prepare(c,{image_path:file});
      assert.equal(result.package_match?.id,row.id,JSON.stringify(result));
      assert.equal(result.package_match.method,'sha256');
      assert.equal(result.ready_for_construction,true);
      assert.equal(result.fragments.length,0);
      assert.ok(result.model_task.build_ref.package_id);
      batch.push(row.id);
    }
    return batch;
  }finally{c.close();}
}));
console.log('Exact real MCP route',results.flat().length,'/20');
const c=await client('cases');
try{
  const input=path.join(source,'attachment-S01'),copy=path.join(source,'same-pixels');
  const image=PNG.sync.read(await readFile(input));
  await writeFile(copy,PNG.sync.write(image,{deflateLevel:1}));
  const canonical=await prepare(c,{image_path:copy});
  assert.equal(canonical.package_match?.method,'png_pixels_sha256');
  assert.equal(canonical.package_match.id,'S01');
  image.data[0]^=1;
  const other=path.join(source,'other.png');
  await writeFile(other,PNG.sync.write(image));
  const unknown=await prepare(c,{image_path:other});
  assert.equal(unknown.fallback_reason,'STAND_NO_MATCH');
  assert.equal(unknown.ready_for_construction,false);
  const index=path.join(assets,'index.json'),detached=path.join(assets,'index.offline-test.json');
  await rename(index,detached);
  try{
    const fresh=await prepare(c,{image_path:input,user_request:'Построй модель с нуля'});
    assert.equal(fresh.package_lookup,'SKIPPED_BY_REQUEST');
    assert.equal(fresh.reading_action,'tflex_passport_reading');
  }finally{await rename(detached,index);}
  for(const user_request of ['Построй блок 30 на 20 на 10','Перестрой открытую модель']){
    const standalone=await prepare(c,{user_request});
    assert.equal(standalone.route,'standalone');
  }
  const names=(await c.request('tools/list')).tools.map(t=>t.name);
  for(const name of ['tflex_plan_model_drawing','tflex_preview_drawing','tflex_build_cad_package'])
    assert.ok(names.includes(name));
  console.log('PASS: renamed PNG, recompressed PNG, unknown, fresh, text, edit, drawing tools');
}finally{c.close();}
