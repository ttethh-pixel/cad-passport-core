// Caption candidates are questions for the reader. Their positions cannot
// determine the viewing convention or prove that a section is an end view.
export function captions119(report,labels){
 if(!report?.parallel118||report.layout_candidates?.some(l=>l.status==='candidate'))return;
 const candidates=[];
 for(const {id,box:[x,y,w,h]} of report.views){
  const below=labels.filter(({box:[u,v,a,b]})=>a>=2*b&&a<=w*.85&&b>0&&
   Math.abs(u+a/2-x-w/2)<=Math.max(.08*w,b)&&v>=y+h&&v-y-h<=Math.max(h,4*b)&&
   !labels.some(({box:[X,Y,A,B]})=>X!==u&&Math.abs(Y+B/2-v-b/2)<b*.45&&
     Math.abs(X+A/2-u-a/2)<w*.5));
  if(!below.length||below.length>4)continue;
  candidates.push({view:id,labels:below.map(l=>({id:l.id,box:l.box}))});
 }
 if(candidates.length)return {review_only:true,candidates,
  question:'Проверь подписи под видами. Отличи наименования от размеров, уточни направление взгляда и обозначение сечения.'};
}
