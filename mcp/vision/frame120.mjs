// Try a paired symbol/value context for boxed tolerances. This only
// proposes a crop. It makes no assertion about the meaning of the glyph.
export function frame120({width,height,data},box){
 const [x,y,w,h]=box;
 if(h<8||h>60||w<h||w>h*3)return;
 function ink(a,b){
   if(a<0||b<0||a>=width||b>=height)return false;
   const p=(b*width+a)*4;
   return (765-data[p]-data[p+1]-data[p+2])*data[p+3]>225*255;
 }
 function wall(start,step){
   for(let i=0;i<=h;i++){
     let n=0;
     for(let b=y;b<y+h;b++)if(ink(start+i*step,b))n++;
     if(n>=.97*h)return start+i*step;
   }
 }
 const mid=wall(x,-1),right=wall(x+w-1,1);
 if(mid==null||right==null||right-mid<h||right-mid>3*h)return;
 function shelf(start,step){
   for(let i=0;i<=h;i++){
     let a=mid;
     while(a<=right&&ink(a,start+i*step))a++;
     if(a>right)return start+i*step;
   }
 }
 const t=shelf(y,-1),b=shelf(y+h-1,1);
 if(t==null||b==null||b-t<1.3*h||b-t>2.6*h)return;
 const size=b-t;
 for(let l=mid-Math.floor(.75*size);l>=Math.max(0,mid-Math.ceil(1.25*size));l--){
   if(!ink(l,t)||!ink(l,b))break;
   let j=t;
   while(j<=b&&ink(l,j))j++;
   if(j<=b)continue;
   for(let a=l+1;a<=mid;a++)if(!ink(a,t)||!ink(a,b))return;
   const pad=Math.max(3,Math.round(.1*size));
   let left=mid,top=b,end=l,base=t,n=0;
   for(let v=t+pad;v<=b-pad;v++)for(let u=l+pad;u<=mid-pad;u++){
     if(!ink(u,v))continue;
     n++;left=Math.min(left,u);top=Math.min(top,v);end=Math.max(end,u);base=Math.max(base,v);
   }
   if(n<.012*size*size||n>.28*size*size||end-left<.2*size||base-top<.2*size||
      end-left>.72*size||base-top>.72*size)return;
   const a=Math.max(l+1,left-3),v=Math.max(t+1,Math.min(y,top-3));
   return [a,v,x+w-a,Math.min(b,Math.max(y+h,base+4))-v];
 }
}
