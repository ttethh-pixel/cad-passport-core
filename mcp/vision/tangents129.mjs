import {crossing128} from './overall128.mjs';

// The box proposes a circle only. Verify all octants and both tangent
// neighbourhoods on source pixels before accepting the dimension span.
export function ring129(src,[x,y,w,h]){
 if(![x,y,w,h].every(Number.isSafeInteger)||Math.min(w,h)<84||Math.abs(w-h)>3||
   Math.max(w,h)>4096||x<5||y<5||x+w+5>=src.width||y+h+5>=src.height)return;
 const radius=(w+h-2)/4,center=[x+(w-1)/2,y+(h-1)/2],sectors=[];
 for(let k=0;k<8;k++){
   let hits=0,outside=0;
   for(let n=0;n<36;n++){
     const phi=(36*k+n)*Math.PI/144,u=Math.cos(phi),v=Math.sin(phi);
     const ink=d=>{
       const a=Math.round(center[0]+u*(radius+d)),b=Math.round(center[1]+v*(radius+d));
       const t=4*(a+b*src.width),c=src.data;
       return (765-c[t]-c[t+1]-c[t+2])*c[t+3]>165*255;
     };
     const hit=[0,-1,1].some(ink);
     if(hit)hits++;
     if(ink(4))outside++;
     if((k%2===0&&n<2||k%2===1&&n>=34)&&!hit)return;
   }
   if(hits<33||outside>5)return;
   sectors.push({hits,outside});
 }
 return {center,radius,sectors};
}

export function tangents129(src,sheet,labels){
 const d=sheet.dimensions;
 for(const l of d.links){
   const ends=l.witness122?.ends;
   if(l.kind!=='overall'||l.witness122?.verified||ends?.length!==2||
     !ends.every(e=>e.reason==='NO_OUTER_EDGE'&&e.gap<=12&&e.length>=6)||
     d.ambiguous.includes(l.label_id)||l.arrow_evidence?.length!==2||!l.arrow_evidence.every(Boolean))continue;
   const v=sheet.material.views.find(v=>v.id===l.view_id);
   const label=labels.find(t=>t.id===l.label_id);
   if(!v||!label?.reading_box120||crossing128(src,l.anchors,label.reading_box120))continue;
   const ring=ring129(src,v.box);
   if(!ring)continue;
   const [a,b]=l.anchors,i=Math.abs(a[0]-b[0])>Math.abs(a[1]-b[1])?0:1;
   const supports=[];
   for(const [k,p] of l.anchors.entries()){
     const side=Number(p[i]>ring.center[i]),at=ring.center[i]+(side?1:-1)*ring.radius;
     if(Math.abs(p[i]-at)>2)break;
     const {gap,length}=ends[k];
     supports.push({source:'circle_tangency',edge:'tangent-'+v.id+'-'+i+'-'+side,
       side,contact:ring.center[1-i],coordinate_px:at,gap,length});
   }
   if(supports.length!==2||supports[0].side===supports[1].side)continue;
   l.ring129=ring;l.supports=supports;l.witness122={verified:true,ends:supports};l.status='candidate';
 }
}
