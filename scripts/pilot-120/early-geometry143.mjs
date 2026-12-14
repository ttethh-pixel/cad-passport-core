// Verify that targeted MCP evidence can be issued before reading the entire sheet.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {McpClient} from '../../tests/mcp-client.mjs';

const [output,...sources]=process.argv.slice(2);
assert(output&&sources.length,'node early-geometry143.mjs fresh-output drawing ...');
const folder=path.resolve(output);
mkdirSync(folder);
const env={TFLEX_ASSISTANT_DATA:path.join(folder,'data'),TFLEX_PILOT_CROPS:'1',TFLEX_STUDY_143:'combined'};
for(let n=118;n<=141;n++)env['TFLEX_STUDY_'+n]=({120:'conflict',121:'joint',124:'guarded',128:'guarded'})[n]??'combined';
const server=fileURLToPath(new URL('../../mcp/engineer-server.mjs',import.meta.url));
const client=new McpClient(server,{args:['--dsh-vision'],env,timeout:120000});
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const results=[];
try{
  await client.initialize();
  for(const [index,file] of sources.entries()){
    const id=index+1;
    const times={};
    const call=async(name,args)=>{
      const start=performance.now();
      const result=await client.request('tools/call',{name:'tflex_'+name,arguments:args});
      times[name]=(performance.now()-start)/1000;
      assert(!result.isError,result.content[0]?.text);
      assert.equal(result.structuredContent.ready_for_construction,false);
      return result;
    };
    const prep=(await call('prepare_drawing_passport',{
      image_path:path.resolve(file),passport_mode:'fresh',user_request:'Составь паспорт с нуля'
    })).structuredContent;
    assert.equal(prep.package_lookup,'SKIPPED_BY_REQUEST');
    assert.equal(prep.source.sha256,hash(readFileSync(file)));
    const ref={drawing_id:prep.drawing_id,revision:prep.revision};
    const sheet=(await call('interpret_sheet',ref)).structuredContent;
    assert.equal(sheet.drawing_id,ref.drawing_id);
    assert.equal(sheet.revision,ref.revision);
    assert.deepEqual(sheet.observations133.items,[]);
    const raisedLabels=sheet.raised_features143.items.flatMap(row=>row.height_reading_candidates.map(label=>label.label_id));
    const requested=[...new Set([...raisedLabels,...sheet.reading_tasks.map(row=>row.label_id)])].slice(0,8);
    const frames=requested.length?(await call('detect_labels',{...ref,label_ids:requested})):null;
    const fragments=frames?.structuredContent.fragments??[];
    assert.deepEqual(new Set(fragments.map(f=>f.label_id)),new Set(requested));
    const saved=fragments.map(f=>{
      const img=frames.content[f.image_number];
      assert.equal(img.type,'image');
      const bytes=Buffer.from(img.data,'base64');
      writeFileSync(path.join(folder,id+'-'+f.label_id+'.png'),bytes);
      return {label_id:f.label_id,crop:f.crop,sha256:hash(bytes)};
    });
    results.push({index:id,source_sha256:prep.source.sha256,revision:ref.revision,ocr_rows:0,
      ready_for_construction:false,raised:sheet.raised_features143.items,bores:sheet.bores143,
      evidence_labels:raisedLabels,requested_labels:requested,frames:saved,seconds:times});
  }
  writeFileSync(path.join(folder,'report.json'),JSON.stringify(results,null,2)+'\n');
}finally{client.close()}
