import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {layers,render} from '../mcp/vision/layers.mjs';
const {PNG}=createRequire(new URL('../mcp/package.json',import.meta.url))('pngjs');

function drawing(){
 const src=new PNG({width:160,height:140});src.data.fill(255);
 const g={views:[{id:'V1',box:[0,0,160,140],kind_hint:'possible_section'}],segments:[],circles:[],arcs:[]};
 const dot=(x,y)=>src.data.fill(0,(y*src.width+x)*4,(y*src.width+x)*4+3);
 function line(x,y,u,v,pixels=true){
  const length=Math.hypot(u-x,v-y);
  if(pixels)for(let t=0;t<=length;t+=.25)dot(Math.round(x+(u-x)*t/length),Math.round(y+(v-y)*t/length));
  const a={id:'S'+g.segments.length,axis:x===u?'y':y===v?'x':'oblique',a:[x,y],b:[u,v],length};
  g.segments.push(a);return a;
 }
 function rectangle(x,y,u,v){
  line(x,y,u,y);line(u,y,u,v);line(x,v,u,v);line(x,y,x,v);
 }
 return {src,g,line,dot,rectangle};
}

test('Paper connectivity separates nested contours, a concave profile and an open stroke',()=>{
 const {src,g,line,rectangle}=drawing();
 line(30,25,130,25);line(130,25,130,48);line(57,48,130,48);line(57,48,57,114);
 line(30,114,57,114);line(30,25,30,114);
 rectangle(37,60,49,96);
 line(85,85,130,85); // Inside view bounds only
 line(64,5,101,5); // Near the edge does not mean exterior
 line(70,37,116,37); // Same connected paper region on both sides
 const a=layers(src,g,[]);
 assert.deepEqual(a.segments.map(s=>s.layer),[...Array(6).fill('outer'),...Array(4).fill('inner'),...Array(3).fill('uncertain')]);
 assert.equal(a.views[0].kind_hint,'view_or_table');
 assert.equal(g.views[0].kind_hint,'possible_section');
});

test('Duplicate Hough detections on wide edges do not count as a hatch',()=>{
 const {src,g,line}=drawing();
 for(let dy=0;dy<20;dy++)line(35,22+dy,99,86+dy);
 const a=layers(src,g,[]);
 assert.equal(a.segments.some(s=>s.layer==='hatch'),false);
 assert.equal(a.views[0].kind_hint,'view_or_table');
});

test('A repeating hatch of distinct strokes survives duplicate fits',()=>{
 const {src,g,line}=drawing();
 for(let i=0;i<5;i++){
  const y=15+i*12;
  line(25,y,77,y+52);line(26,y,78,y+52);
 }
 const a=layers(src,g,[]);
 assert.ok(a.segments.every(s=>s.layer==='hatch'));
 assert.equal(a.views[0].kind_hint,'possible_section');
});

test('Uncertain curved ink survives cleaning, and a fitted hidden line does not fill white gaps',()=>{
 const {src,g,line,dot}=drawing();
 line(20,32,128,32,false);
 for(let i=20;i<128;i+=12)for(let j=0;j<6;j++)dot(i+j,32);
 line(54,112,80,112);
 dot(30,44);
 const a=layers(src,g,[]);
 assert.deepEqual(a.segments.map(s=>s.layer),['hidden','uncertain']);
 const [raw,clean,overlay]=render(src,a).map(r=>PNG.sync.read(Buffer.from(r.png,'base64')));
 assert.deepEqual(clean.data,raw.data);
 const pixel=(img,x,y)=>[...img.data.slice((y*img.width+x)*4,(y*img.width+x)*4+4)];
 assert.deepEqual(pixel(overlay,28,32),[255,255,255,255]);
 assert.deepEqual(pixel(overlay,60,112),[90,90,90,255]);
 assert.deepEqual(pixel(clean,30,44),[0,0,0,255]);
});

test('A table sharing the view is not a contour and nearby part edges remain visible',()=>{
 const {src,g,line,rectangle}=drawing();
 rectangle(28,12,104,41);
 line(20,64,20,124);
 for(let i=0;i<5;i++)line(20,64+15*i,137,64+15*i);
 const labels=Array.from({length:8},(_,i)=>({id:'L'+i,box:[35+i%2*52,67+Math.floor(i/2)*15,12,8]}));
 const a=layers(src,g,labels);
 assert.ok(a.segments.slice(0,4).every(s=>s.layer==='outer'));
 assert.ok(a.segments.slice(4).every(s=>s.layer==='uncertain'));
});

test('Closed rings are nested. A gap in the original is not ink, even with a full circle fit',()=>{
 const {src,g,dot}=drawing();
 for(const radius of [23,45]){
  for(let i=0;i<1500;i++){
   const t=i*Math.PI/750;
   dot(Math.round(80+radius*Math.cos(t)),Math.round(70+radius*Math.sin(t)));
  }
  g.circles.push({center:[80,70],radius});
 }
 const a=layers(src,g,[]);
 assert.deepEqual(a.circles.map(c=>c.layer),['inner','outer']);
 for(let y=62;y<=78;y++)src.data.fill(255,(y*src.width+119)*4,(y*src.width+130)*4);
 const open=layers(src,g,[]);
 assert.equal(open.circles[1].layer,'uncertain');
 // Also exercise a stale full-circle hypothesis against the image with a gap.
 for(const geometry of [a,open]){
  for(const r of render(src,geometry)){
   const img=PNG.sync.read(Buffer.from(r.png,'base64'));
   for(let j=0;j<src.data.length;j+=4)if(src.data[j]===255){
    if(img.data[j]!==255||img.data[j+1]!==255||img.data[j+2]!==255)assert.fail('Painted a blank pixel on '+r.role);
   }
  }
 }
});
