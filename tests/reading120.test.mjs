import test from 'node:test';
import assert from 'node:assert/strict';
import {reading120,reviewFrames120} from '../mcp/vision/reading120.mjs';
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

test('an extended shelf needs text in the gap and a leader',()=>{
 const {src,dot}=sheet();
 const labels=[{id:'L1',box:[20,30,56,20]},{id:'L2',box:[74,30,44,20]},{id:'L3',box:[121,30,47,20]}];
 for(let x=20;x<193;x++)dot(x,48);
 for(let i=1;i<15;i++)dot(20-i,48+i);
 const callouts=ls=>reading120(src,ls,'chain').filter(l=>l.review120==='shared_leader');
 assert.equal(callouts([labels[0],labels[2]]).length,0);
 assert.deepEqual(callouts(labels).map(l=>l.box),[[20,30,148,20]]);
});
test('a single tall digit in a square neighbourhood does not justify rotation',()=>{
 const {src,dot}=sheet();
 for(let y=44;y<63;y++)for(let x=51;x<59;x++)dot(x,y);
 const labels=[{id:'L1',rotation:90,box:[40,38,29,30]}];
 const [l]=reading120(src,labels,'aligned');
 assert.equal(l.rotation,0);
 assert.equal(labelCrop(src,l).rotation,l.rotation);
 const [tall]=reading120(src,[{...labels[0],box:[44,38,21,30]}],'aligned');
 assert.equal(tall.rotation,90);
 assert.equal(labelCrop(src,tall).rotation,tall.rotation);
});

test('a tolerance symbol requires closed adjacent cells, retaining the value crop',async()=>{
 const {frame120}=await import('../mcp/vision/frame120.mjs');
 const {src,dot}=sheet();
 const value=[68,48,26,20];
 for(let x=20;x<=100;x++){dot(x,38);dot(x,78)}
 for(let y=38;y<=78;y++){dot(60,y);dot(100,y)}
 for(let i=0;i<15;i++){
   dot(32+i,51);dot(32+i,65);dot(32,51+i);dot(46,51+i);
 }
 assert.equal(frame120(src,value),undefined);
 for(let y=38;y<=78;y++)dot(20,y);
 assert.deepEqual(frame120(src,value),[29,48,65,21]);
});
test('a lone marker does not suffice without opposing collinear shafts',()=>{
 const {src,dot}=sheet(),box=[20,30,100,40];
 for(let x=48;x<70;x++)if(x<57||x>60)for(let y=40;y<59;y++)dot(x,y);
 for(let i=0;i<26;i++){dot(84+i,35+i);dot(84+i,49)}
 assert.equal(focus120(src,box,false,'stubs'),undefined);
 for(let i=0;i<37;i++)dot(i,49);
 assert.deepEqual(focus120(src,box,false,'stubs'),[46,38,26,23]);
});

test('boxed values cannot supply overall anchors, including after a numeric reading',()=>{
 const dims={links:[{label_id:'L1',kind:'overall',nominal_mm:.1},{label_id:'L2',kind:'overall'}],ambiguous:[]};
 const labels=[{id:'L3',value_label:'L1',review120:'frame_context'},{id:'L4',value_label:'L2',review120:'reading_context'}];
 const safe=reviewFrames120(dims,labels);
 assert.deepEqual(safe.links,[dims.links[1]]);
 assert.deepEqual(safe.ambiguous,['L1']);
 assert.equal(safe.frame_review[0].context_id,'L3');
 assert.equal(dims.links.length,2);
 assert.equal(reviewFrames120(dims,[]),dims);
});

test('a competing overall on the same span needs independent verification',()=>{
 const item={label_id:'L1',axis:'X',view_id:'P2',span_px:500,kind:'overall'};
 const links=[item,{...item,label_id:'L2',span_px:497},{...item,label_id:'L3',axis:'Y'},
    {...item,label_id:'L4',view_id:'P3'},{...item,label_id:'L5',kind:'step'},{...item,label_id:'L6',span_px:450}];
 const labels=[{review120:'frame_context',value_label:'L1',id:'L7'}];
 const safe=reviewFrames120({links,ambiguous:[]},labels,true);
 assert.deepEqual(safe.links,links.slice(2));
 assert.deepEqual(safe.ambiguous,['L1','L2']);
 assert.equal(safe.alternate_review[0].conflict_with,'L1');
});
