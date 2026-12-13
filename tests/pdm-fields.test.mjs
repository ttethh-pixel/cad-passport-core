import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {drawingField,shortlist,compareViews} from '../mcp/pdm/view-match.mjs';
import {createIO} from '../mcp/pdm/io.mjs';
import {findPart,verifyPart} from '../mcp/pdm/packages.mjs';
import {renderPdf} from '../mcp/vision/pdf.mjs';
const {PNG}=createRequire(new URL('../mcp/package.json',import.meta.url))('pngjs');
const root=process.env.TFLEX_PDM_TEST_ROOT,shot=process.env.TFLEX_PDM_PLATE_SCREENSHOT;
test('Blank fields and partial views cannot nominate a package',()=>{
  const img=new PNG({width:1100,height:800});
  img.data.fill(255);
  assert.equal(drawingField(img),undefined);
  for(let i=0;i<100;i++)img.data.fill(0,4*i*1100,4*(i*1100+300));
  assert.equal(drawingField(img),undefined);
  assert.equal(shortlist(undefined,undefined),0);
});
test('ESKD fields retain independent geometry after removing borders and captions outside the field',{skip:!root},async()=>{
  const io=createIO({root});
  const {files}=await io.json('_Стенд/Общие детали/Соответствие файлов.json');
  const fields=[];
  for(const id of [2002,2006,2014]){
    const src=files.find(f=>f.source===id+'/drawing/drawing.pdf');
    const page=await renderPdf(await io.read(src.destination));
    const ref=drawingField(page,true);
    assert.ok(ref);
    const q=new PNG({width:ref.width+60,height:ref.height+50});
    q.data.fill(255);
    PNG.bitblt(page,q,ref.x0,ref.y0,ref.width,ref.height,15,32);
    const field=drawingField(q);
    assert.ok(shortlist(ref,field)>.95);
    const result=compareViews(ref,field);
    assert.equal(result.reason,null,JSON.stringify({id,result}));
    for(const other of fields)assert.ok(shortlist(other,field)<.75);
    fields.push(ref);
  }
});
test('User screenshot without stamp resolves through PDM, changed dimension is refused',{skip:!root||!shot,timeout:180000},async()=>{
  const io=createIO({root}),png=await readFile(shot);
  const hit=await findPart(io,{png});
  assert.equal(hit.match?.task,2014,hit.reason);
  assert.equal(hit.match.comparison,'drawing_field');
  assert.equal(hit.data.route,'step');
  assert.equal((await verifyPart(io,hit.reference)).package_id,hit.package_id);
  const img=PNG.sync.read(png);
  assert.deepEqual([img.width,img.height],[1616,1005]);
  // Replace one glyph of the 9009 dimension while keeping the geometry.
  for(let y=87;y<101;y++){
    const i=4*(y*img.width+474);
    img.data.copy(img.data,i,i+40,i+76);
  }
  const edited=await findPart(io,{png:PNG.sync.write(img)});
  assert.equal(edited.reason,'LOCAL_CHANGE');
  assert.equal(edited.package_id,undefined);
});
