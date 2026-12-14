// An outside corner may have the same coordinate as an unrelated bore.
// Check the visible return in this view before accepting a projected axis.
export function corner124(view,i,u){
 const edges=(view.boundaries??[]).filter(e=>e.layer==='outer'&&e.interval_px?.length===2);
 const along=i?'x':'y',eps=Math.min(4,Math.max(2,view.box[i+2]*.004));
 for(const wall of edges){
   if(wall.axis!==along||Math.abs(wall.coordinate_px-u)>eps||
      wall.interval_px[1]-wall.interval_px[0]<Math.max(8,.2*view.box[3-i]))continue;
   const cap=edges.find(e=>e.axis===(i?'y':'x')&&e.interval_px.some(x=>Math.abs(x-u)<=eps)&&
     e.interval_px[1]-e.interval_px[0]>=8&&
     wall.interval_px.some(y=>Math.abs(y-e.coordinate_px)<=eps+1));
   if(cap)return {wall:wall.id,return_edge:cap.id,coordinate_px:wall.coordinate_px};
 }
}
