import {corner124} from './corner124.mjs';
import {ring124} from './ring124.mjs';
// Each proposal describes a projected coordinate, never a hole or a nominal.
const coord=(box,i)=>box[i]+box[i+2]/2;
const near=(x,y,t)=>Math.abs(x-y)<=t;
function circleRows(views,g){
 return views.map(v=>({...v,rings:(g.circles??[]).filter(c=>c.radius>=4&&[0,1].every(k=>
   Math.abs(c.center[k]-coord(v.box,k))+c.radius<=v.box[k+2]/2+2))}));
}
function mapped(v,w,i,u){
 const j=w.axes.indexOf(v.axes[i]);
 if(j<0)return [];
 if(v.id===w.id)return [{j,x:u,path:'same_view'}];
 const a=v.box[i+2],b=w.box[j+2];
 if(!near(a,b,Math.max(4,.025*Math.max(a,b))))return [];
 if(i===j){
   if(!near(coord(v.box,i),coord(w.box,j),4))return [];
   return [{j,x:u,path:'aligned'}];
 }
 // Depth transfer between plan and profile. Under an unknown convention
 // the same axis must be supported for either reflection.
 if(v.axes[i]!=='Y')return [];
 const d=(u-coord(v.box,i))*b/a;
 return [1,-1].map(sign=>({j,x:coord(w.box,j)+d*sign,path:'folded'}));
}
function query(v,w,i,u,src,budget){
 const maps=mapped(v,w,i,u);
 if(!maps.length)return;
 const matches=maps.map(({j,x})=>{
   const vector=w.rings.filter(c=>near(c.center[j],x,Math.min(3.5,c.radius*.3)));
   if(!src||vector.length)return vector;
   const key=j+'/'+x;
   w.scans??=new Map();
   if(!w.scans.has(key)){
     if(budget&&budget.scans>=64){budget.skipped++;return []}
     const start=budget&&performance.now();
     w.scans.set(key,ring124(src,w.box,j,x));
     if(budget){budget.scans++;budget.ms+=performance.now()-start}
   }
   return w.scans.get(key);
 });
 if(matches.some(m=>!m.length))return;
 const rings=matches[0].filter(c=>matches.every(m=>m.some(t=>near(t.radius,c.radius,2))));
 if(!rings.length)return;
 return {view_id:w.id,raster:matches.some(m=>m[0].raster),transfer:maps[0].path,centers_px:matches.map(m=>m.find(c=>near(c.radius,rings[0].radius,2)).center),radius_px:rings[0].radius};
}
// A centreline can coincide with a wall further into a section. Require
// distinct runs along the measured direction plus independent projection.
function mixedStroke(src,v,i,p){
 if(!src?.data)return;
 const j=1-i,box=v.box,len=box[j+2];
 if(len<30||len>5000)return;
 const forward=p[j]<box[j],start=forward?box[j]:box[j]+len-1;
 if(!forward&&p[j]<box[j]+len)return;
 let lead=0,body=0,run=0,peak=0;
 for(let n=0;n<len;n++){
   const h=Math.round(p[i]),t=Math.round(start+(forward?n:-n));
   const x=i?t:h,y=i?h:t;
   if(x<0||y<0||x>=src.width||y>=src.height)continue;
   const q=4*(y*src.width+x),d=src.data,r=d[q],g=d[q+1],b=d[q+2];
   if(r-b>25&&g-b>12&&d[q+3]>180){
     if(n<len*.45)lead++;
     peak=Math.max(peak,++run);
   }else run=0;
   if(n>=len*.45&&b-r>25&&d[q+3]>180)body++;
 }
 if(lead>=.18*len&&body>=.23*len&&peak>=8)return {lead,body,peak};
}
export function axis124(src,sheet,g,mode,budget){
 const d=sheet.dimensions;
 const views=circleRows(sheet.roles.views.filter(v=>v.axes?.length===2&&!v.isometric)
  .map(v=>({...v,box:sheet.material.views.find(w=>w.id===v.id)?.box})).filter(v=>v.box),g);
 for(const a of d.datums123??[]){
   const l=d.links.find(l=>l.label_id===a.label_id);
   const v=views.find(v=>v.id===a.view_id);
   if(l?.kind==='overall'&&['guarded','corner'].includes(mode)){
     for(const [k,e] of a.evidence.entries()){
       if(e.kind!=='edge'||l.witness122?.verified)continue;
       a.evidence[k]={kind:'unknown',source:'overall_boundary_conflict',point_px:e.point_px,alternative:e};
       a[k?'to':'from']='unknown';
     }
   }
   if(!v||l?.kind!=='step'||!l.axis)continue;
   const i=v.axes.indexOf(l.axis);
   if(i<0||Math.abs(l.anchors[0][1-i]-l.anchors[1][1-i])>2)continue;
   for(const [k,e] of a.evidence.entries()){
     if(e.kind==='outer'||e.kind==='axis'||!['unverified_support','boundary'].includes(e.source))continue;
     const u=e.point_px[i];
     if(Math.abs(u-coord(v.box,i))>=v.box[i+2]/2-3)continue;
     const hits=views.map(w=>query(v,w,i,u,mode==='vector'?null:src,budget)).filter(Boolean);
     if(!hits.length)continue;
     const split=e.kind==='edge'&&hits.some(h=>h.view_id!==v.id)&&['mixed','combined','corner','guarded'].includes(mode)&&mixedStroke(src,v,i,e.point_px);
     const corner=['corner','guarded'].includes(mode)&&corner124(sheet.material.views.find(b=>b.id===a.view_id),i,u);
     const conflict=(e.kind==='edge'||!!corner)&&!split;
     a.evidence[k]={point_px:e.point_px,source:conflict?'competing_supports':'projected_center',
       kind:conflict?'unknown':'axis',projections:hits,...(split&&{split,alternative:e}),...(corner&&{corner}),...(conflict&&{alternative:e,options:['axis','edge']})};
     a[k?'to':'from']=a.evidence[k].kind;
   }
 }
}
