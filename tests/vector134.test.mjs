import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {vector134} from '../mcp/vision/vector134.mjs';
const {PDFiumLibrary}=createRequire(new URL('../mcp/package.json',import.meta.url))('@hyzyla/pdfium');

function fixture(paths,angle){
 const data='2 0 0 2 20 20 cm 1 w '+paths+'\n';
 const objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 180 140] /CropBox [10 20 130 100] /Rotate '+angle+' /Resources << >> /Contents 4 0 R >>',
  '<< /Length '+data.length+' >>\nstream\n'+data+'endstream'];
 let pdf='%PDF-1.4\n',xref='xref\n0 5\n0000000000 65535 f \n';
 for(const [i,o] of objects.entries()){
  xref+=String(pdf.length).padStart(10,'0')+' 00000 n \n';
  pdf+=(i+1)+' 0 obj\n'+o+'\nendobj\n';
 }
 return Buffer.from(pdf+xref+'trailer\n<< /Size 5 /Root 1 0 R >>\nstartxref\n'+pdf.length+'\n%%EOF');
}

const a='20 10 m 20 30 l S ',b='22 10 m 22 30 l S ';
const shafts='3 20 m 16 20 l S 26 20 m 36 20 l S ';
const lib=await PDFiumLibrary.init();
async function probe(paths,angle=0,extra={}){
 const doc=await lib.loadDocument(fixture(paths,angle));
 try{
  const [width,height]=angle%180?[80,120]:[120,80],box=[10,15,width-20,height-30];
  const arrow_tips_px=[50,54].map(x=>[[x,40],[40,x],[120-x,40],[40,120-x]][angle/90])
    .map(p=>p.map((v,d)=>(v-box[d])*8-.5));
  if(angle>=180)arrow_tips_px.reverse();
  return vector134(doc.getPage(0),{width,height},box,8,{status:'CHECK_SEPARATION',arrow_tips_px,...extra});
 }finally{doc.destroy()}
}

for(const angle of [0,90,180,270])test('CropBox, cm and Rotate '+angle,async()=>{
 const out=await probe(a+b+shafts,angle);
 assert.equal(out.status,'PAIR_REVIEW');
 assert.equal(out.review_only,true);
 assert.deepEqual(out.source_px,[[[49.5,39.5],[53.5,39.5]],[[39.5,49.5],[39.5,53.5]],
  [[65.5,39.5],[69.5,39.5]],[[39.5,65.5],[39.5,69.5]]][angle/90]);
});
for(const [name,paths,expected='CHECK_PATHS'] of [
 ['parallel only',a+b],['frame','20 10 2 20 re S '+shafts],['hatch',a+'21 10 m 23 30 l S '+shafts],
 ['different widths',a+'1.5 w '+b+'1 w '+shafts],['partial',a+'22 10 m 22 19 l S '+shafts],
 ['shifted',a+b+'22.01 10 m 22.01 30 l S '+shafts,'COMPETING_PATHS'],
 ['overlap',a+b+'22 9 m 22 29 l S '+shafts,'COMPETING_PATHS'],
 ['second shaft',a+b+shafts+shafts,'COMPETING_PATHS'],
 ['dashed',a+'[1 1] 0 d '+b+shafts],
 ['white',a+'1 G '+b+'0 G '+shafts],['clipped',a+'q 0 0 10 10 re W n '+b+'Q '+shafts],
 ['dense',a+b+shafts+a.repeat(130),'VECTOR_LIMIT']
])test(name,async()=>{
 const out=await probe(paths);
 assert.deepEqual(out,{review_only:true,status:expected});
});
test('exact overprint and nested witness share the same anchors',async()=>{
 const clean=await probe(a+b+shafts);
 for(const paths of [a+b+b+shafts,a+b+'22 5 m 22 32 l S '+shafts])
  assert.deepEqual(await probe(paths),clean);
});
test('raster conflict and missing arrows',async()=>{
 assert.equal((await probe(a+b+shafts,0,{status:'PAIR_REVIEW',anchors_px:[[0,0],[1,0]]})).status,'CONFLICT_PATHS');
 assert.equal((await probe(a+b+shafts,0,{status:'COMPETING_ARROWS'})).status,'CHECK_ARROWS');
});
