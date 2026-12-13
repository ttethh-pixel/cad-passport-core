import path from 'node:path';
import {allows,base,componentPackage,digest,failure,placements,registry} from './components.mjs';
import {bestView,queryViews,referenceViews} from './visual.mjs';
export {componentPackage,placements};

const norm=s=>s.normalize('NFC').trim().toLowerCase();
const parse=s=>path.posix.parse(s);
const eq=(a,b)=>norm(a)===norm(b);
const local=(file,name)=>file.split('/').slice(1,-1).some(x=>eq(x,name));
const assembly=f=>/(?:^|[\s._-])сб(?=$|[\s.(])/iu.test(parse(f).name);
const sheet=f=>/\.(?:png|jpe?g|pdf)$/i.test(f);
const isModel=f=>/\.(?:gr[bs]|stp|step)$/i.test(f);
const native=f=>/\.gr[bs]$/i.test(f);
const specPath=base+'/catalog.json';
const indexPath='_Стенд/Паспорта/pdm-index.json';
const link=p=>'['+path.basename(p).replace(/[\[\]]/g,'')+']('+encodeURI(p.replaceAll('\\','/')).replaceAll('(','%28').replaceAll(')','%29').replaceAll('#','%23')+')';

async function optional(io,file){
  try{return await io.read(file);}
  catch(e){if(failure(e)==='NOT_FOUND')return null;throw e;}
}
async function catalogue(io){
  const rows=await io.json(specPath);
  if(!Array.isArray(rows)||rows.some(row=>!row.product||!Array.isArray(row.items)||
    !row.spec_sources||row.items.some(x=>!x.stem||!x.code||!Number.isSafeInteger(x.qty)||x.qty<1)||
    new Set(row.items.map(x=>x.code)).size!==row.items.length))throw Error('INVALID_ASSEMBLY_CATALOG');
  return rows;
}
async function index(io){
  const data=await io.json(indexPath);
  // The snapshot is only a source of checksums. Never return its historical
  // file listings or accept a matching record without rereading the file.
  return Object.fromEntries(Object.entries(data.files).filter(([k])=>/^(Проекты|Архив)\//.test(k)));
}
async function known(io,rel,expected){
  const bytes=await optional(io,rel);
  if(!bytes)return null;
  const hash=digest(bytes);
  return {rel,hash,path:await io.path(rel),verified:hash===expected,bytes};
}
export async function findComponent(io,{sha256,pdfSha256,policy='auto'}={}){
  allows(policy);
  const hash=pdfSha256||sha256;
  if(!hash)return {reason:'NO_MATCH'};
  const files=await index(io),hits=[];
  for(const [rel,h] of Object.entries(files)){
    if(h!==hash||!sheet(rel))continue;
    for(const row of await catalogue(io)){
      if(!local(rel,row.product))continue;
      const item=row.items.find(i=>eq(parse(rel).name,i.stem));
      if(!item)continue;
      const found=await known(io,rel,h);
      if(found?.verified)hits.push({product:row.product,code:item.code,match:{method:'sha256',path:found.path}});
    }
  }
  return hits.length===1?hits[0]:{reason:hits.length?'AMBIGUOUS_COMPONENT':'NO_MATCH'};
}
export async function findAssembly(io,{sha256,pdfSha256,png,designation,exactOnly=false,policy='auto'}={}){
  allows(policy);
  const rows=await catalogue(io),files=await index(io);
  const exact=[],names=[],visual=[];
  const hash=pdfSha256||sha256;
  const query=png&&!exactOnly?queryViews(png):null;
  for(const row of rows){
    const {product}=row;
    const refs=Object.keys(files).filter(f=>local(f,product)&&assembly(f)&&sheet(f));
    const namesMatch=designation&&[product,row.designation,...refs.map(f=>parse(f).name)].some(s=>s&&eq(s,designation));
    const candidates=Array.from(new Set([...refs,...Object.keys(row.spec_sources)]));
    for(const rel of candidates){
      const check=row.spec_sources[rel]||files[rel];
      if(check!==hash&&!namesMatch&&(!query||!refs.includes(rel)))continue;
      const src=await known(io,rel,check);
      if(!src?.verified)continue;
      const doc={product,path:src.path,kind:refs.includes(rel)?'assembly_drawing':'specification'};
      if(hash===check)exact.push({...doc,method:'sha256',score:1});
      if(namesMatch)names.push({...doc,method:'designation'});
      if(query&&refs.includes(rel)){
        const result=bestView(query,await referenceViews(src.bytes,rel.toLowerCase().endsWith('.pdf')));
        if(result.score)visual.push({...doc,...result,method:'silhouette'});
      }
    }
  }
  const unique=a=>a.filter((v,i)=>a.findIndex(r=>r.product===v.product)===i);
  const fixed=unique(exact.length?exact:names);
  if(fixed.length===1){
    if(exact.length&&designation&&!names.some(x=>x.product===fixed[0].product))return {reason:'DESIGNATION_CONFLICT'};
    return {product:fixed[0].product,match:fixed[0],candidates:fixed};
  }
  if(fixed.length>1)return {reason:'AMBIGUOUS_ASSEMBLY',candidates:fixed.slice(0,3)};
  const ranked=unique(visual.sort((a,b)=>b.score-a.score)).slice(0,3);
  if(!ranked.length||ranked[0].score<.50)return {reason:'NO_MATCH',candidates:[]};
  if(ranked[0].score-(ranked[1]?.score??0)<.12)return {reason:'AMBIGUOUS_ASSEMBLY',candidates:ranked};
  return {product:ranked[0].product,match:ranked[0],candidates:ranked,requires_confirmation:true};
}
function describe(item){
  if(item.conflicts.length)return 'resolve_conflict';
  if(item.reference_ext&&item.native.length&&!item.native.some(s=>s.toLowerCase().endsWith('.'+item.reference_ext)))return 'check_link';
  if(item.native.length)return 'check_native';
  if(item.borrowed.length)return 'verify_borrow';
  if(item.step.length)return 'check_step';
  if(item.passport?.experimental&&item.passport.step_count)return 'request_trial';
  if(item.passport?.reason==='UNSUPPORTED_COMPONENT_ROUTE')return 'unsupported_route';
  if(item.sheets.length)return 'read_sheet';
  return /ГОСТ|ISO|DIN/iu.test(item.stem)?'request_library':'request_data';
}
const labels={
  resolve_conflict:'Сверить редакции',check_link:'Сверить расширение ссылки',check_native:'Проверить модель',
  verify_borrow:'Проверить заимствование',check_step:'Проверить STEP',request_trial:'Предложить отдельное проверочное построение',
  unsupported_route:'Нужна операция построения',read_sheet:'Разобрать лист',request_library:'Проверить библиотеку',request_data:'Запросить данные'
};
function report(items){
  const header='| Поз. | Обозначение и название | Нужно, шт. | Модель и формат | Чертёж | Паспорт и статус | Следующее действие |\n|---|---|---:|---|---|---|---|';
  return [header,...items.map(i=>{
    const models=i.missing===null?'Не проверялась':
      [...i.native,...i.step,...i.borrowed].map(link).join(', ')||(i.conflicts.length?'Неподтверждённая редакция':'Отсутствует в доступных источниках');
    const passport=i.passport.path?link(i.passport.path)+' '+i.passport.status+(i.passport.partial?' (заготовка)':''):
      ({PDM_POLICY_DENIED:'Закрыт правилами задания',NO_COMPONENT_PASSPORT:'Нет привязки',NOT_FOUND:'Недоступен'}[i.passport.reason]??i.passport.reason);
    return '| '+[i.row,i.stem,i.qty,models,i.sheets.map(link).join(', ')||'—',passport,labels[i.action]].join(' | ')+' |';
  })].join('\n');
}

export async function inventory(io,product,{policy='auto'}={}){
  allows(policy,true);
  const blind=policy==='recovery_fresh';
  const rows=(await catalogue(io)).filter(s=>eq(s.product,product));
  if(rows.length!==1)return {reason:rows.length?'AMBIGUOUS_ASSEMBLY':'UNKNOWN_ASSEMBLY',items:[]};
  const row=rows[0],sources=[],issues=[];
  product=row.product;
  for(const [rel,h] of Object.entries(row.spec_sources)){
    if(!/^(Проекты|Архив)\//.test(rel)||!local(rel,product)||!sheet(rel))throw Error('INVALID_SPEC_SOURCE');
    if(blind&&!/\.pdf$/i.test(rel))continue;
    const f=await known(io,rel,h);
    if(f?.verified)sources.push(f.path);
    else if(f)issues.push(f.path);
  }
  if(issues.length||!sources.length)return {product,reason:issues.length?'SPEC_REVISION_CONFLICT':'SPEC_NOT_FOUND',issues,items:[]};
  const files=blind?{}:await index(io);
  const mounted=blind?{}:await placements(io,product);
  const docs=[],checks=[],conflicts=[],warnings=[];
  const available=await io.list();
  const stems=new Set(row.items.map(i=>norm(i.stem)));
  for(const rel of available){
    if(!/^(Проекты|Архив)\//.test(rel))continue;
    const own=local(rel,product),stem=norm(parse(rel).name);
    if(!own&&(!stems.has(stem)||!native(rel)))continue;
    if(blind){
      if(own&&/\.pdf$/i.test(rel)&&stems.has(stem))
        docs.push({rel,stem,own,path:await io.path(rel),verified:true});
      continue;
    }
    const source=await known(io,rel,files[rel]);
    if(!source)continue;
    const {hash,path:p,verified}=source;
    docs.push({rel,hash,stem,own,path:p,verified});
    checks.push([rel,hash]);
    if(!verified&&own)conflicts.push(p);
    if(verified&&assembly(rel)){
      const note=registry().exports.find(v=>v.product===product&&v.sha256===hash);
      if(note)warnings.push({reason:'INCOMPLETE_STEP',missing:note.missing,source:p});
    }
  }
  const items=[];
  for(const entry of row.items){
    const own=docs.filter(d=>d.own&&d.stem===norm(entry.stem));
    const checked=own.filter(d=>d.verified);
    const models=checked.filter(d=>isModel(d.rel)&&!d.rel.includes('/Чертежи/'));
    const expected=new Set(Object.entries(files).filter(([rel])=>local(rel,product)&&native(rel)&&eq(parse(rel).name,entry.stem)).map(([,h])=>h));
    const borrowed=docs.filter(d=>!d.own&&expected.has(d.hash)&&native(d.rel)).map(d=>d.path);
    const candidate=blind?{reason:'PDM_POLICY_DENIED'}:await componentPackage(io,product,entry.code);
    const {data,reason,package_id}=candidate;
    const passport={reason,package_id,status:data?.status,route:data?.route,step_count:candidate.steps?.length??0,
      experimental:Boolean(data?.experimental&&candidate.steps),partial:data?.partial,path:data?.path};
    const instances=mounted.occurrences?.filter(o=>o.code===entry.code).map(({id,label})=>({id,label}));
    if(instances&&instances.length!==entry.qty)warnings.push({reason:'OCCURRENCE_CONFLICT',code:entry.code});
    const item={...entry,position_id:product+'/'+entry.code,native:models.filter(d=>native(d.rel)).map(d=>d.path),
      step:models.filter(d=>!native(d.rel)).map(d=>d.path),borrowed,
      sheets:checked.filter(d=>sheet(d.rel)).map(d=>d.path),passport,actual:null,
      occurrences:instances??Array.from({length:entry.qty},(_,i)=>({id:entry.code+'-'+(i+1)})),
      missing:blind?null:!models.length&&!borrowed.length,
      conflicts:own.filter(d=>!d.verified).map(d=>d.path)};
    if(item.native.length>1||item.step.length>1||item.borrowed.length>1)item.conflicts.push('AMBIGUOUS_MODEL');
    item.action=describe(item);
    items.push(item);
  }
  const expected=items.reduce((s,i)=>s+i.qty,0);
  const nested=Array.from(new Set(items.map(i=>i.parent).filter(Boolean)));
  const top_level=items.filter(i=>!i.parent).reduce((s,i)=>s+i.qty,nested.length);
  const missing=items.filter(i=>i.missing).map(i=>i.code);
  const revision=digest(JSON.stringify([row,sources,checks,items,mounted.sha256]));
  return {product,revision,items,expected,top_level,nested,missing,sources,conflicts,warnings,
    edition:row.edition??null,row_count:items.length,actual:null,
    files_found:blind?null:items.filter(i=>!i.missing).reduce((n,i)=>n+i.qty,0),
    assembly_files:docs.filter(d=>d.own&&d.verified&&assembly(d.rel)).map(d=>d.path),
    table:report(items),cad_changed:false};
}
