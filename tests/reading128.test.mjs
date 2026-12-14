import {focus128} from '../mcp/vision/focus128.mjs';
import {joint128} from '../mcp/vision/joint128.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {assign128,detect128,opposing128} from '../mcp/vision/opposing128.mjs';
import {fineHeads128,crossing128} from '../mcp/vision/overall128.mjs';
import {detail128} from '../mcp/vision/detail128.mjs';
import {local127} from '../mcp/vision/local127.mjs';
import {reconcile128} from '../mcp/vision/local128.mjs';

function raster(vertical=false){
 const src={width:160,height:160,data:new Uint8Array(160*160*4).fill(255)};
 const ink=(u,v,d=1)=>{
   const k=4*(vertical?v+160*u:u+160*v);
   src.data.fill(Math.round(255*(1-d)),k,k+3);
 };
 const heads=(left=52,right=68,y=31)=>{
   for(const [tip,dir] of [[left,-1],[right,1]]){
     for(let n=0;n<=24;n++){
       const w=n>15?0:Math.floor(n/3);
       for(let v=-w;v<=w;v++)ink(tip+n*dir,y+v);
     }
   }
 };
 const label={id:'test',box:vertical?[20,20,23,90]:[20,20,90,23],rotation:vertical?90:0};
 return {src,ink,heads,label};
}
function sheet(){
 return {dimensions:{links:[],ambiguous:['test']},material:{views:[{id:'v',box:[18,53,108,60]}]},roles:{views:[{id:'v',axes:['X','Y']}]}};
}
test('128 opposing tips work in both orientations and never create a nominal',()=>{
 for(const vertical of [false,true]){
   const {src,heads,label}=raster(vertical);heads();
   const r=detect128(src,label);
   assert.deepEqual(r.points,vertical?[[31,52],[31,68]]:[[52,31],[68,31]]);
 }
 const {src,heads,label}=raster();heads();
 const s=sheet();opposing128(src,[label],s,'detect');assert.equal(s.dimensions.links.length,0);
 opposing128(src,[label],s,'assign');
 assert.deepEqual(s.dimensions.ambiguous,['test']);
 assert.equal(s.dimensions.links[0].status,'review');assert.equal(s.dimensions.links[0].nominal_mm,null);
 opposing128(src,[label],s,'assign');assert.equal(s.dimensions.links.length,1);
});
test('128 reject hatch, strokes in text, unresolved spacing, adjacent pairs and detached tail',()=>{
 for(const type of ['hatch','text','tiny','multiple','tail']){
   const {src,heads,ink,label}=raster();
   if(type==='tiny')heads(52,54);
   if(type==='multiple'){heads(40,52);heads(86,98)}
   if(type==='tail'){heads();for(let i=16;i<=24;i++)ink(52-i,31,0)}
   if(type==='hatch')for(let x=22;x<98;x+=5)for(let y=20;y<43;y++)ink(x+y-20,y);
   if(type==='text')for(let x=22;x<98;x+=8)for(let y=22;y<39;y++)if(y===22||y===30||y===38)for(let k=0;k<6;k++)ink(x+k,y);else ink(x,y);
   assert.equal(detect128(src,label),undefined,type);
 }
});
test('128 reject competing views, a held tolerance frame and duplicate caption windows',()=>{
 const {src,heads,label}=raster();heads();const pair=detect128(src,label),s=sheet();
 s.material.views.push({id:'other',box:[18,55,108,50]});
 assert.equal(assign128(s,label,pair),undefined);s.material.views.pop();
 s.dimensions.frame_review=[{label_id:'test'}];assert.equal(assign128(s,label,pair),undefined);
 s.dimensions.frame_review=[];opposing128(src,[label,{...label,id:'b'}],s,'assign');
 assert.equal(s.dimensions.links.length,0);
});
test('128 require bilateral growth and stable stem in an antialiased shaft',()=>{
 const {src,ink}=raster(),points=[[24,50],[100,50]];
 for(let u=24;u<=100;u++)ink(u,50);
 for(const [u] of points)for(let y=43;y<=57;y++)ink(u,y);
 assert.equal(fineHeads128(src,points),undefined);
 for(const [u] of points){
   const dir=u===24?1:-1;
   for(const [k,m] of [.6,.9,1.2,1.55,1.3].entries()){
     ink(u+(k+2)*dir,50,Math.min(m,1));ink(u+(k+2)*dir,49,Math.max(0,m-1));
   }
 }
 assert.equal(fineHeads128(src,points).length,2);
 for(let x=34;x<38;x++)ink(x,49);
 assert.equal(fineHeads128(src,points),undefined);
});
test('128 crossing beyond the text area remains a veto',()=>{
 const {src,ink}=raster(),points=[[24,50],[100,50]],box=[50,42,20,16];
 for(let y=43;y<=57;y++)ink(60,y);
 assert.equal(crossing128(src,points,box),false);
 for(let y=37;y<=63;y++)ink(60,y);
 assert.equal(crossing128(src,points,box),true);
});
test('128 unresolved tips request original detail without assigning length or axis',()=>{
 const {src,ink}=raster(),s=sheet();
 for(let v=46;v<=54;v++){ink(72,v);ink(73,v)}
 for(const dir of [-1,1])for(const [k,m] of [.45,.78,1.1,1.45].entries()){
   const u=(dir<0?72:73)+dir*(k+1);ink(u,50,Math.min(1,m));ink(u,49,Math.max(0,m-1));
 }
 detail128(src,[{id:'a',box:[46,42,12,9],rotation:0}],s);
 assert.equal(s.dimensions.detail128.review_only,true);
 assert.equal(s.dimensions.detail128.requests.length,1);assert.deepEqual(s.dimensions.links,[]);
});
test('128 one row cannot accept a branch, inverted joint or non-linear reading',()=>{
 const row=(label_id,a,b,y)=>({label_id,view_id:'v',anchors:[[a,y],[b,y]]});
 const items=[row('a',10,30,30),row('b',30,60,30),row('t',10,60,48)];
 const geometry=()=>local127({local122:{local_links:items}});
 const review={chains:[{total_id:'t',part_ids:['a','b']}],rows:items.map((x,n)=>({...x,
   kind:'linear',codes:[],anchors_px:x.anchors,bases:[['x','y'],['y','z'],['x','z']][n]}))};
 const check=()=>reconcile128(geometry(),review).chains;
 assert(check()[0].consistent);
 review.rows[1].kind='diameter';assert(!check()[0].consistent);review.rows[1].kind='linear';
 review.rows[1].bases.reverse();assert(!check()[0].consistent);
 items.push(row('branch',30,44,30));assert.deepEqual(check(),[]);
});

test('128 retain the question when the joint is not independently closed or on another row',()=>{
 const l=(label_id,a,b,y=34)=>({view_id:'v',label_id,anchors:[[a,y],[b,y]]});
 for(const close of [true,false]){
   const links=[l('left',12,52),l('right',51,82)];
   if(close)links.push(l('all',12,82,55));
   const d={local122:{local_links:links},detail128:{requests:[
     {label_id:'near',focus_px:[52,35]},{label_id:'away',focus_px:[52,45]}]}};
   d.local127=local127(d);joint128(d);
   assert.deepEqual(d.detail128.requests.map(x=>x.label_id),close?['away']:['near','away']);
   if(close)assert.deepEqual(d.joint128.held[0].joint,['left','right']);
 }
});

test('128 trim only a centered glyph isolated from both heads by whitespace',()=>{
 for(const vertical of [false,true]){
   const {src,ink,heads,label}=raster(vertical);heads();
   const r=detect128(src,label),crops=new Map();
   const d={links:[{origin:'opposing128',label_id:label.id,anchors:r.points}]};
   label.reading_box120=vertical?[20,36,23,48]:[36,20,48,23];
   const focus=()=>focus128(src,[label],d,crops);
   focus();assert.equal(crops.size,0);
   for(let v=24;v<39;v++)for(let u=57;u<=63;u++)ink(u,v);
   focus();assert.deepEqual(crops.get(label.id),vertical?[20,53,23,15]:[53,20,15,23]);
   crops.clear();ink(53,31);focus();assert.equal(crops.size,0);
 }
});
