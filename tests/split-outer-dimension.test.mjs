import test from 'node:test';
import assert from 'node:assert/strict';
import {PNG} from '../mcp/node_modules/pngjs/lib/png.js';
import {dimensions} from '../mcp/vision/graphics.mjs';
import {dimensionGraph} from '../mcp/vision/graph.mjs';
import {projectedStock144} from '../mcp/vision/hole-datum144.mjs';
import {continuousOuterDimension} from '../mcp/vision/split-outer-dimension.mjs';

function fixture({transpose=false,missingLower=false,step=false,competing=false,continuous=false,missingArrow=false,shaftGap=0,wallGap=4}={}){
 const src=new PNG({width:180,height:180});
 src.data.fill(255);
 const convert=([x,y])=>transpose?[y,x]:[x,y];
 const draw=(x,y)=>{const [u,v]=convert([x,y]);src.data.fill(0,(u+v*src.width)*4,(u+v*src.width)*4+3);};
 const segments=[];
 const line=(x,y,u,v)=>{
  const a=convert([x,y]),b=convert([u,v]);
  const length=Math.hypot(u-x,v-y);
  segments.push({id:`s${segments.length}`,axis:a[0]===b[0]?'y':'x',a,b,length});
  for(let t=0;t<=length;t++)draw(x+t*(u-x)/length,y+t*(v-y)/length);
 };
 line(30,25,120,25);line(30,113,120,113);
 line(30,25,30,113);line(120,25,120,113);
 const bottom=step?94:113;
 line(120+wallGap,25,shaftGap?145-shaftGap:165,25);line(missingLower?141:120+wallGap,bottom,shaftGap?145-shaftGap:165,bottom);
 for(const x of competing?[145,158]:[145]){
  if(continuous)line(x,25,x,bottom);
  else{line(x,25,x,55);line(x,80,x,bottom);}
  for(const [tip,sign] of [[25,1],[bottom,-1]]){
   if(missingArrow&&sign<0)continue;
   if(continuous){
    for(let t=2;t<=15;t++)for(let offset=-Math.floor(t*.3);offset<=Math.floor(t*.3);offset++)draw(x+offset,tip+sign*t);
    continue;
   }
   for(let t=2;t<=8;t++)for(let offset=-Math.floor(t*.55);offset<=Math.floor(t*.55);offset++)draw(x+offset,tip+sign*t);
  }
 }
 const label={id:'m1',box:transpose?[57,150,22,20]:[150,57,20,22],text:'32',role:'size'};
 return {src,geometry:{segments},label,views:[{id:'face',kind:'view',reviewed:true,
  box:transpose?[24,29,91,93]:[29,24,93,91]}]};
}

test('two exterior witnesses separated from both shaft and outline recover the physical contacts',()=>{
 for(const transpose of [false,true]){
  const {geometry,label}=fixture({transpose,continuous:true,shaftGap:7,wallGap:6});
  const byAxis={x:geometry.segments.filter(s=>s.axis==='x'),y:geometry.segments.filter(s=>s.axis==='y')};
  const shaft=geometry.segments[6];
  const option={axis:shaft.axis,segment:shaft.id,anchors:[shaft.a,shaft.b],extensions:[null,null],arrow_evidence:[true,true],score:1};
  const proof=continuousOuterDimension(label.box,option,byAxis,()=>false);
  assert.deepEqual(proof?.outer_support.contacts,transpose?[[25,120],[113,120]]:[[120,25],[120,113]]);
  assert.deepEqual(proof?.extensions,['s4','s5']);
  assert.deepEqual(proof?.outer_support.extension_gaps,[[7,6],[7,6]]);
  const absent={...byAxis,[transpose?'y':'x']:byAxis[transpose?'y':'x'].filter(s=>s.id!=='s5')};
  assert.equal(continuousOuterDimension(label.box,option,absent,()=>false),undefined);
  const wrong={...option,arrow_evidence:[true,false]};assert.equal(continuousOuterDimension(label.box,wrong,byAxis,()=>false),undefined);
 }
});

test('large gaps and an unrelated stepped face do not recover missing witnesses',()=>{
 for(const opts of [{shaftGap:7,wallGap:14},{shaftGap:15,wallGap:4},{shaftGap:7,wallGap:6,step:true}]){
  const {geometry,label}=fixture({...opts,continuous:true});
  const byAxis={x:geometry.segments.filter(s=>s.axis==='x'),y:geometry.segments.filter(s=>s.axis==='y')};
  const shaft=geometry.segments[6];
  const option={axis:shaft.axis,segment:shaft.id,anchors:[shaft.a,shaft.b],extensions:[null,null],arrow_evidence:[true,true],score:1};
  assert.equal(continuousOuterDimension(label.box,option,byAxis,()=>false),undefined);
 }
});

test('continuous shaft needs both wide arrowheads and both exterior walls',()=>{
 for(const transpose of [false,true]){
  const {src,geometry,label}=fixture({transpose,continuous:true});
  const option=dimensions(src,geometry,[label])[0].options.find(row=>row.outer_support);
  assert.deepEqual(option?.outer_support.contacts,transpose?[[25,120],[113,120]]:[[120,25],[120,113]]);
  assert.equal(option.shaft_segments.length,1);
 }
 for(const opts of [{missingLower:true},{missingArrow:true},{step:true}]){
  const {src,geometry,label}=fixture({...opts,continuous:true});
  assert(!dimensions(src,geometry,[label])[0].options.some(option=>option.outer_support));
 }
});

test('already detected arrow pair also checks both exterior contacts without changing nominal',()=>{
 for(const transpose of [false,true]){
  const {src,geometry,label}=fixture({transpose,continuous:true});
  const byAxis={x:geometry.segments.filter(s=>s.axis==='x'),y:geometry.segments.filter(s=>s.axis==='y')};
  const shaft=geometry.segments[6];
  const option={axis:shaft.axis,segment:shaft.id,anchors:[shaft.a,shaft.b],extensions:['s4','s5'],arrow_evidence:[true,true],score:5};
  const proof=continuousOuterDimension(label.box,option,byAxis,()=>false);
  assert.equal(proof?.arrow_pair_observed,true);
  assert.deepEqual(proof.outer_support.contacts,transpose?[[25,120],[113,120]]:[[120,25],[120,113]]);
  const absent={...byAxis,[transpose?'y':'x']:byAxis[transpose?'y':'x'].filter(s=>s.id!=='s5')};
  assert.equal(continuousOuterDimension(label.box,option,absent,()=>false),undefined);
 }
});

test('split line binds two physical outer contacts on both raster axes',()=>{
 for(const transpose of [false,true]){
  const {src,geometry,label}=fixture({transpose});
  const option=dimensions(src,geometry,[label])[0].options[0];
  assert.equal(option.axis,transpose?'x':'y');
  assert.equal(option.shaft_segments?.length,2);
  assert.equal(new Set(option.extensions).size,2);
  assert.deepEqual(option.outer_support.contacts,transpose?[[25,120],[113,120]]:[[120,25],[120,113]]);
 }
});

test('an absent outer witness or a step does not qualify as an overall split dimension',()=>{
 for(const opts of [{missingLower:true},{step:true}]){
  const {src,geometry,label}=fixture(opts);
  assert(!dimensions(src,geometry,[label])[0].options.some(option=>option.outer_support));
 }
});

test('independent competing shafts remain ambiguous even with the same numeric reading',()=>{
 const {src,geometry,label,views}=fixture({competing:true});
 assert.equal(dimensions(src,geometry,[label])[0].options.filter(option=>option.outer_support).length,2);
 const r={body:{passport:{views},features:[]},ocr:{candidates:[label]}};
 const [edge]=dimensionGraph(r,src,geometry).edges;
 assert(edge.flags.includes('CHECK_ALTERNATE_LINE'));
});

test('recovered supports still require the correct source view and independent scale',()=>{
 const {src,geometry,label,views:[side]}=fixture();
 const plan={id:'plan',kind:'view',reviewed:true,box:[8,130,94,30]};
 const views=[plan,side];
 const r={body:{passport:{views},features:[]},ocr:{candidates:[{...label,text:'22'}]}};
 const graph=dimensionGraph(r,src,geometry);
 const width={scale:4,supports:{overall:[[10,135],[100,135]]}};
 const verified=projectedStock144(geometry,views,graph,plan,width,22.5,22);
 assert.equal(verified?.thickness_ref,label.id);
 assert.deepEqual(verified.front_y_px,[25,113]);
 assert.equal(projectedStock144(geometry,views,{edges:[{...graph.edges[0],mm:8}]},plan,width,22.5,8),null);
 assert.equal(projectedStock144(geometry,views,{edges:[{...graph.edges[0],view_id:plan.id}]},plan,width,22.5,22),null);
});
