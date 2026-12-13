// Flag the location only. No measurements may be inferred from this signal.
export function detail128(src,labels,sheet){
 const requests=[],bound=new Set(sheet.dimensions.links.map(l=>l.label_id));
 for(const l of labels){
   if(bound.has(l.id)||requests.length>=12)continue;
   const i=l.rotation%180?1:0,j=1-i,b=l.reading_box120??l.box;
   if(!b?.every(Number.isSafeInteger)||b[i+2]>28||b[j+2]>17||Math.min(b[2],b[3])<5)continue;
   const center=b[j]+b[j+2]-1;
   let best;
   for(let v=center-3;v<=center+2;v++){
     const mass=u=>{
       let sum=0;
       for(let k=-2;k<=2;k++){
         const x=i?v+k:u,y=i?u:v+k;
         if(x<0||x>=src.width||y<0||y>=src.height)return 0;
         const a=(y*src.width+x)*4,d=src.data;
         sum+=(765-d[a]-d[a+1]-d[a+2])*d[a+3]/195075;
       }
       return sum;
     };
     for(const dir of [-1,1])for(let offset=6;offset<=24;offset++){
       const u=(dir===1?b[i]+b[2+i]:b[i])+dir*offset;
       if(mass(u)<2.9||Math.max(mass(u+1),mass(u-1))<2.8)continue;
       const slopes=[-1,1].map(s=>{
         for(let start=1;start<=4;start++){
           const a=mass(u+start*s),c=mass(u+(start+1)*s),d=mass(u+(start+2)*s);
           if(a>.18&&a<1&&c-a>.15&&d-c>.15&&d<1.95)return true;
         }
         return false;
       });
       if(!slopes.every(Boolean))continue;
       const point=i?[v,u]:[u,v];
       if(!best||offset<best.offset)best={point,offset};
     }
   }
   if(!best||requests.some(r=>Math.hypot(...r.focus_px.map((v,k)=>v-best.point[k]))<5))continue;
   const lo=b.slice(0,2).map((v,k)=>Math.max(0,Math.min(v,best.point[k])-16));
   const hi=b.slice(0,2).map((v,k)=>Math.min(k?src.height:src.width,Math.max(v+b[k+2],best.point[k])+16));
   requests.push({label_id:l.id,focus_px:best.point,source_box_px:[...lo,hi[0]-lo[0],hi[1]-lo[1]]});
 }
 if(requests.length)sheet.dimensions.detail128={review_only:true,requests,
   instruction:'У выносных мало пикселей. Запроси этот участок в большем разрешении из исходного PDF либо отдельный детальный снимок. Пока линии не различимы, не назначай опоры и номинал по пикселям.'};
}
