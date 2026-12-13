// Measure filled heads from the thin tail towards the tip, on a common axis.
// Do not use OCR values or assume that the text fits between the two tips.
function pairs(src, box, i) {
  const j=1-i, a=box[i], w=box[i+2], h=box[j+2], center=box[j]+(h-1)/2;
  if (h<9 || h>56 || w<.25*h || w>5*h) return [];
  const {data,width,height}=src, hits=[];
  function dark(u,v) {
    const x=i?v:u, y=i?u:v;
    if (x<0 || x>=width || y<0 || y>=height) return false;
    const k=4*(y*width+x), r=data[k], g=data[k+1], b=data[k+2];
    return Math.max(r,g,b)-Math.min(r,g,b)<15 && (255-Math.max(r,g,b))*data[k+3]>38*255;
  }
  function head(base,v,d) {
    const t=Math.max(2,Math.round(h*.1));
    if (!dark(base,v-t) || !dark(base,v+t)) return;
    let tail=0;
    for (let k=1;k<=Math.round(h*.7);k++) {
      const u=base-d*k;
      if (!dark(u,v)) break;
      // A thin witness from a neighbouring datum can cross the tail.
      if (dark(u,v-t) || dark(u,v+t)) {
        if (k-tail>2) break;
        continue;
      }
      tail++;
    }
    if (tail<h*.32) return;
    const depths=[];
    let witness=false, tip;
    for (let k=0;k<=h*1.35;k++) {
      const u=base+d*k;
      if (!dark(u,v)) break;
      let lo=0,hi=0;
      while (lo<h && dark(u,v-lo-1)) lo++;
      while (hi<h && dark(u,v+hi+1)) hi++;
      const depth=1+lo+hi;
      if (depth>=.7*h && k>h*.3) { witness=true; tip=u; break; }
      if (Math.abs(lo-hi)>2 || depth>.88*h) return;
      depths.push(depth);
      tip=u;
    }
    const len=depths.length, widest=Math.max(...depths);
    if (len<h*.38 || len>1.3*h || widest<Math.max(5,h*.27) || widest>len*1.25) return;
    // Anti-aliasing at the shoulder may leave a thin first column.
    let error=0;
    for (let k=0;k<len;k++) error+=Math.abs(depths[k]-1-(widest-1)*(1-k/(len-1)));
    if (error>len*Math.max(1.15,widest*.15) || depths[len-1]>.48*widest) return;
    return {tip,len,widest,witness,tail,base,error:error/(widest*len)};
  }
  for (let v=Math.ceil(center-h*.17); v<=center+h*.17; v++) {
    const left=[],right=[];
    for (let u=Math.max(0,Math.floor(a-5*h));u<=Math.min((i?height:width)-1,a+w+5*h);u++) {
      if (!dark(u,v)) continue;
      const l=head(u,v,1),r=head(u,v,-1);
      if (l) left.push(l);
      if (r) right.push(r);
    }
    for (const l of left) for (const r of right) {
      const span=r.tip-l.tip;
      if (span<.3*h || span>2.6*h || Math.abs(l.len-r.len)>.22*h || Math.abs(l.widest-r.widest)>.15*h) continue;
      const offset=Math.abs((l.tip+r.tip+1)/2-(a+w/2));
      const inside=offset<=.25*h && w<=span+.35*h;
      const after=Math.max(a-r.base,l.base-(a+w-1));
      if (!inside && !(l.witness && r.witness && after>=.32*h && after<=2*h)) continue;
      hits.push({l:l.tip,r:r.tip,v,i,h,inside,error:l.error+r.error+Math.abs(v-center)/h});
    }
  }
  return hits;
}

export function short122(src,labels,sheet) {
  const links=[], dims=sheet.dimensions??{};
  const blocked=new Set((dims.frame_review??[]).map(l=>l.label_id));
  for (const l of dims.links??[]) if (l.ref || l.nominal_mm!=null) blocked.add(l.label_id);
  for (const label of labels) {
    const box=label.reading_box120??label.box;
    if (!Array.isArray(box) || box.length!==4 || !box.every(Number.isFinite) ||
        label.review120==='frame_context' || blocked.has(label.id)) continue;
    const hits=[0,1].flatMap(i=>pairs(src,box.map(Math.round),i)).sort((a,b)=>a.error-b.error);
    if (!hits.length) continue;
    const {l,r,v,i,h,inside}=hits[0], j=1-i;
    if (hits.some(p=>p.i!==i || Math.max(Math.abs(p.l-l),Math.abs(p.r-r))>.27*h)) continue;
    const choices=[];
    for (const view of sheet.material.views) {
      const axis=sheet.roles.views.find(t=>t.id===view.id)?.axes?.[i];
      if (!axis || !view.box) continue;
      const x=view.box[i], y=view.box[j], end=x+view.box[i+2], gap=Math.max(y-v,v-y-view.box[j+2],0);
      const tol=Math.max(4,Math.min(8,.3*h));
      if (l<x-tol || r>end+tol || gap>15*h) continue;
      const kind=Math.abs(l-x)<=tol && Math.abs(r-end)<=tol?'overall':'step';
      choices.push({gap,view_id:view.id,axis,kind});
    }
    choices.sort((a,b)=>a.gap-b.gap);
    if (!choices.length || choices[1]?.gap<=choices[0].gap+h*.5) continue;
    const {view_id,axis,kind}=choices[0];
    links.push({view_id,axis,kind,box:label.box,label_id:label.id,span_px:r-l,
      segment:'short-'+label.id,anchors:[l,r].map(u=>i?[v,u]:[u,v]),arrow_evidence:[true,true],
      status:'review',score:1,nominal_mm:null,ref:null,origin:'short_external',
      outside_arrows:true,outside_text:!inside});
  }
  return links;
}
