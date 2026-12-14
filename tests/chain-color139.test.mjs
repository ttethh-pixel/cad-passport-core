import assert from 'node:assert/strict';
import test from 'node:test';
import {colorChains139} from '../mcp/vision/chain-color139.mjs';

function fixture(){
 const width=360,height=260,data=new Uint8Array(width*height*4).fill(255);
 const ink=(x,y,c)=>data.set(c,4*(y*width+x));
 const black=[15,15,15,255],cyan=[100,255,255,255],white=[255,255,255,255];
 const stations=[100,150,200,260], top=90,bottom=160,y=50,z=200;
 const src={width,height,data};
 const h=(a,b,at,c)=>{for(let x=a;x<=b;x++)ink(x,at,c)};
 const v=(a,b,at,c)=>{for(let y=a;y<=b;y++)ink(at,y,c)};
 const wings=(a,b,at)=>{for(const row of [at-1,at+1]){h(a+5,a+8,row,black);h(b-8,b-5,row,black)}};
 h(100,260,top,cyan);h(100,260,bottom,cyan);
 v(top,bottom,100,cyan);v(top,bottom,260,cyan);
 h(100,260,y,black);h(100,260,z,black);
 for(const x of stations)v(y-2,top-1,x,black);
 for(const x of [100,260])v(bottom+1,z+2,x,black);
 for(let k=1;k<stations.length;k++)wings(stations[k-1],stations[k],y);
 wings(100,260,z);
 const label=(id,x,y)=>({id,box:[x-11,y-14,22,12],rotation:0});
 const labels=[label('p1',125,y),label('p2',175,y),label('p3',230,y),label('whole',180,z),label('nearby',130,z-19)];
 const sheet={caption138:{views:[{id:'view',box:[100,90,161,71]}],candidates:[{view_id:'view',caption_id:'name',source:'coloured_contour'}]},dimensions:{links:[]}};
 return {src,sheet,labels,h,v,white};
}
test('keeps only the connected local chain and the matching overall span',()=>{
 const {src,sheet,labels}=fixture();
 const [chain,...others]=colorChains139(src,sheet,labels);
 assert.equal(others.length,0);
 assert.equal(chain.review_only,true);
 assert.deepEqual(chain.stations_px,[100,150,200,260]);
 assert.deepEqual(chain.part_ids,['p1','p2','p3']);
 assert.equal(chain.total_id,'whole');
 assert.equal(chain.traces.length,chain.rows.length);
 assert(!chain.rows.some(r=>'nominal_mm' in r||'axis' in r));
});
test('rejects a missing support stroke and a line missing its arrow wings',()=>{
 for(const change of [
  ({v,white})=>v(63,81,150,white),
  ({h,white})=>{h(155,158,49,white);h(155,158,51,white)}
 ]){
  const f=fixture();change(f);
  assert.deepEqual(colorChains139(f.src,f.sheet,f.labels),[]);
 }
});
test('refuses ambiguous text proposals and missing caption linkage',()=>{
 const {src,sheet,labels}=fixture();
 const ambiguous=[...labels,{...labels[0],id:'alternate',box:[119,41,22,9]}];
 assert.deepEqual(colorChains139(src,sheet,ambiguous),[]);
 assert.deepEqual(colorChains139(src,sheet,[...labels,{id:'another-width',box:[119,186,22,12],rotation:0}]),[]);
 sheet.caption138.candidates=[];
 assert.deepEqual(colorChains139(src,sheet,labels),[]);
});
