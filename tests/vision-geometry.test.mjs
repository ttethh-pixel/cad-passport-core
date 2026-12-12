import test from 'node:test';
import assert from 'node:assert/strict';
import {geometry,projection,verify} from '../mcp/vision/checks.mjs';
import {section} from '../mcp/vision/section.mjs';
import {graphics,dimensions} from '../mcp/vision/graphics.mjs';
import {registerVision,runVision,requireVerified} from '../mcp/vision/tools.mjs';
import {createRequire} from 'node:module';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {createHash} from 'node:crypto';
const {PNG}=createRequire(new URL('../mcp/package.json',import.meta.url))('pngjs');
function raster(fn){
  const im=new PNG({width:180,height:180});im.data.fill(255);
  for(let y=0;y<180;y++)for(let x=0;x<180;x++)if(fn(x,y))im.data.fill(0,(y*180+x)*4,(y*180+x)*4+3);
  return im;
}
const profile={axis:'y',box:[65,20,51,140]};
for(const [kind,expected,shape] of [
  ['open_channel','through_bore',(x,y)=>x<65||x>115],
  ['blind_bore','blind_bore',(x,y)=>x<65||x>115||y>112],
  ['solid_projection','pin',(x,y)=>x>=65&&x<=115]
]){
  test('section evidence: '+kind,()=>{
    const src=raster((x,y)=>x===65||x===115||(shape(x,y)&&(x+y)%8===0)||(kind==='blind_bore'&&y===112));
    const result=section(src,{...profile,expected});
    assert.equal(result.hypothesis,kind);
    assert.equal(result.status,'consistent_candidate');
    assert.equal(section(src,{...profile,expected:expected==='pin'?'through_bore':'pin'}).status,'conflict');
  });
}
test('no hatching alone cannot establish a bore',()=>{
  assert.equal(section(raster(x=>x===65||x===115),{...profile,expected:'through_bore'}).status,'review');
});
test('OpenCV locates separated shapes and returns endpoints in original pixels',async()=>{
  const src=raster((x,y)=>((x>=20&&x<=65)||(x>=110&&x<=160))&&y>=40&&y<=120);
  const g=await graphics(src);
  assert.equal(g.views.length,2);
  assert.ok(g.segments.some(s=>s.axis==='y'&&s.length>=70));
  const [d]=dimensions(src,g,[{id:'L1',box:[4,68,10,24]}]);
  assert.ok(d.options.length);
});
function record(){
  const param=(value,id)=>({value,unit:'mm',status:'confirmed',source_box:[1,1,6,6],locator:'ends',requirement_ids:[id]});
  return {drawing_id:'test',revision:1,source:{width:180,height:180},ocr:{geometry_review:true,datum:'base',sweep:{1:{observation:'test'}},candidates:[]},
    audit:{complete_for_listed_features:true,issues:[]},body:{features:[{id:'part',label:'plate',view_ids:['a','b'],
    parameters:{span:param(60,'r'),half:param(30,'s')}}],passport:{views:['a','b'].map((id,i)=>({id,kind:'view',reviewed:true,box:[0,i*90,180,90]})),
    gaps:[],steps:[{feature_ids:['part']}],source_requirements:['r','s'].map(id=>({id,feature_id:'part'}))}}};
}
const pair={feature_id:'part',axis:'X',first:{view_id:'a',origin:[10,30],target:[130,30],direction:'x',px_per_mm:2},
  second:{view_id:'b',origin:[130,110],target:[70,110],direction:'x',px_per_mm:1,reverse:true}};
test('signed projection compares scales, direction and view identity',()=>{
  const r=record();
  assert.equal(projection(r,pair).status,'consistent_candidate');
  assert.equal(projection(r,{...pair,second:{...pair.second,reverse:false}}).status,'conflict');
  assert.throws(()=>projection(r,{...pair,second:pair.first}));
});
test('chains, symmetry, edge distance, depth, level and repetition',()=>{
  const r=record(),params=r.body.features[0].parameters;
  for(const [k,value] of Object.entries({a:10,b:20,c:30,d:-10,n:4,z:31}))params[k]={value,status:'confirmed',unit:k==='n'?'count':'mm'};
  for(const [kind,keys] of Object.entries({sum:'cab',diameter_radius:'ba',symmetric:'ad',inside:'abc',level:'cab',blind_depth:'ab',pattern:'can'})){
    const rule={kind,refs:[...keys].map(k=>'part.'+k)};
    assert.equal(geometry(r,[rule]).checks[0].status,'consistent_candidate',kind);
    rule.refs[0]='part.z';
    assert.equal(geometry(r,[rule]).checks[0].status,'conflict',kind);
  }
  assert.equal(geometry(r,[{kind:'equal',refs:['part.a','part.unknown']}]).checks[0].status,'review');
});
test('final verification blocks missing reviews, unread labels and conflicts',()=>{
  assert.ok(!verify(record(),{},[],[]).ready_for_construction);
  assert.ok(!verify(record(),{pairs:[pair]},[],['L1']).ready_for_construction);
  assert.ok(verify(record(),{pairs:[pair]},[],[]).ready_for_construction);
});
test('vision tools register and acceptance is pinned to the inspected revision',async t=>{
  const names=registerVision(name=>name,{});
  assert.ok(names.includes('tflex_dimension_graph')&&names.includes('tflex_verify_passport'));
  assert.equal(new Set(names).size,names.length);
  const root=await mkdtemp(path.join(os.tmpdir(),'проверка MCP '));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const src=raster(()=>false),r=record(),bytes=PNG.sync.write(src);
  r.source.sha256=createHash('sha256').update(bytes).digest('hex');
  await writeFile(path.join(root,'sheet.json'),JSON.stringify({source_file:'source.png'}));
  await writeFile(path.join(root,'source.png'),bytes);
  const store={get:async()=>r,directory:()=>root},ref={drawing_id:r.drawing_id,revision:r.revision};
  assert.throws(()=>requireVerified(r));
  const out=await runVision(store,'tflex_verify_passport',{...ref,pairs:[pair]});
  assert.equal(out.ready_for_construction,true);
  requireVerified(r);
  assert.throws(()=>requireVerified({...r,revision:2}));
  await runVision(store,'tflex_verify_passport',ref);
  assert.throws(()=>requireVerified(r));
  await assert.rejects(runVision(store,'tflex_detect_views',{...ref,revision:2}));
  await writeFile(path.join(root,'source.png'),'changed');
  await assert.rejects(runVision(store,'tflex_detect_labels',ref),/Source changed/);
});

import {contours,autoProjection} from '../mcp/vision/contours.mjs';
test('closed paper regions, courtyard, outside and probe connectivity',async()=>{
  const src=raster((x,y)=>((x===15||x===155||x===90)&&y>=10&&y<=140)||((y===10||y===140)&&x>=15&&x<=155));
  const result=await contours(src,{box:[0,0,180,180],probes:[[20,40,10,10],[60,55,9,9],[110,25,10,10],[160,20,10,10]]});
  assert.deepEqual(result.connected.map(c=>c.status),['same_closed_region','separate_closed_regions','separate_closed_regions','review','review','review']);
  await assert.rejects(contours(src,{box:[0,0,40,40],probes:[[50,50,10,10]]}));
});
test('side passage interrupts one wall, floor still blocks through bore in either orientation',()=>{
  for(const flip of [false,true]){
    const src=raster((u,v)=>{
      const [x,y]=flip?[v,u]:[u,v];
      const channel=x>=115&&y>=47&&y<=97;
      return x===65||x===115&&!channel||x>=115&&(y===47||y===97)||y===126||
        !channel&&(x<65||x>115||y>126)&&(x+y)%8===0;
    });
    const p=section(src,{...(flip?{axis:'x',box:[20,65,140,51]}:profile),expected:'through_bore'});
    assert.ok(p.openings.length);
    assert.equal(p.hypothesis,'blind_bore');
    assert.equal(p.status,'conflict');
  }
});
test('projection uses destination scale and preserves ambiguous matches',()=>{
  const graph={edges:[{view_id:'A',line:{},id:'d',kind:'diameter',mm:12,flags:[]}],scales:[{view_id:'B',fit:{px_per_mm:3}}]};
  const circles=[{center:[30,30],radius:18},{center:[80,30],radius:18},{center:[80,60],radius:10}];
  const [r]=autoProjection(graph,{circles},[{id:'B',box:[0,0,120,120]}]);
  assert.equal(r.status,'ambiguous');
  assert.equal(r.matches.length,2);
  assert.equal(autoProjection({...graph,scales:[]},{circles},[{id:'B'}]).length,0);
});
