import test from 'node:test';
import assert from 'node:assert/strict';
import {nominal} from '../mcp/dimension-text.mjs';
import {calibration,orthos,dimensionGraph,nearbyDimensionTip} from '../mcp/vision/graph.mjs';
import {solve} from '../mcp/vision/solver.mjs';
test('group annotations keep count separate from nominal',()=>{
  assert.deepEqual(nominal('4 отв. Ø6,5'),{kind:'diameter',count:4,mm:6.5});
  assert.equal(nominal('2×45°'),null);
  assert.equal(nominal('M6×1'),null);
});
test('calibration rejects repeated lines, competing scales and outliers',()=>{
  const votes=a=>a.map((length,i)=>({mm:10,line:{segment:i,length,extensions:['a','b']}}));
  const v=votes([40,41,39,95]);
  assert.equal(calibration(v).px_per_mm,4);
  assert.equal(calibration([v[0],v[0],v[1]]),null);
  assert.equal(calibration(votes([40,41,39,80,82,81])),null);
  assert.equal(orthos({body:{passport:{views:['view','section','frame','isometry','notes'].map(kind=>({kind,reviewed:true}))}}}).length,2);
});
test('independent solver rejects a slot breaking out of stock and compares readings',async()=>{
  const parameters=Object.fromEntries([['offset',3],['slot',13],['stock',16]].map(([k,value])=>[k,{value,status:'confirmed',unit:'mm'}]));
  const r={audit:{},body:{features:[{id:'f',parameters}]}};
  const x=await solve(r,[{kind:'enclosed',refs:['f.offset','f.slot','f.stock']}],[{ref:'f.slot',value:10},{ref:'f.slot',value:14}]);
  assert.deepEqual(x.results.map(x=>x.result),['unsat','sat','unsat']);
  assert.equal(parameters.slot.value,13);
});

test('independent view scales and closed chains survive translation and rescaling',()=>{
  const segments=[],candidates=[],views=[];
  for(const [id,base,scale] of [['a',0,2],['b',160,4]]){
    views.push({id,reviewed:true,box:[0,base,300,152],kind:'view'});
    for(const [i,[lo,hi]] of [[0,15],[15,45],[0,45],[0,56]].entries()){
      const x=20+lo*scale,u=20+hi*scale,y=base+25+i*35;
      const label=id+i;
      candidates.push({id:label,role:'size',text:String(hi-lo),box:[(x+u)/2-8,y-10,16,10]});
      segments.push({axis:'x',id:label,a:[x,y],b:[u,y],length:u-x});
      for(const v of [x,u])segments.push({axis:'y',id:label+v,a:[v,y-4],b:[v,y+12],length:16});
    }
  }
  const r={body:{features:[],passport:{views}},ocr:{candidates}};
  const src={width:300,height:320,data:Buffer.alloc(300*320*4,255)};
  const g=dimensionGraph(r,src,{segments});
  assert.deepEqual(g.scales.map(s=>s.fit?.px_per_mm),[2,4]);
  assert.equal(g.relations.filter(t=>t.kind==='sum').length,2);
  assert.equal(g.conflicts.length,0);
  candidates[2].text='54';
  const bad=dimensionGraph(r,src,{segments});
  assert.ok(bad.edges[2].flags.includes('SCALE_OUTLIER'));
  assert.equal(bad.edges[6].flags.includes('SCALE_OUTLIER'),false);
});

test('a through leader stays in the graph and cannot calibrate a linear view',()=>{
 const features=[],views=[{id:'top',reviewed:true,kind:'view',box:[0,0,200,150]}];
 const src={width:200,height:150,data:Buffer.alloc(200*150*4,255)};
 const candidates=[{id:'m1',text:'Ø13 THRU',role:'size',box:[89,39,30,16]}];
 const g=dimensionGraph({body:{features,passport:{views}},ocr:{candidates}},src,{segments:[]});
 assert.deepEqual(g.edges.map(e=>[e.id,e.mm,e.kind,e.through]),[['m1',13,'diameter',true]]);
 assert.ok(g.edges[0].flags.includes('CHECK_LEADER'));
 const votes=[0,1,2].map(segment=>({mm:13,kind:'diameter',through:true,
  line:{segment,length:52,extensions:['a','b']}}));
 assert.equal(calibration(votes),null);
});

test('only a small ambiguous crop at a single supported dimension tip is queued as a geometry hint',()=>{
 const edge={id:'m1',kind:'linear',box:[45,5,36,30],view_id:'view',flags:[],
  line:{length:100,extensions:['a','b'],anchors:[[10,46],[110,46]],arrow_evidence:[true,false]}};
 const crop=[9,41,8,11];
 assert.deepEqual(nearbyDimensionTip(crop,[edge]),{candidate_id:'m1',point_px:[10,46],arrow_tip_detected:true});
 assert.equal(nearbyDimensionTip(crop,[edge,{...edge,id:'m2'}]),null);
 assert.equal(nearbyDimensionTip([8,34,20,24],[edge]),null);
 assert.equal(nearbyDimensionTip([43,40,10,9],[edge]),null);
 assert.equal(nearbyDimensionTip(crop,[{...edge,flags:['SCALE_OUTLIER']}]),null);
});
