import {test} from 'node:test';
import assert from 'node:assert/strict';
import {fingerprint,rank,compareSheet} from '../mcp/vision/similarity.mjs';
import {renderPdf} from '../mcp/vision/pdf.mjs';
function sheet(){
  const width=1280,height=920,data=Buffer.alloc(width*height*4,255);
  for(let i=1;i<=36;i++){
    const left=85+i*197%940,top=90+i*91%650;
    for(let y=0;y<50;y++)for(let x=0;x<93;x++){
      const start=((top+y)*width+left+x)*4;
      if(x<4||y<4||x>89||y>46)data.fill(0,start,start+3);
    }
  }
  return {width,height,data};
}
test('partial border removal retains registration, local edit and low resolution fail closed',async()=>{
  const p=sheet(),q={width:1190,height:850,data:Buffer.alloc(1190*850*4)};
  for(let y=0;y<q.height;y++){
    const start=((y+39)*p.width+50)*4;
    p.data.copy(q.data,y*q.width*4,start,start+q.width*4);
  }
  const a=await fingerprint(p),b=await fingerprint(q),fit=rank(a,b,3);
  assert.ok(rank(a,b).score>.86);
  assert.equal((await compareSheet(p,q,fit)).reason,null);
  for(let y=400;y<409;y++)q.data.fill(0,(y*q.width+325)*4,(y*q.width+332)*4);
  for(let y=400;y<409;y++)for(let x=325;x<332;x++)q.data[(y*q.width+x)*4+3]=255;
  assert.ok((await compareSheet(p,q,fit)).reason);
  assert.ok((await compareSheet(p,{...q,height:350},fit)).reason);
});
test('embedded PDFium renders the requested page and checks bounds',async()=>{
  const objs=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>',
    ...[200,300].map(w=>'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 '+w+' 100] /Resources << >> >>')];
  let pdf='%PDF-1.4\n',xref='xref\n0 5\n0000000000 65535 f \n';
  objs.forEach((obj,i)=>{xref+=String(pdf.length).padStart(10,'0')+' 00000 n \n';pdf+=(i+1)+' 0 obj\n'+obj+'\nendobj\n';});
  const bytes=Buffer.from(pdf+xref+'trailer\n<< /Size 5 /Root 1 0 R >>\nstartxref\n'+pdf.length+'\n%%EOF');
  await assert.rejects(renderPdf(bytes),/pdf_page/);
  await assert.rejects(renderPdf(bytes,3),/Invalid/);
  const image=await renderPdf(bytes,2,600);
  assert.deepEqual([image.width,image.height,image.pages],[600,200,2]);
});
