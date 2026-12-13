// Offline only. Use the entire first page only when it is complete.
import fs from 'node:fs';
const read=p=>JSON.parse(fs.readFileSync(p));
const dir=process.argv[2],source=read(dir+'/prepare_drawing_passport.json');
const labels=read(dir+'/detect_labels.json');
if(source.source.sha256!=='b9c7d885ea709b26ec53b1c468b922029a2067a667cb1a883d8fd2ba1c125e2f'||
 labels.drawing_id!==source.drawing_id||labels.total!==labels.items.length)throw Error('Incomplete or incorrect sheet');
const truth=read(new URL('./labels3001.json',import.meta.url));
const pairs=truth.map(({box:[x,y,w,h]})=>labels.items.map(({id,box:[u,v,a,b]})=>{
 const area=Math.max(0,Math.min(x+w,u+a)-Math.max(x,u))*Math.max(0,Math.min(y+h,v+b)-Math.max(y,v));
 const coverage=area/(w*h),iou=area/(w*h+a*b-area);
 return {id,iou,coverage,useful:coverage>=.9&&a*b<=4*w*h,close:iou>=.5,
  center:u<=x+w/2&&x+w/2<u+a&&v<=y+h/2&&y+h/2<v+b};
}).sort((a,b)=>b.iou-a.iou));
function match(key){
 let best=[],score=-1;
 const chosen=new Map();
 function visit(i,total){
  if(chosen.size+pairs.length-i<best.length)return;
  if(i===pairs.length){
   if(chosen.size>best.length||total>score){best=[...chosen];score=total}
   return;
  }
  for(const pair of pairs[i])if(pair[key]&&!chosen.has(pair.id)){
   chosen.set(pair.id,i);visit(i+1,total+pair.iou);chosen.delete(pair.id);
  }
  visit(i+1,total);
 }
 visit(0,0);
 return new Map(best.map(([id,i])=>[i,id]));
}
const matches=['useful','close','center'].map(match);
console.log('index,text,critical,useful,iou50,center,best_iou,best_iou_coverage');
truth.forEach(({text,critical},i)=>console.log([i+1,text,critical,...matches.map(m=>m.get(i)||'-'),
 pairs[i][0].iou.toFixed(3),pairs[i][0].coverage.toFixed(3)].join(',')));
