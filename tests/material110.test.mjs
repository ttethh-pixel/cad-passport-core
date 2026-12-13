import test from 'node:test';
import assert from 'node:assert/strict';
import {materialEvidence,materialMatch} from '../mcp/vision/material110.mjs';

const report={
 views:[{id:'p',box:[0,100,100,100]},{id:'f',box:[0,0,100,60]},{id:'s',box:[150,0,100,60]}],
 features:[{view:'p',center:[50,150],radius:10}],
 layout_candidates:[{plan:'p',front:'f',side:'s',status:'candidate'}]
};
const wall=(u,end=60,layer='hidden')=>({a:[u,0],b:[u,end],axis:'y',layer,id:'wall'+u});
const run=(segments,src,r=report)=>materialEvidence({report:r,g:{segments},src});
const match=(ops,ev)=>materialMatch([['block',50,50,30],...ops],ev,{report,ppm:2});
test('a rim needs both walls and an unambiguous projected depth',()=>{
 const walls=[wall(40),wall(60)];
 const ev=run(walls);
 assert.equal(ev.bores[0].kind,'through_bore');
 assert.deepEqual(match([],ev).codes,['MATERIAL_MISSING_BORE']);
 assert.equal(match([['hole',10,0,0]],ev).risk,false);
 assert.deepEqual(match([['hole',12,0,0]],ev).codes,['MATERIAL_DIAMETER']);
 assert.equal(run([walls[0]]).bores.length,0);
 assert.equal(run([...walls,wall(40,60,'axis')]).bores.length,0);
 assert.equal(run(walls,null,{...report,layout_candidates:[]}).bores.length,0);
});
test('partial hidden walls require an exact transverse floor; disagreeing elevations yield conflict',()=>{
 const sides=[wall(40,30),wall(60,30)];
 assert.equal(run(sides).bores.length,0);
 const lines=[...sides,{id:'floor',axis:'x',layer:'inner',a:[40,30],b:[60,30]}];
 const ev=run(lines);
 assert.equal(ev.bores[0].kind,'blind_bore');
 assert.deepEqual(match([['hole',10,0,0]],ev).codes,['MATERIAL_DEPTH_KIND']);
 assert.equal(match([['blind',10,0,0,15,'max']],ev).risk,false);
 const mixed=run([...lines,wall(190),wall(210)]);
 assert.equal(mixed.bores.length,0);
 assert.equal(mixed.conflicts.length,1);
});
test('hatch endpoints establish material on the external sides of visible walls',()=>{
 const walls=[wall(40,60,'inner'),wall(60,60,'inner')];
 assert.equal(run(walls).bores.length,0);
 for(const y of [10,25,40])for(const d of [-1,1]){
  const u=50+d*10;
  walls.push({a:[u,y],b:[u+10*d,y+10*d],layer:'hatch',axis:'oblique'});
 }
 const ev=run(walls);
 assert.equal(ev.bores.length,1);
 assert.deepEqual(ev.views[1].boundaries.map(e=>e.material_side),['min','max']);
});
test('uniform dashed rails can be recovered in a raster; alternating dots do not form a wall',()=>{
 const src={width:260,height:210,data:new Uint8Array(260*210*4).fill(255)};
 for(const u of [40,60])for(let j=0;j<60;j++)if(j%10<6)src.data.fill(0,(j*260+u)*4,(j*260+u)*4+3);
 assert.equal(run([],src).bores.length,1);
 for(let j=0;j<60;j++)if(j%20>=11&&j%20<16)src.data.fill(255,(j*260+40)*4,(j*260+40)*4+3);
 assert.equal(run([],src).bores.length,0);
});
