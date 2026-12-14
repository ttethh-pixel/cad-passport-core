// Feasibility probe only. Uses non-public fields of @hyzyla/pdfium 3.0.1.
// No generated projection or reference coordinates are passed to the MCP.
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {renderPdf} from '../../mcp/vision/pdf.mjs';
const {PDFiumLibrary}=createRequire(new URL('../../mcp/package.json',import.meta.url))('@hyzyla/pdfium');
const file=n=>new URL('../../docs/results/'+n,import.meta.url);
const lines=fs.readFileSync(file('detail-pdf132.csv'),'utf8').trim().split(/\r?\n/).slice(1).map(l=>l.split(',')).filter(r=>r[4]==='COVERED');
const out=['id,label,scale,width,height,rgba_bytes,seconds,base_difference_fraction,reference_span_px'];
function render(page,W,H,[x,y,w,h],scale){
 assert([W,H,x,y,w,h,scale].every(Number.isSafeInteger)&&x>=0&&y>=0&&x+w<=W&&y+h<=H&&w>0&&h>0&&scale>=1&&scale<=12);
 const width=w*scale,height=h*scale;
 assert(width*height<=1e6);
 const m=page.module;
 const bmp=m._FPDFBitmap_Create(width,height,1);
 assert(bmp);
 try{
  m._FPDFBitmap_FillRect(bmp,0,0,width,height,0xffffffff);
  // FPDF_ANNOT | FPDF_LCD_TEXT | FPDF_REVERSE_BYTE_ORDER
  m._FPDF_RenderPageBitmap(bmp,page.pageIdx,-x*scale,-y*scale,W*scale,H*scale,0,0x13);
  const begin=m._FPDFBitmap_GetBuffer(bmp);
  assert(begin&&m._FPDFBitmap_GetStride(bmp)===width*4);
  return m.HEAPU8.slice(begin,begin+width*height*4);
 }finally{m._FPDFBitmap_Destroy(bmp)}
}
const lib=await PDFiumLibrary.init();
for(const id of new Set(lines.map(r=>r[0]))){
 const bytes=fs.readFileSync(path.join(process.env.CAD_PACKAGES,id,'drawing','drawing.pdf'));
 const digest=createHash('sha256').update(bytes).digest('hex');
 const raw=await renderPdf(bytes,1),doc=await lib.loadDocument(bytes);
 try{
  const page=doc.getPage(0);
  for(const r of lines.filter(x=>x[0]===id)){
   assert.equal(digest,r[1]);
   const box=r[5].split(' ').map(Number),[x,y,w,h]=box;
   const base=render(page,raw.width,raw.height,box,1);
   let diff=0;
   for(let j=0;j<h;j++)for(let i=0;i<w;i++){
    const k=4*((y+j)*raw.width+x+i);
    if(Math.abs(base[4*(j*w+i)]-raw.data[k])>16)diff++;
   }
   const scale=8,start=performance.now();
   const tile=render(page,raw.width,raw.height,box,scale),seconds=(performance.now()-start)/1000;
   assert(tile.some(v=>v<60));
   const span=(+r[11])*scale/Number(r[9]);
   out.push([id,r[2],scale,w*scale,h*scale,tile.length,seconds.toFixed(6),(diff/(w*h)).toFixed(6),span.toFixed(2)].join(','));
  }
 }finally{doc.destroy()}
}
fs.writeFileSync(file('window132.csv'),out.join('\n')+'\n');
console.log(out.join('\n'));
