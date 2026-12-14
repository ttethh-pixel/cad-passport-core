// Isolated alternative: fuse only two parallel votes one pixel apart.
export function merge(options,i){
 if(options.length!==2)return;
 const [a,b]=options;
 if(a.points.some((p,k)=>Math.abs(p[i]-b.points[k][i])>1||
   Math.abs(p[1-i]-b.points[k][1-i])!==1||Math.abs(a.lengths[k]-b.lengths[k])>1))return;
 return {points:a.points.map((p,k)=>p.map((x,j)=>(x+b.points[k][j])/2))};
}
