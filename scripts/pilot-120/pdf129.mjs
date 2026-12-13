import {McpClient} from '../../tests/mcp-client.mjs';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const {PNG}=createRequire(new URL('../../mcp/package.json',import.meta.url))('pngjs');
const out=path.resolve(process.argv[2]);fs.mkdirSync(out);
const draw='0 0 0 rg 55 42 16 16 re f\n';
const raster='q 16 0 0 16 55 42 cm /Im Do Q\n';
const objs=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R 4 0 R 6 0 R] /Count 3 >>',
 ...[0,90].map(angle=>'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 240 160] /CropBox [10 10 190 110] /Rotate '+angle+' /Resources << >> /Contents 5 0 R >>'),
 '<< /Length '+draw.length+' >>\nstream\n'+draw+'endstream',
 '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 240 160] /CropBox [10 10 190 110] /Resources << /XObject << /Im 7 0 R >> >> /Contents 8 0 R >>',
 '<< /Type /XObject /Subtype /Image /Width 1 /Height 1 /BitsPerComponent 8 /ColorSpace /DeviceGray /Filter /ASCIIHexDecode /Length 4 >>\nstream\n00>\nendstream',
 '<< /Length '+raster.length+' >>\nstream\n'+raster+'endstream'];
let pdf='%PDF-1.4\n',xref='xref\n0 9\n0000000000 65535 f \n';
objs.forEach((obj,i)=>{xref+=String(pdf.length).padStart(10,'0')+' 00000 n \n';pdf+=(i+1)+' 0 obj\n'+obj+'\nendobj\n';});
const source=path.join(out,'test.pdf');
fs.writeFileSync(source,pdf+xref+'trailer\n<< /Size 9 /Root 1 0 R >>\nstartxref\n'+pdf.length+'\n%%EOF');
const client=new McpClient(fileURLToPath(new URL('../../mcp/engineer-server.mjs',import.meta.url)),
 {args:['--dsh-vision'],env:{TFLEX_STUDY_129:'pdf',TFLEX_ASSISTANT_DATA:path.join(out,'data')},timeout:120000});
const rows=[];
try{
 await client.initialize();
 const tools=await client.request('tools/list',{});
 assert(tools.tools.find(x=>x.name==='tflex_detect_labels').inputSchema.properties.pdf_box);
 let previous;
 for(const pdf_page of [1,2,3]){
   const p=await client.tool('tflex_prepare_drawing_passport',{image_path:source,pdf_page,passport_mode:'fresh',user_request:'Составить паспорт с нуля'});
   assert.equal(p.package_lookup,'SKIPPED_BY_REQUEST');
   assert.equal(p.pdf.page,pdf_page);
   const {width:w,height:h}=p.source;
   assert.equal(w>h,pdf_page!==2);
   const ref={drawing_id:p.drawing_id,revision:p.revision};
   // Off-centre marker prevents a spurious pass when rotation is ignored.
   const target=pdf_page!==2?[w*53/180,h*.60]:[w*.40,h*53/180];
   const pdf_box=[Math.floor(target[0])-200,Math.floor(target[1])-200,400,400];
   const call=args=>client.request('tools/call',{name:'tflex_detect_labels',arguments:args});
   const r=await call({...ref,pdf_box});
   assert(!r.isError,r.content[0].text);
   const meta=r.structuredContent,f=meta.fragments[0];
   assert(meta.review_only&&!meta.ready_for_construction&&meta.pdf.sha256===p.pdf.sha256);
   assert.equal(meta.page_content,pdf_page===3?'raster':'vector');
   const img=PNG.sync.read(Buffer.from(r.content.find(t=>t.type==='image').data,'base64'));
   assert(img.width>600&&img.height>600);
   const pts=[];
   for(let y=0;y<img.height;y++)for(let x=0;x<img.width;x++)if(img.data[4*(y*img.width+x)]<60)pts.push([x,y]);
   assert(pts.length>0);
   const err=f.source_from_image.map(([a,b,c],k)=>Math.abs(pts.reduce((s,[x,y])=>s+a*(x+.5)+b*(y+.5)+c,0)/pts.length-target[k]));
   assert(Math.max(...err)<1,JSON.stringify({pdf_page,target,err}));
   assert((await call({...ref,pdf_box:[w-1,h-1,20,20]})).isError);
   if(previous)assert((await call({...previous,pdf_box})).isError);
   previous=ref;
   rows.push({page:pdf_page,content:meta.page_content,rotation:pdf_page===2?90:0,w,h,pdf_box,detail:[img.width,img.height],err,
     outside_rejected:true,expired_rejected:pdf_page!==1?true:null});
 }
 console.log(rows);
 fs.writeFileSync(path.join(out,'review.json'),JSON.stringify(rows,null,2)+'\n');
}finally{client.close()}
