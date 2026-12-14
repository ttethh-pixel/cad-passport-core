import {colourLink121} from '../mcp/vision/colourLink121.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {paired121,revise121} from '../mcp/vision/shaft121.mjs';

const views=[{id:'P',axes:['X','Z'],box:[20,55,160,80]}];
function fixture({cross=true,right=true,faint=false,vertical=false}={}){
 const width=210,height=210,data=new Uint8Array(width*height*4).fill(255);
 function dot(u,v){
  const k=4*(vertical?v+width*u:u+width*v);
  data.fill(faint?200:0,k,k+3);
 }
 for(const s of [-1,1]){
  const tip=100+s*80;
  if(cross)for(let v=30;v<=56;v++)dot(tip,v);
  for(let j=0;j<=60;j++)dot(tip-s*j,40);
  if(right||s<0)for(let j=1;j<=14;j++)for(let k=-Math.floor(j/3);k<=Math.floor(j/3);k++)dot(tip-s*j,40+k);
 }
 const box=vertical?[30,87,20,26]:[87,30,26,20];
 const label={id:'L1',rotation:vertical?90:0,box,reading_box120:box};
 return {src:{width,height,data},label};
}
test('interrupted shafts require two arrows and witnesses, including on vertical views',()=>{
 for(const opts of [{cross:false},{right:false},{faint:true}]){
   const {src,label}=fixture(opts);
   assert.equal(paired121(src,label,views),undefined);
 }
 const {src,label}=fixture({faint:true});
 const link=paired121(src,label,views,true);
 assert.deepEqual(link.anchors,[[20,40],[180,40]]);
 assert.equal(link.kind,'overall');
 assert.equal(link.status,'review');
 assert.equal(paired121(src,label,views.concat(views),true),undefined);
 const vert=fixture({vertical:true});
 const v=paired121(vert.src,vert.label,[{...views[0],box:[55,20,80,160]}]);
 assert.equal(v.axis,'Z');
 assert.deepEqual(v.anchors,[[40,20],[40,180]]);
});
test('retain reviewed dimensions, blocked frames and unrelated links',()=>{
 const {src,label}=fixture();
 const sheet={material:{views},roles:{views},dimensions:{links:[]}};
 revise121(src,[label],sheet,'off');
 assert.deepEqual(sheet.dimensions,{links:[]});
 sheet.dimensions.frame_review=[{label_id:'L1'}];
 revise121(src,[label],sheet,'combined');
 assert.equal(sheet.dimensions.links.length,0);
 const mark={label_id:'L1',kind:'step',nominal_mm:11};
 sheet.dimensions={links:[mark]};
 revise121(src,[label],sheet,'combined');
 assert.deepEqual(sheet.dimensions.links,[mark]);
});

test('only one oriented caption can inherit a rejected aggregate box',()=>{
 const old={label_id:'L1',box:[35,60,30,35],axis:'X',view_id:'P1',anchors:[[15,90],[85,90]],kind:'overall'};
 const hint={id:'L2',review120:'colour_component',box:[40,80,20,10],rotation:0};
 const sheet={dimensions:{review121:[old],links:[]}};
 colourLink121([hint,{...hint,id:'L3'}],sheet);
 assert.equal(sheet.dimensions.links.length,0);
 colourLink121([{...hint,rotation:90}],sheet);
 assert.equal(sheet.dimensions.links.length,0);
 colourLink121([hint,{...hint,id:'L4',box:[40,63,20,10]}],sheet);
 assert.deepEqual(sheet.dimensions.links.map(l=>l.label_id),['L2']);
 assert.equal(sheet.dimensions.links[0].status,'review');
 assert.equal(old.label_id,'L1');
});
