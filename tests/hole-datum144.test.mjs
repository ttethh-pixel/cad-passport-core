import test from 'node:test';
import assert from 'node:assert/strict';
import {holeDatum144} from '../mcp/vision/hole-datum144.mjs';

const edge=(id,axis,mm,span,extensions)=>({
 id,mm,kind:'linear',view_id:'view',flags:[],
 line:{axis,span,length:span[1]-span[0],extensions,
  anchors:span.map(value=>axis==='x'?[value,5]:[5,value])}
});
const edges=[
 edge('fullx','x',70,[100,450],['left','right']),
 edge('fully','y',40,[100,300],['top','bottom']),
 edge('offx','x',20,[350,450],['centre-x','right']),
 edge('offy','y',14,[230,300],['centre-y','bottom'])
];
const geometry={circles:[{center:[350,230],radius:20,support:.92}]};
const labels=[{through:true,field:'value',value:8,ref:'bore',box:[300,180,20,10]}];
const views=[{kind:'view',reviewed:true,id:'view',box:[0,0,500,400]}];
const draft={size_mm:[70,40,12],ops:[['block',70,40,12],['hole',8,0,0]]};
const assess=(current=edges,shape=geometry,marks=labels,proposal=draft)=>holeDatum144(proposal,{edges:current},shape,marks,views);

test('nested witness endpoints propose the signed offset from the stock centre',()=>{
 const result=assess();
 assert.equal(result.review_only,true);
 assert.deepEqual(result.coordinates.map(x=>x.value_mm),[15,-6]);
 assert.deepEqual(result.coordinates.map(x=>x.expression),[
  ['sub',['half','fullx'],'offx'],['sub','offy',['half','fully']]
 ]);
});

test('missing shared edge, competing annotations or another bore leave the datum unresolved',()=>{
 assert.equal(assess([...edges.slice(0,3),edge('offy','y',14,[230,300],['centre-y','other'])]),null);
 assert.equal(assess([...edges,{...edges[2],id:'competitor'}]),null);
 assert.equal(assess(edges,{circles:[...geometry.circles,{center:[300,220],radius:20,support:.92}]}),null);
 assert.equal(assess(edges,{circles:[{...geometry.circles[0],center:[350,215]}]}),null);
 assert.equal(assess(edges,geometry,[{...labels[0],value:12}]),null);
 assert.equal(assess(edges,geometry,labels,{...draft,ops:[draft.ops[0],['hole',8,0,0,'X']]}),null);
});

test('diameter leader must leave the rim and end beside its own text',()=>{
 const marks=[{...labels[0],box:[415,181,30,18]}];
 const ray={id:'real-leader',axis:'oblique',a:[366,218],b:[416,200],length:53};
 const unrelated={...ray,id:'unrelated',a:[380,217]};
 const shape={...geometry,segments:[ray,unrelated]};
 const result=assess(edges,shape,marks);
 assert.equal(result.leader.segment_id,'real-leader');
 assert.deepEqual(result.leader.tip_px,[366,218]);
 assert.equal(assess(edges,{...shape,segments:[unrelated]},marks).leader,null);
 assert.equal(assess(edges,shape,[{...marks[0],box:[469,179,26,15]}]).leader,null);
});
