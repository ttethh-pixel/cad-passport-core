// Tiny anti-aliased arrowheads may occupy only one solid row. Look for
// increased ink mass just inside each witness, relative to the shaft itself.
function shafts(src,box,i){
 const [x,y,w,h]=box,j=1-i;
 const a=box[i],b=box[j],width=box[2+i],height=box[2+j];
 if(height<5||height>16||width<height*.9||width>height*7||
    x<0||y<0||x+w>src.width||y+h>src.height)return [];
 const d=src.data;
 let coloured=0;
 for(let r=y;r<y+h;r++)for(let c=x;c<x+w;c++){
  const k=4*(r*src.width+c);
  if((Math.max(d[k],d[k+1],d[k+2])-Math.min(d[k],d[k+1],d[k+2]))*d[k+3]>50*255)coloured++;
 }
 if(coloured<Math.max(8,.09*w*h))return [];
 const mid=Math.floor(a+width/2);
 const ink=(u,v)=>{
  const X=i?v:u,Y=i?u:v;
  if(X<0||Y<0||X>=src.width||Y>=src.height)return 0;
  const k=4*(Y*src.width+X);
  if(Math.max(d[k],d[k+1],d[k+2])-Math.min(d[k],d[k+1],d[k+2])>30)return 0;
  return (255-Math.max(d[k],d[k+1],d[k+2]))*d[k+3]/255;
 };
 const out=[];
 for(let v=b-Math.ceil(.32*height);v<=b+height*1.32;v++){
  if(v>b+.26*height&&v<b+.74*height||ink(mid,v)<90)continue;
  const mass=u=>ink(u,v-1)+ink(u,v)+ink(u,v+1);
  const base=Math.min(mass(mid-1),mass(mid),mass(mid+1));
  if(base<125||base>470)continue;
  function ray(dir){
   let end=height*64;
   for(let s=1;s<=end;s++){
    const u=mid+dir*s;
    if(ink(u,v)<36)return;
    if(s<width*.32)continue;
    let cross=0;
    for(const q of [-4,-3,-2,2,3,4])if(ink(u,v+q)>48)cross++;
    if(cross<5)continue;
    let peak=0;
    for(let k=2;k<Math.min(s-1,height);k++){
     const p=u-dir*k;
     if(ink(p,v-2)>45&&ink(p,v+2)>45)continue;
     peak=Math.max(peak,mass(p));
    }
    // A thin hidden edge can cross the arrow itself. Continue only while
    // the shaft stays uninterrupted, never accept the crossing on its own.
    if(peak>=base+39)return u;
    end=Math.min(end,s+height);
   }
  }
  const l=ray(-1);
  if(l==null)continue;
  const r=ray(1);
  if(r==null||Math.abs(l+r-2*a-width+1)>.68*height)continue;
  out.push({l,r,v,strength:ink(mid,v)});
 }
 return out;
}

export function colour122(src,labels,sheet){
 if(!Number.isSafeInteger(src?.width)||!Number.isSafeInteger(src.height)||
    src.data?.length!==src.width*src.height*4||!Array.isArray(labels)||
    !Array.isArray(sheet?.material?.views)||!Array.isArray(sheet.roles?.views))return [];
 const axes=new Map(sheet.roles.views.map(v=>[v.id,v.axes]));
 const dims=sheet.dimensions??{};
 const blocked=new Set([...(dims.frame_review??[]),...(dims.alternate_review??[])].map(l=>l.label_id));
 const links=[];
 for(const label of labels){
  if(!label?.id||blocked.has(label.id)||label.review120&&label.review120!=='colour_component')continue;
  const box=label.reading_box120??label.box;
  if(!Array.isArray(box)||box.length!==4||!box.every(Number.isSafeInteger))continue;
  const i=label.rotation%180?1:0,j=1-i,h=box[j+2];
  const results=shafts(src,box,i).sort((a,b)=>b.strength-a.strength);
  if(!results.length)continue;
  const {l,r,v}=results[0];
  if(results.some(p=>Math.abs(p.v-v)>2||Math.abs(p.l-l)+Math.abs(p.r-r)>4))continue;
  const choices=[];
  for(const view of sheet.material.views){
   const axis=axes.get(view.id)?.[i];
   if(!axis||!view.box)continue;
   const x=view.box[i],y=view.box[j],end=x+view.box[i+2];
   const gap=Math.max(0,y-v,v-y-view.box[j+2]),tol=Math.max(3,.5*h);
   if(l<x-tol||r>end+tol||gap>12*h)continue;
   // The projected span of a shallow recess may be only a few pixels
   // shorter than the outer face. A symmetric inset is not a stock size.
   const overall=Math.abs(l-x)<=tol&&Math.abs(r-end)<=tol&&!(l-x>=2&&end-r>=2);
   choices.push({gap,view_id:view.id,axis,kind:overall?'overall':'step'});
  }
  choices.sort((a,b)=>a.gap-b.gap);
  if(!choices.length||choices[1]?.gap<=choices[0].gap+h*.5)continue;
  const {view_id,axis,kind}=choices[0],point=u=>i?[v,u]:[u,v];
  links.push({view_id,axis,kind,box:label.box,label_id:label.id,span_px:r-l,
   segment:'colour-'+label.id,anchors:[point(l),point(r)],arrow_evidence:[true,true],
   status:'review',score:1,nominal_mm:null,ref:null,origin:'colour_shaft'});
  blocked.add(label.id);
 }
 return links;
}
