// Compare a closed dimension row to independent material boundaries. A local
// match alone is NOT a view assignment, an OCR reading or a datum for CAD.
const one=(xs,p)=>{const hits=xs.filter(p);return hits.length===1?hits[0]:undefined};
const close=(a,b)=>Math.abs(a-b)<=2;
const roles={front:'front',back:'front',top:'plan',bottom:'plan',left:'side',right:'side'};

function geometry(src,sheet,labels,group,path){
 const {view_id,direction}=group;
 const i=direction==='horizontal'?0:1,j=1-i;
 const v=one(sheet.material.views,v=>v.id===view_id);
 const role=one(sheet.roles.views,v=>v.id===view_id);
 if(!v||!role||role.isometric||role.section||role.role!=='unknown'||role.axes)return;
 const b=v.box,d=sheet.dimensions;
 const ids=[path.total_id,...path.part_ids];
 if(new Set(ids).size!==ids.length||ids.length<3)return;
 const rows=[];
 for(const id of ids){
   const l=one(d.local122.local_links,l=>l.label_id===id);
   const label=one(labels,l=>l.id===id);
   if(!l||l.raster131?.review_only||!label||l.view_id!==view_id||l.status!=='review'||l.axis||l.nominal_mm!=null||
      d.ambiguous?.includes(id)||d.links.some(r=>r.label_id===id))return;
   const [p,q]=l.anchors;
   if(p[i]>=q[i]||!close(p[j],q[j])||!l.anchors.every(a=>a[0]>=0&&a[1]>=0&&a[0]<src.width&&a[1]<src.height))return;
   const rotation=label.rotation??label.turn120;
   if(!Number.isFinite(rotation)||rotation%90||Number(rotation%180!==0)!==i)return;
   if(d.links.some(r=>r.view_id===view_id&&r.anchors?.length===2&&r.anchors.every(a=>l.anchors.some(t=>Math.hypot(a[0]-t[0],a[1]-t[1])<=2))))return;
   rows.push({...l,box:label.box});
 }
 const [total,...parts]=rows;
 const [start,end]=total.anchors;
 if(!close(start[i],b[i])||!close(end[i],b[i]+b[i+2]-1))return;
 const near=parts[0].anchors[0][j],far=start[j];
 if(!(far>near&&near>b[j]+b[j+2]-1||far<near&&near<b[j]))return;
 // Adjacent pieces should terminate at actual perpendicular walls, not
 // arbitrary points inside a box or two unrelated extension lines.
 const walls=[];
 for(let n=0;n<=parts.length;n++){
   const a=n?parts[n-1].anchors[1]:start;
   const z=n===parts.length?end:parts[n].anchors[0];
   if(!close(a[i],z[i]))return;
   const tolerance=n===0||n===parts.length?3:2;
   const nearby=v.boundaries.filter(e=>e.axis===(i?'x':'y')&&
     (n===0||n===parts.length?e.layer==='outer':['inner','outer'].includes(e.layer))&&
     Math.abs(e.coordinate_px-a[i])<=tolerance&&Math.abs(e.coordinate_px-z[i])<=tolerance&&
     e.interval_px[1]-e.interval_px[0]>=6);
   const offset=e=>Math.max(Math.abs(e.coordinate_px-a[i]),Math.abs(e.coordinate_px-z[i]));
   const best=Math.min(...nearby.map(offset));
   const edges=nearby.filter(e=>offset(e)<=best+1);
   if(!edges.length||Math.max(...edges.map(e=>e.coordinate_px))-Math.min(...edges.map(e=>e.coordinate_px))>2)return;
   walls.push({coordinate_px:(a[i]+z[i])/2,boundary_ids:edges.map(e=>e.id)});
 }
 return {view_id,direction,i,rows,walls,ids};
}

function decide(s,g){
 const {ids,rows,i,view_id}=g;
 const cap=s.caption_evidence124;
 const c=one(cap?.accepted??[],q=>q.view_id===view_id);
 if(!c?.axes||!roles[c.role]||cap.pending.some(q=>q.view_id===view_id))return 'READ_CAPTION';
 if(cap.accepted.some(q=>q.view_id!==view_id&&q.role===c.role))return 'CHECK_VIEW';
 const path=one(s.local_review128?.chains??[],q=>q.total_id===ids[0]&&q.view_id===view_id);
 if(!path)return 'READ_CHAIN';
 if(!path.consistent||path.codes.length||path.part_ids.length!==ids.length-1||
    path.part_ids.some((id,k)=>ids[k+1]!==id))return 'CHECK_CHAIN';
 const readings=ids.map(id=>one(s.local_review126.rows,r=>r.label_id===id));
 if(readings.some(r=>!r||r.codes.length||r.kind!=='linear'||r.view_id!==view_id||
    r.caption_id!==c.caption_id||r.role!==c.role||r.possible_axis!==c.axes[i]||
    !Number.isFinite(r.reported_mm)||r.reported_mm<=0))return 'CHECK_READING';
 if(s.local_review129?.pairs.some(p=>p.labels.some(id=>ids.includes(id))&&p.result!=='CONSISTENT'))return 'CHECK_PROJECTION';
 // A wrong interior reading may cancel another wrong reading in the sum.
 // Never fill a nominal from the pixel ratio.
 const ratio=rows[0].span_px/readings[0].reported_mm;
 if(rows.some((l,k)=>Math.abs(l.span_px-ratio*readings[k].reported_mm)>3))return 'CHECK_PROPORTIONS';
 return c;
}

export function local131(src,sheet,labels){
 const d=sheet.dimensions;
 if(!d.local127?.groups||!d.local122?.local_links)return sheet;
 const candidates=[];
 for(const group of d.local127.groups)for(const path of group.chains){
   const g=geometry(src,sheet,labels,group,path);
   if(g)candidates.push(g);
 }
 if(!candidates.length)return sheet;
 const chains=[],links=[],assigned=new Map();
 for(const g of candidates){
   const {view_id,direction,ids,walls}=g;
   const clash=candidates.some(other=>other!==g&&other.ids.some(id=>ids.includes(id)));
   const answer=clash?'CHECK_DUPLICATE':decide(sheet,g);
   const code=typeof answer==='string'?answer:'REVIEW';
   chains.push({view_id,direction,total_id:ids[0],part_ids:ids.slice(1),walls,code});
   if(code!=='REVIEW')continue;
   assigned.set(view_id,answer);
   g.rows.forEach((l,k)=>links.push({...l,kind:k?'step':'overall',axis:answer.axes[g.i],
     origin:'local_chain131',caption_id:answer.caption_id,segment:'local-'+l.label_id,
     ref:null,nominal_mm:null,status:'review'}));
 }
 // This is a per-request response. Do not mutate the cached interpretation.
 sheet.local131={review_only:true,chains,
  instruction:'Сверь подпись вида, затем прочитай всю цепь и обе опоры каждой части. Стенки указаны в координатах листа. Не выводи номиналы из пикселей. Проверь знак направления отдельно.'};
 if(links.length){
   sheet.dimensions={...d,links:[...d.links,...links]};
   sheet.roles={...sheet.roles,views:sheet.roles.views.map(v=>{
     const c=assigned.get(v.id);
     return c?{...v,role:roles[c.role],axes:c.axes,caption131:{id:c.caption_id,direction:c.role,review_only:true}}:v;
   })};
 }
 return sheet;
}
