import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {register135} from '../mcp/vision/register135.mjs';
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {prepareInput,detailPdf129,renderPdf} from '../mcp/vision/pdf.mjs';
import {vectorWindow133} from '../mcp/vision/window133.mjs';
const {PDFiumLibrary}=createRequire(new URL('../mcp/package.json',import.meta.url))('@hyzyla/pdfium');
const lib=await PDFiumLibrary.init();

const glyph='70 53 m 72 53 l 72 61 l 76 61 l 76 63 l 70 63 l 70 53 l f ';
function fixture(data,angle){
 data='1 0 0 1 10 20 cm '+data+'\n';
 const objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 150 150] /CropBox [10 20 110 120] /Rotate '+angle+' /Resources << >> /Contents 4 0 R >>',
  '<< /Length '+data.length+' >>\nstream\n'+data+'endstream'];
 let pdf='%PDF-1.4\n',xref='xref\n0 5\n0000000000 65535 f \n';
 for(const [i,o] of objects.entries()){
  xref+=String(pdf.length).padStart(10,'0')+' 00000 n \n';
  pdf+=(i+1)+' 0 obj\n'+o+'\nendobj\n';
 }
 return Buffer.from(pdf+xref+'trailer\n<< /Size 5 /Root 1 0 R >>\nstartxref\n'+pdf.length+'\n%%EOF');
}

async function probe({angle=0,scale=1,shaft='1 w 15 50 m 85 50 l S ',text=glyph,edit}={}){
 const bytes=fixture(shaft+text,angle),doc=await lib.loadDocument(bytes);
 try{
  const src=await renderPdf(bytes,1,100*scale);
  const page=doc.getPage(0);
  const box=[10,10,80,80].map(v=>v*scale);
  const {tile,scale:k}=vectorWindow133(page,src,box);
  const vertical=!!angle;
  const request={review_only:true,label_id:'alpha',source_box_px:box,next:{pdf_box:box},
   focus_px:[50*scale,50*scale],direction:vertical?'vertical':'horizontal',
   text_box_px:(vertical?[37,24,10,6]:[70,37,6,10]).map(x=>x*scale)};
  const labels=[{id:'alpha',box:request.text_box_px,rotation:vertical?90:0}];
  const source_px=[49,51].map(x=>(vertical?[50,x]:[x,50]).map(v=>v*scale-.5));
  const anchors_px=source_px.map(a=>a.map((v,d)=>(v+.5-box[d])*k-.5));
  const args={page,src,tile,box,k,request,labels,pair:{source_px,anchors_px,status:'PAIR_REVIEW'},ref:['draw',2]};
  edit?.(args);
  return register135(args);
 }finally{doc.destroy()}
}

for(const angle of [0,270])for(const scale of [1,2])test('shifted crop, rotation '+angle+' and scale '+scale,async()=>{
 const r=await probe({angle,scale});
 assert.equal(r.status,'LABEL_REVIEW');
 assert.equal(r.fragment.rotation,angle?90:0);
 assert.equal(r.check_occlusion,false);
 assert(r.review_only&&r.nominal_mm==null);
});
test('repeat identifies an identical crop and never reuses a different revision',async()=>{
 const one=await probe(),two=await probe(),three=await probe({edit:o=>o.ref[1]++});
 assert(one.frame_id&&two.frame_id===one.frame_id&&three.frame_id!==one.frame_id);
});
for(const [name,opts,status] of [
 ['two opposing texts',{text:glyph+'q 1 0 0 1 -50 0 cm '+glyph+'Q '},'CHECK_NEIGHBOR'],
 ['detector sees second text',{edit:o=>o.labels.push({id:'b',rotation:0,box:[24,37,6,10]})},'CHECK_NEIGHBOR'],
 ['gap in shaft',{shaft:'1 w 15 50 m 63 50 l S 66 50 m 85 50 l S '},'CHECK_SHAFT'],
 ['missing glyph',{text:''},'CHECK_GLYPH'],
 ['blanked glyph',{text:glyph+'1 g 69 52 10 12 re f '},'CHECK_INK'],
 ['no pair',{edit:o=>o.pair.status='CHECK_ARROWS'},'CHECK_REQUEST'],
 ['anchor drift',{edit:o=>o.pair.source_px[0][0]++},'CHECK_PAIR'],
 ['wrong focus',{edit:o=>o.request.focus_px[0]+=10},'CHECK_PAIR'],
 ['stale detector',{edit:o=>o.labels[0].box=[72,38,4,10]},'CHECK_LABEL'],
 ['wrong axis',{edit:o=>o.labels[0].rotation=90},'CHECK_LABEL'],
 ['missing request',{edit:o=>delete o.request},'CHECK_REQUEST']
])test(name,async()=>{
 const r=await probe(opts);
 assert.equal(r.status,status);
 assert(!r.fragment&&!r.frame_id);
});
test('visible crossing requires an extra check',async()=>{
 const r=await probe({text:glyph+'1 w 67 57 m 78 57 l S '});
 assert.equal(r.status,'LABEL_REVIEW');
 assert.equal(r.check_occlusion,true);
});

test('an explicitly supplied raster PDF cannot enter registration',async()=>{
 const dir=await mkdtemp(path.join(tmpdir(),'raster-detail-'));
 const env={TFLEX_STUDY_129:'combined',TFLEX_STUDY_132:'combined',TFLEX_STUDY_133:'combined',TFLEX_STUDY_134:'combined',TFLEX_STUDY_135:'pdf'};
 const saved=new Map(Object.keys(env).map(k=>[k,process.env[k]]));
 try{
  Object.assign(process.env,env);
  const file=path.join(dir,'example.pdf');
  await writeFile(file,fixture('q 50 0 0 50 10 10 cm BI /W 1 /H 1 /CS /G /BPC 8 /F /AHx ID 00> EI Q',0));
  let src;
  const {PNG}=createRequire(new URL('../mcp/package.json',import.meta.url))('pngjs');
  const record=await prepareInput({prepare:async f=>{
   src=PNG.sync.read(await readFile(f));
   return {drawing_id:'scan',revision:1,source:{sha256:'scan',width:src.width,height:src.height}};
  }},{image_path:file});
  const box=[1000,1500,90,75];
  const answer=await detailPdf129(record,box,[1040,1540],src,{review_only:true,source_box_px:box},[]);
  assert.equal(answer.window133.reason,'PDF_NOT_VECTOR');
  assert(!answer.registration135&&!answer.fragments.length);
 }finally{
  for(const [key,value] of saved)if(value===undefined)delete process.env[key];else process.env[key]=value;
  await rm(dir,{recursive:true,force:true});
 }
});
