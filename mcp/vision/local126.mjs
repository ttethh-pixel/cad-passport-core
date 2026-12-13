// Local evidence stays separate from confirmed passport parameters.
// Only compare explicitly identified surfaces on the same named view.
export function checkLocal126(tasks,answers){
 if(!tasks||!Array.isArray(answers)||answers.length>64)throw Error('Supply current caption answers and up to 64 local readings');
 const rows=[],chains=[];
 const items=new Map(tasks.items.map(q=>[q.label_id,q]));
 for(const a of answers){
   const t=items.get(a?.label_id);
   if(!t||a.view_id!==t.view_id||a.caption_id!==t.caption_id)throw Error('Check current caption, label and view');
   if(typeof a.text!=='string'||a.text.length>80)throw Error('Check literal reading');
   const m=/^\s*([Øø⌀∅])?\s*(\d+(?:[.,]\d+)?)\s*$/u.exec(a.text);
   const codes=[];
   if(answers.filter(b=>b?.label_id===a.label_id).length!==1)codes.push('DUPLICATE');
   if(!m||!(Number(m[2].replace(',','.'))>0))codes.push('VERIFY_TEXT');
   if(a.unit!=='mm'&&a.unit!=='мм')codes.push('VERIFY_UNITS');
   if(!['diameter','linear'].includes(a.kind)||m&&!!m[1]!== (a.kind==='diameter'))codes.push('VERIFY_SYMBOL');
   if(a.role!==t.role||a.axis!==t.possible_axis)codes.push('VERIFY_DIRECTION');
   const bases=[a.from,a.to].map(s=>typeof s==='string'?s.trim():'');
   if(bases.some(s=>!s||s.length>80||s==='?')||bases[0]===bases[1])codes.push('VERIFY_BASES');
   rows.push({...t,text:a.text,kind:a.kind,unit:a.unit,bases,codes,
     ...(!codes.length&&{reported_mm:Number(m[2].replace(',','.'))})});
 }
 const eligible=rows.filter(r=>!r.codes.length&&r.kind==='linear');
 const span=r=>{
   const [p,q]=r.anchors_px;
   const i=Math.abs(p[0]-q[0])>Math.abs(p[1]-q[1])?0:1;
   return {i,lo:p[i],hi:q[i]};
 };
 for(const target of eligible){
   const {i,lo,hi}=span(target);
   if(hi<=lo)continue;
   const pieces=eligible.filter(r=>r!==target&&r.view_id===target.view_id&&
     r.possible_axis===target.possible_axis&&span(r).i===i&&span(r).hi>span(r).lo&&
     span(r).lo>=lo-2&&span(r).hi<=hi+2&&span(r).hi-span(r).lo<hi-lo-2);
   let base=target.bases[0],at=lo;
   const path=[];
   while(path.length<pieces.length){
     const next=pieces.filter(r=>r.bases[0]===base&&Math.abs(span(r).lo-at)<=2&&!path.includes(r));
     if(next.length!==1)break;
     const r=next[0];path.push(r);base=r.bases[1];at=span(r).hi;
     if(base===target.bases[1])break;
   }
   if(path.length<2||base!==target.bases[1]||Math.abs(at-hi)>2)continue;
   const sum=path.reduce((n,r)=>n+r.reported_mm,0);
   const conflict=Math.abs(target.reported_mm-sum)>1e-6;
   chains.push({total_id:target.label_id,part_ids:path.map(r=>r.label_id),sum_mm:sum,conflict});
   if(conflict)for(const r of [target,...path])if(!r.codes.includes('CHAIN_CONFLICT'))r.codes.push('CHAIN_CONFLICT');
 }
 return {review_only:true,rows,chains,missing:tasks.items.filter(t=>!rows.some(r=>r.label_id===t.label_id)).map(t=>t.label_id),
  instruction:'Проверены только форма записи и явно заданные цепи. Сверь поверхности с чертежом. Перенос в паспорт и построение не выполнялись.'};
}
