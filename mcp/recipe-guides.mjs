import{readFile}from'node:fs/promises';import path from'node:path';import{fileURLToPath}from'node:url';import{createHash}from'node:crypto';
const project=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const hash=b=>createHash('sha256').update(b).digest('hex');
const words=s=>String(s).toLowerCase().replaceAll('ё','е').match(/[a-zа-я0-9_-]+/g)||[];
const stem=w=>w.replace(/(иями|ями|ами|ого|ему|ому|ыми|ими|ая|яя|ое|ее|ые|ие|ий|ый|ой|ых|их|ую|юю|ов|ев|ам|ям|ах|ях|ом|ем|ы|и|а|я|у|ю|е|о)$/,'');
export async function findRecipeGuides({query='',operation_id,limit=5}={},root=project){
 if(typeof query!=='string'||query.length>500||!Number.isInteger(limit)||limit<1||limit>20)throw Error('Recipe query max500 characters and limit1..20 required');
 const index=JSON.parse(await readFile(path.join(root,'catalog/checked-recipes/index.json'))),phrases=JSON.parse(await readFile(path.join(root,'catalog/recipe-search-phrases.json')));
 // Multiword aliases are phrases, not equivalence between their individual words.
 // Otherwise "сложный контур" would make every circular contour match "сложный".
 const synonyms=new Map();for(const [i,group]of (phrases.synonym_groups||[]).entries()){for(const p of group){const tokens=words(p);if(tokens.length===1&&!synonyms.has(stem(tokens[0])))synonyms.set(stem(tokens[0]),'synonym-'+i);}}
 const normalized=s=>words(s).map(stem).map(w=>synonyms.get(w)||w),queryWords=normalized(query).filter(w=>!['созда','постро','сдела','добав','мне','на','в','из','с','по','для','и','мм'].includes(w));
 const result=[];for(const r of index.recipes){if(operation_id&&!r.operation_ids.includes(operation_id))continue;
  const aliases=[...(phrases.by_recipe?.[`guide:${r.source_scene_id}`]||[]),...(phrases.by_recipe?.[r.id]||[]),...r.operation_ids.flatMap(id=>phrases.by_operation?.[id]||[])];
  const hay=new Set(normalized([r.id,r.title,r.purpose,...r.tags,...r.request_examples,...aliases].join(' '))),matched=queryWords.filter(w=>hay.has(w)),score=queryWords.length?matched.length/queryWords.length:1;
  if(score>0)result.push({r,score,matched});}
 result.sort((a,b)=>b.score-a.score||a.r.id.localeCompare(b.r.id));
 return{status:'succeeded',total:result.length,recipes:result.slice(0,limit).map(({r,score,matched})=>({id:r.id,title:r.title,purpose:r.purpose,status:r.status,reviewed:r.reviewed,operation_ids:r.operation_ids,scale_factor:r.scale_factor,match_score:score,matched_terms:matched,details_tool:'tflex_describe_recipe'})),note:'Только краткий индекс проверенных точных вариантов. Полные шаги загружаются отдельно; наблюдение не является одобрением executable recipe:*.'};
}
export async function describeRecipeGuide(id,root=project){
 const index=JSON.parse(await readFile(path.join(root,'catalog/checked-recipes/index.json'))),r=index.recipes.find(r=>r.id===id);if(!r)throw Error('UNKNOWN_RECIPE_GUIDE');
 if(!/^details\/[a-z0-9_-]+\.json$/.test(r.details_file))throw Error('Unsafe recipe path');const bytes=await readFile(path.join(root,'catalog/checked-recipes',r.details_file));if(hash(bytes)!==r.sha256)throw Error('RECIPE_CONTENT_CHANGED: rebuild index, do not trust stale description');
 const recipe=JSON.parse(bytes);if(recipe.id!==id||recipe.evidence.lifecycle_runs!==2||recipe.direct_run_allowed!==false)throw Error('Invalid reference guide');return{status:'succeeded',result:recipe};
}
