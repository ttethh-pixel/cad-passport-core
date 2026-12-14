import test from 'node:test';
import assert from 'node:assert/strict';
import {axes136} from '../mcp/vision/axes136.mjs';

function drawing({noRing,noCross,solid,unpaired,phase,concentric,conditional,rotate=false}={}){
 const width=240,height=240,data=new Uint8Array(width*height*4).fill(255);
 const mark=(x,y)=>{
  const p=4*(rotate?y+x*width:x+y*width);
  data[p]=0;data[p+1]=0;data[p+2]=0;
 };
 const center=[70,175];
 const ring=r=>{
  for(let p=0;p<720;p++){
   const a=p*Math.PI/360;
   mark(Math.round(center[0]+r*Math.cos(a)),Math.round(center[1]+r*Math.sin(a)));
  }
 };
 if(!noRing)ring(15);
 if(concentric)ring(24);
 if(!noCross)for(let k=-17;k<=17;k++){mark(70,175+k);mark(70+k,175)}
 for(let y=22;y<=68;y++){
  if(solid||y%10<6)mark(55,y);
  if(!unpaired&&(solid||(y+(phase?4:0))%10<6))mark(85,y);
 }
 for(let y=80;y<=104;y++)mark(70,y);
 const label_id='value',view_id='profile';
 const axis='X',pos=(x,y)=>rotate?[y,x]:[x,y];
 const box=([x,y,w,h])=>[...pos(x,y),...pos(w,h)];
 const sheet={
  roles:{views:[{id:view_id,role:'front',axes:rotate?['Z','X']:['X','Z']},{id:'other',role:'plan',axes:rotate?['Y','X']:['X','Y']}]},
  material:{views:[{id:view_id,box:box([15,20,180,51])},{id:'other',box:box([15,135,180,100])}]},
  dimensions:{ambiguous:[],links:[{label_id,view_id,axis,kind:'step',anchors:[pos(15,104),pos(70,104)],arrow_evidence:[{},{}]}],
   datums123:[{label_id,view_id,axis,status:'review',...(conditional&&{conditional126:'held'}),
    from:'outer',to:'unknown',evidence:[{kind:'outer',point_px:pos(15,104)},{kind:'unknown',source:'unverified_support',point_px:pos(70,104)}]}]}
 };
 return [{width,height,data},sheet];
}

for(const rotate of [false,true])test('verify two coherent hidden sides and a marked projected circle, rotate='+rotate,()=>{
 const [src,sheet]=drawing({rotate});
 const old=structuredClone(sheet.dimensions.datums123[0]);
 axes136(src,sheet);
 const result=sheet.dimensions.datums123[0];
 assert.equal(result.to,'axis');
 assert.equal(result.status,'review');
 assert.equal(result.evidence[1].source,'projected_dashed_pair136');
 assert.deepEqual(result.evidence[0],old.evidence[0]);
 const once=structuredClone(sheet);
 axes136(src,sheet);
 assert.deepEqual(sheet,once);
});
for(const key of ['noRing','noCross','solid','unpaired','phase','concentric','conditional'])
 test('leave support unknown for '+key,()=>{
  const [src,sheet]=drawing({[key]:true});
  const before=structuredClone(sheet);
  axes136(src,sheet);
  assert.deepEqual(sheet,before);
 });
