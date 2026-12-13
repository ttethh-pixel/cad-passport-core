import {createIO} from '../mcp/pdm/io.mjs';
import {findPart} from '../mcp/pdm/packages.mjs';
import {createRequire} from 'node:module';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {ready} from '../mcp/vision/graphics.mjs';
const require=createRequire(new URL('../mcp/package.json',import.meta.url));
const {PNG}=require('pngjs'),cv=require('@techstark/opencv-js');
function screenshot(bytes,mode){
  const p=PNG.sync.read(bytes),m=cv.matFromImageData(p),s=new cv.Mat();
  try{
    cv.resize(m,s,new cv.Size(Math.round(p.width*.65),Math.round(p.height*.65)),0,0,cv.INTER_AREA);
    const img=new PNG({width:s.cols,height:s.rows});img.data.set(s.data);
    const n=mode==='margin'?35:mode==='crop'?-15:mode==='fragment'?-320:0;
    const out=new PNG({width:s.cols+2*n,height:s.rows+2*n});
    out.data.fill(255);
    const off=Math.max(0,-n);
    PNG.bitblt(img,out,off,off,Math.min(img.width,out.width),Math.min(img.height,out.height),n+off,n+off);
    if(mode==='edit')for(let i=420;i<440;i++)for(let j=520;j<546;j++)out.data.fill(0,(i*out.width+j)*4,(i*out.width+j)*4+3);
    return PNG.sync.write(out);
  }finally{m.delete();s.delete();}
}
test('read-only visual PDM evaluation: transformed sheets and negative controls',{skip:!process.env.TFLEX_PDM_VISUAL_ROOT,timeout:1200000},async t=>{
  await ready;
  const io=createIO({root:process.env.TFLEX_PDM_VISUAL_ROOT});
  const mapping=await io.json('_Стенд/Общие детали/Соответствие файлов.json');
  const train=[101,1007,2004],holdout=[103,1003,1022,1038,1029,1055,2011,1053,2006];
  let falseMatches=0;
  const results=[];
  const full=process.env.TFLEX_PDM_VISUAL_FULL==='1';
  const all=mapping.files.filter(f=>/^\d+\/source\/input\.png$/.test(f.source)).map(f=>Number(f.source.split('/')[0])).filter(id=>id<3000);
  const series=full?all.map((n,i)=>[n,['scale','margin','crop'][i%3]]):[...train.flatMap(n=>['scale','margin','crop'].map(x=>[n,x])),
    ...holdout.map((n,i)=>[n,['scale','margin','crop'][i%3]])];
  for(const [id,mode] of [...series,[1007,'edit'],[1022,'fragment'],[2004,'unknown_pdf']]){
    const bytes=await io.read(mapping.files.find(x=>x.source===id+'/source/input.png').destination);
    const png=screenshot(bytes,mode);
    const start=performance.now();
    const pkg=await findPart(io,{png,...mode==='unknown_pdf'&&{pdfSha256:'d'.repeat(64)}});
    const record={id,mode,time:+((performance.now()-start)/1000).toFixed(4),task:pkg.data?.task,
      method:pkg.match?.method,score:pkg.match?.score,margin:pkg.match?.margin,reason:pkg.reason};
    results.push(record);console.log(JSON.stringify(record));
    if(mode==='unknown_pdf')assert.equal(pkg.reason,'PDM_REVISION_CONFLICT');
    if(pkg.package_id&&(pkg.data.task!==id||['edit','fragment','unknown_pdf'].includes(mode)))falseMatches++;
  }
  const warm=results.slice(1).map(r=>r.time).sort((a,b)=>a-b);
  t.diagnostic(JSON.stringify({cold:results[0].time,mean:warm.reduce((a,b)=>a+b,0)/warm.length,median:warm[Math.floor(warm.length/2)],
    positive:results.filter(x=>x.task===x.id).length,falseMatches}));
  assert.equal(falseMatches,0);
  if(full){
    assert.equal(series.length,128);
    assert.ok(results.filter(x=>x.task===x.id).length>=110);
  }else assert.equal(results.filter(x=>x.task===x.id).length,series.length);
});
