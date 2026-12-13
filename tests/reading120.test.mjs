import test from 'node:test';
import assert from 'node:assert/strict';
import {reading120} from '../mcp/vision/reading120.mjs';
import {labelCrop} from '../mcp/vision/regions.mjs';
import {focus120} from '../mcp/vision/focus120.mjs';

function sheet(){
 const width=200,height=130,data=Buffer.alloc(width*height*4,255);
 const dot=(x,y,v=0)=>data.set([v,0,0,255],(x+y*width)*4);
 return {src:{width,height,data},dot};
}
test('a shelf alone, interrupted shelf or incompatible rows cannot group labels',()=>{
 const {src,dot}=sheet(),labels=[{id:'L1',box:[20,30,70,20]},{id:'L2',box:[88,30,70,20]}];
 for(let x=20;x<158;x++)if(x!==92)dot(x,48);
 for(let i=1;i<13;i++)dot(20-i,48+i);
 assert.deepEqual(reading120(src,labels,'callout'),labels);
 dot(92,48);
 const out=reading120(src,labels,'callout');
 assert.deepEqual(out.slice(0,2),labels);
 assert.deepEqual(out[2].reading_box120,[20,30,138,20]);
 assert.equal(out[2].id,'L3');
 assert.equal(reading120(src,[labels[0],{box:[88,37,70,20]}],'callout').length,2);
 for(let i=1;i<13;i++)src.data.fill(255,4*(20-i+(48+i)*200),4*(21-i+(48+i)*200));
 assert.deepEqual(reading120(src,labels,'callout'),labels);
});
test('unambiguous colour transfers orientation, preserving anchor and explicit manual crop',()=>{
 const {src,dot}=sheet();
 for(let j=0;j<7;j++)for(let i=0;i<4;i++)if(!i||i===3||!(j%3)){
   dot(51+j,41+i,180);dot(51+j,47+i,180);
 }
 const label={id:'L1',box:[50,40,10,12]};
 const [l]=reading120(src,[label],'transfer');
 assert.equal(l.box,label.box);
 assert.equal(l.turn120,90);
 assert.deepEqual(labelCrop(src,l).crop,[50,40,9,12]);
 assert.equal(labelCrop(src,l,0).rotation,0);
 assert.notDeepEqual(labelCrop(src,l,0).crop,l.reading_box120);
 assert.deepEqual(reading120(src,[label,{...label,id:'L2'}],'transfer')[0],label);
 assert.equal(reading120(src,[label],'off')[0],label);
});
test('retain punctuation between markers and do not trim an unpaired component',()=>{
 const {src,dot}=sheet(),box=[20,30,100,30];
 function end(x){
   for(let i=0;i<21;i++){dot(x+i,35+i);dot(x+i,45)}
 }
 end(23);
 for(let i=0;i<9;i++)for(let j=0;j<15;j++)dot(65+i,38+j);
 dot(76,52);dot(76,53);
 assert.deepEqual(focus120(src,box,true),focus120(src,box));
 end(96);
 assert.deepEqual(focus120(src,box,true),[63,36,16,20]);
});
