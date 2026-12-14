// Offline probe. Images go to the MCP first. The manual reference and
// original raster dimensions are used only to score returned boxes.
import {McpClient} from '../../tests/mcp-client.mjs';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const {PNG}=createRequire(new URL('../../mcp/package.json',import.meta.url))('pngjs');
const env={TFLEX_ASSISTANT_DATA:fs.mkdtempSync(path.join(os.tmpdir(),'detail133-')),TFLEX_PILOT_CROPS:'1',TFLEX_STUDY_132:'combined',TFLEX_STUDY_133:'pdf'};
for(let n=118;n<=131;n++)env['TFLEX_STUDY_'+n]=({120:'conflict',121:'joint',124:'guarded',128:'guarded'})[n]??'combined';
const c=new McpClient(fileURLToPath(new URL('../../mcp/engineer-server.mjs',import.meta.url)),{args:['--dsh-vision'],timeout:120000,env});
const rows=['id,pdf_sha256,label,reference,status,source_box,classification,detail_width,detail_height,scale_x,scale_y,projected_reference_span_px,render_s,stroke_status,arrow_span_px,measured_witness_span_px,witness_sides,max_original_error_px'];
const read=name=>JSON.parse(fs.readFileSync(new URL(name,import.meta.url),'utf8'));
const root=process.env.CAD_PACKAGES;
assert(root,'Set CAD_PACKAGES to a directory with original drawings');
try{
 await c.initialize();
 for(const id of [2004,2006]){
  const image_path=path.resolve(root,String(id),'drawing','drawing.pdf');
  const p=await c.tool('tflex_prepare_drawing_passport',{image_path,pdf_page:1,passport_mode:'fresh',user_request:'Составить паспорт с нуля'});
  assert.equal(p.package_lookup,'SKIPPED_BY_REQUEST');
  assert(!p.cad_package);
  const ref={drawing_id:p.drawing_id,revision:p.revision};
  await c.tool('tflex_start_analysis',ref);
  const s=await c.tool('tflex_interpret_sheet',ref);
  const {detail128:base,detail132:detail}=s.dimensions;
  assert(detail?.review_only&&!s.ready_for_construction);
  const source=read('../pilot-1.10.8/regions.json').find(r=>r.id===id);
  const scale=[p.source.width/source.width,p.source.height/source.height];
  const text=read('text.json')[id],truth=read('bindings.json')[id]
    .filter(l=>Math.hypot(...l.ends[0].map((x,k)=>x-l.ends[1][k]))<6&&!l.diameter);
  const used=new Set();
  for(const q of detail.held)rows.push([id,p.pdf.sha256,q.label_id,'',q.reason,q.focus_px.join(' '),'','','','','','','','','','','',''].join(','));
  for(const r of base?.requests??[]){
   assert.equal(r.next.tool,'tflex_detect_labels');
   const pdf_box=r.next.pdf_box;
   const t0=performance.now();
   const result=await c.request('tools/call',{name:r.next.tool,arguments:{...ref,pdf_box}});
   const seconds=(performance.now()-t0)/1000;
   assert(!result.isError,result.content[0].text);
   const meta=result.structuredContent,f=meta.fragments[0];
   assert(meta.review_only&&!meta.ready_for_construction&&meta.pdf.sha256===p.pdf.sha256&&meta.pdf.page===p.pdf.page);
   const img=PNG.sync.read(Buffer.from(result.content.find(v=>v.type==='image').data,'base64'));
   assert.equal(f.width,img.width);assert.equal(f.height,img.height);
   assert.deepEqual(f.box,pdf_box);
   const transform=f.source_from_image;
   const factors=[1/transform[0][0],1/transform[1][1]];
   const inFrame=point=>point.every((a,k)=>{
     const v=(a*scale[k]-transform[k][2])*factors[k];
     return v>=0&&v<(k?img.height:img.width);
   });
   const matched=truth.filter(l=>{
    const b=text[l.n-1].box;
    return !used.has(l.n)&&l.ends.every(inFrame)&&inFrame(b.slice(0,2))&&inFrame([b[0]+b[2],b[1]+b[3]])&&
      l.ends.every(pt=>Math.hypot(...pt.map((v,k)=>v*scale[k]-r.focus_px[k]))<=6);
   });
   let status='UNMATCHED',n='',span='';
   if(matched.length===1){
    const l=matched[0];used.add(l.n);n=l.n;
    span=Math.hypot(...l.ends[0].map((a,k)=>(a-l.ends[1][k])*scale[k]*factors[k])).toFixed(2);
    status='COVERED';
   }
   assert(meta.window133.method==='vector_window');
   const strokes=meta.strokes133;
   assert(strokes?.review_only&&strokes.nominal_mm==null);
   const spanOf=a=>a?Math.hypot(...a[0].map((x,i)=>x-a[1][i])).toFixed(3):'';
   let error='';
   if(strokes.status==='PAIR_REVIEW'){
    assert.equal(matched.length,1);
    const points=strokes.source_px.map(pt=>pt.map((v,k)=>(v+.5)/scale[k]-.5));
    error=Math.min(...[0,1].map(i=>Math.max(...points.map((pt,j)=>
     Math.hypot(...pt.map((v,k)=>v-matched[0].ends[i^j][k])))))).toFixed(4);
   }else assert(!strokes.source_px&&!strokes.anchors_px);
   console.log(r.label_id,r.focus_px,strokes.status,strokes.arrow_tips_px,strokes.anchors_px);
   rows.push([id,p.pdf.sha256,r.label_id,n,status,pdf_box.join(' '),meta.page_content,img.width,img.height,
    ...factors.map(x=>x.toFixed(4)),span,seconds.toFixed(4),strokes.status,spanOf(strokes.arrow_tips_px),spanOf(strokes.anchors_px),strokes.witness_sides??'',error].join(','));
  }
  assert.equal(used.size,truth.length);
  console.log(id,used.size,truth.length,detail.held);
 }
}finally{c.close()}
console.log(rows.slice(1).map(r=>r.split(',').slice(2).join(' ')).join('\n'));
fs.writeFileSync(new URL('../../docs/results/detail-pdf133.csv',import.meta.url),rows.join('\n')+'\n');
