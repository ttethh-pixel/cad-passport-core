// Reader-only work list. A text caption does not identify a bore or the
// sign of a projected coordinate, and local intervals stay out of links.
export function localTasks125(sheet,review){
 const local=sheet.dimensions.local122?.local_links??[];
 const seen=new Set(),items=[],held=[];
 for(const c of review.accepted){
   if(!c.axes||review.pending.some(q=>q.view_id===c.view_id)){
     if(c.local_ids.length)held.push({view_id:c.view_id,label_ids:c.local_ids,
      reason:c.requires_cut_direction?'CUT_DIRECTION_REQUIRED':'VERIFY_VIEW'});
     continue;
   }
   for(const l of local){
     if(l.view_id!==c.view_id||!c.local_ids.includes(l.label_id)||seen.has(l.label_id))continue;
     const [p,q]=l.anchors,dx=Math.abs(p[0]-q[0]),dy=Math.abs(p[1]-q[1]);
     if(Math.min(dx,dy)>2||Math.max(dx,dy)<4)continue;
     seen.add(l.label_id);
     items.push({label_id:l.label_id,view_id:l.view_id,caption_id:c.caption_id,role:c.role,
      possible_axis:c.axes[dx>dy?0:1],anchors_px:l.anchors,status:'review'});
   }
 }
 const batches=[];
 for(let i=0;i<items.length;i+=8)batches.push({label_ids:items.slice(i,i+8).map(l=>l.label_id)});
 return {review_only:true,items,batches,held,
  instruction:'Запроси tflex_detect_labels по каждой группе. Прочитай текст и единицы дословно, проверь знак диаметра, направление взгляда и обе опоры. Не переносить в план без проверки.'};
}
