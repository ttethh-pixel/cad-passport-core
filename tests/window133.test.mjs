import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {detailPdf129,prepareInput,renderPdf} from '../mcp/vision/pdf.mjs';
import {vectorWindow133,pageContent133} from '../mcp/vision/window133.mjs';
const {PDFiumLibrary}=createRequire(new URL('../mcp/package.json',import.meta.url))('@hyzyla/pdfium');
const {PNG}=createRequire(new URL('../mcp/package.json',import.meta.url))('pngjs');

function documentBytes(){
 const data='0.1 0.3 0.6 rg 52.25 39.4 12.5 10.1 re f\n';
 const stamp='q 18 0 0 12 52 39 cm /Im Do Q\n';
 const stream=s=>'<< /Length '+s.length+' >>\nstream\n'+s+'endstream';
 const page='/Type /Page /Parent 2 0 R /MediaBox [0 0 257 184] /CropBox [10.5 11.8 203.4 119.5] ';
 const objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R 4 0 R 5 0 R 6 0 R 7 0 R 8 0 R] /Count 6 >>',
 ...[0,90,180,270].map(angle=>'<< '+page+'/Rotate '+angle+' /Resources << >> /Contents 9 0 R >>'),
 ...['11 0 R','[9 0 R 11 0 R]'].map(c=>'<< '+page+'/Resources << /XObject << /Im 10 0 R >> >> /Contents '+c+' >>'),
 stream(data),'<< /Type /XObject /Subtype /Image /Width 1 /Height 1 /BitsPerComponent 8 /ColorSpace /DeviceGray /Filter /ASCIIHexDecode /Length 4 >>\nstream\n00>\nendstream',
 stream(stamp)];
 let pdf='%PDF-1.4\n',xref='xref\n0 12\n0000000000 65535 f \n';
 for(const [i,o] of objects.entries()){
  xref+=String(pdf.length).padStart(10,'0')+' 00000 n \n';
  pdf+=(i+1)+' 0 obj\n'+o+'\nendobj\n';
 }
 return Buffer.from(pdf+xref+'trailer\n<< /Size 12 /Root 1 0 R >>\nstartxref\n'+pdf.length+'\n%%EOF');
}
function centerOfInk({width,height,data}){
 let x=0,y=0,count=0;
 for(let j=0;j<height;j++)for(let i=0;i<width;i++)if(data[4*(j*width+i)]<128){
  x+=i+.5;y+=j+.5;count++;
 }
 assert(count>0);
 return [x/count,y/count];
}
test('selected page, fractional CropBox and raster scales, quarter turns and capped window',async()=>{
 const bytes=documentBytes(),lib=await PDFiumLibrary.init(),pdf=await lib.loadDocument(bytes);
 try{
  for(let n=0;n<4;n++)for(const limit of [423,717]){
   const page=pdf.getPage(n),base=await renderPdf(bytes,n+1,limit);
   assert.equal(pageContent133(page),'vector');
   const p=centerOfInk(base),box=[Math.round(p[0])-45,Math.round(p[1])-36,90,72];
   const {tile,scale,source_from_image:t}=vectorWindow133(page,base,box);
   assert.equal(scale,8);
   assert.equal(tile.data.length,4*90*72*64);
   const q=centerOfInk(tile);
   for(let i=0;i<2;i++)assert(Math.abs(q[i]*t[i][i]+t[i][2]-p[i])<.8);
   if(limit===423){
    const big=vectorWindow133(page,base,[0,0,base.width,base.height]);
    assert(big.scale<8&&big.tile.width*big.tile.height<=1e6);
   }
   assert.throws(()=>vectorWindow133(page,{...base,data:Buffer.alloc(base.data.length,255)},box),/REGISTRATION/);
   assert.throws(()=>vectorWindow133(page,base,[0,0,10,10]),/REGISTRATION/);
   assert.throws(()=>vectorWindow133(page,base,[0,0,600,500]),/BOX/);
   assert.throws(()=>vectorWindow133(page,base,[0,0,1.5,1]),/BOX/);
  }
  assert.equal(pageContent133(pdf.getPage(4)),'raster');
  assert.equal(pageContent133(pdf.getPage(5)),'mixed');
 }finally{pdf.destroy()}
});
test('missing and failing window API, conservative content classification',()=>{
 const base={width:100,height:100},box=[10,20,30,40];
 assert.throws(()=>vectorWindow133({},base,box),/PDF_WINDOW_API/);
 let freed=false;
 const page={pageIdx:7,module:{
  _FPDFBitmap_Create:()=>3,_FPDFBitmap_Destroy:()=>{freed=true},
  _FPDFBitmap_GetBuffer:()=>0,_FPDFBitmap_GetStride:()=>120,_FPDFBitmap_FillRect:()=>{},
  _FPDF_RenderPageBitmap:()=>{throw Error('test failure')}
 }};
 assert.throws(()=>vectorWindow133(page,base,box),/test failure/);
 assert(freed);
 assert.equal(pageContent133({getObjectCount:()=>1025}),'unknown');
 assert.equal(pageContent133({getObjectCount:()=>1,getObject:()=>({type:'form'})}),'unknown');
});

test('no window for scans, mixed content, changed pixels or a different source',async()=>{
 const dir=await mkdtemp(path.join(tmpdir(),'pdf-window-'));
 const image_path=path.join(dir,'drawing.pdf');
 const env={TFLEX_STUDY_129:'combined',TFLEX_STUDY_132:'combined',TFLEX_STUDY_133:'pdf'};
 const saved=new Map(Object.keys(env).map(k=>[k,process.env[k]]));
 try{
  await writeFile(image_path,documentBytes());
  Object.assign(process.env,env);
  let src;
  const store={prepare:async file=>{
   src=PNG.sync.read(await readFile(file));
   return {drawing_id:'sample',source:{width:src.width,height:src.height,sha256:'digest'}};
  }};
  const r=await prepareInput(store,{image_path,pdf_page:1});
  const p=centerOfInk(src),box=[Math.round(p[0])-120,Math.round(p[1])-100,240,200];
  const answer=await detailPdf129(r,box,undefined,src);
  assert.equal(answer.window133.method,'vector_window');
  assert.equal(answer.fragments.length,1);
  assert(answer.review_only);
  await assert.rejects(detailPdf129({...r,drawing_id:'other'},box,undefined,src),/unavailable/);
  src.data.fill(255);
  const stale=await detailPdf129(r,box,undefined,src);
  assert.equal(stale.window133.reason,'PDF_WINDOW_REGISTRATION');
  assert.equal(stale.fragments.length,0);
  for(const pdf_page of [5,6]){
   const record=await prepareInput(store,{image_path,pdf_page});
   const request=await detailPdf129(record,box,undefined,src);
   assert.equal(request.window133.reason,'PDF_NOT_VECTOR');
   assert(request.review_only&&!request.fragments.length&&!request.strokes133);
  }
 }finally{
  for(const [key,value] of saved)if(value===undefined)delete process.env[key];else process.env[key]=value;
  await rm(dir,{recursive:true,force:true});
 }
});
