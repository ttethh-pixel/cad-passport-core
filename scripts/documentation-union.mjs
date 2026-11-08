import {readFile,readdir,writeFile,mkdir} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';

const sha256=b=>createHash('sha256').update(b).digest('hex');
const decode=s=>s.replace(/&#(x[\da-f]+|\d+);|&(amp|lt|gt|quot|apos|nbsp);/gi,(m,n,k)=>n?String.fromCodePoint(Number(n[0].toLowerCase()==='x'?'0'+n:n)):({amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",nbsp:' '})[k.toLowerCase()]);
const plain=s=>decode(s.replace(/<[^>]*>/g,''));
export const canonicalDocumentationId=id=>id.replaceAll('+','.').replace(/\(\)$/,'');
export function classifyHelpId(id='') {
 if(/^[TMPFE]:/.test(id))return 'api_leaf';
 if(/^(?:Methods|Properties|Events|Operators|Fields)\.T:/.test(id))return 'member_list';
 if(id.startsWith('Overload:'))return 'overload_list';
 if(id.startsWith('N:'))return 'namespace';
 if(id.startsWith('R:'))return 'root';
 return 'topic';
}
function visibility(declaration){
 let d=declaration.trim();
 // Attributes may contain vendor messages. Retain only the access classification.
 while(d.startsWith('[')){const next=d.replace(/^\[.*?\]\s*/s,'');if(next===d)break;d=next;}
 return d.match(/^(public|protected\s+internal|private\s+protected|protected|internal|private)\b/)?.[1]||'unspecified';
}
export function parseChmMetadata(bytes,page) {
 const raw=Buffer.isBuffer(bytes)?bytes.toString('utf8'):String(bytes),meta={};
 for(const tag of raw.matchAll(/<meta\b[^>]*>/gi)){
  const attrs={};for(const a of tag[0].matchAll(/([\w.-]+)\s*=\s*(["'])(.*?)\2/gs))attrs[a[1].toLowerCase()]=decode(a[3]);
  if(attrs.name&&attrs.content!==undefined)meta[attrs.name.toLowerCase()]=attrs.content;
 }
 const id=meta['microsoft.help.id']||'',text=plain(raw),cs=raw.match(/code_Div1[^>]*>\s*<pre[^>]*>(.*?)<\/pre>/s);
 return {page,id,category:classifyHelpId(id),assembly:text.match(/Сборка:\s*([^\s(]+)/)?.[1]||null,version:text.match(/Версия:\s*([\d.]+)/)?.[1]||null,signature:id||null,has_csharp:!!cs,visibility:cs?visibility(plain(cs[1])):'unspecified',sha256:sha256(bytes)};
}
const countBy=(items,key)=>Object.fromEntries([...items.reduce((m,x)=>m.set(x[key]??'unknown',(m.get(x[key]??'unknown')||0)+1),new Map())].sort(([a],[b])=>a.localeCompare(b)));
export function buildDocumentationUnion(symbols,pages) {
 const records=new Map(),xmlKeys=new Set(),exactXml=new Set();
 const ensure=(assembly,id)=>{const canonical=canonicalDocumentationId(id),key=`${assembly}|${canonical}`;if(!records.has(key))records.set(key,{key,assembly,id:canonical,provenance:[]});return records.get(key);};
 symbols.forEach((s,index)=>{
  if(!s.assembly||!s.id)throw new Error(`XML record ${index+1} lacks assembly/id`);
  const r=ensure(s.assembly,s.id);xmlKeys.add(r.key);exactXml.add(`${s.assembly}|${s.id}`);
  r.provenance.push({kind:'xml_record',id:s.id,file:s.source_file||null,record:index+1});
 });
 let matched=0,aliases=0;const missing=[],unresolved=[];
 for(const p of pages){
  if(p.category!=='api_leaf')continue;
  if(!p.assembly||!p.id){unresolved.push(p.page);continue;}
  const r=ensure(p.assembly,p.id);
  if(xmlKeys.has(r.key)){matched++;if(!exactXml.has(`${p.assembly}|${p.id}`))aliases++;}else missing.push(p);
  r.provenance.push({kind:'chm_leaf',id:p.id,page:p.page,sha256:p.sha256,assembly:p.assembly,version:p.version,signature:p.signature,visibility:p.visibility,has_csharp:p.has_csharp});
 }
 const leaf=pages.filter(p=>p.category==='api_leaf'),additionalKeys=new Set(missing.map(p=>`${p.assembly}|${canonicalDocumentationId(p.id)}`));
 const summary={schema_version:1,policy:'Documentation accounting only. No capability, executable mapping, installed-member or live-verification claims are changed.',xml:{source_records:symbols.length,assembly_qualified_symbols:xmlKeys.size,unqualified_ids:new Set(symbols.map(s=>canonicalDocumentationId(s.id))).size},chm:{pages:pages.length,page_categories:countBy(pages,'category'),api_leaf_pages:leaf.length,unique_leaf_keys:new Set(leaf.filter(p=>p.assembly).map(p=>`${p.assembly}|${canonicalDocumentationId(p.id)}`)).size,matched_xml_leaf_pages:matched,matched_by_spelling_alias_pages:aliases,additional_leaf_pages:missing.length,additional_symbols:additionalKeys.size,additional_by_kind:countBy([...additionalKeys].map(key=>({kind:records.get(key).id[0]})),'kind'),additional_leaf_pages_by_visibility:countBy(missing,'visibility'),leaf_versions:countBy(leaf,'version'),unresolved_leaf_pages:unresolved},union:{assembly_qualified_symbols:records.size},canonicalization:'Assembly-qualified IDs; nested + becomes .; empty terminal () omitted; overload parameter lists retained.'};
 return {summary,records:[...records.values()].sort((a,b)=>a.key.localeCompare(b.key))};
}
export async function generateDocumentationUnion({htmlDirectory,symbolsFile,summaryFile,localIndexFile}={}) {
 if(!htmlDirectory||!symbolsFile||!summaryFile)throw new Error('htmlDirectory, symbolsFile and summaryFile are required');
 const bytes=await readFile(symbolsFile),symbols=bytes.toString('utf8').replace(/^\uFEFF/,'').split(/\r?\n/).filter(Boolean).map(JSON.parse),pages=[];
 for(const file of (await readdir(htmlDirectory)).filter(f=>/\.html?$/i.test(f)).sort())pages.push(parseChmMetadata(await readFile(path.join(htmlDirectory,file)),file));
 if(!pages.length||!symbols.length)throw new Error('Refusing empty documentation inputs');
 const result=buildDocumentationUnion(symbols,pages);
 result.summary.provenance={union_sha256:sha256(result.records.map(r=>JSON.stringify(r)).join('\n')+'\n'),symbols_sha256:sha256(bytes),html_manifest_sha256:sha256(pages.map(p=>`${p.page} ${p.sha256}`).join('\n')),html_manifest_format:'Sorted filename, space, raw-file SHA-256, joined by LF; no trailing LF.',generator_sha256:sha256(await readFile(fileURLToPath(import.meta.url)))};
 await mkdir(path.dirname(summaryFile),{recursive:true});await writeFile(summaryFile,JSON.stringify(result.summary,null,2)+'\n');
 if(localIndexFile){await mkdir(path.dirname(localIndexFile),{recursive:true});await writeFile(localIndexFile,result.records.map(r=>JSON.stringify(r)).join('\n')+'\n');}
 return result.summary;
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const [htmlDirectory,symbolsFile,summaryFile,localIndexFile]=process.argv.slice(2);
 generateDocumentationUnion({htmlDirectory,symbolsFile,summaryFile,localIndexFile}).then(s=>console.log(JSON.stringify(s))).catch(e=>{console.error(`Documentation union failed: ${e.message}`);process.exitCode=1;});
}
