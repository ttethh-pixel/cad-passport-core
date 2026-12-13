import test from 'node:test';
import assert from 'node:assert/strict';
import {bands115,join115,calibrate115} from '../mcp/vision/profile115.mjs';
const sheet={axial:{hypotheses:[{operation:'turn',axis_px:120,from:'left',
 intervals:[10,15,20,15,10].map((d,i)=>({start_px:i*100+40,end_px:i*100+140,outer_diameter_px:d*5}))}]}};
const src={width:600,height:240,data:Buffer.alloc(600*240*4,255)};
const {tasks}=bands115(sheet,src);
const answers=tasks.map(t=>({rows:t.ids.map(i=>[i,20,[10,15,20,15,10][i-1],0])}));
test('read separate overlapping image bands and merge exactly one copy of a shared station',()=>{
 const b=bands115(sheet,src,true);
 assert.deepEqual(tasks.map(x=>x.ids),[[1,2,3,4],[4,5]]);
 assert.equal(b.fragments.length,2);
 assert.ok(b.fragments.every(x=>x.png.startsWith('iVBOR')));
 const r=join115(sheet,tasks,answers);
 assert.deepEqual(r.proposed.size_mm,[20,20,100]);
 assert.equal(r.proposed.ops[0][1].length,10);
});
test('disagreement, null dimensions, inconsistent scale and dropped intervals never yield a proposal',()=>{
 for(const [i,j,k,v] of [[1,0,1,15],[0,0,2,null],[0,0,1,100],[0,1,0,1]]){
  const copy=structuredClone(answers);copy[i].rows[j][k]=v;
  assert.equal(join115(sheet,tasks,copy).proposed,undefined);
 }
});
test('aspect alone never blocks; two independent compatible readings can request correction',()=>{
 const draft={ops:[['cylinder',20,20]]};
 assert.equal(calibrate115(sheet,draft).blocked,false);
 const anchors={diameter:20,length:100,broken:false};
 assert.equal(calibrate115(sheet,draft,anchors).blocked,true);
 assert.equal(calibrate115(sheet,draft,{...anchors,broken:true}).blocked,false);
 assert.equal(calibrate115(sheet,draft,{...anchors,length:700}).blocked,false);
 assert.equal(calibrate115(sheet,join115(sheet,tasks,answers).proposed,anchors).blocked,false);
});
