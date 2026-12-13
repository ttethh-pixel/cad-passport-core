import test from 'node:test';
import assert from 'node:assert/strict';
import {nominalPrompt117,nominals117} from '../mcp/vision/nominals117.mjs';

function fixture({chain=false,reverse=false,profile=false}={}){
 const width=920,height=560,data=new Uint8Array(width*height*4).fill(255),src={width,height,data};
 function dot(x,y){const k=(y*width+x)*4;data.fill(0,k,k+3);}
 function dim(x,z,y){
  for(let i=x;i<=z;i++)dot(i,y);
  for(const [u,sign] of [[x,1],[z,-1]]){
   for(let j=-9;j<=9;j++)dot(u,y+j);
   for(let j=1;j<=14;j++)for(let k=-Math.floor(j/3);k<=Math.floor(j/3);k++)dot(u+sign*j,y+k);
  }
 }
 dim(40,120,80);
 dim(chain?120:40,360,50);
 dim(540,600,80);
 dim(540,760,50);
 const yz=reverse?-1:1;
 const centers=[[-30,-20*yz],[30,-20*yz],[30,20*yz]];
 const body=profile?['profile',10,[[-50,-35],[50,-35],[50,35],[-50,35]]]:['block',100,70,10];
 const local={size:[100,70,10],ops:[body,...centers.map(([x,y])=>['hole',7.8,x+.1,y-.1])]};
 const views=[{id:'P',box:[40,220,400,280]},{id:'F',box:[40,120,400,40]},{id:'S',box:[540,120,280,40]}];
 const seed={origin:'sheet_rims',view:'P',frame:'plan',normal:'Z',family:'plate',
   preview:{views:{plan:{inner_rims:3,unmatched_rims:0}}}};
 const pair=(view,t)=>({view,kind:'through_bore',walls_px:[t-16,t+16],interval_px:[120,160]});
 const bores=centers.map(([x,y])=>({view:'P',center_px:[240+4*x,360-4*y],diameter_px:32,
  kind:'through_bore',evidence:[pair('F',240+4*x),pair('S',680+4*yz*y)]}));
 const sheet={roles:{layout:{status:'candidate',plan:'P',front:'F',side:'S',extent_px:[400,280,40]}},
  material:{views,bores},hypotheses:[seed]};
 const answer={size:[100,70,10],count:3,diameter:8,x:[chain?60:80,20],y:[15,55]};
 return {src,sheet,answer,seed,local,apply:()=>nominals117(sheet,seed,local,answer,4,src)};
}

test('nominal stations preserve only occupied X/Y combinations and the original draft',()=>{
 const {sheet,src,apply,local}=fixture();
 assert.ok(nominalPrompt117(sheet,src));
 const before=structuredClone(local),out=apply();
 assert.equal(out.evidence?.review_only,true);
 assert.deepEqual(out.ops,[local.ops[0],['hole',8,-30,-20],['hole',8,30,-20],['hole',8,30,20]]);
 assert.deepEqual(local,before);
});

test('chain dimensions, repeated station and a mirrored side view retain the same physical coordinates',()=>{
 const {apply,answer}=fixture({chain:true,reverse:true,profile:true});
 answer.x=['20','60,0'];
 const out=apply();
 assert.equal(out.evidence?.sign_y,-1);
 assert.deepEqual(out.ops.slice(1),[['hole',8,-30,20],['hole',8,30,20],['hole',8,30,-20]]);
});

test('reject scale, quantity, diameter, unit, missing station and inconsistent recorded nominal',()=>{
 for(const patch of [
  {size:[100,70,18]}, {size:[70,100,10]}, {size:[100,70]}, {diameter:12}, {diameter:'8 in'}, {unit:'in'},
  {count:4}, {x:[20,null]}, {x:[80,80]}, {x:[20]}, {y:[15,55,20]}, {y:[15,35]}
 ]){
  const {apply,answer,local}=fixture();
  Object.assign(answer,patch);
  assert.equal(apply(),local);
 }
 const {apply,sheet,local}=fixture();
 sheet.dimensions={links:[{kind:'overall',status:'candidate',axis:'Z',nominal_mm:10.1}]};
 assert.equal(apply(),local);
});

test('no task for a broken leader, wrong side, hidden floor, extra rim or unresolved layout',()=>{
 for(const invalidate of [
  f=>f.src.data.fill(255,4*920*36,4*920*65),
  f=>f.sheet.material.bores[0].evidence.pop(),
  f=>f.sheet.material.bores[0].evidence[1].interval_px[1]=144,
  f=>f.sheet.material.bores[0].kind='blind_bore',
  f=>f.sheet.material.conflicts=[{view:'P'}],
  f=>f.sheet.roles.layout.status='ambiguous',
  f=>f.seed.preview.views.plan.inner_rims++,
  f=>f.seed.family='flange'
 ]){
  const f=fixture();
  invalidate(f);
  assert.equal(nominalPrompt117(f.sheet,f.src),'');
  assert.equal(f.apply(),f.local);
 }
});

test('reject loss of a drill, shifted group, off-profile drill or incompatible operation',()=>{
 for(const invalidate of [
  f=>f.local.ops.pop(),
  f=>f.local.ops[1]=f.local.ops[2],
  f=>f.local.ops[1][2]+=3,
  f=>f.local.ops[0][2]=[[-50,-35],[50,-35],[50,35],[0,35],[0,-25],[-50,-25]],
  f=>f.local.ops[1]=['blind',8,-30,-20,4,'max']
 ]){
  const f=fixture({profile:true});
  invalidate(f);
  assert.equal(f.apply(),f.local);
 }
});

test('a floating chain without any dimension to the stock cannot establish a datum',()=>{
 const f=fixture({chain:true});
 f.src.data.fill(255,4*920*65,4*920*100);
 assert.equal(nominalPrompt117(f.sheet,f.src),'');
 assert.equal(f.apply(),f.local);
});
