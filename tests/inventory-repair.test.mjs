import test from 'node:test';
import assert from 'node:assert/strict';
import {repairInventoryCircle,inventoryRepairIsCurrent} from '../mcp/vision/inventory-repair.mjs';
import {semantic,zones} from '../mcp/vision/coverage.mjs';
import {projection} from '../mcp/vision/checks.mjs';
import {automatic} from '../mcp/vision/analysis.mjs';

const src={width:100,height:100};
function fixture(){
 const raw_box=[0,0,100,100],observation={id:'circle1',zone:'z1',kind:'circle_candidate',
  center:[40,40],radius:10,box:[30,30,21,21],status:'linked',feature_id:'previous-name',reason:'Ранее записанная окружность'};
 const map={complete:true,sha256:'sheet',evidence:[observation],labels:[],claims:[],retries:[],
  zones:[{id:'z1',view_id:'V1',box:raw_box,raw_box,status:'read',inspection:{source_sha256:'sheet'}}]};
 const r={drawing_id:'drawing',revision:4,source:{sha256:'sheet'},body:{
  features:[{id:'actual-hole',view_ids:['V1'],parameters:{}}],
  passport:{views:[{id:'V1',reviewed:true,box:raw_box}],engineering:{construction:[
   {type:'block',feature_id:'stock'},{type:'hole',feature_id:'actual-hole',axis:'Z',through:true},
  ]}},
 },ocr:{candidates:[],managed_reading:{token:'context',coverage:map}}};
 const proof={view_id:'V1',circle_px:{center:[40,40],radius:10},callout_ref:'diameter-mark',leader:{tip_px:[50,40]},
  stock_projection:{},bore_projection:{},coordinates:[{supports:{offset:[[0,40],[40,40]]}},{supports:{offset:[[40,0],[40,40]]}}]};
 return {r,map,proof,observation,input:{drawing_id:'drawing',revision:4,source_sha256:'sheet',evidence_id:'circle1'}};
}

test('repair keeps historical identity, is idempotent, and becomes stale when the hole changes',async()=>{
 const {r,proof,input,observation}=fixture();
 const original=structuredClone(observation);
 const check=async()=>({proofs:{plate:proof},bindings:[]});
 let writes=0;
 const store={addModelReadings:async(id,rev,rows,{readingSession})=>{
  assert.equal(id,r.drawing_id);assert.equal(rev,r.revision);assert.deepEqual(rows,[]);
  r.revision++;writes++;
  r.ocr.managed_reading=readingSession;
  return {revision:r.revision};
 }};
 const go=a=>repairInventoryCircle(store,r,a,{revision:r.revision,ready_for_construction:false},src,check);
 const changed=await go(input);
 assert.equal(changed.status,'INVENTORY_LINK_REPAIRED');
 assert.equal(changed.ready_for_construction,false);
 assert.deepEqual(changed.repair.before,original);
 const map=r.ocr.managed_reading.coverage;
 assert.equal(map.evidence[0].feature_id,'actual-hole');
 assert.deepEqual(semantic(r),[]);
 assert.equal((await go({...input,revision:r.revision})).cached,true);
 assert.equal((await go(input)).status,'INVENTORY_CONTEXT_STALE');
 assert.equal(writes,1);
 r.body.passport.views[0].label='Уточнённая подпись';
 r.body.features[0].label='Новое название признака';
 assert(inventoryRepairIsCurrent(r,map,map.evidence[0]));
 r.body.passport.engineering.construction[1].through=false;
 assert(!inventoryRepairIsCurrent(r,map,map.evidence[0]));
 assert(semantic(r).some(i=>i.reason==='FEATURE_LINK_STALE'));
});

test('a matching diameter at another position, on another view or another sheet cannot repair the link',async()=>{
 for(const [change,status] of [
  [({observation})=>{observation.center=[60,40];observation.box=[50,30,21,21]},'INVENTORY_GEOMETRY_MISMATCH'],
  [({observation})=>{observation.kind='hole'},'INVENTORY_REPAIR_UNSUPPORTED'],
  [({map})=>{map.zones[0].view_id='V2'},'INVENTORY_VIEW_MISMATCH'],
  [({input})=>{input.source_sha256='other'},'INVENTORY_CONTEXT_STALE'],
  [({observation})=>{observation.status='unresolved';delete observation.feature_id},'INVENTORY_PRIOR_LINK_REQUIRED'],
 ]){
  const data=fixture();change(data);
  const {r,proof,input}=data;
  const before=structuredClone(r);
  const check=async()=>({proofs:{plate:proof},bindings:[]});
  const result=await repairInventoryCircle({addModelReadings:()=>assert.fail('unexpected write')},r,input,{},src,check);
  assert.equal(result.status,status);
  assert.deepEqual(r,before);
 }
});

test('inventory retains an early feature proposal without reporting a link to an absent ID',async()=>{
 const {r}=fixture();
 r.body.features=[];
 r.ocr.managed_reading.coverage.evidence[0].status='unresolved';
 const store={get:async()=>r,addModelReadings:async(id,rev,rows,{readingSession})=>{
  r.ocr.managed_reading=readingSession;r.revision++;return {revision:r.revision};
 }};
 const go=a=>zones(store,r,a,{revision:r.revision},src,[],null);
 const first=await go({action:'coverage'});
 const saved=await go({action:'inventory',ticket:first.ticket,entries:[
  {id:'circle1',status:'linked',feature_id:'proposed-hole',reason:'Окружность и выноска'},
 ]});
 assert.equal(saved.evidence[0].status,'unresolved');
 assert.equal(saved.evidence[0].proposed_feature_id,'proposed-hole');
 assert.equal(saved.evidence[0].feature_id,undefined);
 assert(saved.issues.some(i=>i.code==='UNACCOUNTED_FEATURE'));
});

test('primary circle link authorizes only the exact proved pair without extending the feature views',async()=>{
 const {r,map,proof,observation,input}=fixture();
 const front=[0,75,100,25],top=[0,0,100,70];
 r.body.passport.views=[{id:'V1',kind:'view',reviewed:true,box:top},{id:'V2',kind:'view',reviewed:true,box:front}];
 map.zones[0].raw_box=top;
 map.zones.push({id:'z2',view_id:'V2',raw_box:front,status:'read',inspection:{source_sha256:'sheet'}});
 observation.status='unresolved';delete observation.feature_id;
 observation.proposed_feature_id='uncommitted-hole-name';
 observation.radius=15;observation.box=[25,25,31,31];
 proof.circle_px.radius=15;
 r.body.features.push({id:'stock',view_ids:['V1','V2'],parameters:{}});
 const side=(view_id,y)=>({view_id,origin:[10,y],target:[90,y],direction:'x',px_per_mm:5});
 proof.stock_projection={pair:{feature_id:'stock',axis:'X',first:side('V1',15),second:side('V2',78)}};
 proof.bore_projection={view_id:'V2',wall_x_px:[25,55],front_y_px:[78,93]};
 proof.basis='Центр заготовки';proof.diameter_mm=6;
 const check=async()=>({proofs:{plate:proof,plate_basis_verified:true},bindings:[]});
 const store={addModelReadings:async(id,revision,rows,{readingSession})=>{
  assert.equal(id,r.drawing_id);assert.equal(revision,r.revision);assert.deepEqual(rows,[]);
  r.ocr.managed_reading=readingSession;r.revision++;
  return {revision:r.revision};
 }};
 const go=args=>repairInventoryCircle(store,r,{...input,revision:r.revision,action:'bind_inventory',feature_id:'actual-hole',...args},{
  revision:r.revision,ready_for_construction:false
 },src,check);
 assert.equal((await go({feature_id:'stock'})).status,'INVENTORY_FEATURE_MISMATCH');
 observation.proposed_feature_id='stock';
 assert.equal((await go({})).status,'INVENTORY_FEATURE_MISMATCH');
 observation.proposed_feature_id='uncommitted-hole-name';
 const linked=await go({});
 assert.equal(linked.status,'INVENTORY_LINK_BOUND');
 assert.equal(linked.repair.before.feature_id,undefined);
 assert.equal(linked.repair.before.proposed_feature_id,'uncommitted-hole-name');
 assert.deepEqual(r.body.features[0].view_ids,['V1']);
 assert.equal((await go({})).cached,true);
 const {pair}=linked.repair.projections.find(p=>p.kind==='hole_span');
 assert.equal(projection(r,pair).status,'consistent_candidate');
 const auto=()=>automatic(r,{edges:[],relations:[],scales:[]},{circles:[],segments:[]},src).pairs;
 assert.deepEqual(auto(),linked.repair.projections.map(p=>p.pair));
 const forged=structuredClone(pair);forged.second.target[0]++;
 assert.throws(()=>projection(r,forged),/UNPROVED_PROJECTION_PAIR/);
 const stock=linked.repair.projections.find(p=>p.kind==='stock_span').pair;
 assert.throws(()=>projection(r,{...stock,axis:'Y'}),/UNPROVED_PROJECTION_PAIR/);
 const falseStock=structuredClone(stock);falseStock.second.target[0]++;
 assert.throws(()=>projection(r,falseStock),/UNPROVED_PROJECTION_PAIR/);
 r.body.passport.engineering.construction[1].through=false;
 assert.deepEqual(auto(),[]);
 assert.throws(()=>projection(r,pair),/Expected reviewed orthographic views/);
 assert(semantic(r).some(i=>i.reason==='FEATURE_LINK_STALE'));
});
