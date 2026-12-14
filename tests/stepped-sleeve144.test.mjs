import assert from 'node:assert/strict';
import test from 'node:test';
import {namedSteppedSleeve,namedSteppedSleeveChecks} from '../mcp/named-stepped-sleeve.mjs';
import {steppedSleeve144,sleeveStations144} from '../mcp/vision/stepped-sleeve144.mjs';

const mark=(ref,kind,value,through=false)=>({ref,field:'value',kind,value,through,box:[227,140,25,14]});
const marks=[mark('wide','diameter',26),mark('narrow','diameter',18),mark('through','diameter',10,true)];
const edge=(id,kind,mm,axis,span)=>({id,kind,mm,flags:[],
 line:{axis,span,length:span[1]-span[0],extensions:['edge1','edge2']}});
const graph={edges:[
 edge('wide','diameter',26,'x',[85,215]),edge('narrow','diameter',18,'x',[105,195]),
 edge('through','diameter',10,'x',[125,175]),edge('length','linear',20,'y',[40,140]),
 edge('step','linear',6,'y',[110,140])
]};
const views=[{id:'radial',box:[355,35,155,160]},{id:'axial',box:[67,20,275,178]}];
const circles=[25,45,65].map(radius=>({radius,center:[435,114],support:.9}));
const draft={size_mm:[26,26,20],ops:[['turn',[[0,26,26],[20,18,18]]]]};

function draw(blocked=false){
 const width=540,height=250,data=Buffer.alloc(width*height*4,255);
 const put=(x,y)=>data.fill(0,4*(y*width+x),4*(y*width+x)+3);
 const v=(x,a,b)=>{for(let y=a;y<=b;y++)put(x,y);};
 const h=(y,a,b)=>{for(let x=a;x<=b;x++)put(x,y);};
 v(125,40,140);v(175,40,140);
 v(105,40,110);v(195,40,110);v(85,110,140);v(215,110,140);
 h(40,105,125);h(40,175,195);h(110,85,105);h(110,195,215);h(140,85,125);h(140,175,215);
 if(blocked)v(139,43,139);
 return {width,height,data};
}

test('axial proof identifies ordered outer bands independently of an invalid turn command',()=>{
 const p=steppedSleeve144(draft,{circles},graph,marks,views,draw());
 assert.equal(p.section_id,'axial');
 assert.equal(p.end_id,'radial');
 assert.deepEqual([p.axial_ref,p.step_ref,p.bore_ref],['length','step','through']);
 assert.deepEqual([p.lower.value,p.upper.value,p.bore_mm],[26,18,10]);
 assert.equal(p.step_from_bottom,true);
 assert.equal(p.review_only,true);
});

test('ambiguous step, non-concentric projection or opaque channel leave no proof',()=>{
 assert.equal(steppedSleeve144(draft,{circles},graph,marks,views,draw(true)),null);
 assert.equal(steppedSleeve144(draft,{circles:[{...circles[0],center:[452,123]},...circles.slice(1)]},graph,marks,views,draw()),null);
 const ambiguous={edges:[...graph.edges,{...graph.edges.at(-1),id:'duplicate'}]};
 assert.equal(steppedSleeve144(draft,{circles},ambiguous,marks,views,draw()),null);
});

test('builds one named revolution for two bands with one continuous bore',()=>{
 const p=steppedSleeve144({...draft,ops:[['ring',26,10,20]]},{circles},graph,marks,views,draw());
 assert.deepEqual(sleeveStations144(p,true),[[0,26,10],[6,26,10],[6,18,10],[20,18,10]]);
 assert.deepEqual(sleeveStations144({...p,step_from_bottom:false})[1][0],['sub','length','step']);
 const compiled={accepted:true,steps:[{key:'revolved_final'}],material_regions:[
  {start:0,end:6,outer:[26,26],inner:[10,10]},
  {start:6,end:20,outer:[18,18],inner:[10,10]}
 ]};
 const construction=[{type:'revolved',feature_id:'f1'}];
 const [profile,revolve]=namedSteppedSleeve(compiled,construction);
 assert.equal(profile.args.bind_section_coordinates,true);
 assert.equal(revolve.key,'revolved_final');
 assert.equal(revolve.id,'revolve_profile');
 assert.deepEqual(namedSteppedSleeveChecks(compiled,construction)[0].checks.map(c=>c.kind),['bounds','face','face','bore_z']);
 compiled.material_regions[1].inner=[8,8];
 assert.throws(()=>namedSteppedSleeve(compiled,construction),/THROUGH_BORE/);
});
