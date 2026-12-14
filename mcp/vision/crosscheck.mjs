import {dimensionGraph} from './graph.mjs';
import {catalogue} from './shape.mjs';
import {holeDatum144} from './hole-datum144.mjs';
import {ringArrayProof144} from './ring-array-proof144.mjs';
import {steppedSleeve144} from './stepped-sleeve144.mjs';
import {labelCrop} from './regions.mjs';

// An independent reading can trigger a question, never a confirmation or a change.
export function crosscheck(draft,reading={}){
 const expected=reading.size_mm;
 const issues=[];
 if(expected!==undefined){
  if(!Array.isArray(expected)||expected.length!==3||expected.some(x=>!Number.isFinite(x)||x<=0))throw Error('Expected three positive reference dimensions');
  const sorted=a=>[...a].sort((a,b)=>a-b);
  const differs=(a,b)=>a.some((v,i)=>Math.abs(v-b[i])>Math.max(.02,.0001*b[i]));
  if(differs(sorted(draft.size_mm),sorted(expected)))issues.push({code:'CHECK_OVERALL_DIMENSIONS',declared:draft.size_mm,observed:expected});
  else if(differs(draft.size_mm,expected))issues.push({code:'CHECK_AXIS_ORDER',declared:draft.size_mm,observed:expected});
 }
 const types=new Set(draft.ops.map(a=>a[0]));
 const missing=(code,names)=>{if(!names.some(n=>types.has(n)))issues.push({code,inspect:names});};
 if(reading.through_bore===true)missing('CHECK_THROUGH_BORE',['ring','hole','pattern','turn']);
 if(reading.through_bore===false&&['ring','hole','pattern'].some(n=>types.has(n)))issues.push({code:'CHECK_SOLID_SECTION'});
 if(reading.stepped===true)missing('CHECK_STEP',['turn','profile','pocket','boss','pad','blind']);
 if(reading.nonrectangular_outline===true&&types.has('block'))missing('CHECK_OUTLINE',['pocket','boss']);
 return issues;
}

export function reviewEvidence(record,src,g,draft,result,reading={},offset=0,limit=8,includeDatumViews=false){
 if(!Number.isSafeInteger(offset)||offset<0||!Number.isInteger(limit)||limit<1||limit>16)throw Error('Invalid evidence page');
 const r={...record,body:result.body};
 const graph=dimensionGraph(r,src,g);
 const byId=new Map(graph.edges.map(e=>[e.id,e]));
 const labels=catalogue(r);
 const pending=result.links.filter(l=>!l.confirmed);
 const items=pending.slice(offset,offset+limit).map(l=>{
  const [id,key]=l.parameter.split('.');
  const p=r.body.features.find(f=>f.id===id)?.parameters[key];
  const options=labels.filter(t=>t.unit===p?.unit&&t.value===p.value);
  const candidates=options.slice(0,6).map(t=>{
   const e=byId.get(t.candidate_id);
   // A leader for a compound callout is not a pair of linear endpoints for its subfields.
   const line=t.field==='value'&&e&&!e.flags.includes('CHECK_LEADER')?e.line:null;
   return {ref:t.ref,text:t.text,field:t.field,box:t.box,view:e?.view_id??null,
    flags:e?.flags??['CHECK_SOURCE'],...(line?{segment:line.segment,anchors:line.anchors,extensions:line.extensions,arrows:line.arrow_evidence}:{})};
  });
  return {parameter:l.parameter,used:l.ref,value:p?.value,unit:p?.unit,total_candidates:options.length,candidates};
 });
 const datum=process.env.TFLEX_CHECKPOINT_144==='1'&&holeDatum144(draft,graph,g,labels,r.body.passport.views,src);
 const array=process.env.TFLEX_CHECKPOINT_144==='1'&&ringArrayProof144(draft,g,labels,r.body.passport.views,graph);
 const sleeve=process.env.TFLEX_CHECKPOINT_144==='1'&&steppedSleeve144(draft,g,graph,labels,r.body.passport.views,src);
 const pair=datum?.stock_projection?.pair??array?.stock_projection?.pair??sleeve?.projection;
 const fragments=includeDatumViews&&pair&&(datum?.leader||array||sleeve)?[pair.first,pair.second].flatMap(({view_id})=>{
  const view=r.body.passport.views.find(v=>v.id===view_id);
  if(!view||view.box[2]*view.box[3]>1e6)return [];
  return [{...labelCrop(src,{id:view_id,box:view.box,reading_box120:view.box,turn120:0}),purpose:sleeve?'sleeve_review':array?'ring_array_review':'hole_datum_review'}];
 }):[];
 return {issues:crosscheck(draft,reading),items,...(datum&&{hole_datum144:datum}),...(array&&{ring_array144:array}),...(sleeve&&{stepped_sleeve144:sleeve}),...(fragments.length===2&&{fragments}),total:pending.length,next_offset:offset+limit<pending.length?offset+limit:null,
  scope:'Сверь обе опоры на листе и на связанном виде. Совпадение чисел или мнение второй модели не подтверждает размер. Для производной укажи формулу.'};
}
