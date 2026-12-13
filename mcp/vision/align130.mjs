import {align129} from './align129.mjs';

export function align130(sheet){
 return align129(sheet,true);
}

export function compare130(alignment,review){
 const pairs=alignment.pairs.map(p=>{
   const matches=p.labels.map(id=>review.rows.filter(r=>r.label_id===id));
   if(matches.some(m=>m.length!==1))return {...p,result:'CHECK_READINGS'};
   const rows=matches.map(m=>m[0]);
   const [a,b]=rows;
   if(rows.some((r,k)=>r.view_id!==p.views[k]))return {...p,result:'CHECK_READINGS'};
   if(p.mapping==='undetermined'||!p.descending||!a.possible_axis||a.possible_axis!==b.possible_axis||
      rows.some(r=>r.codes?.length||r.kind!=='linear'))return {...p,result:'CHECK_DIRECTION_OR_KIND'};
   if(rows.some(r=>!Number.isFinite(r.reported_mm)||r.reported_mm<=0||!['mm','мм'].includes(r.unit)))
     return {...p,result:'CHECK_READINGS'};
   if(rows.some(r=>r.bases?.length!==2||r.bases[0]===r.bases[1]||r.bases.some(v=>!v||v==='?')))
     return {...p,result:'CHECK_BASES'};
   // "from" belongs to the first raw anchor. Sort the bases in the same
   // order as the geometry, then undo a reflection between views once.
   const flip=(p.descending[0]!==p.descending[1])!==(p.mapping==='reflected');
   const ends=flip?[...b.bases].reverse():b.bases;
   if(a.bases.some((v,k)=>ends[k]!==v))return {...p,result:'CHECK_BASES'};
   return {...p,result:Math.abs(a.reported_mm-b.reported_mm)<=1e-6?'CONSISTENT':'VALUE_CONFLICT'};
 });
 return {review_only:true,pairs};
}
