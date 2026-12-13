import test from 'node:test';
import assert from 'node:assert/strict';
import {viewRoles,assignedReport} from '../mcp/vision/views110.mjs';

const view=(id,box)=>({id,box});
const candidate=(plan='p')=>({front:'f',plan,side:'s',extent_px:[100,70,40],status:'candidate'});
const report={views:[view('f',[0,0,100,40]),view('p',[0,60,100,70]),view('s',[150,0,70,40])],
 layout_candidates:[candidate()],features:[],warnings:[]};
const segment=(a,b,layer='outer')=>({a,b,layer});
const stripes=[12,22,32,42].map(x=>segment([x,2],[x+25,27],'hatch'));

test('a section can also be the frontal projection, duplicate fits alone cannot establish hatching',()=>{
 const roles=viewRoles({report,g:{segments:stripes}}),v=roles.views[0];
 assert.equal(v.role,'front');
 assert.ok(v.section);
 assert.deepEqual(v.axes,['X','Z']);
 assert.equal(assignedReport(report,roles).views[0].kind_hint,'possible_section');
 assert.equal(viewRoles({report,g:{segments:Array(4).fill(stripes[0])}}).views[0].section,false);
});

test('two projections or a conflicting depth do not determine a layout',()=>{
 const pair={...report,views:report.views.slice(0,2),links:[{status:'candidate',shared_axis:'x',views:['p','f']}]};
 const roles=viewRoles({report:pair});
 assert.equal(roles.layout,null);
 assert.equal(roles.views[0].role,'unknown');
 assert.deepEqual(roles.views[0].shared,[{axis:'x',with:'p'}]);
 const mismatch=viewRoles({report:{...report,layout_candidates:[{...candidate(),status:'check_depth'}]}});
 assert.ok(mismatch.warnings.includes('CHECK_DEPTH'));
 assert.equal(mismatch.layout,null);
});

test('ranking abstains on a tie but two independent wall pairs can separate layouts',()=>{
 const r={...report,views:[...report.views,view('p2',[0,200,100,70])],layout_candidates:[candidate(),candidate('p2')]};
 const tied=viewRoles({report:r});
 assert.equal(tied.layout,null);
 assert.equal(assignedReport(r,tied).summary.layout,null);
 const features=[{view:'p2',radius:6,evidence:[{view:'f',segments:['a','b']},{view:'f',segments:['b','a']}]}];
 assert.equal(viewRoles({report:{...r,features}}).layout,null);
 features[0].evidence.push({view:'f',segments:['c','d']});
 const data={...r,features},prev=structuredClone(data),roles=viewRoles({report:data});
 assert.equal(roles.layout.plan,'p2');
 const linked=assignedReport(data,roles);
 assert.equal(linked.features[0].normal_axis,'Z');
 assert.equal(linked.summary.layout.views.plan.id,'p2');
 assert.deepEqual(data,prev);
});

test('three isometric edge families must meet at a real corner',()=>{
 const segments=[segment([50,50],[90,73]),segment([50,50],[10,73]),segment([50,50],[50,10]),
  segment([90,73],[90,33]),segment([10,73],[10,33]),segment([50,10],[90,33]),segment([50,10],[10,33])];
 const r={views:[view('iso',[0,0,100,100])]};
 assert.equal(viewRoles({report:r,g:{segments}}).views[0].role,'isometric');
 segments.splice(2,1);
 assert.equal(viewRoles({report:r,g:{segments}}).views[0].role,'unknown');
});
