import test from 'node:test';
import assert from 'node:assert/strict';
import {hidden127,opposite127,recover127} from '../mcp/vision/hidden127.mjs';
import {local127} from '../mcp/vision/local127.mjs';

function fixture(){
 const src={width:130,height:160,data:new Uint8Array(4*130*160).fill(255)};
 const ink=(x,y)=>src.data.fill(0,4*(y*130+x),4*(y*130+x)+3);
 const view={id:'A',box:[10,32,100,100],boundaries:[{axis:'y',layer:'hidden',id:'H',coordinate_px:30,interval_px:[40,123]}]};
 const draw=(pattern=()=>true)=>{for(let y=40;y<=123;y++)if(pattern(y))ink(30,y)};
 const arm=(y,dir)=>{for(let i=1;i<15;i++)ink(30+i*dir,y)};
 const shaft=()=>{for(let i=10;i<=27;i++)ink(30,i)};
 const check=(mode='combined',opposite)=>hidden127(src,view,[30,10],0,mode,opposite);
 return {src,view,ink,draw,arm,shaft,check};
}

test('127 equal hidden dashes require a witness and reject dot-dash, gaps and hatching',()=>{
 for(const [pattern,ok] of [[y=>y%12<9,true],[y=>y%24<12||y%24===16,false],[y=>y%12<9&&(y<63||y>88),false]]){
   const f=fixture();f.draw(pattern);assert.equal(f.check(),undefined);
   f.shaft();assert.equal(f.check()?.source,ok?'hidden_dashes':undefined);
   for(let k=40;k<=123;k++)if(k%6<2)f.ink(34,k);
   assert.equal(f.check(),undefined);
 }
});
test('127 one L and a T close the same stroke, two crosses or an isolated arm cannot',()=>{
 const f=fixture();f.draw();f.shaft();f.arm(40,1);assert.equal(f.check(),undefined);
 f.arm(123,1);assert.equal(f.check().source,'hidden_returns');
 f.arm(123,-1);assert.equal(f.check('corner'),undefined);
 assert.equal(f.check().source,'hidden_tee');
 f.arm(40,-1);assert.equal(f.check(),undefined);
});
test('127 independent opposing dimensions, same view, same interval and no ambiguity',()=>{
 const link=(id,y)=>({origin:'short_external',view_id:'A',label_id:id,axis:'Y',kind:'step',anchors:[[10,y],[30,y]],arrow_evidence:[true,true]});
 const l=link('u',10),r=link('v',150),f=fixture(),d={links:[l,r]};
 const match=()=>opposite127(l,d,f.view.box,0);
 assert.equal(match(),'v');
 f.draw();f.arm(40,1);f.arm(123,1);
 assert.equal(f.check(),undefined);assert.equal(f.check('combined',match()).path.opposite,'v');
 d.ambiguous=['v'];assert.equal(match(),undefined);
 d.ambiguous=[];r.anchors[1][0]+=4;assert.equal(match(),undefined);
 r.anchors[1][0]-=4;r.view_id='B';assert.equal(match(),undefined);
 r.view_id='A';d.links.push(link('w',151));assert.equal(match(),undefined);
});
test('127 never override an axis or a decided boundary and leave nominal and status intact',()=>{
 const f=fixture();f.shaft();f.draw(y=>y%12<9);
 const sheet={material:{views:[f.view]},dimensions:{links:[{label_id:'u',view_id:'A',axis:'X',kind:'step',anchors:[[30,10],[90,10]],nominal_mm:null}],datums123:[{label_id:'u',view_id:'A',status:'review',evidence:[{kind:'axis',source:'centerline',point_px:[30,10]},{kind:'outer',source:'boundary',point_px:[90,10]}]}]}};
 const before=structuredClone(sheet);recover127(f.src,sheet,'combined');assert.deepEqual(sheet,before);
 f.view.boundaries.push({...f.view.boundaries[0],layer:'axis'});
 assert.equal(f.check(),undefined);
});
test('127 local chain stays in one view and row with unique joints and never supplies an axis',()=>{
 const row=(id,l,r,y=10,view_id='v')=>({label_id:id,anchors:[[r,y],[l,y]],view_id});
 const items=[row('a',10,32),row('b',31,70),row('total',10,70,32),row('c',70,88,10,'other')];
 const review=()=>local127({local122:{local_links:items}});
 assert.equal(review().review_only,true);
 assert.deepEqual(review().groups[0].chains,[{total_id:'total',part_ids:['a','b']}]);
 assert.equal(review().groups[0].axis,undefined);
 items.push(row('alternative',10,40));assert.deepEqual(review().groups[0].chains,[]);
 items.pop();items[1].view_id='other';assert.deepEqual(review().groups[0].chains,[]);
 items.push(items[0]);assert.equal(review(),undefined);
});
