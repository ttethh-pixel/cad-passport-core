// Only coordinates in the image. Never assume a view role, diameter or unit.
export function local127(dimensions){
 const rows=dimensions.local122?.local_links??[];
 if(!rows.length||rows.length>256)return;
 const groups=new Map(),seen=new Set();
 for(const {label_id:id,view_id,anchors} of rows){
   if(!id||!view_id||anchors?.length!==2||!anchors.every(p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite)))continue;
   if(seen.has(id))return;
   seen.add(id);
   const [p,q]=anchors,dx=Math.abs(p[0]-q[0]),dy=Math.abs(p[1]-q[1]);
   if(Math.min(dx,dy)>2||Math.max(dx,dy)<6)continue;
   const i=dx>dy?0:1,direction=i?'vertical':'horizontal',key=JSON.stringify([view_id,i]);
   if(!groups.has(key))groups.set(key,{view_id,direction,items:[],chains:[]});
   groups.get(key).items.push({id,lo:Math.min(p[i],q[i]),hi:Math.max(p[i],q[i]),row:(p[1-i]+q[1-i])/2});
 }
 for(const g of groups.values()){
   const same=(a,b)=>Math.abs(a-b)<=2;
   const items=g.items.sort((x,y)=>x.row-y.row||x.lo-y.lo);
   for(const total of items){
     const parts=items.filter(x=>Math.abs(x.row-total.row)>=6&&x.lo>=total.lo-2&&x.hi<=total.hi+2&&x.hi-x.lo<total.hi-total.lo-3);
     const candidates=[];
     for(const first of parts.filter(x=>same(x.lo,total.lo))){
       const line=parts.filter(x=>same(x.row,first.row));
       if(line.length<2||line[0]!==first||!same(line.at(-1).hi,total.hi))continue;
       if(line.some((x,n)=>n&&!same(x.lo,line[n-1].hi)))continue;
       candidates.push(line.map(x=>x.id));
     }
     if(candidates.length===1&&!items.some(x=>x!==total&&same(x.lo,total.lo)&&same(x.hi,total.hi)))
       g.chains.push({total_id:total.id,part_ids:candidates[0]});
   }
   g.label_ids=items.map(x=>x.id);delete g.items;
 }
 if(groups.size)return {review_only:true,groups:[...groups.values()],
   instruction:'Сначала прочитай подпись вида. Для каждой цепи проверь надписи целиком, знаки Ø и R, единицы и общие опоры. Направления заданы на листе. До проверки не назначай ось модели и не суммируй номиналы.'};
}
