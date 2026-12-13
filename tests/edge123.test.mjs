import test from 'node:test';
import assert from 'node:assert/strict';
import {rasterEdge123} from '../mcp/vision/edge123.mjs';

function fixture({swap=false,side=0,gap=2,colour=false,round=0,frame=false,grid=false,
                  line=true,turn=true,broken=false,boundary=false,layer,empty=false}={}){
 const width=140,height=140,data=new Uint8Array(width*height*4).fill(255);
 const map=(x,y)=>swap?[y,x]:[x,y];
 function dot(x,y,paint=false){
  const [u,v]=map(x,y),addr=(v*width+u)*4;
  data.set(colour&&paint?[190,24,110,255]:[0,0,0,255],addr);
 }
 const tip=side?110:30;
 for(let y=18;y<50+round-gap;y++)if(line&&(!broken||y!==30))dot(tip,y);
 for(let y=50+round;y<=112;y++){
  if(boundary&&y%6>=3)continue;
  dot(30,y,true);dot(110,y,true);
 }
 for(let x=30;x<=110;x++){
  if(turn)dot(x,50+Math.max(0,30+round-x,x-110+round),true);
  dot(x,112,true);
 }
 if(grid){
  for(let y=50;y<=112;y++)dot(65,y);
  for(let x=30;x<=110;x++)dot(x,90);
 }else if(!frame){
  for(let y=62;y<89;y++)if(y%10<7)dot(73,y);
 }
 const view={id:'A',box:swap?[50,30,63,81]:[30,50,81,63]};
 if(layer)view.boundaries=[{layer,axis:swap?'x':'y',coordinate_px:tip,interval_px:[50,111]}];
 const src={width,height,data};
 if(empty)data.fill(255);
 return [src,view,map(tip,18),Number(swap),side,3];
}

test('monochrome thin edge has a measured clearance, contact and connected return',()=>{
 for(const side of [0,1])for(const swap of [true,false]){
  const args=fixture({swap,side}),before=structuredClone(args);
  const support=rasterEdge123(...args);
  assert.equal(support?.source,'raster');
  assert.equal(support.side,side);
  assert.equal(support.gap,2);
  assert.equal(support.contact,50);
  assert.equal(support.length,32);
  assert.equal(support.return_at,50);
  assert.deepEqual(args,before);
 }
});

test('continuous coloured transition connects a recessed contact to its perpendicular face',()=>{
 const hit=rasterEdge123(...fixture({colour:true,round:13}));
 assert.equal(hit?.contact,63);
 assert.equal(hit.return_at,50);
 assert.equal(hit.gap,2);
 assert.equal(rasterEdge123(...fixture({round:13})),undefined);
});

test('reject detached strokes, broken extension, large clearance, grids, empty frames and hatch',()=>{
 for(const opts of [{line:false},{turn:false},{empty:true},{frame:true},{grid:true},
   {broken:true},{gap:5},{boundary:true},{colour:true,round:14,gap:5},
   {layer:'hidden'},{layer:'hatch'},{layer:'inner'},{layer:'axis'}]){
  assert.equal(rasterEdge123(...fixture(opts)),undefined,JSON.stringify(opts));
 }
});

test('a displaced or interior anchor cannot use the projection box as a substitute',()=>{
 const [src,view]=fixture();
 for(const p of [[30,58],[20,18],[30,47],[-10,10],[30,NaN]])
  assert.equal(rasterEdge123(src,view,p,0,0,3),undefined);
 assert.equal(rasterEdge123(null),undefined);
});

test('diagonal hatch marks cannot replace a missing side even with an intact extension',()=>{
 const args=fixture(),{width,data}=args[0];
 for(let y=51;y<112;y++){
  const k=4*(y*width+30);
  data.fill(255,k,k+3);
  for(let x=30;x<110;x++)if((x+y)%9===0){
   const j=4*(y*width+x);
   data.fill(0,j,j+3);
  }
 }
 assert.equal(rasterEdge123(...args),undefined);
});
