import test from 'node:test';
import assert from 'node:assert/strict';
import {classifyVoids} from '../mcp/vision/voids192.mjs';

function fixture(layer='hidden',end=80){
 const feature={view:'plan',center:[50,185],radius:15,evidence:[{view:'front',segments:['a','b']}]};
 const report={views:[{id:'plan',box:[0,135,100,100]},{id:'front',box:[0,0,100,80]}],
  links:[{status:'candidate',views:['plan','front'],shared_axis:'x'}],features:[feature]};
 const g={segments:[35,65].map((x,i)=>({id:i?'b':'a',a:[x,0],b:[x,end],layer,axis:'y'}))};
 const add=(id,x,y,x1,layer='outer')=>g.segments.push({id,a:[x,y],b:[x1,y],layer,axis:'x'});
 return {report,g,feature,add,read:src=>classifyVoids(report,g,src)[0]};
}
test('the same full-depth pair is a through hypothesis only for hidden walls',()=>{
 const f=fixture(),saved=structuredClone([f.report,f.g]);
 assert.equal(f.read().kind,'through_bore');
 assert.ok(f.read().warnings.includes('VERIFY_IN_SECTION'));
 assert.deepEqual([f.report,f.g],saved);
 for(const layer of ['outer','inner','axis','extension'])assert.equal(fixture(layer).read().kind,'unknown');
 f.feature.kind_hint='possible_outer_cylinder';
 assert.equal(f.read().kind,'unknown');
});
test('one wall, disjoint spans, wrong tangency and mismatched view scales are insufficient',()=>{
 const f=fixture();
 f.g.segments.pop();
 assert.equal(f.read().kind,'unknown');
 f.g.segments[0].b[1]=35;
 f.g.segments.push({id:'b',a:[65,40],b:[65,80],axis:'y',layer:'hidden'});
 assert.equal(f.read().evidence.length,0);
 f.g.segments[0].b[1]=80;f.g.segments[1].a=[77,0];
 assert.equal(f.read().kind,'unknown');
 const bad=fixture();
 bad.report.links[0].status='check_scale_or_span';
 assert.equal(bad.read().kind,'unknown');
});
test('a blind recess needs a transverse floor limited to the two walls',()=>{
 const f=fixture('hidden',45);
 assert.equal(f.read().kind,'unknown');
 f.add('dimension',35,45,65,'dimension');
 f.add('unrelated',0,45,100,'inner');
 assert.equal(f.read().kind,'unknown');
 f.add('floor',35,45,65,'hidden');
 assert.equal(f.read().kind,'blind_bore');
 assert.equal(f.read().evidence[0].floor_segment,'floor');
});
test('visible short walls need both shoulders and cap, a concentric larger radius suggests a step',()=>{
 const f=fixture('outer',25);
 f.add('top',35,0,65);f.add('left',0,25,35);
 assert.equal(f.read().kind,'unknown');
 f.add('right',65,25,100);
 assert.equal(f.read().kind,'boss');
 f.report.features.push({view:'plan',center:[50,185],radius:45});
 assert.equal(f.read().kind,'step');
});
test('paired dashed walls can be found without vector detections, hatching and axes are rejected',()=>{
 const f=fixture();
 f.feature.evidence=[];
 const src={width:110,height:90,data:new Uint8Array(110*90*4).fill(255)};
 function draw(x,axis=false){
  for(let y=0;y<80;y++)if(y%12<8&&(!axis||y%24<14)){
   const k=(y*110+x)*4;
   src.data.fill(0,k,k+3);
  }
 }
 draw(35);assert.equal(f.read(src).kind,'unknown');
 draw(65,true);assert.equal(f.read(src).kind,'unknown');
 draw(65);assert.equal(f.read(src).kind,'through_bore');
 assert.equal(f.read(src).evidence[0].source,'dashes');
 draw(61);assert.equal(f.read(src).kind,'unknown');
});
test('a transverse barrier invalidates an otherwise full-depth bore',()=>{
 const f=fixture();
 f.add('floor',35,40,65,'inner');
 assert.equal(f.read().kind,'unknown');
 assert.ok(f.read().warnings.includes('CONFLICTING_WALLS'));
});
test('horizontal paired walls follow a vertically shared projection axis',()=>{
 const f=fixture();
 f.report.links[0].shared_axis='y';
 f.feature.center.reverse();
 for(const v of f.report.views)v.box=[v.box[1],v.box[0],v.box[3],v.box[2]];
 for(const s of f.g.segments){s.a.reverse();s.b.reverse();s.axis='x';}
 assert.equal(f.read().kind,'through_bore');
});
