// Test the support type for a new shaft only if earlier candidates belonged
// to another text row. Keep the original ambiguity for readings and CAD.
export function scoped126(sheet,labels){
 const d=sheet.dimensions,ok=new Set();
 const byId=new Map(labels.map(l=>[l.id,l]));
 for(const l of d.links){
   if(!d.ambiguous.includes(l.label_id)||l.kind!=='step'||l.status!=='review'||l.origin!=='paired_shaft'||
    l.ref||l.nominal_mm!=null||l.arrow_evidence?.length!==2||!l.arrow_evidence.every(Boolean))continue;
   const label=byId.get(l.label_id),box=label?.reading_box120;
   const v=sheet.roles.views.find(v=>v.id===l.view_id);
   if(!box||!v?.axes||!l.axis)continue;
   const i=v.axes.indexOf(l.axis),j=1-i;
   if(i<0||i!==Number(!!(label.rotation%180)))continue;
   const [a,b]=l.anchors,h=box[j+2],center=box[j]+h/2;
   if(Math.abs(a[j]-b[j])>2||Math.abs(center-a[j])>h*.4||
      Math.abs((a[i]+b[i])/2-box[i]-box[i+2]/2)>h*.5||
      Math.abs(a[i]-b[i])<=box[i+2]+4)continue;
   const earlier=d.alternatives126?.find(r=>r.label_id===l.label_id);
   if(earlier?.truncated||earlier?.reason==='duplicate_reading')continue;
   const old=[...earlier?.hits??[],...(d.alternate_review??[]).filter(r=>r.label_id===l.label_id)];
   if(!old.length||old.some(o=>o.view_id!==l.view_id||o.axis!==l.axis||
      !o.anchors?.every(p=>Math.abs(p[j]-center)>h)))continue;
   if(d.links.some(q=>q!==l&&q.view_id===l.view_id&&q.axis===l.axis&&
      q.anchors?.every(p=>l.anchors.some(t=>Math.hypot(t[0]-p[0],t[1]-p[1])<=4))))continue;
   ok.add(l.label_id);
 }
 return ok;
}
