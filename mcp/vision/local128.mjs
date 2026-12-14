// Compare two independent paths: geometric adjacency on a single row
// and the named bases supplied by the reader. Neither grants build access.
export function reconcile128(groups,review){
 const result=[];
 for(const group of groups?.groups??[])for(const g of group.chains){
   const ids=[g.total_id,...g.part_ids];
   const rows=ids.map(id=>review.rows.filter(r=>r.label_id===id&&r.view_id===group.view_id));
   const codes=new Set();
   if(rows.some(rs=>rs.length!==1))codes.add('MISSING_OR_DUPLICATE');
   else {
     const [whole,...parts]=rows.map(rs=>rs[0]);
     for(const r of [whole,...parts]){
       for(const code of r.codes)codes.add(code);
       if(r.kind!=='linear')codes.add('NON_LINEAR');
       if(r.role!==whole.role||r.possible_axis!==whole.possible_axis||r.caption_id!==whole.caption_id)
         codes.add('VERIFY_DIRECTION');
       const [p,q]=r.anchors_px,i=group.direction==='horizontal'?0:1;
       if(q[i]<=p[i]||Math.abs(q[1-i]-p[1-i])>2)codes.add('VERIFY_DIRECTION');
     }
     const bases=[parts[0].bases[0],...parts.map(r=>r.bases[1])];
     if(new Set(bases).size!==bases.length||whole.bases[0]!==bases[0]||whole.bases[1]!==bases.at(-1)||
       parts.some((r,k)=>r.bases[0]!==bases[k]))codes.add('VERIFY_JOINTS');
     const matches=review.chains.filter(c=>c.total_id===whole.label_id&&
       c.part_ids.length===parts.length&&parts.every((r,k)=>r.label_id===c.part_ids[k]));
     if(matches.length!==1)codes.add('UNCONFIRMED_PATH');
     else if(matches[0].conflict)codes.add('CHAIN_CONFLICT');
   }
   result.push({...g,view_id:group.view_id,codes:[...codes],consistent:codes.size===0});
 }
 return {review_only:true,chains:result};
}
