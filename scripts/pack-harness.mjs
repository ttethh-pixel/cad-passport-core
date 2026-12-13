// Package only the Harness plugin, its JS dependencies and the operation catalog.
import {copyFile,mkdir,readdir,readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
if(!process.argv[2])throw Error('Pass a new output directory');
const root=fileURLToPath(new URL('../',import.meta.url)),out=path.resolve(process.argv[2]);
if(out.startsWith(root))throw Error('Choose a directory outside the repository');
await mkdir(out);
async function copy(rel){
  const dst=path.join(out,rel);
  await mkdir(path.dirname(dst),{recursive:true});
  await copyFile(path.join(root,rel),dst);
}
async function walk(dir,accept){
  for(const entry of await readdir(path.join(root,dir),{withFileTypes:true})){
    if(entry.isSymbolicLink()||entry.name.startsWith('.')||entry.name==='batches')continue;
    const rel=dir+'/'+entry.name;
    if(entry.isDirectory())await walk(rel,accept);
    else if(entry.isFile()&&accept(rel))await copy(rel);
  }
}
await walk('docs/results',rel=>/^docs\/results\/(README|template|\d+\.\d+\.\d+[\w.-]*)\.(md|csv)$/.test(rel)||
  /^docs\/results\/\d+\.\d+\.\d+(?:-holdout)?-features\.json$/.test(rel));
for(const rel of ['LICENSE','GOAL.md','docs/iteration-protocol.md','docs/research-1.10.7.md','docs/research-1.10.7-grid.md','docs/research-1.10.7-pad.md','docs/research-1.10.7-color.md','docs/reading.md','docs/review-1.9.md','docs/reconstruction-1.9.2.md','docs/correction-1.9.3.md','docs/recheck-1.9.4.md','docs/review-1.9.5.md','docs/plan-1.10.9.md','docs/research-1.10.9.md','docs/plan-1.10.8.md','docs/research-1.10.8.md','docs/plan-1.10.7.md','docs/plan-1.10.6.md','docs/plan-1.10.5.md','docs/plan-1.10.4.md','docs/research-datum114.md','docs/research-cuts114.md','docs/research-turn114.md','docs/feature-review-1.10.3.md','docs/feature-review-1.10.2.md','docs/first-draft-1.10.1.md','docs/sheet-1.10.0.md','docs/shape-1.8.md','docs/engineering-1.6.md','README.md','Configure-DSH.ps1','HARNESS-README.md','mcp/package.json','mcp/package-lock.json',
  'mcp/building-instructions.txt','mcp/dsh-instructions.txt'])await copy(rel);
for(const name of await readdir(path.join(root,'mcp')))if(/^[\w-]+\.m?js$/.test(name))await copy('mcp/'+name);
for(const rel of ['docs/selection-api.md','docs/selection-comparison.md','docs/selection-edit.md'])await copy(rel);
await copy('native/selection/LICENSE.txt');
if(process.argv[3]){
  const build=path.resolve(process.argv[3]);
  await mkdir(path.join(out,'bridge'),{recursive:true});
  for(const name of ['TflexAssistantBridge.dll','TflexAssistantBridge.tfa'])
    await copyFile(path.join(build,name),path.join(out,'bridge',name));
}
await copy('pdm.config.example.json');
// Ship the portable default, never the developer's private overrides.
await copyFile(path.join(out,'pdm.config.example.json'),path.join(out,'pdm.config.json'));
await walk('docs/pdm-assembly',rel=>rel.endsWith('.md'));
await walk('mcp/pdm',rel=>rel.endsWith('.mjs'));
await walk('mcp/assembly',rel=>rel.endsWith('.mjs')||rel.endsWith('/components.json'));
await walk('mcp/vision',rel=>/\.(mjs|onnx|txt)$/.test(rel));
for(const dep of ['onnxruntime-web','onnxruntime-common','@techstark/opencv-js']){
  const base='mcp/node_modules/'+dep;
  await copy(base+'/package.json');
  if(dep==='onnxruntime-web')await walk(base+'/dist',rel=>/\/(ort\.node\.min\.m?js|ort-wasm-simd-threaded(\.jsep)?\.(wasm|mjs))$/.test(rel));
  if(dep==='onnxruntime-common')await walk(base+'/dist',rel=>/\.(js|json)$/.test(rel));
  if(dep.startsWith('@')){await copy(base+'/LICENSE');await copy(base+'/dist/opencv.js');}
}
await walk('mcp/node_modules/@hyzyla/pdfium',rel=>/\/(package.json|LICENSE.md|THIRD_PARTY_NOTICES.md|index.esm.js|pdfium.wasm)$/.test(rel));
await walk('catalog',rel=>rel.endsWith('.json'));
await walk('mcp/release-recipes',rel=>/\.(cs|json|md)$/.test(rel));
await walk('dsh-plugin-bundle',rel=>/\.(json|md|svg)$/.test(rel));
for(const name of ['jpeg-js','pngjs','z3-solver','async-mutex','tslib','clipper2-wasm'])await walk('mcp/node_modules/'+name,rel=>/\.(js|json|wasm)$|LICENSE/i.test(rel));
const patch=await readFile(path.join(root,'dsh-plugin-bundle/cordis.patch.yml'),'utf8');
if(!patch.includes('__RUN_CONFIGURE_DSH_PS1_FIRST__')||/[a-z]:[\\/]/i.test(patch))throw Error('Package from the unconfigured Git template');
await writeFile(path.join(out,'dsh-plugin-bundle/cordis.patch.yml'),patch);
console.log(out);
