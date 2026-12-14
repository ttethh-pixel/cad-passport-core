// Measure a continuous extension and a connected turn onto the part. The
// projection box only bounds the search: none of its pixels are implicit.
export function rasterEdge123(src,view,p,i,side,clearance){
 const box=view?.box,d=src?.data;
 if(!Array.isArray(box)||box.length!==4||!box.every(Number.isSafeInteger)||
    !Array.isArray(p)||p.length!==2||!p.every(Number.isSafeInteger)||
    ![0,1].includes(i)||![0,1].includes(side)||!Number.isFinite(clearance)||clearance<0||
    !Number.isSafeInteger(src?.width)||!Number.isSafeInteger(src.height)||
    p[0]<0||p[1]<0||p[0]>=src.width||p[1]>=src.height||d?.length!==src.width*src.height*4)return;
 const j=1-i,W=box[i+2],H=box[j+2],inward=side?-1:1;
 if(Math.min(W,H)<18||box[0]<0||box[1]<0||box[0]+box[2]>src.width||
    box[1]+box[3]>src.height||W*H>4000000)return;
 const extreme=box[i]+side*(W-1),dir=p[j]<box[j]?1:-1;
 const near=box[j]+(dir<0?H-1:0),length=(near-p[j])*dir;
 if(length<6||length>1000||Math.abs(p[i]-extreme)>5)return;
 // u increases from the extreme towards the body, t follows the extension.
 const u0=(p[i]-extreme)*inward;
 function at(u,t){
  const a=extreme+inward*u,b=near+dir*t,x=i?b:a,y=i?a:b;
  if(x<0||y<0||x>=src.width||y>=src.height)return 0;
  const k=4*(y*src.width+x),r=d[k],g=d[k+1],b0=d[k+2];
  if((765-r-g-b0)*d[k+3]<165*255)return 0;
  return (Math.max(r,g,b0)-Math.min(r,g,b0))*d[k+3]>=32*255?2:1;
 }
 // Reject empty frames and simple ruled grids. Require partial strokes
 // inside the view after excluding continuous rows and columns.
 function detail(){
  const rows=new Uint32Array(H),cols=new Uint32Array(W);
  for(let t=5;t<H-5;t++)for(let u=5;u<W-5;u++){
   if(at(u,t)){rows[t]++;cols[u]++;}
  }
  let count=0;
  for(let t=5;t<H-5;t++)if(rows[t]&&rows[t]<.9*(W-10)){
   for(let u=5;u<W-5;u++)if(cols[u]<.9*(H-10)&&at(u,t)&&++count>=12)return true;
  }
  return false;
 }
 const depth=Math.min(48,Math.floor(H*.35)),reach=Math.min(W-3,depth+18);
 const run=Math.min(30,Math.max(12,Math.floor(H*.18)));
 // A rounded corner can leave the tangent extension visible inside the
 // box. Require a chromatic transition there, plus a connected bend to a
 // perpendicular material edge. Black extensions alone cannot prove a bend.
 function turn(u,start,colour){
  const lo=colour?-3:start-1,hi=start+3;
  const width=reach-u+2,mask=new Uint8Array(width*(hi-lo+1));
  const seed=colour?[1,2,0].find(k=>at(u+k-1,start)===2):1;
  if(seed==null)return;
  const queue=[(start-lo)*width+seed];
  mask[queue[0]]=1;
  for(let k=0;k<queue.length;k++){
   const pos=queue[k],a=pos%width,b=(pos-a)/width;
   for(let x=Math.max(0,a-1);x<=Math.min(width-1,a+1);x++){
    for(let y=Math.max(0,b-1);y<=Math.min(hi-lo,b+1);y++){
     const q=y*width+x;
     if(!mask[q]&&at(u+x-1,lo+y)>=(colour?2:1)){mask[q]=1;queue.push(q);}
    }
   }
  }
  for(let t=lo;t<=hi;t++){
   let n=0;
   for(let x=2;x<width;x++){
    n=mask[(t-lo)*width+x]?n+1:0;
    if(n>=10)return {return_at:near+t*dir,return_end:extreme+inward*(u+x-1)};
   }
  }
 }
 let detailOK;
 for(const colour of [true,false]){
  for(const offset of [0,-1,1,-2,2]){
   const u=u0+offset;
   if(Math.abs(u)>5||!at(u,-length))continue;
   let stop=-length;
   while(stop<depth&&at(u,stop+1))stop++;
   for(let s=-3;s<=Math.min(colour?depth:3,stop+clearance+1);s++){
    if(s+run>H||!at(u,s))continue;
    const gap=Math.max(0,s-stop-1);
    if(gap>clearance||length+s-gap<Math.max(5,length*.5))continue;
    let hits=0,outer=0,chromatic=0;
    for(let t=s;t<s+run;t++){
     const tone=at(u,t);
     if(tone)hits++;
     // A black tangent extension can overprint one side of a colour edge.
     if(tone===2||tone&&(at(u+1,t)===2||at(u-1,t)===2))chromatic++;
     if(at(u-4,t)||at(u-5,t))outer++;
    }
    if(hits<.96*run||outer>.20*run||colour&&chromatic<.85*run||!colour&&chromatic>.1*run)continue;
    const corner=turn(u,s,colour);
    if(!corner)continue;
    const contact=colour?near+dir*s:corner.return_at,coordinate=extreme+inward*u;
    const actualGap=Math.max(0,(contact-near)*dir-stop-1);
    if(actualGap>clearance||length+(contact-near)*dir-actualGap<Math.max(5,length*.5))continue;
    // A short blank followed by a resumed extension is still a break. A
    // single antialias pixel adjacent to the corner does not count as one.
    let resumed=false;
    for(let t=stop+2;t<(contact-near)*dir-1;t++)if(at(u,t)){resumed=true;break;}
    if(resumed)continue;
    if((view.boundaries??[]).some(e=>['hidden','hatch','inner','axis'].includes(e.layer)&&
      e.axis===['x','y'][j]&&Math.abs(e.coordinate_px-coordinate)<=2&&
      e.interval_px?.[0]<=contact+3&&e.interval_px?.[1]>=contact-3))continue;
    detailOK??=detail();
    if(!detailOK)return;
    return {edge:'raster-'+view.id+'-'+i+'-'+coordinate,side,length,gap:actualGap,contact,
     source:'raster',coordinate_px:coordinate,axis:['x','y'][j],
     interval_px:[near+dir*s,near+dir*(s+run-1)].sort((a,b)=>a-b),hits,chromatic,...corner};
   }
  }
 }
}
