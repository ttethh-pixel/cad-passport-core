import {readFile,writeFile,mkdir,readdir} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';

const project=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const api=path.resolve(process.argv[2]||process.env.TFLEX_API_DOCS_DIR||'D:/progs/API TFLEX/tflex_api');
const agent=path.resolve(process.argv[3]||process.env.TFLEX_ISTOK_REPO_DIR||'D:/progs/API TFLEX/TFLEX агент/tflex_istok-agent');
const records=[];const inputs=[];const hash=b=>createHash('sha256').update(b).digest('hex');
async function source(file){const bytes=await readFile(file);inputs.push({path:file,sha256:hash(bytes),bytes:bytes.length});return bytes.toString('utf8').replace(/^\uFEFF/,'');}
const manifest=JSON.parse(await source(path.join(api,'llm','manifest.json')));
for(const line of (await source(path.join(api,'llm','symbols.jsonl'))).split(/\r?\n/).filter(Boolean)){
  const s=JSON.parse(line);records.push({category:'api_symbol',status:'documentation_only',id:s.id,title:s.name,group:s.namespace,assembly:s.assembly,kind:s.kind,summary:s.summary,source:path.join(api,'raw',s.source_file)});
}
const typeFiles=(await readdir(path.join(api,'llm','types'))).filter(n=>n.endsWith('.md'));
for(const file of typeFiles)records.push({category:'api_type_page',status:'documentation_only',id:'type:'+file,title:file.replace(/__[a-f0-9]+\.md$/,''),source:path.join(api,'llm','types',file)});
// CHM pages provide vendor method signatures that are missing from XML comments.
for(const line of (await source(path.join(api,'llm','chm_pages.jsonl'))).split(/\r?\n/).filter(Boolean)){
  const page=JSON.parse(line);records.push({category:'api_help',status:'documentation_only',id:page.id,title:page.title,source:path.join(api,'llm','chm_pages.jsonl'),chm_path:page.source_chm_path});
}
const helpers=path.join(agent,'src','tflex_istok','csharp_helpers');
for(const file of (await readdir(helpers)).filter(n=>n.endsWith('.cs'))){
  const full=path.join(helpers,file),code=await source(full);const methods=[...code.matchAll(/public\s+static\s+(?:[\w<>\[\],]+\s+)+([A-Za-z_][A-Za-z0-9_]*)\s*\(([^)]*)\)/g)].map(m=>({name:m[1],signature:m[0]}));
  records.push({category:'helper_source',status:'source_candidate',id:'helper:'+file,title:file,methods,source:full,source_sha256:hash(code)});
}
const recipes=path.join(agent,'agent_workspace','recipes');
for(const file of (await readdir(recipes)).filter(n=>n.endsWith('.recipe.json'))){
  const full=path.join(recipes,file),meta=JSON.parse(await source(full));const stem=file.replace(/\.recipe\.json$/,'');
  let actual=null;try{actual=hash(await readFile(path.join(recipes,stem+'.cs')));}catch{}
  records.push({category:'source_recipe',status:'source_candidate',id:'recipe:'+stem,title:meta.name||stem,summary:meta.description,source:full,source_claimed_verified:meta.verified===true,source_sha256:meta.source_sha256,source_sha256_actual:actual,source_hash_matches:actual===meta.source_sha256,last_verified:meta.last_verified,live_run:meta.live_run||null,limitations:meta.limitations||[]});
}
await mkdir(path.join(project,'docs'),{recursive:true});
await writeFile(path.join(project,'mcp','inventory.jsonl'),records.map(x=>JSON.stringify(x)).join('\n')+'\n','utf8');
const counts={};for(const r of records)counts[r.category]=(counts[r.category]||0)+1;
const report={generated_utc:new Date().toISOString(),api_root:api,agent_root:agent,vendor_manifest:manifest,counts,total:records.length,inputs,
  policy:'Documentation records are searchable knowledge, not executable operations. Source recipes retain original verification claims separately; no imported recipe is automatically verified for this installation.'};
await writeFile(path.join(project,'docs','inventory.json'),JSON.stringify(report,null,2),'utf8');
console.log(JSON.stringify({status:'succeeded',counts,total:records.length}));
