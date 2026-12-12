import{readFile,stat}from'node:fs/promises';import path from'node:path';import{fileURLToPath}from'node:url';import{createHash}from'node:crypto';
const project=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const hash=b=>createHash('sha256').update(b).digest('hex');
const words=s=>String(s).toLowerCase().replaceAll('ё','е').match(/[a-zа-я0-9_-]+/g)||[];
const stem=w=>w.replace(/(иями|ями|ами|ого|ему|ому|ыми|ими|ая|яя|ое|ее|ые|ие|ий|ый|ой|ых|их|ую|юю|ов|ев|ам|ям|ах|ях|ом|ем|ы|и|а|я|у|ю|е|о)$/,'');
const stopWords=new Set(['созда','постро','сдела','добав','мне','на','в','из','с','по','для','и','мм']);
function phraseNormalizer(groups){
 const aliases=new Map();
 let longest=1;
 for(const group of groups){
  for(const phrase of group){
   const terms=words(phrase).map(stem);
   const key=terms.join(' ');
   if(key&&!aliases.has(key))aliases.set(key,group[0]);
   longest=Math.max(longest,terms.length);
  }
 }
 return value=>{
  const terms=words(value).map(stem);
  const result=[];
  for(let start=0;start<terms.length;){
   let end=Math.min(start+longest,terms.length);
   while(end>start+1&&!aliases.has(terms.slice(start,end).join(' ')))end--;
   const key=terms.slice(start,end).join(' ');
   result.push(aliases.get(key)||key);
   start=end;
  }
  return result;
 };
}
function validateSearch(query,limit){
 if(typeof query!=='string'||query.length>500||!Number.isInteger(limit)||limit<1||limit>20)throw Error('Recipe query max500 characters and limit1..20 required');
}
async function normalizeIndex(indexPath,phrasesPath){
 const [index,phrases]=await Promise.all([indexPath,phrasesPath].map(async file=>JSON.parse(await readFile(file))));
 const normalized=phraseNormalizer(phrases.synonym_groups||[]);
 const recipes=[];
 for(const r of index.recipes){
  const aliases=[...(phrases.by_recipe?.[`guide:${r.source_scene_id}`]||[]),...(phrases.by_recipe?.[r.id]||[]),...r.operation_ids.flatMap(id=>phrases.by_operation?.[id]||[])];
  const hay=new Set([r.id,r.title,r.purpose,...r.tags,...r.request_examples,...aliases].flatMap(normalized));
  recipes.push({r,hay});
 }
 return{recipes,normalized};
}
let preparedIndex;
async function prepareSearch(root,{operation_id,operation_ids}={}){
 const files=[path.join(root,'catalog/checked-recipes/index.json'),path.join(root,'catalog/recipe-search-phrases.json')];
 const versions=await Promise.all(files.map(file=>stat(file,{bigint:true})));
 const signature=files.join('\0')+versions.map(s=>[s.ino,s.size,s.mtimeNs,s.ctimeNs].join(':')).join('|');
 if(preparedIndex?.signature!==signature){
  const entry={signature,promise:normalizeIndex(...files)};
  preparedIndex=entry;
  entry.promise.catch(()=>{if(preparedIndex===entry)preparedIndex=undefined;});
 }
 const prepared=await preparedIndex.promise;
 if(!operation_id&&operation_ids===undefined)return prepared;
 const available=operation_ids===undefined?null:new Set(operation_ids);
 return {...prepared,recipes:prepared.recipes.filter(({r})=>
  (!operation_id||r.operation_ids.includes(operation_id))&&(!available||r.operation_ids.every(id=>available.has(id))))};
}
function rankSearch({recipes,normalized},query,limit){
 const queryWords=[...new Set(normalized(query).filter(w=>!stopWords.has(w)))];
 const result=[];for(const {r,hay} of recipes){
  const matched=queryWords.filter(w=>hay.has(w)),score=queryWords.length?matched.length/queryWords.length:1;
  if(score>0)result.push({r,score,matched});}
 result.sort((a,b)=>b.score-a.score||a.r.id.localeCompare(b.r.id));
 const match_kind=!result.length?'none':!queryWords.length?'unfiltered':result[0].score===1?'all_terms':'partial';
 const matches=match_kind==='all_terms'?result.filter(x=>x.score===1):result;
 return{status:'succeeded',total:matches.length,match_kind,recipes:matches.slice(0,limit).map(({r,score,matched})=>({id:r.id,title:r.title,purpose:r.purpose,status:r.status,reviewed:r.reviewed,operation_ids:[...r.operation_ids],scale_factor:r.scale_factor,match_score:score,matched_terms:matched,details_tool:'tflex_describe_recipe'})),note:'Краткий индекс. partial означает совпадение лишь части признаков: сверьте режим, а при отсутствии подходящего рецепта ищите операции. Карточка не одобряет запуск recipe:*.'};
}
export async function findRecipeGuides({query='',operation_id,limit=5}={},root=project){
 validateSearch(query,limit);
 return rankSearch(await prepareSearch(root,{operation_id}),query,limit);
}
export async function findRecipeStages({stages,operation_ids,limit=3}={},root=project){
 if(!Array.isArray(stages)||stages.length<1||stages.length>8)throw Error('Expected 1–8 recipe stages');
 for(const query of stages){
  validateSearch(query,limit);
  if(!query.trim())throw Error('Stage query must be nonempty');
 }
 if(operation_ids!==undefined&&(!Array.isArray(operation_ids)||operation_ids.length>256||
    operation_ids.some(id=>typeof id!=='string'||!id.trim())))throw Error('Expected up to 256 available operation IDs');
 const prepared=await prepareSearch(root,{operation_ids});
 return{status:'succeeded',stages:stages.map(query=>{
  const {total,match_kind,recipes}=rankSearch(prepared,query,limit);
  return{query,total,match_kind,recipes};
 }),note:'Откройте только выбранные карточки через tflex_describe_recipe. При partial или none проверьте режим через каталог операций.'};
}
export async function describeRecipeGuide(id,root=project,view='full'){
 if(!['planning','full'].includes(view))throw Error('Recipe view must be planning or full');
 const index=JSON.parse(await readFile(path.join(root,'catalog/checked-recipes/index.json'))),r=index.recipes.find(r=>r.id===id);if(!r)throw Error('UNKNOWN_RECIPE_GUIDE');
 if(!/^details\/[a-z0-9_-]+\.json$/.test(r.details_file))throw Error('Unsafe recipe path');const bytes=await readFile(path.join(root,'catalog/checked-recipes',r.details_file));if(hash(bytes)!==r.sha256)throw Error('RECIPE_CONTENT_CHANGED: rebuild index, do not trust stale description');
 const recipe=JSON.parse(bytes);if(recipe.id!==id||recipe.evidence.lifecycle_runs!==2||recipe.direct_run_allowed!==false)throw Error('Invalid reference guide');
 if(view==='full')return{status:'succeeded',result:recipe};
 const {request_examples,evidence,checks,...planning}=recipe;
 const {observations,...expectedChecks}=checks;
 const {lifecycle_runs,tflex_version,note}=evidence;
 return{status:'succeeded',result:{...planning,checks:expectedChecks,evidence:{lifecycle_runs,tflex_version,note}}};
}
