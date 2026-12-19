import {checkRevision} from './v1.mjs';

const point=p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite);
const pair=p=>Array.isArray(p)&&p.length===2&&p.every(point);
const box=b=>Array.isArray(b)&&b.length===4&&b.every(Number.isFinite)&&b[2]>0&&b[3]>0;
const inside=(b,p)=>box(b)&&point(p)&&p[0]>=b[0]&&p[1]>=b[1]&&p[0]<=b[0]+b[2]&&p[1]<=b[1]+b[3];
const center=b=>[b[0]+b[2]/2,b[1]+b[3]/2];
const near=(a,b,t=4)=>Math.abs(a-b)<=t;
const span=(line,i)=>[line.a[i],line.b[i]].sort((a,b)=>a-b);
const fail=reason=>({ok:false,reason});
const nonempty=s=>typeof s==='string'&&s.trim().length>0;
const validSegment=s=>s&&point(s.a)&&point(s.b)&&nonempty(s.id);
const reviewed=v=>v?.reviewed===true&&['view','section','detail'].includes(v.kind)&&box(v.box);

// Normalized, independently detected source geometry. Original sheet pixels
// are used only to prove attachment and view ownership, never for a nominal.
export function checkExteriorSupport(evidence,option,reading){
  const geometry=evidence?.source_geometry,outer=option?.outer_support;
  const sheet=[0,0,evidence?.sheet?.width,evidence?.sheet?.height];
  if(!checkRevision(evidence?.scope,geometry?.scope).ok||!checkRevision(evidence.scope,option?.scope).ok||
    !checkRevision(evidence.scope,reading?.scope).ok||reading.id!==option.ref||option.kind!=='overall'||
    option.status!=='candidate'||reading.kind!=='linear'||reading.role!=='size'||!box(reading.box)||
    !box(sheet)||!Array.isArray(evidence.views)||!Array.isArray(geometry.segments)||!geometry.segments.every(s=>validSegment(s)&&inside(sheet,s.a)&&inside(sheet,s.b))||
    new Set(geometry.segments.map(s=>s.id)).size!==geometry.segments.length)
    return fail('EXTERIOR_PROOF_SCOPE_OR_SOURCE');
  if(!pair(option.anchors_px)||!pair(outer?.contacts)||!Array.isArray(option.extension_ids)||option.extension_ids.length!==2||
    !option.extension_ids.every(nonempty)||new Set(option.extension_ids).size!==2||!Array.isArray(option.arrow_evidence)||
    option.arrow_evidence.length!==2||!option.arrow_evidence.every(v=>v===true)||!Array.isArray(option.shaft_segments)||
    !option.shaft_segments.length||!option.shaft_segments.every(nonempty)||new Set(option.shaft_segments).size!==option.shaft_segments.length||
    !nonempty(outer.wall)||!Array.isArray(option.flags)||option.flags.some(f=>['CHECK_ALTERNATE_LINE','SCALE_OUTLIER','CHECK_ENDPOINTS'].includes(f)))
    return fail('EXTERIOR_SUPPORT_INCOMPLETE');
  const owners=evidence.views.filter(v=>reviewed(v)&&outer.contacts.every(p=>inside(v.box,p)));
  if(owners.length!==1||owners[0].id!==option.view_id||reading.view_id!=null&&reading.view_id!==option.view_id||
    evidence.views.some(v=>reviewed(v)&&v.id!==option.view_id&&inside(v.box,center(reading.box))))
    return fail('EXTERIOR_VIEW_AMBIGUOUS');
  if(evidence.views.some(v=>reviewed(v)&&inside(v.box,center(reading.box))))return fail('EXTERIOR_READING_NOT_OUTSIDE');
  const [a,b]=option.anchors_px,[c,d]=outer.contacts;
  const i=Math.abs(a[0]-b[0])>Math.abs(a[1]-b[1])?0:1,j=1-i;
  const width=Math.abs(a[i]-b[i]);
  if(width<=8||!near(a[j],b[j])||!near(c[j],d[j])||!near(a[i],c[i])||!near(b[i],d[i])||near(a[j],c[j]))
    return fail('EXTERIOR_CONTACT_ALIGNMENT');
  const byId=new Map(geometry.segments.map(line=>[line.id,line]));
  const wall=byId.get(outer.wall),shafts=option.shaft_segments.map(id=>byId.get(id));
  const coincident=(line,k,at)=>line&&near(line.a[k],at)&&near(line.b[k],at);
  const covered=(line,k,from,to)=>{const [lo,hi]=span(line,k);return lo<=Math.min(from,to)+4&&hi>=Math.max(from,to)-4;};
  if(!coincident(wall,j,c[j])||!covered(wall,i,c[i],d[i])||shafts.some(s=>!coincident(s,j,a[j]))||
    !shafts.some(s=>covered(s,i,a[i],a[i]))||!shafts.some(s=>covered(s,i,b[i],b[i])))return fail('EXTERIOR_LINE_NOT_OBSERVED');
  // Every uncovered shaft interval must be explained by its own annotation.
  const [lo,hi]=[a[i],b[i]].sort((x,y)=>x-y),intervals=shafts.map(s=>span(s,i)).sort((x,y)=>x[0]-y[0]);
  const labelLo=reading.box[i]-4,labelHi=reading.box[i]+reading.box[i+2]+4;
  const labelDistance=Math.max(0,reading.box[j]-a[j],a[j]-reading.box[j]-reading.box[j+2]);
  let end=lo;
  for(const [start,finish] of intervals){
    if(finish<lo||start>hi)continue;
    if(start>end+4&&(end<labelLo||start>labelHi||labelDistance>Math.max(14,reading.box[j+2])))return fail('EXTERIOR_SHAFT_GAP_UNPROVED');
    end=Math.max(end,finish);
  }
  if(end<hi-4)return fail('EXTERIOR_SHAFT_GAP_UNPROVED');
  const limit=Math.max(7,Math.min(22,reading.box[j+2]*.45,width*.18));
  const gaps=[];
  const direction=Math.sign(c[j]-a[j]);
  for(const [k,anchor] of option.anchors_px.entries()){
    const contact=outer.contacts[k],line=byId.get(option.extension_ids[k]);
    if(!coincident(line,i,anchor[i])||!near(contact[i],anchor[i]))return fail('EXTERIOR_EXTENSION_MISMATCH');
    const ends=[line.a[j],line.b[j]].sort((u,v)=>direction*(u-v));
    const nearGap=direction*(ends[0]-anchor[j]),farGap=direction*(contact[j]-ends[1]);
    if(nearGap>limit||farGap>limit||farGap< -4||direction*(ends[1]-ends[0])<6||
      direction*(ends[1]-anchor[j])<=0||direction*(contact[j]-ends[0])<=0)return fail('EXTERIOR_GAP_TOO_LARGE');
    gaps.push([Math.max(0,nearGap),Math.max(0,farGap)]);
  }
  if(outer.extension_gaps!==undefined&&(!Array.isArray(outer.extension_gaps)||outer.extension_gaps.length!==2||
    outer.extension_gaps.some((p,k)=>!point(p)||p.some((v,j)=>v<0||!near(v,gaps[k][j],2)))))return fail('EXTERIOR_GAP_EVIDENCE_CHANGED');
  // Optional independent negative dispositions must survive normalization.
  if(option.operator_observation==='does_not_apply')return fail('EXTERIOR_OPERATOR_CONFLICT');
  return {ok:true,view_id:option.view_id,ref:reading.id,contacts_px:structuredClone(outer.contacts),
    anchors_px:structuredClone(option.anchors_px),extension_ids:[...option.extension_ids],extension_gaps:gaps,
    segment_ids:[outer.wall,...option.shaft_segments,...option.extension_ids],
    segments:[wall,...shafts,...option.extension_ids.map(id=>byId.get(id))].map(({id,a,b})=>({id,a:[...a],b:[...b]}))};
}
