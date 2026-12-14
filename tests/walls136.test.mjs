import test from 'node:test';
import assert from 'node:assert/strict';
import {walls136} from '../mcp/vision/walls136.mjs';

function setup(transpose=false,mirror=false){
 const size=240,src={width:size,height:size,data:Buffer.alloc(size*size*4,255)};
 const row=y=>mirror?size-y-1:y;
 const point=(x,y)=>transpose?[row(y),x]:[x,row(y)];
 const box=(x,y,w,h)=>[...point(x,mirror?y+h-1:y),...(transpose?[h,w]:[w,h])];
 const axis=(orthogonal=false)=>(transpose===orthogonal?'y':'x');
 const rect=(x,y,w,h,white=false)=>{
  for(let u=x;u<x+w;u++)for(let v=y;v<y+h;v++){
   const [a,b]=point(u,v),k=(b*size+a)*4;
   src.data.fill(white?255:0,k,k+3);
  }
 };
 const parallel=(id,c,from,to,layer='outer')=>{const ints=[row(from),row(to)].sort((a,b)=>a-b);
   return {id,axis:axis(),coordinate_px:c,interval_px:ints,layer};};
 const cross=(id,c,from,to)=>({id,axis:axis(true),coordinate_px:row(c),interval_px:[from,to],layer:'outer'});
 const face={id:'face',box:box(15,40,150,74),boundaries:[parallel('hidden',85,47,108,'hidden')]};
 const peer={id:'peer',box:box(15,141,150,74),boundaries:[
   parallel('step',85,150,203),parallel('far',164,145,210),
   cross('return1',150,85,155),cross('return2',203,30,85)]};
 for(let y=47;y<=101;y+=9)rect(85,y,1,8-(y===101?0:2));
 // Six regular gaps. Keep an independent lead and a short terminal gap.
 rect(85,21,1,24);
 rect(85,150,1,54);rect(164,145,1,66);
 rect(85,150,71,1);rect(30,203,56,1);
 const ax=transpose?'Z':'X',anchors=[point(85,20),point(164,20)];
 const link={label_id:'dim',view_id:'face',axis:ax,kind:'step',anchors,arrow_evidence:[true,true],nominal_mm:null};
 const datum={...link,status:'review',from:'unknown',to:'outer',evidence:[
  {kind:'unknown',source:'unverified_support',point_px:anchors[0]},
  {kind:'outer',point_px:anchors[1],support_px:point(164,40)}]};
 const role=transpose?'side':'plan';
 const sheet={material:{views:[face,peer]},roles:{layout:{front:'face',[role]:'peer',status:'candidate'},views:[
  {id:'face',axes:['X','Z']},{id:'peer',axes:transpose?['Y','Z']:['X','Y']}]},
  dimensions:{datums123:[datum],links:[link],ambiguous:[]},ready_for_construction:false};
 const check=()=>{
  const prev=structuredClone(datum.evidence[1]);
  walls136(src,sheet);
  assert.deepEqual(datum.evidence[1],prev);
  assert.equal(link.nominal_mm,null);assert.equal(sheet.ready_for_construction,false);
  return datum.evidence[0];
 };
 return {rect,check,face,peer,sheet,datum,parallel,point,link};
}

for(const transpose of [false,true])for(const mirror of [false,true]){
 test('retain hidden line type through a paired projection',()=>{
  const t=setup(transpose,mirror);
  const result=t.check();
  assert.equal(result.line_type,'hidden');
  assert.equal(result.kind,'edge');
  assert.deepEqual(result.support_px,t.point(85,47));
  assert.deepEqual([...result.projected.returns].sort(),['return1','return2']);
  assert.deepEqual(t.check(),result);
 });
}
const negatives=[
 ['unconfirmed registration',t=>t.sheet.roles.layout.status='review'],
 ['shifted registration',t=>t.peer.box[0]+=8],
 ['neighboring view interrupts the witness',t=>t.sheet.material.views.push({id:'other',box:[82,25,8,12]})],
 ['two coincident projected steps',t=>t.peer.boundaries.push(t.parallel('different',85,153,191))],
 ['missing second return',t=>t.rect(80,203,10,1,true)],
 ['missing first return from another orientation',t=>t.peer.boundaries.pop()],
 ['broken witness',t=>t.rect(85,32,1,11,true)],
 ['solid line',t=>t.rect(85,47,1,62)],
 ['centre line alternates long and short',t=>{for(const y of [56,74,92])t.rect(85,y+1,1,4,true)}],
 ['only two dashes',t=>t.rect(85,60,1,41,true)],
 ['hatching across the neighboring strip',t=>{for(let y=48;y<=100;y+=4)t.rect(81,y,1,1)}],
 ['undetected tip',t=>t.link.arrow_evidence[0]=false],
 ['competing wall in the same view',t=>t.face.boundaries.push(t.parallel('ghost',86,55,110,'hidden'))],
 ['axis is annotated nearby',t=>t.face.boundaries.push(t.parallel('axis',88,47,108,'axis'))],
 ['peer opposite limit is missing',t=>t.peer.boundaries.splice(1,1)],
 ['conditional reading',t=>t.datum.conditional126=true],
 ['competing binding',t=>t.sheet.dimensions.ambiguous.push('dim')]
];
for(const [name,change] of negatives)test(name,()=>{
 const t=setup();
 change(t);
 assert.equal(t.check().kind,'unknown');
});
