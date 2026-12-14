// Corroborate a common image direction without choosing a signed view normal.
// Compare actual material boundaries in two views, independently of any label.
const validBox=box=>Array.isArray(box)&&box.length===4&&box.every(Number.isFinite)&&Math.min(...box.slice(2))>=24;
const end=(b,i)=>b[i]+b[i+2]-1;
const gap=(a,b,i)=>Math.max(a[i]-end(b,i),b[i]-end(a,i));

function stations(view,i){
 const b=view.box,j=1-i,mid=(b[j]+end(b,j))/2;
 const along=i===0?'x':'y';
 const edges=view.boundaries.filter(e=>typeof e.id==='string'&&
   Number.isFinite(e.coordinate_px)&&e.interval_px?.length===2&&e.interval_px.every(Number.isFinite)&&
   e.interval_px[1]-e.interval_px[0]>=8);
 const endpoints=edges.filter(e=>e.axis===along&&e.layer==='outer'&&
   e.coordinate_px>=b[j]-3&&e.coordinate_px<=end(b,j)+3&&Math.abs(e.coordinate_px-mid)>b[j+2]*.07)
  .flatMap(e=>e.interval_px.map(position=>({position,e,side:Math.sign(e.coordinate_px-mid)})))
  .filter(p=>p.position>b[i]+8&&p.position<end(b,i)-8);
 const cross=edges.filter(e=>e.axis===(i===0?'y':'x')&&['outer','inner'].includes(e.layer)&&
   e.coordinate_px>b[i]+8&&e.coordinate_px<end(b,i)-8&&
   e.interval_px[0]>=b[j]-3&&e.interval_px[1]<=end(b,j)+3);
 const raw=[];
 for(const a of endpoints){
  const opposed=endpoints.filter(p=>p.side!==a.side&&Math.abs(p.position-a.position)<=2);
  const upright=cross.filter(e=>Math.abs(e.coordinate_px-a.position)<=2&&
   e.interval_px.some(q=>Math.abs(q-a.e.coordinate_px)<=3));
  if(opposed.length||upright.length)raw.push({
   position:a.position,ids:[a.e.id,...opposed.map(p=>p.e.id),...upright.map(e=>e.id)]});
 }
 for(const e of cross){
  // A station at the silhouette limit can survive a broken longitudinal edge.
  if(e.interval_px[1]-e.interval_px[0]>=Math.max(12,b[j+2]*.09)&&
   (Math.abs(e.interval_px[0]-b[j])<=3||Math.abs(e.interval_px[1]-end(b,j))<=3))
    raw.push({position:e.coordinate_px,ids:[e.id]});
 }
 const groups=[];
 for(const s of raw.sort((a,b)=>a.position-b.position)){
  const group=groups.at(-1);
  if(group&&s.position-group[0].position<=4)group.push(s);
  else groups.push([s]);
 }
 return groups.map(group=>({position:group[Math.floor(group.length/2)].position,ids:[...new Set(group.flatMap(s=>s.ids))].sort()}));
}

function matchedStations(a,b,mirror,view,peer,i){
 const hits=[];
 for(const s of a){
  const pos=mirror?end(peer.box,i)-(s.position-view.box[i]):peer.box[i]+s.position-view.box[i];
  const options=b.filter(t=>Math.abs(pos-t.position)<=3);
  if(options.length!==1)continue;
  const [t]=options;
  if(hits.some(h=>Math.abs(h.position_px-s.position)<8||Math.abs(h.peer_position_px-t.position)<8))continue;
  hits.push({position_px:s.position,peer_position_px:t.position,
   view_boundary_ids:s.ids,peer_boundary_ids:t.ids});
 }
 return hits;
}

export function roleGeometry137(sheet,viewId,direction){
 const i=direction==='horizontal'?0:direction==='vertical'?1:-1;
 if(i<0)return null;
 const j=1-i,roles=sheet.roles?.views??[];
 const views=(sheet.material?.views??[]).filter(v=>{
  const role=roles.find(r=>r.id===v.id);
  return role&&!role.section&&!role.isometric&&role.evidence?.prior!=='possible_axonometric'&&
   validBox(v.box)&&Array.isArray(v.boundaries)&&v.boundaries.length<=200;
 });
 const view=views.find(v=>v.id===viewId);
 if(!view)return null;
 const candidates=[];
 const a=stations(view,i);
 for(const peer of views){
  if(peer===view||gap(view.box,peer.box,j)<6||Math.abs(view.box[i]-peer.box[i])>4||
   Math.abs(end(view.box,i)-end(peer.box,i))>4)continue;
  const b=stations(peer,i),direct=matchedStations(a,b,false,view,peer,i);
  const mirrored=matchedStations(a,b,true,view,peer,i);
  if(mirrored.length>=3)return null;
  if(direct.length>=3)candidates.push({peer_view_id:peer.id,direction,stations:direct,
   view_extent_px:[view.box[i],end(view.box,i)],peer_extent_px:[peer.box[i],end(peer.box,i)],
   orientation:'unresolved'});
 }
 return candidates.length===1?candidates[0]:null;
}
