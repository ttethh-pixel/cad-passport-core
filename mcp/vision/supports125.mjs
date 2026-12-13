import {raster125} from './raster125.mjs';
import {trace} from './witness122.mjs';
import {rasterEdge123} from './edge123.mjs';

function exterior(src,v,p,i,clearance){
 const side=Number(p[i]>v.box[i]+v.box[2+i]/2);
 let end=trace(src,v,p,i,side,clearance);
 if(end.reason==='NO_OUTER_EDGE')end=rasterEdge123(src,v,p,i,side,clearance)??end;
 if(!end.edge)return;
 const support_px=p.slice();
 support_px[1-i]=end.contact;
 return {kind:'outer',source:'single_witness',point_px:p,support_px,trace:end};
}

// Follow an extension only to the first view boundary. A gap at its end
// does not excuse an interruption followed by more ink along the shaft.
export function path125(src,box,p,i,clearance){
 const j=1-i,min=box[j],max=min+box[2+j]-1;
 const near=p[j]<min?min:p[j]>max?max:null;
 if(near===null)return;
 const length=Math.abs(near-p[j]),dir=Math.sign(near-p[j]);
 if(length<6||length>1000)return;
 let last=0,blank=0;
 for(let t=1;t<=length-3;t++){
   let ink=false;
   for(let delta=-2;delta<=2;delta++){
     const u=p[i]+delta,v=p[j]+t*dir,x=i?v:u,y=i?u:v;
     if(x<0||x>=src.width||y<0||y>=src.height)continue;
     const n=4*(y*src.width+x),d=src.data;
     if((765-d[n]-d[n+1]-d[n+2])*d[n+3]>135*255){ink=true;break}
   }
   if(!ink){blank++;continue}
   if(blank>=3)return;
   last=t;blank=0;
 }
 if(last<Math.max(5,.5*length)||length-last>clearance)return;
 return {length,gap:length-last,near,dir};
}

function interior(src,v,p,i,clearance){
 const path=path125(src,v.box,p,i,clearance);
 if(!path)return;
 const j=1-i,axis=i?'x':'y',edges=v.boundaries??[];
 const eps=Math.min(4,Math.max(2.5,v.box[2+i]*.005));
 const walls=edges.filter(e=>e.axis===axis&&['outer','inner','hidden'].includes(e.layer)&&
   Math.abs(e.coordinate_px-p[i])<=eps&&e.interval_px[1]-e.interval_px[0]>=8);
 for(const wall of walls){
   const [a,b]=wall.interval_px;
   const returns=edges.filter(e=>e.axis===(i?'y':'x')&&['outer','inner','hidden'].includes(e.layer)&&
     (Math.abs(e.coordinate_px-a)<=4||Math.abs(e.coordinate_px-b)<=4)&&
     e.interval_px[1]-e.interval_px[0]>=7&&
     e.interval_px.some(t=>Math.abs(t-wall.coordinate_px)<=eps+1));
   if(!returns.length)continue;
   const t=path.dir>0?a:b;
   const turn=returns.find(e=>Math.abs(e.coordinate_px-t)<=4)??returns[0];
   if(wall.layer==='hidden'&&turn.layer!=='hidden')continue;
   const support_px=p.slice();
   support_px[i]=wall.coordinate_px;support_px[j]=turn.coordinate_px;
   return {kind:'edge',source:'return_corner',point_px:p,support_px,path,segment:wall.id,
    return_edge:turn.id,line_type:wall.layer,material_side:wall.material_side??null};
 }
}

// A border alone or ruled grid is not material evidence.
export function hasDetail125(src,[x,y,w,h]){
 if(![x,y,w,h].every(Number.isSafeInteger)||w<18||h<18||w*h>4000000||
    x<0||y<0||x+w>src.width||y+h>src.height)return false;
 const rows=new Uint32Array(h),cols=new Uint32Array(w),d=src.data;
 const ink=(u,v)=>{
   const k=4*(x+u+(y+v)*src.width);
   return (765-d[k]-d[k+1]-d[k+2])*d[k+3]>135*255;
 };
 for(let v=5;v<h-5;v++)for(let u=5;u<w-5;u++)if(ink(u,v)){rows[v]++;cols[u]++}
 let count=0;
 for(let v=5;v<h-5;v++)if(rows[v]&&rows[v]<.9*(w-10)){
   for(let u=5;u<w-5;u++)if(cols[u]<.9*(h-10)&&ink(u,v)&&++count>=12)return true;
 }
 return false;
}

function linkedRaster(src,v,p,i,offset,clearance){
 const j=1-i;
 const outside=p[j]<v.box[j]||p[j]>=v.box[j]+v.box[j+2];
 const path=outside?path125(src,v.box,p,i,clearance):null;
 if(outside&&!path)return;
 const r=raster125(src,v,p,i,offset);
 if(!r)return;
 const [a,b]=r.interval_px;
 const ref=outside?path.near:p[j];
 if(Math.max(a-ref,ref-b)>Math.min(clearance,6))return;
 return {...r,...(path&&{path})};
}

export function supports125(src,sheet,mode){
 const d=sheet.dimensions;
 const detail=new Map();
 const views=new Map(sheet.material.views.map(v=>[v.id,v]));
 const links=new Map(d.links.map(l=>[l.label_id,l]));
 for(const a of d.datums123??[]){
   const l=links.get(a.label_id),v=views.get(a.view_id);
   if(!v||!l?.axis||l.view_id!==v.id||a.status!=='review')continue;
   const [start,end]=l.anchors;
   const i=Math.abs(start[0]-end[0])>Math.abs(start[1]-end[1])?0:1,j=1-i;
   const clearance=Math.max(3,Math.min(12,Math.ceil(l.box[j+2]*.48)));
   if(Math.abs(start[j]-end[j])>2||Math.abs(start[i]-end[i])<6)continue;
   for(const [k,e] of a.evidence.entries()){
     if(e.source!=='unverified_support'||e.kind!=='unknown'||!e.point_px.every(Number.isSafeInteger))continue;
     if(!detail.has(v.id))detail.set(v.id,hasDetail125(src,v.box));
     if(!detail.get(v.id))continue;
     const p=e.point_px;
     const offset=Math.min(p[i]-v.box[i],v.box[i]+v.box[i+2]-1-p[i]);
     let next;
     if(offset>=-3&&offset<=4&&['outer','combined'].includes(mode))next=exterior(src,v,p,i,clearance);
     if(offset>=6&&l.kind==='step'&&['inner','combined'].includes(mode))next=interior(src,v,p,i,clearance);
     if(!next&&['raster','combined'].includes(mode)&&l.kind==='step'&&l.arrow_evidence?.length===2&&l.arrow_evidence.every(Boolean))
       next=linkedRaster(src,v,p,i,offset,clearance);
     if(!next)continue;
     a.evidence[k]=next;
     a[k?'to':'from']=next.kind;
   }
 }
}
