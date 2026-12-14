// Fresh MCP processes. Manual labels are read only after the RPCs finish.
import {McpClient} from '../../tests/mcp-client.mjs';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {strokes133} from '../../mcp/vision/strokes133.mjs';
import {vector134} from '../../mcp/vision/vector134.mjs';
const require=createRequire(new URL('../../mcp/package.json',import.meta.url));
const {PNG}=require('pngjs');
const {PDFiumLibrary}=require('@hyzyla/pdfium');
const root=process.env.CAD_PACKAGES;
assert(root,'Set CAD_PACKAGES to the directory of originals');
const read=file=>fs.readFileSync(new URL(file,import.meta.url),'utf8');
const pins=[...read('../../docs/check-134.md').matchAll(/^\| (\d+) \| `([0-9a-f]{64})`/gm)];
assert.equal(pins.length,3);
const rows=['arm,id,sha256,probe,label,box_or_focus,prepare_s,start_s,interpret_s,detail_s,stroke_status,vector_status,reference,endpoints_original_px,max_error_px'];
const baseline=new Map();
const lib=await PDFiumLibrary.init();
const now=()=>performance.now();
const elapsed=t=>((now()-t)/1000).toFixed(5);
function validate(p){
 assert(p.review_only&&p.nominal_mm==null);
 if(p.status==='PAIR_REVIEW'){
  for(const a of [p.source_px,p.anchors_px])assert(a.length===2&&a.every(x=>x.length===2&&x.every(Number.isFinite)));
 }else assert(!p.source_px&&!p.anchors_px);
}
for(const arm of [133,134]){
 const env={TFLEX_ASSISTANT_DATA:fs.mkdtempSync(path.join(os.tmpdir(),'detail134-')),TFLEX_PILOT_CROPS:'1',TFLEX_STUDY_134:arm===134?'vector':''};
 for(let n=118;n<=133;n++)env['TFLEX_STUDY_'+n]=({120:'conflict',121:'joint',124:'guarded',128:'guarded'})[n]??'combined';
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
   const put=(probe,label='',box=[],seconds='',stroke='',vector='',n='',points='',error='')=>
    rows.push([arm,id,hash,probe,label,box.join(' '),...(probe==='sheet'?[prep,start,interpret]:['','','']),seconds,stroke,vector,n,points,error].join(','));
   put('sheet');
   const {detail128,detail132}=s.dimensions;
   const held=detail132?.held??[];
   const requests=detail128?.requests??[];
   console.log(arm,id,prep,start,interpret,requests.length,held.map(q=>q.label_id));
   for(const h of held)put('held',h.label_id,h.focus_px,'',h.reason);
   if(id==='2004')for(const axis of ['L54','L55'])assert(held.some(q=>q.label_id===axis&&q.reason==='CHECK_STROKE'));
   const scale=[p.source.width/2000,p.source.height/1415];
   const negative=[['corner',40,40],['front',...({'2004':[593,1040],'2006':[588,1004],'2011':[750,888]})[id]]];
   if(id==='2011')negative.push(['section',1608,888]);
   const records=[];
   for(const r of [...requests,...negative.map(([label_id,x,y])=>({label_id,next:{pdf_box:[Math.round(x*scale[0])-48,Math.round(y*scale[1])-48,96,96]}}))]){
    const box=r.next.pdf_box;
    t=now();
    const result=await c.request('tools/call',{name:'tflex_detect_labels',arguments:{...ref,pdf_box:box}});
    const seconds=elapsed(t);
    assert(!result.isError,result.content[0].text);
    const m=result.structuredContent;
    assert(m.review_only&&!m.ready_for_construction&&m.pdf.sha256===hash&&m.pdf.page===1);
    if(!r.focus_px&&m.window133.method==='source_detail'){
     assert(!m.vector134&&!m.strokes133&&!m.fragments.length);
     put('manual',r.label_id,box,seconds,m.window133.reason);continue;
    }
    assert.equal(m.window133.method,'vector_window');
    const f=m.fragments[0];
    assert.deepEqual(f.box,box);
    validate(m.strokes133);
    if(arm===134)validate(m.vector134);else assert(!m.vector134);
    const key=id+r.label_id;
    if(arm===133)baseline.set(key,[box,m.strokes133]);
    else assert.deepEqual([box,m.strokes133],baseline.get(key));
    records.push({r,box,seconds,m,f,bytes:result.content.find(x=>x.type==='image').data});
   }
   const truth=JSON.parse(read('bindings.json'))[id].filter(l=>!l.diameter&&Math.hypot(...l.ends[0].map((x,i)=>x-l.ends[1][i]))<6);
   const doc=await lib.loadDocument(fs.readFileSync(image_path));
   const used=new Set();
   const page=doc.getPage(0);
   function falseTips(label,box,k,tips){
    if(arm!==134)return;
    const v=vector134(page,p.source,box,k,{review_only:true,status:'CHECK_SEPARATION',arrow_tips_px:tips});
    validate(v);
    assert(!v.source_px,'False positive on '+id+' '+label);
    put('false_tips_local',label,box,'','SIMULATED',v.status);
   }
   try{
    for(const {r,box,seconds,m,f,bytes} of records){
     const a=m.vector134??m.strokes133;
     const fields=[r.label_id,box,seconds,m.strokes133.status,m.vector134?.status];
     if(!r.focus_px){
      assert.equal(m.strokes133.status,'CHECK_FOCUS');assert(!a.source_px);
      put('manual',...fields);
      const tile=PNG.sync.read(Buffer.from(bytes,'base64'));
      const stroke=strokes133(tile,f.source_from_image,[box[0]+48,box[1]+48]);
      const v=arm===134?vector134(page,p.source,box,f.scale,stroke):null;
      validate(stroke);if(v)validate(v);
      assert(!(v??stroke).source_px);
      put('center_local',r.label_id,box,'',stroke.status,v?.status);
      for(const dir of [0,1])falseTips(r.label_id+'_'+dir,box,f.scale,[-1,1].map(sign=>
        [0,1].map(i=>(48+(i===dir?sign:0))*f.scale-.5)));
      continue;
     }
     const tips=m.strokes133.arrow_tips_px,axis=tips[0][0]===tips[1][0]?0:1;
     for(const sign of [-1,1])falseTips(r.label_id+'_shift'+sign,box,f.scale,tips.map(pt=>
       pt.map((x,i)=>i===axis?x+sign*6*f.scale:x)));
     falseTips(r.label_id+'_double',box,f.scale,tips.map(pt=>
       pt.map((x,i)=>2*x-(tips[0][i]+tips[1][i])/2)));
     const match=truth.filter(l=>l.ends.every(pt=>Math.hypot(...pt.map((x,k)=>x*scale[k]-r.focus_px[k]))<=6));
     assert.equal(match.length,1);
     const [{n,ends}]=match;assert(!used.has(n));used.add(n);
     let points='',err='';
     if(a.source_px){
      const xy=a.source_px.map(pt=>pt.map((x,k)=>(x+.5)/scale[k]-.5));
      points=xy.flat().map(x=>x.toFixed(4)).join(' ');
      err=Math.min(...[0,1].map(i=>Math.max(...xy.map((pt,j)=>Math.hypot(...pt.map((x,k)=>x-ends[i^j][k])))))).toFixed(4);
     }
     console.log(r.label_id,a.status,err);
     put('request',...fields,n,points,err);
    }
   }finally{doc.destroy()}
   assert.equal(used.size,truth.length);
  }
 }finally{c.close()}
}
fs.writeFileSync(new URL('../../docs/results/detail-pdf134.csv',import.meta.url),rows.join('\n')+'\n');
