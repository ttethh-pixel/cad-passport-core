import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {randomUUID} from 'node:crypto';
import {mkdtemp,mkdir,writeFile,readFile,rm,cp} from 'node:fs/promises';
import {join,basename} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {McpClient,payload} from './mcp-client.mjs';
import {PNG} from '../mcp/node_modules/pngjs/lib/png.js';
import {compareEdges,edges} from '../mcp/vision/compare.mjs';
import {reverseProjection} from '../mcp/vision/reverse-projection.mjs';

// Reduced native receipt from the saved 62×37×15 control. The bridge stub
// deliberately returns a wrong body count in the negative case.
test('DSH MCP exposes operation readback and does not label failed native checks as measured',async t=>{
  const root=await mkdtemp(join(tmpdir(),'native-readback-wire-'));
  const pid=process.pid,instance_id=randomUUID(),document_id=randomUUID();
  const document={document_id,revision:0,path:'',isolated_test_document:true};
  let count=0;
  const server=createServer(async(req,res)=>{
    let raw='';for await(const part of req)raw+=part;
    const {args:a}=JSON.parse(raw);
    let result={status:'succeeded',instance_id};
    if(a.action==='connect')result={...result,pid};
    if(a.action==='context')result={...result,document,operations:[]};
    if(a.action==='run'){
      count++;
      const wrong=count===2;
      const before={valid:false,body_count:0,size_mm:[0,0,0],volume_mm3:0};
      const after={valid:true,body_count:wrong?2:1,size_mm:[62,37,15],volume_mm3:34410};
      document.revision++;
      result={...result,id:a.id,operation_id:a.operation_id,request_hash:a.request_hash,
        status:wrong?'verification_failed':'succeeded',context:{document},
        measurements:{model:{before,after}},checks:[{quantity:'body_count',expected:1,actual:after.body_count,passed:!wrong,scope:'model'}]};
    }
    res.end(JSON.stringify(result));
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  await mkdir(join(root,'instances'),{recursive:true});
  await writeFile(join(root,'instances',pid+'.json'),JSON.stringify({pid,instance_id,url:'http://127.0.0.1:'+server.address().port+'/command',secret:randomUUID()}));
  const c=new McpClient(fileURLToPath(new URL('../mcp/engineer-server.mjs',import.meta.url)),{args:['--dsh-vision'],env:{
    TFLEX_ASSISTANT_DATA:root,TFLEX_BRIDGE_DATA:root,TFLEX_DISABLE_OPTIONAL_OCR:'1',TFLEX_CSHARP_RESERVE:'0'}});
  t.after(async()=>{c.close();server.close();await rm(root,{recursive:true,force:true,maxRetries:4});});
  await c.initialize();await c.tool('tflex_connect',{process_id:pid});
  for(const wrong of [false,true]){
    const request={id:'create_block',operation_id:randomUUID(),document_id,expected_revision:document.revision,
      args:{x_mm:62,y_mm:37,z_mm:15,expected:{body_count:1,size_mm:[62,37,15]}}};
    const response=await c.request('tools/call',{name:'tflex_run',arguments:request});
    assert.equal(!!response.isError,wrong);
    const result=payload(response);
    assert.equal(result.status,wrong?'verification_failed':'succeeded');
    assert.equal(result.operation_measurement.status,wrong?'mismatch':'measured');
    assert.equal(result.operation_measurement.after.body_count,wrong?2:1);
    assert.equal(result.operation_measurement.after.volume_mm3,34410);
    assert(result.operation_measurement.unavailable_after.includes('mass_kg'));
  }
  assert.equal(count,2);
});

const recorded=process.env.TFLEX_NATIVE_READBACK_REPLAY;
test('recorded native input reproduces correct, missing-hole and wrong-size decisions',
  {skip:!recorded},async()=>{
    const specs=[{view:'front',box:[42,42,513,137],axes:['X','Z']},
      {view:'right',box:[672,42,313,137],axes:['Y','Z']},{view:'top',box:[42,282,513,313],axes:['X','Y']}];
    const native=JSON.parse(await readFile(join(recorded,'native.json'),'utf8'));
    const observation=native.find(row=>row.name==='measure').value;
    const {document_id,revision}=observation.context.document;
    for(const [source,size,status] of [['with-hole.png',[62,37,15],'verified'],
      ['no-hole.png',[62,37,15],'inconsistent'],['with-hole.png',[124,74,30],'inconsistent']]){
      const sheet=PNG.sync.read(await readFile(join(recorded,source)));
      const matches=[];
      for(const {view,box} of specs){
        const image=PNG.sync.read(await readFile(join(recorded,view+'.png')));
        const candidate=compareEdges(edges(sheet,box),edges(image,[0,0,image.width,image.height],[],{rendered:true}));
        matches.push({view,candidates:[{view_id:view,...candidate}]});
      }
      // Explicit independently known control geometry; this is a replay of the
      // comparison algorithm, not a passport admission by MCP.
      const result=reverseProjection({approved:true,
        ir:{size_mm:size,frames:specs.map(({view,axes})=>({view_id:view,axes}))},
        sourceViews:specs.map(({view})=>({id:view,kind:'view',reviewed:true})),
        request:specs.map(({view})=>({view,view_id:view})),
        comparison:{document_id,expected_revision:revision,complete:true,matches},observation});
      assert.equal(result.status,status,JSON.stringify(result));
    }
  });

test('saved native previews use the DSH comparison entry point and cannot pass without passport admission',
  {skip:!recorded},async t=>{
    const root=await mkdtemp(join(tmpdir(),'native-projection-wire-'));
    const pid=process.pid,instance_id=randomUUID(),document_id=randomUUID();
    const document={document_id,revision:1,path:'',isolated_test_document:true};
    const native=JSON.parse(await readFile(join(recorded,'native.json'),'utf8'));
    const measurement=native.find(row=>row.name==='measure').value.measurement;
    const approvedFolder=process.env.TFLEX_RESERVE_TEST_PASSPORT;
    const approvedRevision=Number(process.env.TFLEX_RESERVE_TEST_REVISION);
    const approvedId=approvedFolder&&basename(approvedFolder);
    if(approvedId&&approvedRevision){
      await mkdir(join(root,'drawing-passports'),{recursive:true});
      await cp(approvedFolder,join(root,'drawing-passports',approvedId),{recursive:true,filter:file=>{
        const match=/^revision-(\d+)\.json$/.exec(basename(file));return !match||Number(match[1])<=approvedRevision;
      }});
    }
    let previews=0;
    const server=createServer(async(req,res)=>{
      let raw='';for await(const part of req)raw+=part;
      const {args:a}=JSON.parse(raw);
      let result={status:'succeeded',instance_id};
      if(a.action==='connect')result={...result,pid};
      if(a.action==='context')result={...result,document,operations:[]};
      if(a.action==='measure')result={...result,context:{document},measurement};
      if(a.action==='preview_model'){
        const png=await readFile(join(recorded,a.view+'.png'));
        await writeFile(a.path,png);
        previews++;
        result={...result,document_id,revision:1,bytes:png.length};
      }
      res.end(JSON.stringify(result));
    });
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    await mkdir(join(root,'instances'),{recursive:true});
    await writeFile(join(root,'instances',pid+'.json'),JSON.stringify({pid,instance_id,url:'http://127.0.0.1:'+server.address().port+'/command',secret:randomUUID()}));
    const pdm=join(root,'pdm-disabled.json');await writeFile(pdm,'{"source":"disabled"}');
    const c=new McpClient(fileURLToPath(new URL('../mcp/engineer-server.mjs',import.meta.url)),{args:['--dsh-vision'],env:{
      TFLEX_ASSISTANT_DATA:root,TFLEX_BRIDGE_DATA:root,TFLEX_DISABLE_OPTIONAL_OCR:'1',TFLEX_PDM_CONFIG:pdm}});
    t.after(async()=>{c.close();server.close();await rm(root,{recursive:true,force:true,maxRetries:4});});
    await c.initialize();await c.tool('tflex_connect',{process_id:pid});
    const matches=[{view:'front',box:[42,42,513,137]},{view:'right',box:[672,42,313,137]},{view:'top',box:[42,282,513,313]}];
    if(approvedId&&approvedRevision){
      // The saved passport is for 66×38×18; the saved native readback is a
      // different 62×37×15 body. Only the genuine saved passport is admitted.
      const verified=await c.tool('tflex_verify_passport',{drawing_id:approvedId,revision:approvedRevision});
      assert.equal(verified.ready_for_construction,true);
      const comparison=await c.tool('tflex_compare_cad_views',{drawing_id:approvedId,revision:approvedRevision,
        document_id,expected_revision:1,matches:[{view:'front'},{view:'right'},{view:'top'}]});
      assert.equal(comparison.reverse_projection.status,'inconsistent');
      assert.equal(comparison.reverse_projection.dimensions.code,'PASSPORT_NATIVE_SIZE_OR_BODY_COUNT');
      assert(!comparison.terminal);
    }
    for(const source of ['with-hole.png','no-hole.png']){
      const prepared=await c.tool('tflex_prepare_drawing_passport',{user_request:'Сверь виды по чертежу с нуля',passport_mode:'fresh',
        ocr_engine:'model',image_path:join(recorded,source)});
      const result=await c.tool('tflex_compare_cad_views',{drawing_id:prepared.drawing_id,revision:prepared.revision,document_id,expected_revision:1,matches});
      assert.equal(result.matches.length,3);
      assert.equal(result.reverse_projection.code,'PASSPORT_REVIEW_REQUIRED');
      assert(!result.terminal);
      if(source==='no-hole.png')assert(result.matches.find(m=>m.view==='top').candidates[0].direct.largest_extra_px>11);
    }
    assert.equal(previews,approvedId&&approvedRevision?9:6);
  });
