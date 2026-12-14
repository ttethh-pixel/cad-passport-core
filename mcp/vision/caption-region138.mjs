const inside=(a,b)=>a[0]>=b[0]&&a[1]>=b[1]&&a[0]+a[2]<=b[0]+b[2]&&a[1]+a[3]<=b[1]+b[3];
const validBox=(b,src)=>Array.isArray(b)&&b.length===4&&b.every(Number.isSafeInteger)&&
 b[2]>0&&b[3]>0&&inside(b,[0,0,src.width,src.height]);
const overlap=(a,b)=>[0,1].reduce((area,i)=>area*Math.max(0,Math.min(a[i]+a[i+2],b[i]+b[i+2])-Math.max(a[i],b[i])),1);

// Only inspect an existing detected text region. This does not recognise characters.
function compactRow(src,[x,y,w,h]){
 if(h<6||h>64||w<1.65*h||w>15*h||w>540)return;
 const bits=new Uint8Array(w*h);
 for(let j=0;j<h;j++)for(let i=0;i<w;i++){
  const p=((y+j)*src.width+x+i)*4;
  bits[j*w+i]=Number((765-src.data[p]-src.data[p+1]-src.data[p+2])*src.data[p+3]>225*255);
 }
 const parts=[];
 for(let k=0;k<bits.length;k++){
  if(!bits[k])continue;
  const queue=[k];
  bits[k]=0;
  let left=w,right=0,top=h,bottom=0;
  for(let n=0;n<queue.length;n++){
   const i=queue[n]%w,j=(queue[n]/w)|0;
   left=Math.min(left,i);right=Math.max(right,i);top=Math.min(top,j);bottom=Math.max(bottom,j);
   for(let v=Math.max(j-1,0);v<=Math.min(j+1,h-1);v++)
    for(let u=Math.max(i-1,0);u<=Math.min(i+1,w-1);u++){
     const p=v*w+u;
     if(bits[p]){bits[p]=0;queue.push(p)}
    }
  }
  if(queue.length<4)continue;
  // Clipped components or an attached dimension line make the region unsafe.
  if(!left||!top||right===w-1||bottom===h-1)return;
  parts.push({left,right,top,bottom,height:bottom-top+1});
 }
 if(parts.length<4||parts.length>20)return;
 const heights=parts.map(p=>p.height).sort((a,b)=>a-b);
 const median=heights[heights.length>>1],maxDrift=Math.max(2,Math.round(.23*median));
 if(median<5||parts.some(p=>p.height<.55*median||p.height>1.45*median||p.right-p.left+1>2.6*median))return;
 const baseline=Math.round(parts.reduce((sum,p)=>sum+p.bottom,0)/parts.length);
 if(parts.some(p=>Math.abs(p.bottom-baseline)>maxDrift))return;
 parts.sort((a,b)=>a.left-b.left);
 if(parts.some((p,k)=>k&&p.left-parts[k-1].right>1.2*median))return;
 return {components:parts.length,glyph_height_px:median,baseline_px:y+baseline};
}

function gapBelow(box,view){
 const [x,y,w,h]=view,centre=box[0]+box[2]/2;
 if(w<2*box[2]||box[0]<x||box[0]+box[2]>x+w||centre<x+.18*w||centre>x+.82*w)return;
 const gap=box[1]-y-h;
 if(gap<Math.max(3,Math.round(.22*box[3]))||gap>Math.min(280,Math.max(64,1.55*h)))return;
 return gap;
}

function dimensionShaftBelow(src,box){
 const [x,y,w,h]=box;
 const left=x-w,right=x+2*w;
 if(left<0||right>src.width)return false;
 for(let v=y+h;v<Math.min(src.height,y+h+Math.max(4,Math.ceil(h*.6)));v++){
  const parts=[0,0,0];
  for(let u=left;u<right;u++){
   const k=4*(v*src.width+u),a=src.data;
   if((765-a[k]-a[k+1]-a[k+2])*a[k+3]>24000)parts[Math.floor((u-left)/w)]++;
  }
  if(parts.every(n=>n>=.82*w))return true;
 }
 return false;
}

export function findCaptionRegions138(src,sheet,view_id,labels=[]){
 if(src?.data?.length!==4*src?.width*src?.height)return [];
 const regions=(sheet?.material?.views??[]).filter(v=>validBox(v.box,src));
 const own=regions.filter(v=>v.id===view_id);
 if(own.length!==1)return [];
 const boundaries=sheet?.dimensions??{};
 const blocked=new Set([...(boundaries.links??[]),...(boundaries.local122?.local_links??[]),
  ...(boundaries.frame_review??[]),...(boundaries.held133?.items??[])].map(x=>x.label_id));
 for(const id of boundaries.ambiguous??[])blocked.add(id);
 for(const request of sheet?.caption_review123?.requests??[])blocked.add(request.caption_id);
 const found=[];
 for(const label of labels){
  const {id,box}=label;
  const turn=label.rotation??label.turn120;
  if(typeof id!=='string'||blocked.has(id)||turn!==0&&turn!==180||!validBox(box,src))continue;
  const gap=gapBelow(box,own[0].box);
  if(gap===undefined)continue;
  const centre=box[0]+box[2]/2;
  // Refuse a region occupied by another view, or the corridor under a nearer view.
  if(regions.some(v=>v!==own[0]&&(overlap(box,v.box)>0||(
   centre>=v.box[0]&&centre<=v.box[0]+v.box[2]&&
   v.box[1]+v.box[3]<=box[1]&&box[1]-v.box[1]-v.box[3]<=gap+Math.max(4,box[3]/2)
  ))))continue;
  const row=compactRow(src,box);
  if(!row||dimensionShaftBelow(src,box))continue;
  found.push({box:[...box],label_id:id,evidence:{source:'detected_text_below_view',gap_px:gap,...row}});
 }
 // Aliases for the same ink are one region; disjoint competing regions stay separate.
 const unique=[];
 for(const row of found.sort((a,b)=>a.box[2]*a.box[3]-b.box[2]*b.box[3])){
  if(unique.some(other=>overlap(row.box,other.box)>=.85*Math.min(row.box[2]*row.box[3],other.box[2]*other.box[3])))continue;
  unique.push(row);
 }
 return unique.sort((a,b)=>a.box[1]-b.box[1]||a.box[0]-b.box[0]);
}
