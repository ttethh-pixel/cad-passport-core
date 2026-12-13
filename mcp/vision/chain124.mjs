// Separate an aggregate reading from a chain on the same shaft.
export function chain124(d){
 const keep=[],review=[];
 for(const l of d.links){
   if(!l.anchors||l.ref||l.nominal_mm!=null||l.status!=='review'){keep.push(l);continue}
   const [a,b]=l.anchors,i=Math.abs(a[0]-b[0])>Math.abs(a[1]-b[1])?0:1,j=1-i;
   const lo=Math.min(a[i],b[i]),hi=Math.max(a[i],b[i]);
   const matches=d.links.filter(t=>t!==l&&t.anchors?.length===2&&t.axis===l.axis&&t.view_id===l.view_id&&
     t.anchors.every(p=>Math.abs(p[j]-a[j])<=2&&p[i]>=lo-2&&p[i]<=hi+2));
   const pieces=matches.filter(t=>t.kind==='step'&&t.span_px<(hi-lo)*.8&&t.arrow_evidence?.every(Boolean))
     .map(t=>[Math.min(...t.anchors.map(p=>p[i])),Math.max(...t.anchors.map(p=>p[i])),t.label_id])
     .sort((a,b)=>a[0]-b[0]);
   const chain=pieces.length>=2&&Math.abs(pieces[0][0]-lo)<=2&&Math.abs(pieces.at(-1)[1]-hi)<=2&&
     pieces.every(([x,y],k)=>y-x>=4&&(!k||Math.abs(pieces[k-1][1]-x)<=2));
   const competing=matches.some(t=>Math.abs(t.span_px-l.span_px)<=2);
   if(chain&&competing)review.push({...l,reason:'SHARED_CHAIN_SHAFT',parts:pieces.map(p=>p[2])});
   else if(l.kind==='overall'&&l.witness122?.reason==='AMBIGUOUS_WITNESS'&&
     l.arrow_evidence?.length===2&&!l.arrow_evidence.some(Boolean)&&d.ambiguous?.includes(l.label_id))
     review.push({...l,reason:'NO_DISTINCT_ARROWS'});
   else keep.push(l);
 }
 if(review.length){d.links=keep;d.chain_review124=review}
}

// Keep original label boxes. Change only the crop shown to the reader.
export function focus124(src,labels,d){
 const crops=new Map();
 const frames=new Map(labels.map(l=>[l.id,l]));
 for(const link of d.links){
   const l=frames.get(link.label_id);
   if(!l||(l.rotation??0)!==0||!link.anchors||link.kind!=='step')continue;
   const [[x,y],[x2,y2]]=link.anchors,w=x2-x;
   if(Math.abs(y-y2)>2||w<12)continue;
   const [a,b,u,v]=l.reading_box120??l.box;
   let box;
   if(['colour_shaft','offset_shaft'].includes(link.origin)&&w<=32&&
      (v>w*.78||u<w*.62&&Math.abs(a+u/2-x-w/2)<=w*.22)&&l.box[1]<=y&&l.box[1]+l.box[3]>=y-2){
     const h=Math.ceil(w*.53);
     box=[x,y-h,w,h+3];
   }else if(link.origin==='paired_shaft'&&l.box[2]>=w&&u<1.35*v&&w>=4*v&&w<=7*v&&
      Math.abs(a+u/2-x-w/2)<v*.3){
     const half=Math.ceil(v*.96);
     box=[Math.floor(x+w/2)-half,Math.min(b,y-Math.ceil(v*.65)),2*half,v+4];
   }
   if(box&&box[0]>=0&&box[1]>=0&&box[0]+box[2]<=src.width&&box[1]+box[3]<=src.height)
     crops.set(l.id,box);
 }
 return crops;
}
