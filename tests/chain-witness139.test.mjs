import test from 'node:test';
import assert from 'node:assert/strict';
import {witnessChains139} from '../mcp/vision/chain-witness139.mjs';

function fixture(){
 const width=480,height=330,data=new Uint8Array(width*height*4).fill(255);
 const src={width,height,data};
 const fill=(x,y,value=0)=>data.fill(value,4*(y*width+x),4*(y*width+x)+3);
 const view_id='projection',limit=[75,192,271,380],partRow=207;
 const references=limit.map((x,k)=>({id:'wall'+k,coordinate_px:x,interval_px:[40,155],axis:'y',
  layer:k===0||k===limit.length-1?'outer':'inner'}));
 const local_links=limit.slice(0,-1).map((x,k)=>({label_id:'part'+k,view_id,
  status:'review',anchors:[[x,partRow],[limit[k+1],partRow]],raster131:{review_only:true}}));
 const sheet={material:{views:[{id:view_id,box:[60,40,340,120],boundaries:references}]},
  roles:{views:[{id:view_id,role:'unknown'}]},dimensions:{links:[],local122:{local_links}}};
 for(let x=limit[0];x<=limit.at(-1);x++)fill(x,partRow);
 for(const x of limit)for(let y=120;y<=partRow;y++)fill(x,y);
 const labels=[];
 function addClosure(row,id){
  const [lo,hi]=[limit[0],limit.at(-1)];
  for(let x=lo;x<=hi;x++)fill(x,row);
  for(const x of [lo,hi]){
   for(let y=partRow;y<=row+3;y++)fill(x,y);
   for(let k=5;k<=10;k++)for(const dy of [-1,1])fill(x+(x===lo?k:-k),row+dy);
  }
  labels.push({id,rotation:0,box:[216,row-13,24,12]});
 }
 addClosure(235,'total');
 const get=()=>witnessChains139(src,sheet,labels);
 return {get,fill,src,labels,sheet,addClosure};
}

test('attaches one complete geometric closure and preserves aliases without nominal',()=>{
 const f=fixture();
 f.labels.push({id:'alias',rotation:0,box:[215,221,26,13]});
 const [result,...extra]=f.get();
 assert.equal(extra.length,0);
 assert.equal(result.total_id,'total');
 assert.deepEqual(result.part_ids,['part0','part1','part2']);
 assert.deepEqual(result.extent_px,[75,380]);
 assert.deepEqual(result.rows[0].aliases,['total','alias']);
 assert.equal(result.traces.length,4);
 assert(result.traces.every(p=>p.max_gap_px===0));
 assert(result.rows.every(r=>!('nominal_mm'in r)));
 assert.equal(f.sheet.dimensions.links.length,0);
});

test('a physically broken witness fails even if the bounding box and all labels remain',()=>{
 const f=fixture();
 for(let x=188;x<=195;x++)for(let y=175;y<=185;y++)f.fill(x,y,255);
 assert.deepEqual(f.get(),[]);
});

test('missing outer proof and neighbouring caption numbers do not close the chain',()=>{
 const f=fixture();
 f.sheet.material.views[0].boundaries[0].layer='hidden';
 assert.deepEqual(f.get(),[]);
 f.sheet.material.views[0].boundaries[0].layer='outer';
 f.labels[0].box[0]-=30;
 assert.deepEqual(f.get(),[]);
});

test('a competing parallel total is held',()=>{
 const f=fixture();
 f.addClosure(265,'competitor');
 assert.deepEqual(f.get(),[]);
});
