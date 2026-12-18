import test from 'node:test';
import assert from 'node:assert/strict';
import {plateCrossCheck} from '../mcp/vision/plate-cross.mjs';

const record={revision:3,source:{sha256:'synthetic'},body:{features:[{id:'stock',view_ids:['plan','edge'],parameters:{x:{value:70,unit:'mm',candidate_ids:['m1'],source_ref:'m1'}}}],
 passport:{views:[{id:'plan',kind:'view',reviewed:true,box:[0,0,500,400]},{id:'edge',kind:'view',reviewed:true,box:[550,100,500,300]}],
 engineering:{size_mm:[70,40,12],construction:[{type:'block',feature_id:'stock',size:['stock.x',40,12]},{type:'hole',through:true,axis:'Z'}]}}}};
const pair={feature_id:'stock',axis:'X',first:{view_id:'plan',direction:'x',origin:[100,80],target:[450,80],px_per_mm:5},
 second:{view_id:'edge',direction:'x',origin:[620,220],target:[970,220],px_per_mm:5}};
const proof={stock_projection:{pair},leader:{segment_id:'leader'},bore_projection:{wall_x_px:[700,740]},
 coordinates:[{overall_ref:'m1'},{supports:{overall:[[70,100],[70,300]]}}]};
const mark={ref:'m1',kind:'linear',unit:'mm',field:'value',value:70};
const line={axis:'x',anchors:[[100,80],[450,80]],extensions:['left-ext','right-ext'],arrow_evidence:[true,true],
 local_outer_support:{contacts:[[100,100],[450,100]],wall:'top'}};
const graph={edges:[{id:'m1',view_id:'plan',kind:'linear',flags:[],line}]};
const s=(id,a,b)=>({id,axis:a[0]===b[0]?'y':'x',a,b});
const geometry={segments:[s('left-ext',[100,60],[100,90]),s('right-ext',[450,60],[450,90]),s('left',[100,100],[100,300]),
 s('right',[450,100],[450,300]),s('top',[100,100],[450,100]),s('bottom',[100,300],[450,300])]};
const verify=(g=geometry,edges=graph,r=record)=>plateCrossCheck(r,edges,g,[mark],{},proof);

test('detached witnesses reach both real outer corners without being the full-height physical wall',()=>{
 assert.equal(verify().reason,'TWO_VIEW_SUPPORTS');assert.equal(verify().verified,true);
 assert.equal(verify({segments:geometry.segments.filter(s=>s.id!=='right')}).reason,'UNPROVED_OUTSIDE_CORNERS');
 assert.equal(verify({segments:geometry.segments.map(s=>s.id==='right-ext'?{...s,a:[450,30],b:[450,60]}:s)}).verified,false);
 const wrong=structuredClone(record);wrong.body.features[0].parameters.x.candidate_ids=['other'];
 assert.equal(verify(geometry,graph,wrong).reason,'SOURCE_OR_AXIS_CONFLICT');
});

test('a second orthographic span may be scaled from a different proved dimension on that view',()=>{
 const flagged={edges:[{...graph.edges[0],flags:['NO_INDEPENDENT_SCALE']},
  {id:'m6',view_id:'edge',kind:'linear',mm:12,flags:['NO_INDEPENDENT_SCALE'],line:{axis:'y',span:[220,280],extensions:['up','down'],arrow_evidence:[true,true]}}]};
 const thickness={ref:'m6',kind:'linear',unit:'mm',field:'value',value:12};
 const other={...proof,stock_projection:{...proof.stock_projection,thickness_ref:'m6',front_y_px:[220,280]}};
 const run=(marks,edges=flagged,p=other)=>plateCrossCheck(record,edges,geometry,marks,{},p);
 assert.equal(run([mark,thickness]).verified,true);
 assert.equal(run([mark]).reason,'NO_INDEPENDENT_SCALE');
 assert.equal(run([mark,{...thickness,value:11}]).verified,false);
 const wrong=structuredClone(flagged);wrong.edges[1].view_id='plan';
 assert.equal(run([mark,thickness],wrong).verified,false);
});
