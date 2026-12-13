import test from 'node:test';
import assert from 'node:assert/strict';
import {local122} from '../mcp/vision/local122.mjs';

function drawing({vertical=false,inline=false,external=false,second=true,broken=false}={}){
 const width=200,height=200,data=Buffer.alloc(width*height*4,255);
 const draw=(u,v)=>{
  const k=4*(vertical?u*width+v:v*width+u);
  data.fill(0,k,k+3);
 };
 const pair=external?[65,81]:[20,126];
 const mid=external?101:73;
 const box=vertical?[inline?25:18,mid-8,10,16]:[mid-8,inline?25:18,16,10];
 for(let u=external?45:20;u<=(external?110:126);u++){
  if(inline&&Math.abs(mid-u)<10 || broken&&u>=50&&u<=90)continue;
  draw(u,30);
 }
 for(const [index,u] of pair.entries()){
  for(let v=23;v<=56;v++)draw(u,v);
  if(index&&!second)continue;
  const sign=(index?-1:1)*(external?-1:1);
  for(let d=1;d<=10;d++)for(let k=-Math.floor(d/4);k<=Math.floor(d/4);k++)draw(u+sign*d,30+k);
 }
 for(let u=mid-5;u<=mid+5;u++)for(let v=inline?27:20;v<=(inline?33:26);v++)if(u%3===0)draw(u,v);
 return [{width,height,data},[{id:'L1',box,rotation:vertical?90:0}],
  {material:{views:[{id:'V1',box:vertical?[56,20,50,106]:[20,56,106,50]}]},
   roles:{views:[{id:'V1',axes:null}]}}];
}

test('local review only, no mutations or invented model coordinates',()=>{
 const args=drawing(),before=structuredClone(args.slice(1)),bytes=Buffer.from(args[0].data);
 const r=local122(...args);
 assert.deepEqual(r.local_links,[{view_id:'V1',label_id:'L1',anchors:[[20,30],[126,30]],span_px:106,status:'review'}]);
 assert.deepEqual(r.questions[0].label_ids,['L1']);
 assert.match(r.questions[0].question,/диаметра/);
 assert.deepEqual(args.slice(1),before);
 assert.deepEqual(args[0].data,bytes);
});

test('vertical inline dimension in section stays local',()=>{
 const args=drawing({vertical:true,inline:true});
 Object.assign(args[2].roles.views[0],{section:true,axes:['X','Z']});
 const r=local122(...args);
 assert.deepEqual(r.local_links[0]?.anchors,[[30,20],[30,126]]);
 assert.match(r.questions[0].question,/секущая/);
});

test('external arrows support displaced text once, not an entire chamfer note',()=>{
 const args=drawing({external:true});
 args[1].push({...args[1][0],id:'L2'});
 const r=local122(...args);
 assert.equal(r.local_links.length,1);
 assert.equal(r.local_links[0].span_px,16);
 assert.equal(r.questions.length,1);
 assert.equal(local122(args[0],[{id:'L3',box:[82,18,48,10]}],args[2]).local_links.length,0);
});

test('a single arrow, missing shaft, assigned projection, isometry, frame and tied views are excluded',()=>{
 for(const opts of [{second:false},{broken:true}])assert.deepEqual(local122(...drawing(opts)),{local_links:[],questions:[]});
 for(const role of [{axes:['X','Y']},{isometric:true}]){
  const args=drawing();
  Object.assign(args[2].roles.views[0],role);
  assert.equal(local122(...args).local_links.length,0);
 }
 const args=drawing();
 args[2].dimensions={frame_review:[{label_id:'L1'}]};
 assert.equal(local122(...args).local_links.length,0);
 delete args[2].dimensions;
 args[2].material.views.push({...args[2].material.views[0],id:'V2'});
 assert.equal(local122(...args).local_links.length,0);
 assert.deepEqual(local122({},null,null),{local_links:[],questions:[]});
});
