export function detect128(src,l,resolve){
 const i=l.rotation%180?1:0,j=1-i,b=l.box;
 const width=b[2+i],height=b[2+j];
 if(width<20||width>240||height<10||height>65)return;
 const ink=(u,v)=>{
   const x=i?v:u,y=i?u:v;
   if(x<0||x>=src.width||y<0||y>=src.height)return false;
   const k=(x+y*src.width)*4,d=src.data;
   return (765-d[k]-d[k+1]-d[k+2])*d[k+3]>189*255;
 };
 const options=[];
 const center=Math.round(b[j]+(height-1)/2);
 for(let t=center-4;t<=center+4;t++){
   const heads=dir=>{
     const result=[];
     for(let u=b[i];u<b[i]+width;u++){
       if(!ink(u,t)||ink(u-dir,t)||!ink(u+dir*3,t))continue;
       const broad=(q,w)=>ink(u+q*dir,t-w)&&ink(u+q*dir,t+w);
       if(broad(2,3))continue;
       for(let k=8;k<=24;k++){
         if(!broad(k,3)||broad(k+1,2)||!broad(k-2,2)||!broad(Math.round(k*.65),2))continue;
         if(!ink(u+dir*(k+5),t)||!ink(u+dir*(k+7),t))continue;
         let length=0;
         while(length<k&&ink(u+dir*length,t))length++;
         if(length===k)result.push({u,k});
       }
     }
     return result;
   };
   const left=heads(-1);
   if(!left.length)continue;
   const right=heads(1);
   for(const a of left)for(const b of right){
     const delta=b.u-a.u;
     if(Math.abs(a.k-b.k)>2||delta<5||delta>Math.min(36,a.k+b.k))continue;
     options.push({points:[a.u,b.u].map(u=>i?[t,u]:[u,t]),lengths:[a.k,b.k]});
   }
 }
 if(options.length===1)return options[0];
 if(resolve&&options.length>1)return resolve(options,i);
}

// Only a unique nearby orthogonal view can receive a proposed interval.
export function assign128(sheet,label,pair){
 const d=sheet.dimensions;
 const {points:anchors,lengths}=pair;
 const i=label.rotation%180?1:0,j=1-i;
 const [p,q]=anchors;
 const b=label.reading_box120??label.box;
 if(!b||!p.concat(q).every(Number.isSafeInteger)||p[j]!==q[j]||q[i]-p[i]<5||
    Math.abs(p[j]-b[j]-(b[2+j]-1)/2)>Math.max(5,b[2+j]*.65))return;
 const deny=[...d.links,...d.frame_review??[],...d.chain_review124??[],...d.alternate_review??[]];
 if(deny.some(r=>r.label_id===label.id))return;
 const choices=[];
 for(const v of sheet.material.views){
   const box=v.box;
   if(p[i]<box[i]-2||q[i]>box[i]+box[2+i]+2||q[i]-p[i]>.6*box[2+i])continue;
   const distance=Math.max(box[j]-p[j],p[j]-box[j]-box[2+j]+1);
   if(distance<4||distance>Math.max(...lengths)*5)continue;
   choices.push({v,distance});
 }
 choices.sort((a,b)=>a.distance-b.distance);
 if(!choices.length||choices[1]?.distance<=choices[0].distance+8)return;
 const view_id=choices[0].v.id;
 const axis=sheet.roles.views.find(v=>v.id===view_id)?.axes?.[i];
 if(!axis||deny.some(l=>l.view_id===view_id&&l.axis===axis&&l.anchors?.length===2&&
   l.anchors.every(a=>anchors.some(t=>Math.hypot(a[0]-t[0],a[1]-t[1])<=4))))return;
 return {label_id:label.id,box:label.box,view_id,axis,anchors,kind:'step',span_px:q[i]-p[i],
   arrow_evidence:[true,true],lengths_px:lengths,status:'review',origin:'opposing128',
   segment:'opposing-'+label.id,nominal_mm:null,ref:null};
}

export function opposing128(src,labels,sheet,mode){
 const pairs=[];
 for(const label of labels){
   const pair=detect128(src,label);
   if(pair)pairs.push({label,pair});
 }
 if(!pairs.length)return;
 sheet.dimensions.opposing128=pairs.map(({label,pair})=>({label_id:label.id,...pair,review_only:true}));
 if(mode==='detect')return;
 for(const {label,pair} of pairs){
   if(pairs.some(other=>other.label!==label&&other.pair.points.every((p,k)=>
       Math.hypot(p[0]-pair.points[k][0],p[1]-pair.points[k][1])<=3)))continue;
   const link=assign128(sheet,label,pair);
   if(link)sheet.dimensions.links.push(link);
 }
}
