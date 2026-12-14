import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import test from 'node:test';
import {unitRegions144} from '../mcp/vision/unit-regions144.mjs';

const require=createRequire(new URL('../mcp/package.json',import.meta.url));
const {PNG}=require('pngjs');

test('footer regions keep an entire line and exclude the frame',()=>{
  const image=new PNG({width:600,height:420});
  image.data.fill(255);
  const line=(l,t,r,b)=>{
    for(let y=t;y<b;y++)for(let x=l;x<r;x++){
      const i=(y*image.width+x)*4;
      image.data.fill(0,i,i+3);
    }
  };
  line(10,330,590,332);
  line(10,330,12,408);
  line(590,330,592,408);
  line(10,408,592,410);
  assert.deepEqual(unitRegions144(image),[]);
  for(const offset of [25,38,51,67,78,94,107,120,135,147,162,176]){
    line(offset,373,offset+6,386);
  }
  const [candidate]=unitRegions144(image);
  assert(candidate.box[0]<=25);
  assert(candidate.box[0]+candidate.box[2]>=182);
  assert(candidate.box[1]<=373&&candidate.box[1]+candidate.box[3]>=386);
  assert.equal(candidate.runs,12);
});
