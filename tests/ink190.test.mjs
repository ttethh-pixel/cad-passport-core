import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {layers,render} from '../mcp/vision/layers.mjs';
import {ink} from '../mcp/vision/graphics.mjs';
import {traceArcs} from '../mcp/vision/radial.mjs';

const {PNG}=createRequire(new URL('../mcp/package.json',import.meta.url))('pngjs');
function sheet(on){
 const src=new PNG({width:170,height:170});
 src.data.fill(255);
 for(let j=0;j<170**2;j++)if(on(j%170,Math.floor(j/170)))src.data.fill(0,4*j,4*j+3);
 return src;
}
function graph(segments){
 return {segments,views:[{id:'V1',box:[0,0,170,170]}],circles:[],arcs:[]};
}
test('A compound stroke keeps source IDs, joins overlapping fragments and rejects distant collinear ones',()=>{
 const src=sheet((x,y)=>x>=15&&x<=150&&y>=25&&y<=90&&(x===15||x===150||y===25||y===90));
 const runs=[[15,58],[58,92],[70,104],[120,145]].map(([x,u],i)=>({
  id:'S'+i,length:u-x,a:[x,25],b:[u,25],axis:'x'
 }));
 const g=layers(src,graph(runs),[]);
 assert.deepEqual(g.segments[0].stroke,{a:[15,25],b:[104,25],fits:3});
 assert.deepEqual(g.segments.map(s=>s.stroke_id),[undefined,'S0','S0',undefined]);
 assert.ok(runs.every(s=>!s.stroke&&!s.stroke_id));
 assert.deepEqual(g.colors.outer,g.colors.inner);
 assert.deepEqual(g.colors.outer,[0,0,0]);
});

test('A thick slanted border in the pitch of a hatch is not removed',()=>{
 const lines=[];
 for(let i=0;i<5;i++){
  const y=20+i*12;
  lines.push({id:'S'+i,a:[28,y],b:[102,y+74],axis:'oblique',length:74*Math.SQRT2});
 }
 const src=sheet((x,y)=>x>=28&&x<=102&&lines.some((t,i)=>Math.abs((y-t.a[1])-(x-28))<=(i===2?3:0)));
 const g=layers(src,graph(lines),[]);
 assert.notEqual(g.segments[2].layer,'hatch');
 assert.ok(g.segments.some(t=>t.layer==='hatch'));
 const clean=PNG.sync.read(Buffer.from(render(src,g).find(a=>a.role==='clean').png,'base64'));
 assert.equal(clean.data[(76*170+60)*4],0);
});

test('Duplicate circular fits preserve disconnected spans across the 0 degree boundary and never fill gaps',()=>{
 const arc={center:[85,85],radius:57,support:.65};
 const src=sheet((x,y)=>Math.abs(Math.hypot(x-85,y-85)-57)<1.3&&Math.abs(x-85)>20);
 const out=traceArcs(src,ink,[arc,{...arc,radius:58}],[]);
 assert.equal(out.length,1);
 assert.equal(out[0].fits,2);
 assert.equal(out[0].spans.length,2);
 assert.ok(out[0].spans.some(s=>s.start_deg+s.sweep_deg>360));
 assert.ok(out[0].support<.85);
 assert.deepEqual(traceArcs(src,ink,[arc],[arc]),[]);
 const square=sheet((x,y)=>Math.abs(Math.max(Math.abs(x-85),Math.abs(y-85))-57)<2);
 assert.deepEqual(traceArcs(square,ink,[arc],[]),[]);
});
