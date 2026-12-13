// Additional reading hypothesis only. Two pieces must share a continuous
// shelf with a diagonal leader leaving one end. Keep both original IDs.
export function callout120({width,height,data},labels,chain=false){
 const ink=(x,y)=>{
   if(x<0||x>=width||y<0||y>=height)return false;
   const i=(y*width+x)*4;
   return (765-data[i]-data[i+1]-data[i+2])*data[i+3]>225*255;
 };
 function leader(x,y,dir,h){
   const run=Math.ceil(h*.42);
   for(const sign of [-1,1]){
     for(let slope=.5;slope<=2;slope+=.25){
       let hits=0;
       for(let i=1;i<=run;i++){
         const u=x+i*dir,v=y+sign*Math.round(i*slope);
         if(ink(u,v)||ink(u,v-1)||ink(u,v+1))hits++;
       }
       if(hits>=.85*run)return true;
     }
   }
   return false;
 }
 const rows=labels.filter(({box:[,,w,h]})=>h>=10&&h<=80&&w>=2*h)
   .sort((a,b)=>a.box[0]-b.box[0]);
 const result=[];
 for(const [i,{box:[x,y,w,h]}] of rows.entries()){
   for(let j=i+1;j<rows.length;j++){
     const [u,v,a,b]=rows[j].box,gap=u-x-w;
     if(gap>(chain?8:.4)*h)break;
     let bridge=false;
     if(gap>.4*h){
       // Bridge only a chain of aligned text boxes, never a blank span.
       let right=x+w;
       for(let q=i+1;q<j;q++){
         const [cx,cy,cw,ch]=rows[q].box;
         if(cx>right+.4*h)break;
         if(Math.abs(cy-y)<=.2*h&&Math.abs(ch-h)<=.25*h)right=Math.max(right,cx+cw);
       }
       if(u-right>.4*h)continue;
       bridge=true;
     }
     if(gap<-.45*h||Math.abs(y-v)>.2*h||Math.abs(h-b)>.25*h)continue;
     const end=u+a,top=Math.min(y,v),bottom=Math.max(y+h,v+b);
     if(end-x>18*h||end-x<6*h)continue;
     for(let k=Math.floor(bottom-.22*h);k<=Math.min(height-1,bottom+.2*h);k++){
       let l=x+Math.ceil(.5*h),r=end-Math.ceil(.5*h);
       if(!ink(l,k)||!ink(r,k))continue;
       while(l>0&&l>x-h&&ink(l-1,k))l--;
       while(r<width-1&&r<end+h&&ink(r+1,k))r++;
       if(Math.abs(l-x)>.35*h)continue;
       // A tolerance frame can continue the shelf beyond the text.
       if(bridge&&r>=end&&leader(l,k,-1,h))r=end-1;
       if(Math.abs(r-end)>.35*h)continue;
       let p=l;
       while(p<=r&&ink(p,k))p++;
       if(p<=r||(!leader(l,k,-1,h)&&!leader(r,k,1,h)))continue;
       result.push({box:[x,top,end-x,bottom-top],review120:'shared_leader',turn120:0});
       if(result.length>=16)return result;
       break;
     }
   }
 }
 return result;
}
