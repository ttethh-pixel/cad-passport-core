// A focus at the common endpoint of two adjacent parts of the same
// locally closed dimension chain is not evidence of a third tiny length.
export function joint128(d){
 if(!d.detail128?.requests||!d.local127?.groups)return;
 const byId=new Map(d.local122?.local_links?.map(l=>[l.label_id,l]));
 const joints=[];
 for(const group of d.local127.groups){
   const i=group.direction==='horizontal'?0:1;
   for(const chain of group.chains){
     for(let k=1;k<chain.part_ids.length;k++){
       const l=byId.get(chain.part_ids[k-1]),r=byId.get(chain.part_ids[k]);
       if(!l||!r||l.view_id!==group.view_id||r.view_id!==group.view_id)continue;
       const a=l.anchors.reduce((x,y)=>x[i]>y[i]?x:y);
       const b=r.anchors.reduce((x,y)=>x[i]<y[i]?x:y);
       if(Math.hypot(a[0]-b[0],a[1]-b[1])<=2)
         joints.push({a,b,labels:[l.label_id,r.label_id]});
     }
   }
 }
 const held=[];
 d.detail128.requests=d.detail128.requests.filter(request=>{
   const matches=joints.filter(({a,b})=>[a,b].every(p=>
     Math.hypot(p[0]-request.focus_px[0],p[1]-request.focus_px[1])<=3));
   if(matches.length!==1)return true;
   held.push({...request,joint:matches[0].labels});
   return false;
 });
 if(held.length)d.joint128={review_only:true,held};
 if(!d.detail128.requests.length)delete d.detail128;
}
