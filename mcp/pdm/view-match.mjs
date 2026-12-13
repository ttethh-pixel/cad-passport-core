// Compare the drawing field, independently of white margins. Only recognise
// the landscape ESKD layout when its frame and stamp are actually present.
const dark=(d,k)=>d[k+3]>128&&d[k]+d[k+1]+d[k+2]<570;
export function drawingField({data,width:w,height:h},reference=false){
  const rows=new Uint32Array(h),cols=new Uint32Array(w);
  for(let j=0,k=0;j<h;j++)for(let i=0;i<w;i++,k+=4){
    if(dark(data,k)){rows[j]++;cols[i]++;}
  }
  const frame=rows.some((v,j)=>j>h*.005&&j<h*.06&&v>w*.88);
  let l=0,t=0,r=w,b=h;
  if(reference){
    if(!frame||w/h<1.37||w/h>1.46)return;
    const stamp=rows.findIndex((v,j)=>j>h*.75&&j<h*.83&&v>w*.42);
    const left=cols.findLastIndex((v,i)=>i<w*.07&&v>h*.9);
    const right=cols.findIndex((v,i)=>i>w*.94&&v>h*.9);
    const top=rows.findLastIndex((v,j)=>j<h*.04&&v>w*.88);
    if(stamp<0||left<0||right<0||top<0)return;
    l=left+4;r=right-3;t=top+4;b=stamp-3;
  }else if(frame)return;
  let x0=w,y0=h,x1=0,y1=0;
  const pixels=[];
  for(let j=t;j<b;j++)for(let i=l;i<r;i++){
    // Rotated designation cell in the upper-left corner.
    if(reference&&i<w*.22&&j<h*.07)continue;
    if(!dark(data,4*(j*w+i)))continue;
    pixels.push(j*w+i);
    if(pixels.length>1200000)return;
    x0=Math.min(i,x0);x1=Math.max(i,x1);y0=Math.min(j,y0);y1=Math.max(j,y1);
  }
  const width=x1-x0+1,height=y1-y0+1;
  if(width<550||height<450||pixels.length<4000)return;
  const views=[[],[],[],[]],profile=new Float64Array(48*36);
  for(const p of pixels){
    const x=p%w-x0,y=Math.floor(p/w)-y0;
    const i=Math.floor(x*48/width),j=Math.floor(y*36/height);
    profile[i+48*j]++;
    views[Number(i>=24)+2*Number(j>=18)].push(y*width+x);
  }
  if(views.some(v=>v.length<400))return;
  return {width,height,x0,y0,profile,views:views.map(v=>Uint32Array.from(v))};
}

export function shortlist(a,b){
  if(!a||!b||Math.abs(a.width*b.height/(b.width*a.height)-1)>.014)return 0;
  let ab=0,aa=0,bb=0;
  for(let i=0;i<a.profile.length;i++){
    const x=a.profile[i],y=b.profile[i];
    ab+=x*y;aa+=x*x;bb+=y*y;
  }
  return ab/Math.sqrt(aa*bb);
}

// Registration is shared by all four regions. Do not let a close match on
// a single view or on captions hide a changed hole or dimension elsewhere.
function mask(field){
  const {width:w,height:h,views}=field;
  const data=new Uint8Array((w+6)*(h+6));
  for(const points of views)for(const p of points){
    const pos=(Math.floor(p/w)+3)*(w+6)+p%w+3;
    data[pos]=2;
    for(let j=-1;j<=1;j++)for(let i=-1;i<=1;i++)data[pos+j*(w+6)+i]||=1;
  }
  return data;
}
function coverage(from,to,map,scale,dx,dy,step){
  const {width:w}=from,stride=to.width+6;
  let sum=0,total=0,peak=0;
  const hits=[],changes=new Map();
  for(const view of from.views){
    let lost=0;
    for(let n=0;n<view.length;n+=step){
      const p=view[n],x=Math.round((p%w+.5)*scale+dx-.5),y=Math.round((Math.floor(p/w)+.5)*scale+dy-.5);
      const v=x>=-1&&x<=to.width&&y>=-1&&y<=to.height?map[(y+3)*stride+x+3]:0;
      if(step>1){sum+=v;continue;}
      if(v)continue;
      lost++;
      // Count unmatched strokes in overlapping windows at text scale.
      for(const offset of [0,8]){
        const k=offset*10000000+Math.floor((x+offset)/16)+Math.floor((y+offset)/16)*10000;
        const count=(changes.get(k)||0)+1;
        changes.set(k,count);peak=Math.max(peak,count);
      }
    }
    total+=view.length;
    hits.push(1-lost/view.length);
    if(step===1)sum+=view.length-lost;
  }
  return step>1?sum:{score:sum/total,hits,peak};
}
export function compareViews(ref,q){
  const s=(q.width/ref.width+q.height/ref.height)/2,query=mask(q);
  let best=-1,fit;
  for(let i=-6;i<=6;i++){
    const scale=s+i*.5/ref.width;
    for(let u=-2;u<=2;u++)for(let v=-2;v<=2;v++){
      const dx=(q.width-ref.width*scale)/2+u*.5,dy=(q.height-ref.height*scale)/2+v*.5;
      const score=coverage(ref,q,query,scale,dx,dy,17);
      if(score>best){best=score;fit={scale,dx,dy};}
    }
  }
  const {scale,dx,dy}=fit;
  const a=coverage(ref,q,query,scale,dx,dy,1);
  const reference=mask(ref);
  const text=checkText(ref,reference,{width:q.width,data:query},fit);
  const b=coverage(q,ref,reference,1/scale,-dx/scale,-dy/scale,1);
  const views=a.hits.map((v,i)=>Math.min(v,b.hits[i]));
  const score=Math.min(a.score,b.score);
  const peak=Math.max(a.peak*Math.min(1,scale),b.peak*Math.min(1,1/scale));
  const reason=score<.975||Math.min(...views)<.945?'GEOMETRY_MISMATCH':peak>16||text.worst>.19?'LOCAL_CHANGE':text.count<8?'INSUFFICIENT_TEXT':null;
  return {score,views,peak,reason,text};
}

// Compare small isolated glyphs in dimension strings independently of long
// contour lines. Horizontal and vertical strings share the same patch test.
function glyphs(field){
  const {width:w,height:h,views}=field;
  const ink=new Uint8Array(w*h);
  for(const v of views)for(const p of v)ink[p]=1;
  const boxes=[];
  for(const v of views)for(const p of v){
    if(!ink[p])continue;
    const queue=[p];ink[p]=0;
    let l=w,t=h,r=0,b=0;
    for(let i=0;i<queue.length;i++){
      const k=queue[i],x=k%w,y=Math.floor(k/w);
      l=Math.min(l,x);t=Math.min(t,y);r=Math.max(r,x);b=Math.max(b,y);
      for(let j=-1;j<=1;j++)for(let u=-1;u<=1;u++){
        const next=k+j*w+u;
        if(x+u>=0&&x+u<w&&ink[next]){ink[next]=0;queue.push(next);}
      }
    }
    const a=r-l+1,c=b-t+1;
    if(Math.max(a,c)>=14&&Math.max(a,c)<=22&&Math.min(a,c)>=4&&Math.min(a,c)<=14)
      boxes.push({l,t,r,b,vertical:a>c});
  }
  if(boxes.length>1000)return [];
  return boxes.filter(a=>boxes.filter(b=>b.vertical===a.vertical&&(a.vertical?
    Math.abs(a.r-b.r)<=2&&Math.abs(a.t-b.t)<48:Math.abs(a.b-b.b)<=2&&Math.abs(a.l-b.l)<48)).length>=3);
}
function checkText(ref,reference,query,{scale,dx,dy}){
  const boxes=glyphs(ref);
  let worst=0,area;
  for(const box of boxes){
    const {l,r,t,b}=box;
    let best=1;
    for(const u of [-.5,0,.5])for(const v of [-.5,0,.5]){
      let total=0,diff=0;
      for(let y=t;y<=b;y++)for(let x=l;x<=r;x++){
        const i=(x+.5)*scale+dx+u-.5,j=(y+.5)*scale+dy+v-.5;
        const m=Math.floor(i),n=Math.floor(j),wx=i-m,wy=j-n;
        const stride=query.width+6,k=(n+3)*stride+m+3;
        const q=query.data;
        const value=(1-wy)*((1-wx)*(q[k]===2)+wx*(q[k+1]===2))+wy*((1-wx)*(q[k+stride]===2)+wx*(q[k+stride+1]===2));
        const target=Number(reference[(y+3)*(ref.width+6)+x+3]===2);
        diff+=(target-value)**2;total+=target+value*value;
      }
      best=Math.min(best,diff/(total||1));
    }
    if(best>worst){worst=best;area=box;}
  }
  return {count:boxes.length,worst,area};
}
