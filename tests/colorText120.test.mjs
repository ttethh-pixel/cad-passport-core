import test from 'node:test';
import assert from 'node:assert/strict';
import {colorText120} from '../mcp/vision/colorText120.mjs';

function page(){
 const width=240,height=160,data=new Uint8ClampedArray(width*height*4).fill(255);
 const dot=(x,y,c)=>data.set(c,4*(x+y*width));
 function pair(x,y,c,vertical=false){
  for(const offset of [0,6])for(let j=0;j<7;j++)for(let i=0;i<4;i++){
   if(i!==0&&i!==3&&j%3)continue;
   if(vertical)dot(x+j,y+i+offset,c);
   else dot(x+i+offset,y+j,c);
  }
 }
 return {src:{width,height,data},pair,dot};
}

test('separate adjoining annotations of different hues, preserving source and existing boxes',()=>{
 const {src,pair,dot}=page();
 const colors=[[160,10,120,255],[0,100,180,255],[250,170,10,255],[120,230,130,255]];
 colors.forEach((color,i)=>pair(12+16*i,18,color));
 for(let x=0;x<100;x++)dot(x,25,[0,0,0,255]);
 pair(110,50,colors[2],true);
 const labels=[{box:[10,16,64,12]},{box:[11,17,12,9]}];
 const before=structuredClone({src,labels});
 assert.deepEqual(colorText120(src,labels),[
  {box:[27,17,12,9],rotation:0},{box:[43,17,12,9],rotation:0},
  {box:[59,17,12,9],rotation:0},{box:[109,49,9,12],rotation:90}
 ]);
 assert.deepEqual({src,labels},before);
});

test('reject lines, faint noise, neutral and transparent ink',()=>{
 const {src,pair,dot}=page();
 pair(10,8,[0,0,0,255]);pair(42,66,[255,0,0,0]);pair(90,12,[236,240,234,255]);
 for(let i=0;i<35;i++)for(let j=0;j<2;j++){
  dot(15+i,85+j,[255,0,0,255]);dot(66+j,40+i,[0,255,0,255]);
  dot(100+i,50+i+j,[0,0,255,255]);
 }
 assert.deepEqual(colorText120(src),[]);
});

test('clip edges, skip dense colour and invalid data',()=>{
 const {src,pair}=page();
 pair(0,0,[0,110,255,180]);
 assert.deepEqual(colorText120(src),[{box:[0,0,11,8],rotation:0}]);
 for(let i=0;i<src.data.length;i+=4)src.data[i]=0;
 assert.deepEqual(colorText120(src),[]);
 assert.deepEqual(colorText120(null),[]);
 assert.deepEqual(colorText120({...src,width:123}),[]);
});
