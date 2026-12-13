// Only crop text lying entirely between two separated tips. Leave side
// captions and ink touching a head unchanged. Retain original coordinates.
export function focus128(src,labels,d,crops){
 for(const link of d.links){
   if(link.origin!=='opposing128'||crops.has(link.label_id))continue;
   const l=labels.find(t=>t.id===link.label_id);
   if(!l?.reading_box120)continue;
   const b=l.reading_box120,i=l.rotation%180?1:0,j=1-i;
   const [p,q]=link.anchors,a=p[i]+1,z=q[i]-1;
   if(z-a<8||a<b[i]||z>=b[i]+b[2+i]||b[2+i]<1.5*(z-a+1)||
      Math.abs((a+z+1)/2-b[i]-b[2+i]/2)>.3*(z-a+1))continue;
   let first,last,min=Infinity,max=-Infinity;
   for(let u=a;u<=z;u++)for(let v=b[j];v<b[j]+b[j+2];v++){
     const x=i?v:u,y=i?u:v,k=4*(y*src.width+x),rgba=src.data;
     if((765-rgba[k]-rgba[k+1]-rgba[k+2])*rgba[k+3]>135*255){
       first??=u;last=u;min=Math.min(min,v);max=Math.max(max,v);
     }
   }
   if(first===undefined||last-first<3||max-min<.4*b[2+j]||
      min<=b[j]||max>=b[j]+b[2+j]-1)continue;
   // A slanted digit can reach the column of the tip away from the
   // shaft. Check its contact in the band of the two apexes separately.
   const tight=first-a<2||z-last<2;
   if(tight){
     if(max-min<.68*b[2+j]||b[i]>a-3||b[i]+b[i+2]<=z+3)continue;
     let touches=false;
     for(const u of [a,z])for(let v=p[j]-2;v<=p[j]+2;v++){
       const k=4*((i?v:u)+(i?u:v)*src.width),d=src.data;
       if((765-d[k]-d[k+1]-d[k+2])*d[k+3]>135*255)touches=true;
     }
     if(touches)continue;
   }
   const box=b.slice();box[i]=a-(tight?3:0);box[2+i]=z-a+1+(tight?6:0);
   crops.set(l.id,box);
 }
}
