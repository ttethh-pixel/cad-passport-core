import {loadWorkflow} from './workflows.mjs';
import {passportRecipes} from './passport-recipe-definitions.mjs';

const mm = (feature, key, allowAssumptions) => {
  const p=feature.parameters?.[key];
  if(p?.unit!=='mm' || !Number.isFinite(p.value))return undefined;
  if(p.status==='confirmed'&&(p.source_box||p.candidate_ids?.length))return p.value;
  if((p.status==='derived'||p.status==='assumed'&&allowAssumptions)&&p.note?.trim())return p.value;
};
const near=(a,b)=>Math.abs(a-b)<1e-6;
const within=(n,min,max)=>Number.isFinite(n)&&n>=min&&n<=max;

function observed(f,key,value){
  const p=f.parameters?.[key];
  return p?.value===value&&p.status==='confirmed'&&(p.source_box||p.candidate_ids?.length);
}

function hole(f,allowAssumptions){
  if(!observed(f,'axis','Z')||!observed(f,'mode','through'))return null;
  const x=mm(f,'x',allowAssumptions),y=mm(f,'y',allowAssumptions),d=mm(f,'diameter',allowAssumptions);
  return [x,y,d].every(Number.isFinite)&&within(d,2,24)?{x,y,d}:null;
}

const holeBounds=({x,y,d},depth)=>{
  const r=d/2;
  return {min_mm:[x-r,y-r,0],max_mm:[x+r,y+r,depth]};
};

function plate(features,allowAssumptions){
  const base=features.find(f=>f.id==='base');
  if(!base||!observed(base,'shape','rectangle')||features.length!==3)return null;
  const holes=features.filter(f=>/^hole_[12]$/.test(f.id)).sort((a,b)=>a.id.localeCompare(b.id)).map(f=>hole(f,allowAssumptions));
  if(holes.length!==2||holes.some(h=>!h))return null;
  const l=mm(base,'length',allowAssumptions),w=mm(base,'width',allowAssumptions),t=mm(base,'thickness',allowAssumptions);
  if(!within(l,25,100)||!within(w,20,80)||!within(t,4,24))return null;
  if(holes.some(({x,y,d})=>Math.abs(x)+d/2+1>=l/2||Math.abs(y)+d/2+1>=w/2))return null;
  const [a,b]=holes;
  if(Math.hypot(a.x-b.x,a.y-b.y)<(a.d+b.d)/2+1)return null;
  return {id:passportRecipes.plate.name,source_sha256:passportRecipes.plate.source_sha256,args:{l,w,t,stock_z:t/2,drill_h:t+2,
    a_x:a.x,a_y:a.y,a_d:a.d,b_x:b.x,b_y:b.y,b_d:b.d},size:[l,w,t],
    holes:holes.map(h=>holeBounds(h,t)),
    bores:holes.map((h,i)=>({feature_id:'hole_'+(i+1),...h,top:t})),
    volume:t*(l*w-Math.PI*(a.d*a.d+b.d*b.d)/4)};
}

function flange(features,allowAssumptions){
  const base=features.find(f=>f.id==='flange'), hub=features.find(f=>f.id==='hub');
  if(!base||!hub||!observed(base,'shape','circle')||!observed(hub,'shape','circle')||features.length!==7)return null;
  const center=features.find(f=>f.id==='center_bore');
  const bore=center&&hole(center,allowAssumptions);
  const holes=features.filter(f=>/^hole_[1-4]$/.test(f.id)).map(f=>{
    const values=hole(f,allowAssumptions);
    return values&&{feature_id:f.id,...values};
  });
  if(!bore||!near(bore.x,0)||!near(bore.y,0)||holes.length!==4||holes.some(h=>!h))return null;
  const d=mm(base,'diameter',allowAssumptions),t=mm(base,'thickness',allowAssumptions),
    hd=mm(hub,'diameter',allowAssumptions),ht=mm(hub,'exposed_height',allowAssumptions);
  if(!within(d,50,120)||!within(t,5,20)||!within(hd,20,65)||!within(ht,5,35)||bore.d+2>=hd)return null;
  const radius=Math.max(...holes.map(h=>Math.hypot(h.x,h.y))),mount=holes[0].d;
  if(holes.some(h=>!near(h.d,mount))||radius+mount/2+1>=d/2||radius-mount/2-1<=hd/2)return null;
  if(![[radius,0],[-radius,0],[0,radius],[0,-radius]].every(([x,y])=>holes.some(h=>near(x,h.x)&&near(y,h.y))))return null;
  return {id:passportRecipes.flange.name,source_sha256:passportRecipes.flange.source_sha256,args:{d,t,hd,hub_h:ht+1,hub_z:t+(ht-1)/2,stock_z:t/2,
    bore:bore.d,mount,drill_h:t+2,radius,negative_radius:-radius},size:[d,d,t+ht],
    holes:[holeBounds(bore,t+ht),...holes.map(h=>holeBounds(h,t))],
    bores:[{feature_id:center.id,...bore,top:t+ht},...holes.map(h=>({...h,top:t}))],
    volume:Math.PI*((d*d-bore.d*bore.d-4*mount*mount)*t+(hd*hd-bore.d*bore.d)*ht)/4};
}

export async function matchPassportRecipe(record, root, environment){
  const {body,audit,revision,drawing_id}=record;
  const p=body?.passport;
  const views=p?.views?.filter(v=>['view','section','detail','isometry'].includes(v.kind));
  if(revision<2||!views?.length||views.some(v=>!v.reviewed)||p.gaps?.length||!audit||audit.issues?.length||audit.missing?.length||audit.uncertain?.length)
    return {status:'succeeded',match:null,reason:'passport_not_ready'};
  const features=body.features||[];
  const independentlyListed=new Set(p.source_requirements?.map(r=>r.feature_id));
  if(features.some(f=>!independentlyListed.has(f.id)))
    return {status:'succeeded',match:null,reason:'source_requirements_missing'};
  const allowAssumptions=body.allow_assumptions===true;
  const match=plate(features,allowAssumptions)||flange(features,allowAssumptions);
  if(!match)return {status:'succeeded',match:null,reason:'no_supported_geometry'};
  // Unknown or extra requirements must never silently disappear in a simple recipe.
  const expected={
    base:['shape','length','width','thickness'],flange:['shape','diameter','thickness'],hub:['shape','diameter','exposed_height'],
    hole:['axis','mode','x','y','diameter']
  };
  if(features.some(f=>{
    const keys=expected[f.id]||expected.hole;
    const supplied=Object.keys(f.parameters||{});
    return supplied.length!==keys.length||supplied.some(k=>!keys.includes(k))||
      (f.required||[]).some(k=>!keys.includes(k));
  }))return {status:'succeeded',match:null,reason:'additional_geometry'};
  const unavailable=()=>({status:'succeeded',match:null,reason:'workflow_not_verified',
    stepwise:{kind:match.id===passportRecipes.plate.name?'rectangular_plate_two_through_holes':
      'flanged_bushing_four_through_holes',args:match.args,drawing_id,revision,
      ...(match.bores&&{bores:match.bores})},
  });
  try {
    const workflow=await loadWorkflow(match.id,match.args,root,environment);
    if(workflow.source_sha256!==match.source_sha256)return unavailable();
    return {status:'succeeded',match:{...match,id:'recipe:'+match.id,title:workflow.title,
      source_sha256:workflow.source_sha256,drawing_id,revision}};
  } catch(error) {
    if(/WORKFLOW_NOT_VERIFIED|WORKFLOW_STALE|WORKFLOW_EVIDENCE_CHANGED/.test(error.message))
      return unavailable();
    throw error;
  }
}
