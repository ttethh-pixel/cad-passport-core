import {lost113} from './select113.mjs';
const study=process.env.TFLEX_STUDY_114;
export const enabled114=k=>!['datum','cuts','scale','compact','rescue'].includes(study)||study===k;
export const compactInstruction='Прочитай заново один чертёж. Только компактный JSON. Для тела вращения верни {"size_mm":[D,D,L],"stations":[[z,D,d],...],"cuts":[],"unresolved":[]} в мм. От 2 до 40 станций по Z от общей базы, уступ двумя строками с тем же z, наружный диаметр D > внутреннего d, d=0 для сплошного участка. В cuts только дополнительные операции, например ["hole",диаметр,x,y]. Не повторяй один участок. Неизвестные размеры не придумывай. Для другой формы верни обычный черновик description,datum,size_mm,ops,unresolved.';
export function expand114(raw){
 let v;
 try{v=JSON.parse(raw)}catch{return null;}
 if(!v||!Array.isArray(v.stations)||v.stations.length<2||v.stations.length>40||
  !v.stations.every(x=>Array.isArray(x)&&x.length===3&&x.every(Number.isFinite))||
  !Array.isArray(v.size_mm)||v.size_mm.length!==3||!v.size_mm.every(x=>Number.isFinite(x)&&x>0)||
  !Array.isArray(v.cuts)||v.cuts.length>31||!v.cuts.every(x=>Array.isArray(x)&&['hole','blind','pattern','pocket','boss','pad'].includes(x[0]))||
  !Array.isArray(v.unresolved)||!v.unresolved.every(x=>typeof x==='string')||
  Object.keys(v).some(k=>!['size_mm','stations','cuts','unresolved'].includes(k)))return null;
 return {description:'Профиль вращения',datum:'Ось вращения Z, сверить начало по чертежу',size_mm:v.size_mm,
  ops:[['turn',v.stations],...v.cuts],unresolved:[...v.unresolved,'Сверить станции и дополнительные операции по исходнику.']};
}
export function recoverable114(draft,audit){
 return enabled114('rescue')&&audit.blocked&&audit.blockers.length>0&&
  audit.blockers.every(k=>['WALL_NO_CUT','WALL_DEPTH','UNSUPPORTED_CENTER'].includes(k))&&
  ['block','cylinder'].includes(draft?.ops?.[0]?.[0])&&draft.ops.length>1&&
  draft.ops.slice(1).every(x=>Array.isArray(x)&&['hole','blind','pattern'].includes(x[0]))&&
  Array.isArray(draft.size_mm)&&draft.size_mm.length===3&&draft.size_mm.every(x=>Number.isFinite(x)&&x>0);
}
export function guardRescue114(result,draft,audit){
 delete result.recommended_origin;
 result.recovery114={review_only:true,original_blockers:audit.blockers};
 for(const c of result.candidates){
  const reject=c.origin==='draft'||c.preview?.status!=='review'||
   !c.ops?.slice(1).some(x=>['hole','pattern','blind'].includes(x[0]))||
   lost113(draft.ops,c.ops,audit).length;
  if(reject){c.guard.blocked=true;c.guard.reasons.push('UNSAFE_REPLACEMENT');}
  else{c.guard.review_only=true;c.guard.warnings.push('VERIFY_RECOVERED_CUTS');}
 }
}
