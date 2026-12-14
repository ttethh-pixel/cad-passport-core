// Run PDF reading round trips on fresh inputs. Open prior geometry only after collection.
import {McpClient} from '../../tests/mcp-client.mjs';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {createHash} from 'node:crypto';
const {PNG}=createRequire(new URL('../../mcp/package.json',import.meta.url))('pngjs');
const root=process.env.CAD_PACKAGES;
const read=file=>fs.readFileSync(new URL(file,import.meta.url),'utf8');
const pins=[...read('../../docs/check-134.md').matchAll(/^\| (\d+) \| `([0-9a-f]{64})`/gm)];
assert.equal(pins.length,3);
const rows=['arm,id,sha256,probe,label,prepare_s,start_s,interpret_s,detail_s,status,registration,box,rotation,crossing,fragment_sha256'];

const now=()=>performance.now(),elapsed=t=>((now()-t)/1000).toFixed(5);
const records=[];
for(const arm of [136]){
 const env={TFLEX_ASSISTANT_DATA:fs.mkdtempSync(path.join(os.tmpdir(),'detail136-')),TFLEX_PILOT_CROPS:'1',TFLEX_STUDY_135:'combined',TFLEX_STUDY_136:'pdf'};
 for(let n=118;n<=134;n++)env['TFLEX_STUDY_'+n]=({120:'conflict',121:'joint',124:'guarded',128:'guarded'})[n]??'combined';
 const c=new McpClient(fileURLToPath(new URL('../../mcp/engineer-server.mjs',import.meta.url)),{args:['--dsh-vision'],timeout:120000,env});
 try{
  await c.initialize();
  for(const [,id,hash] of pins){
   const image_path=path.resolve(root,id,'drawing','drawing.pdf');
   let t=now();
   const p=await c.tool('tflex_prepare_drawing_passport',{image_path,pdf_page:1,passport_mode:'fresh',user_request:'Составить паспорт с нуля'});
   const prep=elapsed(t);
   assert.equal(p.package_lookup,'SKIPPED_BY_REQUEST');
   assert(!p.cad_package&&p.pdf.sha256===hash&&p.pdf.page===1);
   const ref={drawing_id:p.drawing_id,revision:p.revision};
   t=now();await c.tool('tflex_start_analysis',ref);const start=elapsed(t);
   t=now();const s=await c.tool('tflex_interpret_sheet',ref);const interpret=elapsed(t);
   assert(!s.ready_for_construction);
   rows.push([arm,id,hash,'sheet','',prep,start,interpret,'','','','','','',''].join(','));
   const requests=s.dimensions.detail128?.requests??[];
   const neg=[['corner',40,40],['front',...({'2004':[593,1040],'2006':[588,1004],'2011':[750,888]})[id]]];
   if(id==='2011')neg.push(['section',1608,888]);
   console.log(arm,id,requests.length);
   for(const r of [...requests,...neg.map(([label_id,x,y])=>({label_id,next:{pdf_box:[Math.round(x*p.source.width/2000)-48,Math.round(y*p.source.height/1415)-48,96,96]}}))]){
    t=now();
    const result=await c.request('tools/call',{name:'tflex_detect_labels',arguments:{...ref,pdf_box:r.next.pdf_box}});
    const seconds=elapsed(t);
    assert(!result.isError,result.content[0].text);
    const issued=result.structuredContent.pdf_reading136;
    if(issued){
     const reply={...ref,frame_id:issued.frame_id,label_id:issued.label_id,value:12.5,unit:'mm'};
     const call=a=>c.request('tools/call',{name:'tflex_review_pdf_reading',arguments:a});
     const wrong=await call({...reply,label_id:'missing'});
     assert(wrong.isError&&wrong.content[0].text.includes('UNKNOWN_PDF_FRAME'));
     const foreign=await call({...reply,frame_id:'missing'});
     assert(foreign.isError&&foreign.content[0].text.includes('UNKNOWN_PDF_FRAME'));
     const stale=await call({...reply,revision:ref.revision+1});
     assert(stale.isError&&stale.content[0].text.includes('revision changed'));
     const obscured=result.structuredContent.registration135.check_occlusion;
     const testValue=obscured?null:reply.value;
     if(obscured){
      const blocked=await call(reply);
      assert(blocked.isError&&blocked.content[0].text.includes('CHECK_PDF_OCCLUSION'));
     }
     const sendAt=now();
     const submitted=await call({...reply,value:testValue});
     const sendSeconds=elapsed(sendAt);
     assert(!submitted.isError,submitted.content[0].text);
     const observation=submitted.structuredContent;
     assert(observation.review_only&&!observation.ready_for_construction);
     assert.equal(observation.status,obscured?'UNREADABLE':'READING_FOR_REVIEW');
     assert.equal(observation.reading?.value??null,testValue);
     assert.equal(observation.evidence.pdf_sha256,hash);
     assert.equal(observation.evidence.pdf_page,1);
     assert.equal(observation.evidence.frame_id,issued.frame_id);
     assert.deepEqual(observation.evidence.witnesses_px,result.structuredContent.vector134.source_px);
     const replay=await call(reply);
     assert(replay.isError&&replay.content[0].text.includes('PDF_FRAME_ALREADY_SUBMITTED'));
     const again=await c.tool('tflex_detect_labels',{...ref,pdf_box:r.next.pdf_box});
     assert.equal(again.pdf_reading136.status,'ALREADY_SUBMITTED');
     rows.push([arm,id,hash,'submission',r.label_id,'','','',sendSeconds,observation.status,'','','',obscured,''].join(','));
    }
    const m=result.structuredContent;
    assert(m.review_only&&!m.ready_for_construction&&m.pdf.sha256===hash&&m.pdf.page===1);
    const images=result.content.filter(x=>x.type==='image').map(x=>x.data);
    records.push({arm,id,hash,r,m,images,seconds});
   }
  }
 }finally{c.close()}
}
const truth=read('../../docs/results/detail-pdf134.csv').split(/\r?\n/).map(l=>l.split(',')).filter(x=>x[0]==='134'&&x[3]==='request');
const seen=new Set();
for(const {arm,id,hash,r,m,images,seconds} of records){
 const rg=m.registration135,f=m.fragments[1];

 if(!r.focus_px)assert(!f&&!rg?.frame_id&&images.length<=1);
 if(r.focus_px){
  assert.equal(rg.status,'LABEL_REVIEW');
  assert.equal(images.length,2);assert.equal(f.image_number,2);
  assert.equal(f.label_id,r.label_id);assert.equal(f.frame_id,rg.frame_id);
  assert(rg.review_only&&rg.nominal_mm==null&&!seen.has(f.frame_id));seen.add(f.frame_id);
  const matches=truth.filter(t=>t[1]===id&&t[4]===r.label_id&&t[5]===r.source_box_px.join(' '));
  assert.equal(matches.length,1);assert(+matches[0][14]<1);
  const tile=PNG.sync.read(Buffer.from(images[0],'base64'));
  const crop=PNG.sync.read(Buffer.from(images[1],'base64'));
  const k=m.window133.scale;
  assert.equal(crop.width,f.width);assert.equal(crop.height,f.height);
  for(let v=0;v<f.height;v++)for(let u=0;u<f.width;u++){
   const [x,y]=f.source_from_image.map(([a,b,c],d)=>Math.floor(k*(a*(u+.5)+b*(v+.5)+c-r.source_box_px[d])));
   assert.equal(crop.data.readUInt32LE(4*(v*f.width+u)),tile.data.readUInt32LE(4*(y*tile.width+x)));
  }
 }
 rows.push([arm,id,hash,r.focus_px?'request':'manual',r.label_id,'','','',seconds,m.vector134?.status??m.window133.reason,
  rg?.status,f?.box.join(' '),f?.rotation,rg?.check_occlusion,images[1]&&createHash('sha256').update(Buffer.from(images[1],'base64')).digest('hex')].join(','));
}
assert.equal(seen.size,truth.length);
fs.writeFileSync(new URL('../../docs/results/detail-pdf136.csv',import.meta.url),rows.join('\n')+'\n');
