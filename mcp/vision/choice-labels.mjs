const glyphs={
 А:[14,17,17,31,17,17,17],Б:[31,16,16,30,17,17,30],В:[30,17,17,30,17,17,30],
 Г:[31,16,16,16,16,16,16],Д:[14,10,10,10,10,31,17],Е:[31,16,16,30,16,16,31],
 Ж:[21,21,21,14,21,21,21],З:[14,17,1,6,1,17,14]
};
export function choices(q){
 const available=q.options.filter(o=>o.ref&&o.unit===q.unit&&Number.isFinite(o.value));
 return available.map((o,i)=>({...o,letter:Object.keys(glyphs)[i],question_id:q.id,issued_revision:q.issued_revision,
  parameter:q.parameter,feature_id:q.parameter.startsWith('draft.')?null:q.parameter.split('.')[0],candidate_id:o.id}));
}
export function decode(q,input){
 if(typeof input!=='string')return null;
 const raw=input.trim().toUpperCase();
 if(raw==='ПО ЧЕРТЕЖУ НЕ ОПРЕДЕЛИТЬ')return {decision:'unknown'};
 const opts=choices(q);
 const letters=raw==='ОБА'&&opts.length===2?opts.map(o=>o.letter):raw.split(/[, +/]+/);
 if(new Set(letters).size!==letters.length)return null;
 const selected=letters.map(k=>opts.find(o=>o.letter===k));
 if(!selected.length||selected.some(o=>!o))return null;
 const {value,unit,ref}=selected[0];
 if(selected.length===1)return {decision:'binding',ref,value,unit,letters};
 // Multiple matching observations can be recorded but do not prove a unique support.
 if(selected.some(o=>o.value!==value||o.unit!==unit||o.ref.includes('.')!==ref.includes('.')))return null;
 return {decision:'value',value,unit,letters,observations:selected.map(o=>o.ref)};
}
export function annotate(img,q){
 const opts=choices(q),[ox,oy]=q.box;
 const frames=opts.map(({box:[x,y,w,h]})=>[x-ox-5,y-oy-5,w+10,h+10]);
 const fill=(x,y,w,h,c)=>{
  for(let j=Math.max(y,0);j<Math.min(img.height,y+h);j++)
   for(let i=Math.max(x,0);i<Math.min(img.width,x+w);i++)img.data.writeUInt32BE(c,(j*img.width+i)*4);
 };
 const occupied=[...frames];
 const ink=([x,y])=>{
  let sum=0;
  for(let j=y;j<y+38;j++)for(let i=x;i<x+32;i++){
   const k=4*(j*img.width+i);
   if(img.data[k+3]>64&&Math.min(img.data[k],img.data[k+1],img.data[k+2])<210)sum++;
  }
  return sum;
 };
 for(const [i,[x,y,w,h]] of frames.entries()){
  const color=[0x005ab8ff,0xb63c00ff,0x007354ff,0x762aaaFF][i%4];
  fill(x,y,w,3,color);fill(x,y+h-3,w,3,color);fill(x,y,3,h,color);fill(x+w-3,y,3,h,color);
  for(const [px,py] of opts[i].anchors_px??[]){
   if(!Number.isFinite(px)||!Number.isFinite(py))continue;
   const u=Math.round(px)-ox,v=Math.round(py)-oy;
   fill(u-7,v-7,15,2,color);fill(u-7,v+6,15,2,color);
   fill(u-7,v-7,2,15,color);fill(u+6,v-7,2,15,color);
  }
  const box=[[x,y-38],[x+w,y],[x-32,y],[x,y+h],[x+w-32,y-38],[x+w-32,y+h]].filter(([u,v])=>
   u>=0&&v>=0&&u+32<=img.width&&v+38<=img.height&&!occupied.some(([a,b,c,d])=>u<a+c&&u+32>a&&v<b+d&&v+38>b)).sort((a,b)=>ink(a)-ink(b))[0];
  if(!box)return false;
  const [u,v]=box;occupied.push([u,v,32,38]);fill(u,v,32,38,color);
  glyphs[opts[i].letter].forEach((row,j)=>{for(let k=0;k<5;k++)if(row&(16>>k))fill(u+6+k*4,v+5+j*4,4,4,0xffffffff)});
 }
 return true;
}
