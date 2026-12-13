import test from 'node:test';
import assert from 'node:assert/strict';
import {axialEvidence} from '../mcp/vision/axial111.mjs';
import {materialEvidence} from '../mcp/vision/material110.mjs';

const layout={plan:'p',front:'f',side:'s',status:'candidate'};
const report={
 views:[{id:'p',box:[0,100,100,100]},{id:'f',box:[0,0,100,60]},{id:'s',box:[150,0,100,60]}],
 features:[{view:'p',center:[50,150],radius:10}],layout_candidates:[layout]
};
const line=(id,a,b,layer='outer')=>({id,a,b,layer,axis:a[0]===b[0]?'y':'x'});
const vertical=(x,a,b,layer)=>line('v'+x,[x,a],[x,b],layer);
const run=(segments,r=report)=>axialEvidence({g:{segments},report:r});
const visible=[vertical(40,0,30,'inner'),vertical(60,0,30,'inner'),line('floor',[40,30],[60,30],'inner')];
const hidden=visible.map(l=>({...l,layer:'hidden'}));

test('blind depth requires both rails and a floor with matching width',()=>{
 const {hypotheses:[h],text}=run(hidden);
 assert.equal(h.operation,'blind');
 assert.equal(h.depth_px,30);
 assert.equal(h.diameter_px,20);
 assert.equal(h.normal,'Z');
 assert.equal(h.entry,'max');
 assert.equal(h.evidence[0].floor_id,'floor');
 assert.match(text,/пикселях/);
 assert.equal(run(hidden.slice(0,2)).text,'');
 assert.equal(run(hidden.slice(1)).text,'');
 assert.equal(run([...hidden.slice(0,2),line('base',[20,30],[80,30],'hidden')]).text,'');
 assert.equal(run([...hidden.slice(0,2),line('axis',[40,30],[60,30],'axis')]).text,'');
});
test('section hatch identifies material on the outside, conflicting depths suppress a blind claim',()=>{
 assert.equal(run(visible).text,'');
 const hatch=[];
 for(const y of [6,15,24])for(const sign of [-1,1]){
  hatch.push(line('h'+sign+y,[50+10*sign,y],[50+20*sign,y+5],'hatch'));
 }
 const g={segments:[...visible,...hatch]};
 const material=materialEvidence({report,g});
 assert.equal(axialEvidence({reading:{report,material}}).hypotheses[0].depth_px,30);
 const other=[vertical(190,0,20,'hidden'),vertical(210,0,20,'hidden'),line('b',[190,20],[210,20],'hidden')];
 assert.equal(run([...hidden,...other]).text,'');
 assert.equal(run([...hidden,vertical(190,0,60,'hidden'),vertical(210,0,60,'hidden')]).text,'');
});
test('horizontal blind cavity accepts an entry on the right and detects X as the axis',()=>{
 const side={...report,features:[{view:'s',center:[200,30],radius:10}]};
 const lines=[line('a',[100,20],[74,20],'hidden'),line('b',[74,40],[100,40],'hidden'),vertical(74,20,40,'hidden')];
 const [h]=run(lines,side).hypotheses;
 assert.equal(h.normal,'X');
 assert.equal(h.entry,'max');
 assert.equal(h.depth_px,26);
 assert.equal(h.evidence[0].entry_edge,'right');
});
test('Y axis does not assume a projection convention or transfer a direction',()=>{
 const front={...report,features:[{view:'f',center:[50,30],radius:10}]};
 const [h]=run([vertical(40,165,200,'hidden'),vertical(60,165,200,'hidden'),
  line('b',[40,165],[60,165],'hidden')],front).hypotheses;
 assert.equal(h.depth_px,35);
 assert.equal(h.normal,'Y');
 assert.equal(h.entry,null);
 assert.equal(h.evidence[0].entry_edge,'bottom');
});
test('stepped rotation uses longitudinal wall pairs and both shoulders without guessing inner diameter',()=>{
 const face={...report,features:[50,30].map(radius=>({view:'p',center:[50,150],radius}))};
 const lines=[vertical(20,0,25),vertical(80,0,25),vertical(0,25,60),vertical(100,25,60),
  line('left',[0,25],[20,25]),line('right',[80,25],[100,25])];
 const [h]=run(lines,face).hypotheses;
 assert.equal(h.operation,'turn');
 assert.equal(h.inner_diameter_px,null);
 assert.deepEqual(h.evidence[0].intervals.map(x=>[x.start_px,x.end_px,x.outer_diameter_px]),[[0,25,60],[25,60,100]]);
 assert.equal(run(lines.slice(0,-1),face).text,'');
 assert.equal(run(lines.slice(1),face).text,'');
 assert.equal(run(lines,{...face,features:face.features.slice(0,1)}).text,'');
 const mixed=lines.map(s=>({...s,a:[s.a[0]+150,s.a[1]===25?40:s.a[1]],b:[s.b[0]+150,s.b[1]===25?40:s.b[1]]}));
 assert.equal(run([...lines,...mixed],face).text,'');
});
test('unknown layout or conflicting wall evidence yields no proposal',()=>{
 assert.deepEqual(axialEvidence(),{hypotheses:[],text:''});
 assert.equal(run(hidden,{...report,layout_candidates:[layout,layout]}).text,'');
 const sheet={voids:[{...report.features[0],warnings:['CONFLICTING_WALLS']}]};
 assert.equal(axialEvidence({reading:{report,sheet},g:{segments:hidden}}).text,'');
});
test('an isolated two-view drawing supplies depth but no global direction',()=>{
 const pair={...report,views:report.views.slice(0,2),layout_candidates:[],
  links:[{status:'candidate',views:['p','f'],shared_axis:'x'}]};
 const [h]=run(hidden,pair).hypotheses;
 assert.equal(h.normal,null);
 assert.equal(h.entry,null);
 assert.equal(h.depth_px,30);
 assert.equal(run(hidden,{...pair,layout_candidates:[{status:'deferred'}]}).text,'');
});
test('distinct openings projected to one wall pair cannot both claim its depth',()=>{
 const other={view:'p',center:[50,120],radius:10};
 assert.equal(run(hidden,{...report,features:[...report.features,other]}).text,'');
});
