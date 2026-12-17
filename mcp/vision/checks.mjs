import {effectiveReadings} from '../reading-source.mjs';
import {review} from '../vision-sweep.mjs';
import {contains} from './regions.mjs';

export function projection(record,p){
  const f=record.body.features.find(f=>f.id===p.feature_id);
  if(!f||!['X','Y','Z'].includes(p.axis)||!p.first||!p.second||p.first.view_id===p.second.view_id)
    throw Error('Specify one feature, a common model axis and two distinct saved views');
  function measure(side){
    const view=record.body.passport.views.find(v=>v.id===side.view_id);
    if(!view?.reviewed||!f.view_ids?.includes(view.id)||!['view','section','detail'].includes(view.kind))
      throw Error('Expected reviewed orthographic views linked to '+f.id);
    if(![side.origin,side.target].every(pt=>Array.isArray(pt)&&pt.length===2&&pt.every(Number.isFinite)&&contains(view.box,pt))||
      !['x','y'].includes(side.direction)||!Number.isFinite(side.px_per_mm)||side.px_per_mm<=0)
      throw Error('Check landmarks, direction and scale');
    const i=side.direction==='x'?0:1;
    const delta=side.target[i]-side.origin[i];
    if(Math.abs(delta)<3)throw Error('Landmarks too close');
    return {view_id:view.id,mm:delta*(side.reverse?-1:1)/side.px_per_mm,px_per_mm:side.px_per_mm};
  }
  const a=measure(p.first),b=measure(p.second);
  const residual=Math.abs(a.mm-b.mm),tolerance=2/a.px_per_mm+2/b.px_per_mm;
  return {feature_id:f.id,axis:p.axis,first:a,second:b,residual_mm:residual,tolerance_mm:tolerance,
    status:residual>tolerance?'conflict':tolerance>.15*Math.max(Math.abs(a.mm),Math.abs(b.mm))?'review':'consistent_candidate'};
}

export function geometry(record,rules=[]){
  if(!Array.isArray(rules)||rules.length>100)throw Error('Provide up to 100 rules');
  const values=new Map();
  for(const f of record.body.features)for(const [key,v] of Object.entries(f.parameters)){
    if(!['confirmed','derived'].includes(v.status)||!Number.isFinite(v.value))continue;
    values.set(f.id+'.'+key,{...v,feature:f.id});
  }
  const checks=rules.map(({kind,refs})=>{
    const arity={wall:3,tangent:3,angle_sum:3,angle_equal:2,difference:3,sum:3,equal:2,diameter_radius:2,blind_depth:2,inside:3,symmetric:2,level:3,pattern:3,enclosed:3};
    if(!Object.hasOwn(arity,kind)||!Array.isArray(refs)||refs.length<arity[kind]||
      (kind!=='sum'&&refs.length!==arity[kind])||new Set(refs).size!==refs.length)throw Error('Check distinct parameter references and rule arity');
    const params=refs.map(k=>values.get(k));
    if(params.some((v,i)=>!v||(['angle_sum','angle_equal'].includes(kind)?!['°','deg'].includes(v.unit):kind==='pattern'&&i===2?!['count','pcs','шт','1'].includes(v.unit):!['mm','мм'].includes(v.unit))))
      return {kind,refs,status:'review',reason:'Missing numeric evidence or unit'};
    const [a,b,c]=params.map(v=>v.value);
    const eq=(x,y)=>Math.abs(x-y)<=1e-6;
    const ok={
      wall:()=>a>b&&b>=0&&c>0&&eq(a-b,2*c),
      tangent:()=>b>0&&c>0&&eq(a,b+c),
      difference:()=>a>b&&b>=0&&eq(a-b,c),
      angle_equal:()=>a>0&&a<=360&&b>0&&b<=360&&eq(a,b),
      angle_sum:()=>a>0&&a<=360&&b>0&&c>0&&eq(a,b+c),
      enclosed:()=>a>0&&b>0&&a+b<c,
      sum:()=>eq(a,params.slice(1).reduce((n,p)=>n+p.value,0)),
      equal:()=>eq(a,b),
      diameter_radius:()=>a>0&&eq(a,2*b),
      blind_depth:()=>a>0&&a<b,
      inside:()=>b>0&&a-b/2>=0&&a+b/2<=c,
      symmetric:()=>eq(a,-b)&&a!==0,
      level:()=>b>0&&eq(a-b,c),
      pattern:()=>a>0&&b>0&&Number.isInteger(c)&&c>1&&eq(a,b*(c-1))
    }[kind]();
    return {kind,refs,status:ok?'consistent_candidate':'conflict',values:params.map(p=>p.value),features:[...new Set(params.map(p=>p.feature))]};
  });
  return {checks,existing_rules:record.audit.c2cad_rules??[],audit_issues:record.audit.issues??[]};
}

export function verify(record,{pairs=[],rules=[],sections=[]},profiles,unread,boundGraphics=new Set()){
  const r=review(record),p=record.body.passport,issues=[...r.issues,...record.audit.issues];
  if(!record.ocr?.geometry_review)issues.push({code:'LEGACY_PASSPORT_USE_EXISTING_REVIEW'});
  const matching=pairs.map(pair=>{
    try{return projection(record,pair)}
    catch(error){
      if(!error.message.startsWith('Expected reviewed orthographic views linked to '))throw error;
      issues.push({code:'UNREVIEWED_PROJECTION',feature_id:pair.feature_id,axis:pair.axis});
      return {status:'review',feature_id:pair.feature_id,axis:pair.axis};
    }
  }),math=geometry(record,rules);
  const block=(code,items)=>{if(items?.length)issues.push({code,items});};
  block('UNREAD_TILES',r.pending);block('UNREAD_LABELS',unread);block('QUESTIONS',r.questions);
  block('UNBOUND',r.unbound);block('GAPS',p.gaps);block('MISSING',record.audit.missing);
  block('UNCERTAIN',record.audit.uncertain);
  const graphicsIds=new Set(effectiveReadings(record).filter(c=>boundGraphics.has(c.box.join(','))).map(c=>c.id));
  block('UNASSIGNED',record.audit.unassigned_candidate_ids?.filter(id=>!graphicsIds.has(id)));
  block('UNREVIEWED',p.views.filter(v=>!v.reviewed).map(v=>v.id));
  block('REQUIREMENT_NOT_LINKED',(p.source_requirements??[]).filter(s=>!record.body.features.some(f=>
    f.id===s.feature_id&&Object.values(f.parameters).some(v=>v.requirement_ids?.includes(s.id)))).map(s=>s.id));
  if(!record.body.features.length||!p.source_requirements?.length||!p.steps.length||!record.audit.complete_for_listed_features)
    issues.push({code:'INCOMPLETE_PASSPORT'});
  for(const c of effectiveReadings(record)){
    if(record.body.ignored_ids?.includes(c.id))continue;
    if(/^[?？]+$/.test(c.text)&&!boundGraphics.has(c.box.join(',')))issues.push({code:'UNREAD_TEXT',id:c.id});
    if(c.kind==='diameter'&&!/^\s*(?:\d+\s*(?:отв\.?|holes?|[xх×])\s*)?[Ø⌀øФΦ]/iu.test(c.text))issues.push({code:'CHECK_DIAMETER_PREFIX',id:c.id});
  }
  for(const [i,s] of sections.entries()){
    const f=record.body.features.find(f=>f.id===s.feature_id);
    const view=p.views.find(v=>v.id===s.view_id&&v.kind==='section'&&v.reviewed);
    const [x,y,w,h]=s.box;
    if(!f?.view_ids?.includes(s.view_id)||!view||!contains(view.box,[x,y])||!contains(view.box,[x+w-1,y+h-1]))
      issues.push({code:'SECTION_NOT_LINKED',feature:s.feature_id});
    const along=s.axis==='x'?0:1,across=1-along;
    const starts=[x,y],sizes=[w,h];
    const nearEnds=Array.isArray(s.exits)&&s.exits.length===2&&s.exits.every(pt=>Array.isArray(pt)&&pt.length===2&&
      pt.every(Number.isFinite)&&Math.abs(pt[across]-starts[across]-sizes[across]/2)<=sizes[across]/2+1)&&
      [0,1].every(end=>s.exits.some(pt=>Math.abs(pt[along]-starts[along]-end*sizes[along])<=Math.max(3,sizes[along]*.05)));
    if(s.expected==='through_bore'&&(!nearEnds||!s.exits||s.exits.length!==2||s.exits.some(pt=>!contains(view?.box??[0,0,0,0],pt))||
      Math.abs(s.exits[0][s.axis==='x'?0:1]-s.exits[1][s.axis==='x'?0:1])<.9*(s.axis==='x'?w:h)))
      issues.push({code:'CHECK_BOTH_EXITS',feature:s.feature_id});
    if(f){
      const tag=f.id+' '+f.label;
      if((/штифт|\bpin\b/iu.test(tag)&&s.expected!=='pin')||
        (/отверст|\bhole\b|\bbore\b/iu.test(tag)&&!['blind_bore','through_bore'].includes(s.expected)))
        issues.push({code:'SECTION_ROLE_CONFLICT',feature:s.feature_id});
    }
    if(!profiles[i]||profiles[i].status!=='consistent_candidate')issues.push({code:'SECTION_REVIEW',feature:s.feature_id});
  }
  block('PROJECTION_REVIEW',matching.filter(x=>x.status!=='consistent_candidate'));
  block('CHAIN_REVIEW',math.checks.filter(x=>x.status!=='consistent_candidate'));
  for(const f of record.body.features){
    const sectionsUsed=p.views.filter(v=>v.kind==='section'&&f.view_ids?.includes(v.id));
    if(!Object.keys(f.parameters).length)issues.push({code:'EMPTY_FEATURE',feature:f.id});
    const orthos=p.views.filter(v=>['view','section','detail'].includes(v.kind)&&f.view_ids?.includes(v.id));
    if(orthos.length>1&&!matching.some(m=>m.feature_id===f.id))issues.push({code:'NEED_PROJECTION',feature:f.id});
    if(!matching.some(m=>m.feature_id===f.id)&&!math.checks.some(c=>c.features?.includes(f.id))&&!sections.some(s=>s.feature_id===f.id))
      issues.push({code:'NO_GEOMETRY_CHECK',feature:f.id});
    if(sectionsUsed.length&&/hole|bore|pin|cylinder|отверст|штифт|цилиндр/i.test(f.id+' '+f.label)&&!sections.some(s=>s.feature_id===f.id))
      issues.push({code:'NEED_SECTION',feature:f.id});
  }
  return {issues:[...new Map(issues.map(v=>[JSON.stringify(v),v])).values()],matching,geometry:math.checks,profiles,ready_for_construction:issues.length===0,
    scope:'Проверены перечисленные признаки и заданные опоры. Не является доказательством полноты чертежа или совпадения с CAD.'};
}
