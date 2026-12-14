import test from 'node:test';
import assert from 'node:assert/strict';
import {findCaptionRegions138} from '../mcp/vision/caption-region138.mjs';

function raster(width=320,height=270){
 const data=new Uint8Array(4*width*height).fill(255);
 const stroke=(x,y)=>data.fill(0,(y*width+x)*4,(y*width+x)*4+3);
 return {width,height,data,stroke};
}
function line(src,id,x,y,{count=5}={}){
 const box=[x,y,count*7+2,13];
 for(let i=0;i<count;i++){
  const left=x+2+i*7;
  for(let n=0;n<9;n++)src.stroke(left,y+2+n);
  for(let n=0;n<4;n++){src.stroke(left+n,y+2);src.stroke(left+n,y+6)}
 }
 return {id,rotation:0,box};
}
const sheet=(...views)=>({material:{views},dimensions:{links:[]}});
const view={id:'projection',box:[38,36,210,70]};

test('returns the original box of a complete word associated with its closest projection',()=>{
 const src=raster();
 const caption=line(src,'raster-label',120,174);
 const s=sheet(view,{id:'different-view',box:[20,210,220,35]});
 const [candidate,...other]=findCaptionRegions138(src,s,view.id,[caption]);
 assert.deepEqual(candidate.box,caption.box);
 assert.equal(candidate.label_id,caption.id);
 assert.equal(candidate.evidence.components,5);
 assert.equal(other.length,0);
 assert(!('role' in candidate));
 assert(!('text' in candidate));
 assert.equal(findCaptionRegions138(src,s,'different-view',[caption]).length,0);
});

test('does not return missing, clipped, vertical or confirmed dimension text',()=>{
 const src=raster();
 const clipped=line(src,'clipped',116,165);
 for(let x=clipped.box[0];x<clipped.box[0]+clipped.box[2];x++)src.stroke(x,177);
 const dimension=line(src,'known-dimension',116,141);
 const vertical={...line(src,'vertical',116,119),rotation:90};
 const short=line(src,'short',116,193,{count:3});
 const white={id:'white',box:[130,213,36,13],rotation:0};
 const s=sheet(view);
 s.dimensions.local122={local_links:[{label_id:dimension.id}]};
 assert.deepEqual(findCaptionRegions138(src,s,view.id,[clipped,dimension,vertical,short,white]),[]);
});

test('keeps competing lines and consolidates duplicate boxes for the same ink',()=>{
 const src=raster();
 const a=line(src,'a',101,122),b=line(src,'b',131,156);
 const duplicate={...a,id:'alias',box:[a.box[0]-1,a.box[1]-1,a.box[2]+2,a.box[3]+2]};
 const s=sheet(view);
 assert.deepEqual(findCaptionRegions138(src,s,view.id,[duplicate,b,a]).map(r=>r.label_id),['a','b']);
});

test('blocks a neighboring view on the path and a shared baseline',()=>{
 const src=raster();
 const a=line(src,'target',122,188);
 for(const box of [[90,112,118,32],[80,65,160,42],[110,181,80,35]]){
  const other={id:'peer',box};
  assert.deepEqual(findCaptionRegions138(src,sheet(view,other),view.id,[a]),[]);
 }
});

test('a complete group above a dimension shaft is rejected',()=>{
 const src=raster();
 const a=line(src,'dimension',116,145);
 const [x,y,w,h]=a.box;
 for(let u=x-w;u<x+2*w;u++)src.stroke(u,y+h+1);
 assert.deepEqual(findCaptionRegions138(src,sheet(view),view.id,[a]),[]);
});

test('an isolated small contour cannot stand in for the parent view',()=>{
 const src=raster();
 const a=line(src,'caption',118,159);
 const partial={id:'isolated-hole',box:[110,52,52,52]};
 assert.deepEqual(findCaptionRegions138(src,sheet(partial),partial.id,[a]),[]);
});
