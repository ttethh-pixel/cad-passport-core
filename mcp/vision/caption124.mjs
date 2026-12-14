const names=new Map([
 ['FRONT','front'],['ВИД СПЕРЕДИ','front'],['BACK','back'],['ВИД СЗАДИ','back'],
 ['TOP','top'],['ВИД СВЕРХУ','top'],['BOTTOM','bottom'],['ВИД СНИЗУ','bottom'],
 ['LEFT','left'],['ВИД СЛЕВА','left'],['RIGHT','right'],['ВИД СПРАВА','right'],
 ['ISOMETRIC','isometric'],['ИЗОМЕТРИЯ','isometric']
]);
// Resolve literal captions only. No section normal, signed projection,
// diameter, or model parameter may be inferred from a caption alone.
export function captionAnswers124(requests,answers){
 if(!Array.isArray(answers)||answers.length>8)throw Error('Supply up to eight caption readings');
 const keyed=new Map(requests.map(q=>[q.caption_id,q]));
 const accepted=[],pending=[];
 for(const a of answers){
   const q=keyed.get(a?.caption_id);
   if(!q||a.view_id!==q.view_id||typeof a.text!=='string'||a.text.length>100)
     throw Error('Check caption, current view and literal text');
   const literal=a.text.trim().toUpperCase().replace(/\s+/g,' ');
   const section=/^(?:SECTION|РАЗРЕЗ|СЕЧЕНИЕ)\s+([A-ZА-ЯЁ])\s*[-–—]\s*\1$/u.exec(literal);
   const role=section?'section':names.get(literal);
   const item={caption_id:q.caption_id,view_id:q.view_id,text:a.text,local_ids:q.local_ids};
   if(!role||answers.filter(b=>b?.view_id===q.view_id).length!==1){
     pending.push({...item,reason:role?'MULTIPLE_CAPTIONS':'UNKNOWN_CAPTION'});continue;
   }
   const axes=['front','back'].includes(role)?['X','Z']:['left','right'].includes(role)?['Y','Z']:
    ['top','bottom'].includes(role)?['X','Y']:null;
   accepted.push({...item,role,axes,...(section&&{section:section[1],requires_cut_direction:true})});
 }
 for(const q of requests)if(!answers.some(a=>a.caption_id===q.caption_id))
   pending.push({...q,reason:'UNREAD'});
 return {review_only:true,accepted,pending};
}
