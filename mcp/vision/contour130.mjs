import {hasDetail125} from './supports125.mjs';
import {crossing128} from './overall128.mjs';

// Coordinates u and t point into the view from an extreme corner. A step
// can end well inside the view box. A distant aligned wall is not a trace.
export function step130(src,v,p,i,side,end){
 const j=1-i,b=v.box,extent=b[i+2],width=b[j+2];
 if(!b.every(Number.isSafeInteger)||!p.every(Number.isSafeInteger)||Math.min(extent,width)<36||Math.max(extent,width)>4096)return;
 const edge=b[i]+side*(extent-1),inward=side?-1:1;
 const dir=p[j]<b[j]?1:p[j]>=b[j]+width?-1:0;
 if(!dir||Math.abs(p[i]-edge)>3)return;
 const near=b[j]+(dir<0?width-1:0),length=Math.abs(near-p[j]);
 if(length<6||length>1000||end.length!==length||end.gap>12)return;
 const tone=(u,t)=>{
   const a=edge+inward*u,c=near+dir*t,x=i?c:a,y=i?a:c;
   if(x<0||y<0||x>=src.width||y>=src.height)return 0;
   const k=4*(y*src.width+x),d=src.data;
   return (765-d[k]-d[k+1]-d[k+2])*d[k+3]/195075;
 };
 const candidates=[];
 for(let t=4;t<width-19;t++){
   let height=0;
   for(let u=4;u<=16;u++)if(tone(u,t)>.54)height++;
   if(height<12)continue;
   // A visible return must end on an extreme wall, not continue into
   // the blank side or intersect a hidden/axis contour.
   if(![-1,0].some(k=>tone(k,t)<.2)&&[4,5,6,7].some(k=>tone(-k,t)>.5))continue;
   // Reject a second parallel rail immediately outside the corner,
   // even if an isolated cross-section would appear unobstructed.
   if([-3,-4,-5].some(u=>[-2,-1,0,1,2].every(k=>tone(u,t+k)>.5)))continue;
   const contact=near+dir*t;
   if(v.boundaries?.some(e=>e.axis===['x','y'][i]&&Math.abs(e.coordinate_px-contact)<=2&&
      ['axis','hidden','hatch'].includes(e.layer)&&e.interval_px.some(z=>Math.abs(z-edge)<=4)))continue;
   for(let u=-2;u<=2;u++){
     if(tone(u,t)<.38||Math.abs(edge+inward*u-p[i])>2)continue;
     let dark=0,blank=0,thick=0;
     for(let k=1;k<=18;k++){
       if(tone(u,t+k)>.60)dark++;
       if(tone(u-4,t+k)<.2)blank++;
       if(Math.max(tone(u-1,t+k),tone(u+1,t+k))>.42)thick++;
     }
     if(dark<17||blank<17||thick<16)continue;
     if([4,7,10,13].some(n=>tone(n,t-3)>.5))continue;
     candidates.push({t,u,contact});
   }
 }
 if(!candidates.length||candidates.some(c=>c.t-candidates[0].t>3))return;
 for(const {t,u,contact} of candidates){
   for(const line of [0,-1,1,2]){
     if(Math.abs(line-u)>2||Math.abs(edge+inward*line-p[i])>1)continue;
     let last=-length-1;
     while(last<t-1&&tone(line,last+1)>.27)last++;
     const gap=t-last-1;
     if(gap<1||gap>Math.min(12,Math.ceil(length*.3))||last<0)continue;
     let resumed=false;
     for(let k=last+1;k<t;k++)if(tone(line,k)>.27)resumed=true;
     if(resumed)continue;
     return {source:'inset_return',edge:'step-'+v.id+'-'+i+'-'+side,side,contact,
       coordinate_px:edge+inward*u,length:length+t,gap};
   }
 }
}

export function contour130(src,sheet,labels){
 const d=sheet.dimensions;
 for(const l of d.links){
   if(l.kind!=='overall'||l.witness122?.verified||d.ambiguous.includes(l.label_id))continue;
   const ends=l.check128?.trace?.ends??l.witness122?.ends;
   if(ends?.length!==2||!ends.some(e=>e.reason==='NO_OUTER_EDGE')||
      ends.some(e=>!e.edge&&e.reason!=='NO_OUTER_EDGE'))continue;
   if(!l.check128?.profiles&&!(l.arrow_evidence?.length===2&&l.arrow_evidence.every(Boolean)))continue;
   const v=sheet.material.views.find(v=>v.id===l.view_id);
   const label=labels.find(t=>t.id===l.label_id);
   if(!v||!label?.reading_box120||crossing128(src,l.anchors,label.reading_box120)||!hasDetail125(src,v.box))continue;
   const [a,b]=l.anchors,i=Math.abs(a[0]-b[0])>Math.abs(a[1]-b[1])?0:1;
   const supports=ends.map((e,k)=>e.edge?e:step130(src,v,l.anchors[k],i,Number(l.anchors[k][i]>l.anchors[1-k][i]),e));
   if(!supports.every(s=>s?.edge)||supports[0].side===supports[1].side)continue;
   l.contour130={previous:ends};l.supports=supports;l.witness122={verified:true,ends:supports};l.status='candidate';
   l.arrow_evidence=[true,true];
 }
}
