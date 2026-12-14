import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {ring129,tangents129} from '../mcp/vision/tangents129.mjs';
import {apex129} from '../mcp/vision/apex129.mjs';
import {align129,compare129} from '../mcp/vision/align129.mjs';

function fixture(r=60,x=17,y=26,kind='ring'){
 const side=2*r+1,width=x+side+48,height=y+side+56;
 const data=Buffer.alloc(width*height*4,255);
 for(let u=0;u<width;u++)for(let v=0;v<height;v++){
   const h=u-x-r,k=v-y-r;
   const rho=Math.hypot(h,kind==='ellipse'?1.2*k:k);
   const sq=Math.max(Math.abs(h),Math.abs(k));
   let on=Math.abs(rho-r)<1.35;
   if(kind==='arc'&&h>0&&k<0)on=false;
   if(kind==='disk')on=rho<=r;
   if(kind==='cross')on=h===0||k===0;
   if(kind==='box')on=Math.abs(sq-r)<2;
   if(kind==='grid')on=h%8===0||k%8===0;
   if(on)data.fill(0,4*(v*width+u),4*(v*width+u)+3);
 }
 return {src:{width,height,data},box:[x,y,side,side]};
}

test('129 independent scale, translation, drawing IDs and orthogonal orientations',()=>{
 for(const r of [43,65,87,111,161,193])for(const [x,y] of [[10,12],[47,61]])for(const i of [0,1]){
   const {src,box}=fixture(r,x,y),j=1-i;
   const tag='candidate-'+String(r+x+y+i);
   const anchors=[0,1].map(k=>{
     const p=[x,y];p[i]+=k*2*r;p[j]+=2*r+23;return p;
   });
   const l={kind:'overall',label_id:tag,view_id:tag,anchors,arrow_evidence:[true,true],
      witness122:{ends:[0,1].map(()=>({reason:'NO_OUTER_EDGE',gap:2,length:23}))}};
   const s={dimensions:{links:[l],ambiguous:[]},material:{views:[{id:tag,box}]}};
   const labels=[{id:tag,reading_box120:[x+r,y+r,13,11]}];
   tangents129(src,s,labels);
   assert.equal(l.status,'candidate');
   assert.deepEqual(l.supports.map(e=>e.coordinate_px),anchors.map(p=>p[i]));
   assert.equal(l.nominal_mm,undefined);
 }
});
test('129 reject incomplete contours, non-circular bounds and ruled frames',()=>{
 for(const kind of ['arc','ellipse','cross','box','grid']){
   const {src,box}=fixture(61,21,34,kind);assert.equal(ring129(src,box),undefined,kind);
 }
});
test('129 a circle alone never overrides a broken trace, ambiguity or one arrow',()=>{
 const {src,box}=fixture();
 for(const issue of ['broken','ambiguous','single','inside']){
   const l={kind:'overall',label_id:'a',view_id:'v',anchors:[[17,168],[137,168]],arrow_evidence:[true,true],
      witness122:{ends:[0,1].map(()=>({reason:'NO_OUTER_EDGE',gap:2,length:21}))}};
   if(issue==='broken')l.witness122.ends[1].reason='BROKEN_WITNESS';
   if(issue==='single')l.arrow_evidence[1]=false;
   if(issue==='inside')l.anchors[1][0]-=10;
   const s={dimensions:{links:[l],ambiguous:issue==='ambiguous'?['a']:[]},material:{views:[{id:'v',box}]}};
   tangents129(src,s,[{id:'a',reading_box120:[70,155,12,15]}]);assert(!l.witness122.verified,issue);
 }
});
test('129 refinement requires two linearly narrowing density profiles',()=>{
 for(const vertical of [false,true]){
   const src={width:90,height:90,data:Buffer.alloc(90*90*4,255)};
   const point=(a,b)=>vertical?[b,a]:[a,b];
   const tips=[point(28,42),point(52,42)];
   const ink=(a,b,d)=>{const [x,y]=point(a,b);src.data.fill(Math.round((1-d)*255),(x+y*90)*4,(x+y*90)*4+3)};
   for(const side of [0,1]){
     for(let t=0;t<5;t++)for(let k=-2;k<=2;k++)ink((side?52:28)+(side?1:-1)*t,42+k,(.8+t*.6)/5);
     if(!side)assert(!apex129(src,tips));
   }
   assert.deepEqual(apex129(src,tips).anchors,[point(29,42),point(51,42)]);
   ink(29,42,1);assert(!apex129(src,tips));
 }
});
test('129 mirrored, duplicated and centered intervals are never evidence for a signed axis',()=>{
 const a={label_id:'a',view_id:'A',anchors:[[15,4],[32,4]]},b={label_id:'b',view_id:'B',anchors:[[80,130],[97,130]]};
 const sheet={material:{views:[{id:'A',box:[6,20,101,36]},{id:'B',box:[6,77,101,36]}]},
    dimensions:{local122:{local_links:[a,b]}}};
 const evidence=align129(sheet);
 assert.equal(evidence.pairs[0].mapping,'reflected');
 const rows=[a,b].map((r,k)=>({...r,bases:k?['wall','left']:['left','wall'],codes:[],kind:'linear',possible_axis:'X',reported_mm:20}));
 const result=()=>compare129(evidence,{rows}).pairs[0].result;
 assert.equal(result(),'CONSISTENT');rows[1].reported_mm++;assert.equal(result(),'VALUE_CONFLICT');
 rows[1].bases.reverse();assert.equal(result(),'CHECK_BASES');
 sheet.dimensions.local122.local_links.push({...b,label_id:'c'});assert(!align129(sheet));
 sheet.dimensions.local122.local_links.pop();
 a.anchors=[[25,4],[87,4]];b.anchors=[[25,130],[87,130]];
 assert.equal(align129(sheet).pairs[0].mapping,'undetermined');
 assert(!a.axis&&!b.axis);
});
test('129 runtime vision rules do not import a benchmark, fixture labels or workstation paths',()=>{
 const folder=new URL('../mcp/vision/',import.meta.url);
 for(const f of fs.readdirSync(folder).filter(f=>/\.mjs$/.test(f))){
   const code=fs.readFileSync(new URL(f,folder),'utf8');
   const panel=JSON.parse(fs.readFileSync(new URL('../scripts/pilot-1.10.8/regions.json',import.meta.url)));
   for(const sheet of panel){
     assert(!code.includes(sheet.sha256),f);
     assert(!code.includes("'"+sheet.id+"'")&&!code.includes('"'+sheet.id+'"'),f);
   }
   assert.doesNotMatch(code,/scripts[\\/]pilot-|docs[\\/]results|[a-z]:\\\\Users\\\\|['"`]L\d+['"`]/i,f);
 }
});
