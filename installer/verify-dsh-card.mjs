// Execute with the installed DSH Electron runtime in Node mode.
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';

const [asar,profile,out]=process.argv.slice(2);
const result={};
try {
  const source=path.join(asar,'dsh','node_modules','@deepseek-ai','dsh-app-boot','lib','index.js');
  const boot=await import(pathToFileURL(source).href);
  const manifest=path.join(profile,'package.json');
  const name='@local/cad-passport-core';
  const meta=boot.readPluginMeta(name,pathToFileURL(manifest).href);
  result.title=meta?.title;
  result.directory=boot.resolveBundleDir('dsh',name,manifest,profile);
  result.patches=boot.readBundlePatches('dsh',{dir:profile,installAnchor:manifest});
  result.selected=JSON.parse(fs.readFileSync(manifest,'utf8')).dsh?.profile?.bundles?.includes(name)===true;
  result.ok=!!meta?.title && result.patches.length===0;
} catch(error) {result.ok=false;result.error=error.message;}
fs.writeFileSync(out,JSON.stringify(result,null,2));
if(!result.ok)process.exitCode=2;
