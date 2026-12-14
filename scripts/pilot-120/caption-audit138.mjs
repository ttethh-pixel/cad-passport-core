// Score complete caption delivery and view association after the fresh calls finish.
import assert from 'node:assert/strict';
import fs from 'node:fs';

const [manifest,...inputs]=process.argv.slice(2);
const truth=JSON.parse(fs.readFileSync(manifest,'utf8'));
function intersection(a,b){
 return [0,1].reduce((area,i)=>area*Math.max(0,Math.min(a[i]+a[i+2],b[i]+b[i+2])-Math.max(a[i],b[i])),1);
}
const area=b=>b[2]*b[3];
const output=[];
for(const input of inputs){
 const info=JSON.parse(fs.readFileSync(input,'utf8'));
 const expected=truth.find(t=>t.sha256===info.sha256);
 assert(expected,'Unregistered input image');
 const matches=[],misses=[],misassigned=[];
 for(const target of expected.captions){
  const overlapping=info.frames.filter(f=>intersection(f.crop,target.ink_px)===area(target.ink_px));
  const right=overlapping.filter(f=>{
   const common=intersection(f.view_box,target.view_px);
   return common/(area(f.view_box)+area(target.view_px)-common)>=.65;
  });
  if(right.length)matches.push({literal:target.literal,frame:right[0]});
  else misses.push(target.literal);
  for(const f of overlapping.filter(f=>!right.includes(f)))misassigned.push({literal:target.literal,frame:f});
 }
 output.push({...info,id:expected.id,matches,misses,misassigned});
}
console.log(JSON.stringify(output,null,2));
