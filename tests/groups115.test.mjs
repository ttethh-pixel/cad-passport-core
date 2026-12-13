import test from 'node:test';
import assert from 'node:assert/strict';
import {groups115} from '../mcp/vision/groups115.mjs';

const stock=['block',48,32,10],bad=['hole',4,38,21];
const pocket=['pocket',3,[[-4,-3],[4,-3],[4,3],[-4,3]],'max'];
const boss=['boss',2,[[-5,-12],[5,-12],[5,-8],[-5,-8]],'min'];
const holes=[['hole',4,16,4],['hole',4,-16,4]];
function sheet(){
 const seed={origin:'sheet_rims',family:'plate',frame:'plan',view:'P',size_px:[480,320,100],
  ops_px:[['block',480,320,100],['hole',40,160,40],['hole',40,-160,40]],
  preview:{views:{plan:{id:'P',score:.97,inner_rims:2,unmatched_rims:0},front:{id:'F',score:1},side:{id:'S',score:.99}}}};
 const bores=[440,120].map(x=>({view:'P',kind:'through_bore',center_px:[x,260],diameter_px:40,
  evidence:['F','S'].map(view=>({view,kind:'through_bore'}))}));
 return {roles:{layout:{status:'candidate',plan:'P',front:'F',side:'S'}},hypotheses:[seed],
  material:{views:[{id:'P',box:[40,140,480,320]},{id:'F',box:[40,10,480,100]}],bores}};
}
test('repair an isolated group without replacing stock, moving additions or mutating the original',()=>{
 const plan={ops:[stock,pocket,bad,boss],size_mm:[48,32,12],unresolved:['question']};
 const before=structuredClone(plan),r=groups115(sheet(),plan);
 assert.ok(r.changed);
 assert.deepEqual(plan,before);
 assert.deepEqual(r.plan.ops,[stock,pocket,...holes,boss]);
 assert.deepEqual(r.plan.size_mm,plan.size_mm);
 assert.equal(r.plan.unresolved[0],'question');
 assert.equal(r.evidence.review_only,true);
 assert.equal(r.evidence.pixel_estimate,true);
 assert.equal(r.evidence.first_op,3);
 assert.equal(groups115(sheet(),r.plan).changed,false);
});
test('an isolated through group may follow a boss or precede a pocket',()=>{
 const s=sheet();
 const r=groups115(s,{ops:[stock,boss,bad,pocket]});
 assert.deepEqual(r.plan.ops,[stock,boss,...holes,pocket]);
});
test('avoid overlap, containment and tangencies between a bore and a polygon',()=>{
 for(const points of [
  [[8,2],[14,2],[14,6],[8,6]],[[14,4],[20,4],[20,10],[14,10]],
  [[8,-1],[22,-1],[22,9],[8,9]],[[15,4],[16,4],[16,5],[15,5]]
 ]){
  for(const kind of ['pocket','boss']){
   assert.equal(groups115(sheet(),{ops:[stock,bad,[kind,2,points,'max']]}).changed,false);
  }
 }
});
test('do not cross operation boundaries or drop existing references',()=>{
 const ops=[stock,pocket,bad];
 for(const plan of [{ops,evidence:[{op:2,ref:'B1'}]},{ops,constraints:[{}]},{ops,size_mm:[48,32,14]},
 {ops:[stock,bad,pocket,bad]},{ops:[stock,pocket,['hole',4,38,21,'Y']]},
 {ops:[stock,bad,['boss',3,[],'max']]},{ops:[stock,bad,['pocket',20,pocket[2],'max']]},
 {ops:[stock,bad]},{ops:[stock,pocket]},null,{ops:[stock,null,bad]}])
  assert.equal(groups115(sheet(),plan).changed,false);
 const link={kind:'diameter',view_id:'P',center_px:[120,260],diameter_mm:3.5};
 assert.equal(groups115(sheet(),{ops},[link]).changed,false);
});
test('require independent walls on both projections and agreement on stock thickness',()=>{
 for(const edit of [s=>s.material.bores[0].evidence.pop(),s=>{s.hypotheses[0].size_px[2]=80;s.material.views[1].box[3]=80;}]){
  const s=sheet();edit(s);
  assert.equal(groups115(s,{ops:[stock,bad,pocket]}).changed,false);
 }
});
test('restore a stepped group beside a pocket, but not if a boss moved the entry face',()=>{
 const s=sheet(),src={width:600,height:470,data:Buffer.alloc(600*470*4,255)};
 const dot=(x,y)=>src.data.fill(0,(y*600+x)*4,(y*600+x)*4+3);
 s.material.bores=[];
 s.hypotheses[0].preview.views.plan.inner_rims=4;
 for(const x of [120,440]){
  for(let i=0;i<400;i++)for(const r of [10,20])dot(x+Math.round(r*Math.cos(i)),260+Math.round(r*Math.sin(i)));
  for(let y=10;y<110;y++)for(const sign of [-1,1])dot(x+sign*(y<50?20:10),y);
  for(let j=-20;j<=20;j++)dot(x+j,50);
 }
 const old=[['blind',4,-16,4,4,'max'],['blind',4,16,4,4,'max']];
 const result=groups115(s,{ops:[stock,pocket,...old]},[],src);
 assert.equal(result.changed,true);
 assert.equal(result.evidence.source,'STEPPED_CHANNELS');
 assert.deepEqual(result.plan.ops,[stock,pocket,['hole',2,16,4],old[1],['hole',2,-16,4],old[0]]);
 const raised=['boss',2,boss[2],'max'];
 assert.equal(groups115(s,{ops:[stock,raised,...old]},[],src).changed,false);
});
