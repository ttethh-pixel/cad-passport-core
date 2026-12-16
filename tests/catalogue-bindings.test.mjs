import test from 'node:test';
import assert from 'node:assert/strict';
import {dimensionGraph} from '../mcp/vision/graph.mjs';
import {plateBindingCandidate} from '../mcp/vision/catalogue-bindings.mjs';

function fixture(scale,anchorSide){
 const unit=scale===5?70:64,depth=40,height=12;
 const sx=100,sy=90,right=sx+scale*unit,bottom=sy+scale*depth;
 const x=anchorSide==='right'?right-scale*20:sx+scale*20,y=bottom-scale*14;
 const e=(id,axis,mm,span,extensions,view_id='V1')=>({
  id,axis,mm,kind:'linear',view_id,flags:[],
  line:{axis,span,length:span[1]-span[0],extensions,
   anchors:span.map(v=>axis==='x'?[v,sy-10]:[sx-10,v])}
 });
 const ox=anchorSide==='right'?e('offx','x',20,[x,right],['X','R']):e('offx','x',20,[sx,x],['L','X']);
 const top=350,t=top+height*scale;
 const front=[
  {axis:'y',a:[sx,top],b:[sx,t]},{axis:'y',a:[right,top],b:[right,t]},
  {axis:'x',a:[sx,top],b:[right,t-height*scale]},{axis:'x',a:[sx,t],b:[right,t]}
 ];
 const marks=[{kind:'diameter',field:'value',through:true,value:8,ref:'bore',box:[x+8*scale,y-5*scale,30,14]}];
 const ray={id:'leader',axis:'oblique',a:[x+2.4*scale,y-3.2*scale],b:[x+8*scale,y-5*scale],length:6*scale};
 const views=[
  {id:'V1',kind:'view',reviewed:true,box:[0,0,600,329]},
  {id:'V2',kind:'view',reviewed:true,box:[0,331,600,180]}
 ];
 return {graph:{edges:[e('wide','x',unit,[sx,right],['L','R']),e('deep','y',depth,[sy,bottom],['T','B']),
  ox,e('offy','y',14,[y,bottom],['Y','B']),e('thick','y',height,[top,t],['F','N'],'V2')]},
  geometry:{circles:[{center:[x,y],radius:4*scale,support:1}],segments:[...front,ray]},
  views,marks,unit,expected:anchorSide==='right'?unit/2-20:20-unit/2};
}

for(const [scale,side] of [[5,'right'],[4,'left']]){
 test('Каталог различает опоры при одном номинале, масштаб '+scale+', база '+side,()=>{
  const f=fixture(scale,side);
  const run=()=>plateBindingCandidate(f.graph,f.geometry,f.marks,f.views);
  const p=run();
  assert(p&&p.review_only&&!p.ready_for_construction);
  assert.equal(p.refs.thickness,'thick');
  assert.equal(p.evidence.offsets[0].value_mm,f.expected);
  assert.equal(p.evidence.diameter.leader.segment_id,'leader');
  assert.deepEqual(p.size_mm,[f.unit,40,12]);
  const entry=f.graph.edges.find(e=>e.id==='offx');
  const falsePart=structuredClone(entry);
  falsePart.id='another-20';
  falsePart.line.extensions=entry.line.extensions.map((v,i)=>v==='X'?v:'foreign');
  f.graph.edges.push(falsePart);
  assert.equal(run().evidence.offsets[0].offset_ref,'offx');
  entry.line.extensions=falsePart.line.extensions;
  assert.equal(run(),null);
  entry.line.extensions=side==='right'?['X','R']:['L','X'];
  f.geometry.segments=f.geometry.segments.filter(s=>s.id!=='leader');
  assert.equal(run(),null);
 });
}

test('Граф подсказок различает координатную надпись и служебный текст',()=>{
 const record={ocr:{candidates:[
  {id:'offset',text:'17',role:'location',box:[10,10,15,10]},
  {id:'note',text:'17',role:'note',box:[20,40,15,10]}
 ]},body:{features:[],passport:{views:[]}}};
 const src={width:80,height:60,data:Buffer.alloc(80*60*4,255)},g={segments:[]};
 assert.deepEqual(dimensionGraph(record,src,g).edges,[]);
 assert.deepEqual(dimensionGraph(record,src,g,{includeLocations:true}).edges.map(e=>e.id),['offset']);
});
