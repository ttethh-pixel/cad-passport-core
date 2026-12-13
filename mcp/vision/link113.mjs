// A dimension line can be interrupted by its text. The longest uninterrupted
// segment below that text is often a contour, not the dimension line.
const list=x=>Array.isArray(x)?x:[];
const positive=x=>Number.isFinite(x)&&x>0;
const point=p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite);
const units=new Map([['mm',1],['мм',1],['cm',10],['см',10],['in',25.4],['дюйм',25.4]]);
const near=(a,b)=>Math.abs(a-b)<=Math.max(.02,.0001*b);
const round=n=>Math.round(n*1e6)/1e6;
const boxOK=b=>list(b).length===4&&b.every(Number.isFinite)&&positive(b[2])&&positive(b[3]);

// Search independently of the nominal. Work in (along shaft, across shaft)
// coordinates so rotated dimensions use exactly the same tests.
function splitShaft(src,text,box,axes){
 if(!src?.data||!boxOK(text)||!boxOK(box))return;
 const found=[];
 for(const i of [0,1]){
  const j=1-i,lo=Math.round(box[i]),hi=Math.round(box[i]+box[i+2]);
  const mid=text[i]+text[i+2]/2,size=Math.min(100,text[j+2]);
  if(hi-lo<24||Math.abs(mid-(lo+hi)/2)>.22*(hi-lo)||hi-lo>16000)continue;
  const xy=(u,v)=>i?[v,u]:[u,v];
  function ink(u,v){
   const x=i?v:u,y=i?u:v;
   if(x<0||y<0||x>=src.width||y>=src.height)return false;
   const k=(src.width*y+x)*4,d=src.data;
   return (765-d[k]-d[k+1]-d[k+2])*d[k+3]>3*255*22;
  }
  function end(u,sign,v,outside){
   // A line crossing the arrow is not by itself evidence of a witness.
   // Require a crossbar on both sides and a flared head inside its tip.
   let best;
   for(let x=u-5;x<=u+5;x++){
    let cross=0;
    for(let d=2;d<=9;d++)cross+=Number(ink(x,v-d))+Number(ink(x,v+d));
    if(cross<10)continue;
    let broad=0,peak=0;
    for(let t=2;t<=Math.min(22,(hi-lo)/4);t++){
     let width=1;
     for(const dir of [-1,1])for(let n=1;n<=6&&ink(x+sign*t,v+n*dir);n++)width++;
     if(width>=4)broad++;
     peak=Math.max(peak,width);
    }
    if(broad<3||peak<5)continue;
    const limit=outside?20:Math.floor((mid-x)*sign-text[i+2]/2);
    if(limit<8)continue;
    let hits=0;
    for(let t=1;t<=limit;t++)if(ink(x+sign*t,v))hits++;
    if(hits<limit*.83)continue;
    if(!best||cross>best.cross)best={x,cross};
   }
   return best?.x;
  }
  const m=Math.round(text[j]+text[j+2]/2),r=Math.ceil(.4*size);
  for(let v=m-r;v<=m+r;v++){
   if(v>=box[j]-3&&v<=box[j]+box[j+2]+3)continue;
   let a=end(lo,1,v,false),b=end(hi,-1,v,false);
   if(a===undefined||b===undefined){
    if(hi-lo>text[i+2]*2.2)continue;
    a=end(lo,-1,v,true);b=end(hi,1,v,true);
    if(a===undefined||b===undefined)continue;
   }
   if(found.some(f=>f.axis===axes[i]&&Math.abs(f.anchors[0][j]-v)<=3))continue;
   found.push({axis:axes[i],kind:'overall',anchors:[xy(a,v),xy(b,v)],span_px:b-a,
    supports:[{side:0},{side:1}],source:'split_shaft'});
  }
 }
 if(found.length===1)return found[0];
}

function radial(l,r,mm){
 if(!['diameter','radius'].includes(r.kind)||!['circle_leader',r.kind].includes(l.kind)||
   !point(l.center_px)||!positive(l.span_px))return;
 const radius=l.span_px/(l.kind==='radius'?1:2);
 const [a,b]=l.anchors,[x,y]=l.center_px,len=Math.hypot(b[0]-a[0],b[1]-a[1]);
 const off=Math.abs((b[0]-a[0])*(a[1]-y)-(b[1]-a[1])*(a[0]-x));
 if(len<4||off/len>Math.max(4,radius*.15)||!l.anchors.some(([u,v],i)=>
  l.arrow_evidence?.[i]===true&&Math.abs(Math.hypot(u-x,v-y)-radius)<=4))return;
 const out={axis:null,kind:r.kind,diameter_mm:round(mm*(r.kind==='radius'?2:1)),
  span_px:radius*(r.kind==='radius'?1:2),center_px:l.center_px,anchors:l.anchors,source:'leader'};
 if(r.quantity!=null){
  if(!Number.isInteger(r.quantity)||r.quantity<1||r.quantity>100)return;
  out.quantity=r.quantity;
 }
 for(const k of ['pitch_diameter_mm','depth_mm'])if(r[k]!=null){
  if(!positive(r[k])||r[k]>1e6)return;
  out[k]=r[k];
 }
 return out;
}

function linear(l,view,axes){
 if(!['overall','step'].includes(l.kind)||!axes.includes(l.axis)||
  ![0,1].every(i=>l.extensions?.[i]&&l.arrow_evidence?.[i]===true&&l.supports?.[i])||
  l.extensions[0]===l.extensions[1])return;
 const i=axes.indexOf(l.axis),j=1-i,[a,b]=l.anchors;
 if(Math.abs(a[j]-b[j])>4||!positive(l.span_px)||Math.abs(Math.abs(a[i]-b[i])-l.span_px)>3)return;
 const ids=new Set();
 for(const k of [0,1]){
  const {side,edge}=l.supports[k],u=l.anchors[k][i];
  if(side===0||side===1){
   if(Math.abs(u-view.box[i]-side*view.box[i+2])>7)return;
   ids.add('side'+side);
  }else if(edge&&l.kind==='step'){
   if(!list(view.boundaries).some(t=>t.id===edge&&t.axis===['x','y'][j]&&Math.abs(u-t.coordinate_px)<=7))return;
   ids.add('edge'+edge);
  }else return;
 }
 if(ids.size!==2||l.kind==='step'&&ids.has('side0')&&ids.has('side1'))return;
 return {axis:l.axis,kind:l.kind,anchors:l.anchors,extensions:l.extensions,supports:l.supports,
  span_px:l.span_px,source:'witness'};
}

// Only independent label readings can supply a nominal. Pixel spans are
// never rounded into millimetres and a review is never a construction lock.
export function link113(sheet,readings=[],src){
 const links=[],review=[],proposals=[],rows=list(readings).slice(0,64);
 const dim=sheet?.dimensions;
 for(const r of rows){
  const label_id=r?.label_id;
  if(typeof label_id!=='string'||!/^L\d{1,8}$/.test(label_id))continue;
  const reject=code=>review.push({label_id,code});
  const options=list(dim?.links).filter(l=>l?.label_id===label_id);
  if(options.length!==1||list(dim.ambiguous).includes(label_id)||rows.filter(x=>x?.label_id===label_id).length!==1){
   reject('AMBIGUOUS');continue;
  }
  const l=options[0],view_id=l.view_id;
  const v=list(sheet.material?.views).find(x=>x.id===view_id);
  const role=list(sheet.roles?.views).find(x=>x.id===view_id),axes=role?.axes;
  if(!boxOK(v?.box)||role?.isometric||list(axes).length!==2||new Set(axes).size!==2||
   !axes.every(a=>['X','Y','Z'].includes(a))){reject('NO_VIEW');continue;}
  const nominal_mm=positive(r.value)?round(r.value*units.get(r.unit)):0;
  if(!positive(nominal_mm)||nominal_mm>1e6||positive(l.nominal_mm)&&!near(nominal_mm,l.nominal_mm)){
   reject('NOMINAL_CONFLICT');continue;
  }
  const contour=l.segment&&list(v.boundaries).some(b=>b.id===l.segment);
  const supported=l.status==='candidate'&&list(l.anchors).length===2&&l.anchors.every(point)&&!contour;
  let hit;
  if(['linear','overall','step','depth'].includes(r.kind)&&['overall','step'].includes(l.kind)){
   hit=supported&&linear(l,v,axes);
   if(!hit&&['linear','overall'].includes(r.kind))hit=splitShaft(src,l.box,v.box,axes);
   if(hit&&r.kind!=='linear'&&hit.kind!==(r.kind==='depth'?'step':r.kind))hit=null;
  }else if(supported)hit=radial(l,r,nominal_mm);
  if(!hit){reject(contour?'CONTOUR':'NO_SUPPORT');continue;}
  proposals.push({label_id,view_id,nominal_mm,...hit});
 }
 for(const a of proposals){
  const conflict=proposals.some(b=>a!==b&&(
   a.kind==='overall'&&b.kind==='overall'&&a.axis===b.axis&&!near(a.nominal_mm,b.nominal_mm)||
   a.view_id===b.view_id&&Math.abs(a.span_px/a.nominal_mm-b.span_px/b.nominal_mm)>
    Math.max(5/a.nominal_mm+5/b.nominal_mm,.05*Math.max(a.span_px/a.nominal_mm,b.span_px/b.nominal_mm))));
  if(conflict)review.push({label_id:a.label_id,code:'SCALE_CONFLICT'});
  else links.push(a);
 }
 const descriptions=links.map(x=>x.label_id+' '+x.view_id+' '+(x.center_px?
  'Ø'+x.diameter_mm+' у центра ['+x.center_px+'] px':(x.kind==='overall'?'габарит ':'между кромками ')+x.axis+' '+x.nominal_mm));
 const advice=[descriptions.length?'По стрелкам и выносным, мм (проверь) — '+descriptions.join(', ')+'.':'',
  review.length?'Без надёжной привязки '+[...new Set(review.map(x=>x.label_id))].join(', ')+'. Перечитай по исходнику, исключи поля допусков. Не назначай эти числа по близости к контуру.':'',
  rows.length?'Не повторяй readings.':''].filter(Boolean).join(' ');
 return {links,review,advice};
}
