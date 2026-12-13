import {parameters} from './evidence.mjs';
import {geometry} from './checks.mjs';
import {parseMark} from './batch.mjs';
import {auditMaterial} from './material-audit.mjs';
import {isDeepStrictEqual} from 'node:util';
export function draftBindings(r,rows){
 if(!Array.isArray(rows)||!rows.length||rows.length>250)throw Error('Expected 1–250 rows');
 const good=[],rejected=[];
 for(const [i,row] of rows.entries()){
  try{
   parameters(r,[row]);
   good.push(row);
  }catch(e){
   rejected.push({index:i+1,row,reason:e.message,hint:typeof row?.value==='string'?'Один номинал в одной строке. Раздели составную надпись и укажи field.':'Проверь candidate_id, роль, имя параметра и вид.'});
  }
 }
 const data=good.length?parameters(r,good,true):{features:[],source_requirements:[],issues:[]};
 return {...data,rejected,accepted_rows:good,complete:!rejected.length&&!data.issues.length};
}
export function checkRules(r,rules){
 if(!Array.isArray(rules)||rules.length>100)throw Error('Expected at most 100 rules');
 const valid=[],rejected=[];
 const available=r.body.features.flatMap(f=>Object.keys(f.parameters).map(k=>f.id+'.'+k));
 for(const [index,rule] of rules.entries()){
  try{
   const check=geometry(r,[rule]).checks[0];
   if(!check.values)throw Error(check.reason);
   valid.push(rule);
  }catch(e){
   rejected.push({index:index+1,rule,reason:e.message,unknown:Array.isArray(rule?.refs)?rule.refs.filter(k=>!available.includes(k)):[]});
  }
 }
 return {valid,rejected,...(rejected.length&&{available})};
}
export function examine(r,a){
 const marks=r.ocr.candidates.filter(c=>!r.body.ignored_ids?.includes(c.id)&&c.role==='size').map(c=>parseMark(c.text)).filter(Boolean);
 const opts={marks,allow_rotation:a.allow_rotation===true};
 const initial=auditMaterial(a.steps,a.size_mm,opts);
 const alternatives=[];
 // Only remove a terminal pair creating an extra boss or shaving the whole end.
 // Return evidence for a new interpretation. Never edit a document or approve it.
 if(a.propose===true&&!initial.accepted){
  let current=a.steps;
  for(let i=0;i<4;i++){
   const last=current.at(-1);
   if(last?.id!=='boolean'||!['Unite','Subtract'].includes(last.args?.type))break;
   const tool=last.args.tool_ref?.$step,target=last.args.target_ref?.$step;
   const primitive=current.find(s=>s.key===tool);
   if(!['create_block','create_cylinder'].includes(primitive?.id))break;
   const rest=current.filter(s=>s!==last&&s!==primitive);
   if(rest.at(-1)?.key!==target||!rest.length)break;
   const test=auditMaterial(rest,a.size_mm,opts);
   if(test.accepted){
    alternatives.push({steps:rest,removed:a.steps.filter(s=>!rest.includes(s)).map(s=>s.key),test,requires_confirmation:true});
    break;
   }
   current=rest;
  }
 }
 if(a.previous_steps){
  if(isDeepStrictEqual(a.previous_steps,a.steps))throw Error('UNCHANGED_PLAN');
  const prior=auditMaterial(a.previous_steps,a.size_mm,opts);
  return {...initial,alternatives,previous:prior.issues,repaired:prior.issues.length>0&&initial.accepted};
 }
 return {...initial,alternatives};
}
