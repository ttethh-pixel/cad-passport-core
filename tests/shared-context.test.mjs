import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {packetFrames} from '../mcp/vision/coverage.mjs';
const {PNG}=createRequire(new URL('../mcp/package.json',import.meta.url))('pngjs');
test('Общий контекст сохраняет порядок строк, все пиксели и мелкие вырезки',()=>{
 const src=new PNG({width:1000,height:400});
 for(let i=0;i<src.data.length;i++)src.data[i]=(i*43)%239;
 const a={id:'a',box:[60,70,26,18],context:[20,20,400,200]};
 const b={id:'b',box:[140,50,40,16],context:[30,25,420,200]};
 const frame=(labels,enabled)=>packetFrames(src,labels,{labels,retries:[]},labels,enabled);
 const old=frame([a,b],false),shared=frame([a,b],true);
 assert.deepEqual(shared.slice(1),[old[1],old[3]]);
 assert.deepEqual(shared[0].rows.map(r=>r.box_in_image),[[40,50,26,18],[120,30,40,16]]);
 const im=PNG.sync.read(Buffer.from(shared[0].png,'base64'));
 for(const original of [old[0],old[2]]){
  const [x,y,w,h]=original.box;
  const copy=new PNG({width:w,height:h});
  PNG.bitblt(im,copy,x-20,y-20,w,h,0,0);
  assert(copy.data.equals(PNG.sync.read(Buffer.from(original.png,'base64')).data));
 }
 const far={...b,box:[750,80,40,16],context:[720,25,200,100]};
 assert.deepEqual(frame([a,far],true),frame([a,far],false));
 assert.deepEqual(frame([a],true),frame([a],false));
});
