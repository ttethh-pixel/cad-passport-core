import {enabled117} from './study117.mjs';
import {circleBudget117} from './chroma117.mjs';
import cv from '@techstark/opencv-js';
import {ringCandidates,traceArcs} from './radial.mjs';
import {clip,valid,center,contains} from './regions.mjs';
import {continuousOuterDimension,splitOuterDimensions} from './split-outer-dimension.mjs';
export const ready=new Promise(resolve=>{if(cv.Mat)resolve();else cv.onRuntimeInitialized=()=>resolve();});
const dist=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
const cos72=Float64Array.from({length:72},(_,i)=>Math.cos(i*Math.PI/36));
const sin72=Float64Array.from({length:72},(_,i)=>Math.sin(i*Math.PI/36));
// On dense sheets weak Hough maxima generate many costly radius searches.
// Keep sensitivity for small regions. Independent contour fits still run.
export function circleVotes(edgeCount,area){
  return edgeCount>=32000&&edgeCount>area*.04?35:21;
}
function gray(src,x,y){
  const i=4*(y*src.width+x),p=src.data;
  return 255-(255-(p[i]+p[i+1]+p[i+2])/3)*p[i+3]/255;
}
export function ink(src,x,y,threshold=175){
  x=Math.round(x);y=Math.round(y);
  return x>=0&&y>=0&&x<src.width&&y<src.height&&gray(src,x,y)<threshold;
}
// Work on a bounded analysis plane. Return every feature in the original reference frame.
export async function graphics(src,region,labels=[]){
  await ready;
  const [x,y,w,h]=valid(region??[0,0,src.width,src.height],src);
  const s=Math.min(1,2400/Math.max(w,h)),W=Math.round(w*s),H=Math.round(h*s);
  if(W<16||H<16)throw Error('Select a larger region');
  const allocated=[],own=m=>{allocated.push(m);return m;};
  try{
    const mask=own(cv.Mat.zeros(H,W,cv.CV_8UC1)),pixels=mask.data;
    for(let v=0;v<h;v++)for(let u=0;u<w;u++)
      if(gray(src,x+u,y+v)<180)pixels[Math.min(H-1,Math.floor(v*s))*W+Math.min(W-1,Math.floor(u*s))]=255;
    const min=Math.min(W,H),threshold=Math.max(12,Math.round(min*.035));
    // Remove page borders, keeping internal witness lines.
    if(!region){
      for(let v=0;v<H;v++){
        let n=0;for(let u=0;u<W;u++)if(pixels[v*W+u])n++;
        if(n>W*.79)pixels.fill(0,v*W,(v+1)*W);
      }
      for(let u=0;u<W;u++){
        let n=0;for(let v=0;v<H;v++)if(pixels[v*W+u])n++;
        if(n>H*.79)for(let v=0;v<H;v++)pixels[v*W+u]=0;
      }
    }
    const lines=own(new cv.Mat());
    cv.HoughLinesP(mask,lines,1,Math.PI/180,Math.max(10,threshold*.6|0),threshold,3);
    const segments=[],xy=(a,b)=>[x+Math.round(a/s),y+Math.round(b/s)];
    for(let i=0;i<Math.min(lines.rows,4000);i++){
      const [u,v,r,b]=lines.data32S.subarray(i*4,i*4+4);
      let a=xy(u,v),z=xy(r,b);
      const axis=Math.abs(u-r)<=2?'y':Math.abs(v-b)<=2?'x':'oblique';
      if(axis==='y'?a[1]>z[1]:a[0]>z[0])[a,z]=[z,a];
      segments.push({a,b:z,axis,length:Math.round(dist(a,z))});
    }
    // Very thin grey dimension lines disappear at the contour threshold.
    for(const vertical of [false,true]){
      const length=vertical?h:w,count=vertical?w:h;
      for(let i=0;i<count;i++){
        let start=-1,end=-1;
        for(let j=0;j<=length;j++){
          if(j<length&&gray(src,x+(vertical?i:j),y+(vertical?j:i))<224){
            if(start<0)start=j;
            end=j;
          }else if(start>=0&&(j-end>2||j===length)){
            const len=end-start;
            if(len>=Math.max(12,threshold*.35/s)&&len<length*.82&&segments.length<8000){
              const point=k=>vertical?[x+i,y+k]:[x+k,y+i];
              segments.push({axis:vertical?'y':'x',a:point(start),b:point(end),length:len});
            }
            start=-1;
          }
        }
      }
    }
    segments.sort((a,b)=>b.length-a.length);
    const views=[],circles=[],arcs=[];
    const k=Math.max(3,Math.round(min*.018));
    const kernel=own(cv.getStructuringElement(cv.MORPH_RECT,new cv.Size(k,k)));
    const grouped=own(new cv.Mat()),contours=own(new cv.MatVector()),hierarchy=own(new cv.Mat());
    cv.dilate(mask,grouped,kernel);
    cv.findContours(grouped,contours,hierarchy,cv.RETR_EXTERNAL,cv.CHAIN_APPROX_SIMPLE);
    for(let i=0;i<contours.size();i++){
      const c=contours.get(i);
      try{
        const r=cv.boundingRect(c);
        if(r.width<min*.075||r.height<min*.07||r.width*r.height<W*H*.006)continue;
        const box=clip(x+r.x/s,y+r.y/s,x+(r.x+r.width)/s,y+(r.y+r.height)/s,src);
        const n=segments.filter(t=>t.axis==='oblique'&&contains(box,t.a)).length;
        views.push({box,kind_hint:n>=5?'possible_section':'view_or_table',
          labels:labels.filter(l=>contains(box,center(l.box))).map(l=>l.id)});
      }finally{c.delete();}
    }
    // Bound accumulator memory for full-size sheets. Concentric radii are sampled independently.
    const small=own(new cv.Mat()),hits=own(new cv.Mat()),q=Math.min(1,1100/Math.max(W,H));
    cv.resize(mask,small,new cv.Size(Math.round(W*q),Math.round(H*q)),0,0,cv.INTER_AREA);
    cv.GaussianBlur(small,small,new cv.Size(5,5),1.2);
    const edgeMask=own(new cv.Mat());
    cv.Canny(small,edgeMask,42,85);
    const edges=cv.countNonZero(edgeMask),pixelCount=small.cols*small.rows;
    const normalVotes=circleVotes(edges,pixelCount);
    const refine=['budget','combined'].includes(process.env.TFLEX_STUDY_118);
    const smallPass=refine?{}:null;
    const votes=refine||enabled117('budget')?circleBudget117(edges,pixelCount,normalVotes,edgeMask,smallPass):normalVotes;
    cv.HoughCircles(small,hits,cv.HOUGH_GRADIENT,1,9,85,votes,5,Math.round(min*q*.24));
    // The full search may rank every small rim below its centre limit.
    // Never truncate the original radius range or replace the large fits.
    const passes=[{peaks:hits,limit:120,radius:Infinity}];
    if(smallPass?.maxRadius){
     const peaks=own(new cv.Mat());
     cv.HoughCircles(small,peaks,cv.HOUGH_GRADIENT,1,9,85,normalVotes,5,smallPass.maxRadius);
     smallPass.centres=peaks.data32F.length/3;
     smallPass.checked=Math.min(256,smallPass.centres);
     passes.push({peaks,limit:smallPass.checked,radius:smallPass.maxRadius/(s*q)});
    }
    for(const {peaks,limit,radius} of passes)for(let i=0;i<Math.min(limit,peaks.data32F.length/3);i++){
      const [u,v,R]=peaks.data32F.subarray(3*i,3*i+3);
      const [cx,cy]=xy(u/q,v/q);
      const maxRadius=Math.min(cx-x,cy-y,x+w-cx,y+h-cy,min*.43/s,2.8*R/(s*q)+8,radius);
      let last=-10;
      for(let r=Math.max(5,Math.round(5/(s*q)));r<=maxRadius;r++){
        let n=0,run=0,best=0;
        const possibleArc=Math.abs(R/(s*q)-r)<.6;
        for(let j=0;j<72;j++){
          if(!possibleArc&&n+72-j<56)break;
          const dx=cos72[j],dy=sin72[j];
          let ok=false;
          for(let d=-2;d<=2&&!ok;d++)ok=ink(src,cx+(r+d)*dx,cy+(r+d)*dy);
          if(ok){n++;best=Math.max(best,++run);}else run=0;
        }
        if(n>=56&&r-last>4){
          if(!circles.some(c=>dist(c.center,[cx,cy])<6&&Math.abs(c.radius-r)<6))
            circles.push({center:[cx,cy],radius:r,support:n/72});
          last=r;
        }else if(n<56&&best>=24&&possibleArc)arcs.push({center:[cx,cy],radius:r,support:n/72});
      }
    }
    circles.push(...ringCandidates(cv,mask,src,ink,[x,y,w,h],s,circles,arcs));
    // Peak radial ink support refines the first tolerance-band hit.
    for(const circle of circles){
      const [cx,cy]=circle.center,r=circle.radius;
      let peak=-1;
      for(let a=-2;a<=2;a++)for(let b=-2;b<=2;b++)for(let d=-1;d<=4;d++){
        let n=0;
        for(let j=0;j<72;j++){
          if(n+72-j<=peak)break;
          if(ink(src,cx+a+(r+d)*cos72[j],cy+b+(r+d)*sin72[j],185))n++;
        }
        if(n>peak){peak=n;circle.center=[cx+a,cy+b];circle.radius=r+d;}
      }
      circle.peak_support=peak/72;
    }
    const budget117=votes!==normalVotes||smallPass?.maxRadius?
      {edges,pixels:pixelCount,normalVotes,votes,...(smallPass?.maxRadius&&{smallPass})}:null;
    return {...(budget117&&{budget117}),views:views.filter(v=>!views.some(z=>v!==z&&contains(z.box,center(v.box))&&z.box[2]*z.box[3]>v.box[2]*v.box[3]*1.5)).sort((a,b)=>a.box[1]-b.box[1]).map((v,i)=>({...v,id:'V'+(i+1)})),
      segments:segments.map((t,i)=>({...t,id:'S'+(i+1)})),circles,arcs:traceArcs(src,ink,arcs,circles)};
  }finally{for(const m of allocated.reverse())m.delete();}
}

// Width above the shaft near each endpoint is evidence, not a proof of an arrowhead.
function taper(src,p,z){
  const length=dist(p,z),dx=(z[0]-p[0])/length,dy=(z[1]-p[1])/length;
  function width(t){
    let n=0;
    for(let k=-5;k<=5;k++)if(ink(src,p[0]+dx*t-k*dy,p[1]+dy*t+k*dx))n++;
    return n;
  }
  const near=[2,3,4,5,6,7,8].map(width),shaft=[10,11,12,13,14].map(width).sort((a,b)=>a-b)[2];
  return near.filter(n=>n>=Math.max(2,shaft+1)).length>=2;
}
export function dimensions(src,{segments},labels){
  const result=[];
  const byAxis={x:[],y:[]};
  for(const t of segments)if(byAxis[t.axis])byAxis[t.axis].push(t);
  for(const l of labels){
    const [cx,cy]=center(l.box),[,,w,h]=l.box;
    const size=Math.min(w,h),options=[];
    for(const t of segments){
      const [x,y]=t.a,[u,v]=t.b;
      const k=((cx-x)*(u-x)+(cy-y)*(v-y))/dist(t.a,t.b)**2;
      const offset=Math.abs((cx-x)*(v-y)-(cy-y)*(u-x))/dist(t.a,t.b);
      if(k<-.35||k>1.35||offset>size*1.4||offset<size*.22||t.length<size*.42)continue;
      const tips=[t.a,t.b].map((p,i)=>taper(src,p,i?t.a:t.b));
      const extensions=[t.a,t.b].map(p=>(t.axis==='oblique'?segments:byAxis[t.axis==='x'?'y':'x']).find(r=>{
        if(r.axis===t.axis||r.axis==='oblique')return false;
        const a=r.axis==='x'?0:1,b=1-a;
        return Math.abs(p[b]-r.a[b])<=Math.max(4,size*.22)&&p[a]>=r.a[a]-5&&p[a]<=r.b[a]+5;
      })?.id??null);
      // Horizontal text is often above its line, vertical text to its left.
      // This is a tie-breaker only; retain candidates on both sides.
      const placement=t.axis==='y'?x>cx:t.axis==='x'&&y>cy;
      const score=(placement?2:0)+(t.axis==='oblique'?-3:0)+extensions.filter(Boolean).length*1.5+tips.filter(Boolean).length*.8+
        (k>=0&&k<=1?1:0)-Math.abs(offset/size-.46)*5-Math.abs(k-.5)*6-
        ((t.axis==='y'?w>h*1.15:h>w*1.15)?2:0);
      const option={segment:t.id,axis:t.axis,anchors:[t.a,t.b],arrow_evidence:tips,extensions,score:+score.toFixed(2)};
      options.push(continuousOuterDimension(l.box,option,byAxis,(x,y,limit)=>ink(src,x,y,limit))??option);
    }
    // Short dimensions often use outside arrows. Split the shaft at nearby
    // perpendicular witness lines, independently of the number read by OCR.
    for(const axis of ['x','y']){
      const a=axis==='x'?0:1,b=1-a,C=[cx,cy];
      const cross=byAxis[a?'x':'y'].filter(z=>z.length>size*.65&&Math.abs(z.a[a]-C[a])<size*3.5);
      const seen=[];
      for(const t of byAxis[axis]){
        const pos=t.a[b],offset=pos-C[b];
        if(offset<size*.28||offset>size*.96||t.a[a]>C[a]+size||t.b[a]<C[a]-size||
          seen.some(p=>Math.abs(p-pos)<2))continue;
        seen.push(pos);
        const hits=cross.filter(z=>z.a[b]<=pos+3&&z.b[b]>=pos-3&&z.a[a]>=t.a[a]-4&&z.a[a]<=t.b[a]+4)
          .sort((p,q)=>p.a[a]-q.a[a]);
        const unique=hits.filter((r,i)=>!i||r.a[a]-hits[i-1].a[a]>3);
        for(let j=1;j<unique.length;j++){
          const pair=unique.slice(j-1,j+1),lo=pair[0].a[a],hi=pair[1].a[a];
          if(hi-lo<size*.45||hi-lo>size*2.6||Math.abs((lo+hi)/2-C[a])>size*1.45)continue;
          const anchors=pair.map(z=>a?[pos,z.a[a]]:[z.a[a],pos]);
          options.push({axis,segment:t.id,anchors,extensions:pair.map(z=>z.id),arrow_evidence:[false,false],
            split:true,score:+(4-Math.abs(offset/size-.5)*2-Math.abs((lo+hi)/2-C[a])/size).toFixed(2)});
        }
      }
    }
    options.push(...splitOuterDimensions(l.box,byAxis,(x,y,limit)=>ink(src,x,y,limit)));
    options.sort((a,b)=>b.score-a.score);
    const distinct=[];
    for(const o of options){
      if(!distinct.some(t=>dist(o.anchors[0],t.anchors[0])<5&&dist(o.anchors[1],t.anchors[1])<5))distinct.push(o);
      if(distinct.length===20)break;
    }
    const best=options[0],ambiguous=best&&options.some(o=>o!==best&&best.score-o.score<.6&&
      (dist(best.anchors[0],o.anchors[0])>6||dist(best.anchors[1],o.anchors[1])>6));
    result.push({label_id:l.id,box:l.box,status:!best?'missing':!ambiguous&&best.extensions.every(Boolean)&&
      best.arrow_evidence.every(Boolean)?'supported_candidate':'review',options:distinct});
  }
  return result;
}
