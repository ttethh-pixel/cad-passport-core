import test from 'node:test';
import assert from 'node:assert/strict';
import {colour122} from '../mcp/vision/colour122.mjs';

function drawing({vertical=false,heads=2,neutral=false,split=false,extra=0,transverse=true}={}){
 const width=150,height=150,data=new Uint8ClampedArray(width*height*4).fill(255);
 const transpose=([x,y,w,h])=>vertical?[y,x,h,w]:[x,y,w,h];
 function dot(x,y,r=0,g=r,b=r){
  data.set([r,g,b,255],4*(vertical?x*width+y:y*width+x));
 }
 for(let x=20;x<=112;x++)if(!split||x!==45)dot(x,35);
 for(const [k,x] of [20,112].entries()){
  if(transverse)for(let y=29;y<=46;y++)dot(x,y);
  if(k<heads)for(let i=3;i<=5;i++){
   dot(x+(k?-i:i),34,220);
   dot(x+(k?-i:i),36,215);
  }
 }
 for(let x=57;x<75;x+=3)for(let y=28;y<=33;y++)dot(x,y,20,neutral?20:125,neutral?20:240);
 const views=[{id:'V',box:transpose([20-extra,50,92+2*extra,48])}];
 const labels=[{id:'sample',box:transpose([55,26,22,10]),rotation:vertical?90:0}];
 const sheet={roles:{views:[{id:'V',axes:['X','Z']}]},material:{views},dimensions:{links:[]}};
 return [{width,height,data},labels,sheet];
}

test('subpixel heads give a review link only, with original inputs untouched',()=>{
 for(const vertical of [false,true]){
  const args=drawing({vertical}),before=structuredClone(args);
  const links=colour122(...args);
  assert.equal(links.length,1);
  const [link]=links;
  assert.deepEqual(link.anchors,vertical?[[35,20],[35,112]]:[[20,35],[112,35]]);
  assert.equal(link.axis,vertical?'Z':'X');
  assert.equal(link.kind,'overall');
  assert.equal(link.origin,'colour_shaft');
  assert.equal(link.status,'review');
  assert.equal(link.nominal_mm,null);
  assert.deepEqual(args,before);
 }
});

test('inset and broad reading window do not change the measured span',()=>{
 const args=drawing({extra:3}),label=args[1][0];
 label.reading_box120=label.box;
 label.box=[10,10,105,55];
 const [link]=colour122(...args);
 assert.equal(link.kind,'step');
 assert.equal(link.span_px,92);
});

test('reject neutral text, broken shafts, missing transverse witnesses or a missing head',()=>{
 for(const params of [{neutral:true},{heads:1},{heads:0},{split:true},{transverse:false}]){
  assert.deepEqual(colour122(...drawing(params)),[]);
 }
});

test('reject tied views and held frame or alternate labels',()=>{
 const [src,labels,sheet]=drawing();
 for(const name of ['frame_review','alternate_review']){
  assert.deepEqual(colour122(src,labels,{...sheet,dimensions:{[name]:[{label_id:'sample'}]}}),[]);
 }
 sheet.material.views.push({id:'other',box:[20,50,92,48]});
 sheet.roles.views.push({id:'other',axes:['X','Y']});
 assert.deepEqual(colour122(src,labels,sheet),[]);
 assert.deepEqual(colour122(null),[]);
});
