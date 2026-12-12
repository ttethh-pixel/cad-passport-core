#!/usr/bin/env node
// Offline OCR only: no bridge connection, provider calls or CAD mutations.
import assert from 'node:assert/strict';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {mkdir,readFile,writeFile,stat} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {DrawingPassports} from '../mcp/drawing-passport.mjs';
const [sourceDirectory,outputDirectory,beforeFile]=process.argv.slice(2);
if(!sourceDirectory||!outputDirectory)throw Error('Usage: node scripts/compare-passport-first-pass.mjs source_directory NEW_output_directory [before.json]');
const output=path.resolve(outputDirectory);
await mkdir(output,{recursive:false});
const store=new DrawingPassports(path.join(output,'passports'));
const before=beforeFile?JSON.parse(await readFile(path.resolve(beforeFile),'utf8')):null;
const fixtures=[
  {file:'pic12431215.jpg',marks:[['120',250,345],['70',56,471],['30',499,255],['100',447,178],['Ø60',248,564],['10',425,471],['20',252,42],['30',146,103],['Ø30',237,197],['Ø15',230,309]]},
  {file:'pic41232152.jpg',marks:[['M45×1,5',810,35],['Ø38',1782,57],['Ø15',1760,95],['72',281,464],['Ø50',365,1230],['R12',1080,555],['M10×1',2041,325],['M10×1',2023,446],['Ø14',956,972]]},
];
const normalize=value=>value.toUpperCase().replace(/[⌀∅]/gu,'Ø').replace(/[ХX×]/gu,'×').replace(/\./gu,',').replace(/\s/gu,'');
const reports=[];
for(const fixture of fixtures){
  const image=path.resolve(sourceDirectory,fixture.file);
  try{await stat(image);}catch(error){if(error.code!=='ENOENT')throw error;reports.push({file:fixture.file,skipped:'Source JPG absent.'});continue;}
  const started=performance.now();
  const prepared=await store.prepare(image,false,false,false,'auto');
  const preparation_ms=Math.round(performance.now()-started);
  const saved=await store.get(prepared.drawing_id,1);
  assert.deepEqual(saved.ocr.candidates,prepared.candidates);
  assert.deepEqual(saved.body.candidate_ids,prepared.candidates.map(row=>row.id));
  const marks=fixture.marks.map(([expected,x,y])=>{
    const nearby=prepared.candidates.filter(({box:[left,top,w,h]})=>Math.hypot(left+w/2-x,top+h/2-y)<=42);
    return {expected,center_px:[x,y],match:nearby.find(row=>normalize(row.text)===normalize(expected))?.id??null,nearby:nearby.map(({text})=>text)};
  });
  const previous=before?.reports.find(row=>row.file===fixture.file);
  reports.push({file:fixture.file,source_sha256:createHash('sha256').update(await readFile(image)).digest('hex'),
    before:previous?{matches:previous.matches,total:previous.total,ocr_elapsed_ms:previous.elapsed_ms}:null,
    after:{matches:marks.filter(row=>row.match).length,total:marks.length,ocr_elapsed_ms:prepared.ocr_elapsed_ms,
      preparation_ms,first_revision:1,first_revision_candidate_count:saved.ocr.candidates.length,
      warnings:prepared.ocr_warnings,marks,candidates:prepared.candidates},
  });
  const visionStarted=performance.now();
  const vision=await store.prepare(image);
  const overview=vision.fragments.find(row=>row.kind==='sheet');
  assert.equal(vision.reading_mode,'model_vision');
  assert.equal(vision.ocr_elapsed_ms,0);
  assert.ok(vision.model_task);
  assert.ok(overview?.png);
  await writeFile(path.join(output,fixture.file+'.model-sheet.png'),Buffer.from(overview.png,'base64'));
  reports.at(-1).vision={preparation_ms:Math.round(performance.now()-visionStarted),ocr_elapsed_ms:0,
    engine:vision.engine,reading_mode:vision.reading_mode,fragments:vision.fragments.map(({png,...row})=>row),
    quality:'Model reading accuracy is not measured by this offline test.'};
  console.log(fixture.file,JSON.stringify({before:reports.at(-1).before,after:reports.at(-1).after.matches,
    ocr_elapsed_ms:prepared.ocr_elapsed_ms,warnings:prepared.ocr_warnings,vision:reports.at(-1).vision.preparation_ms}));
}
await writeFile(path.join(output,'report.json'),JSON.stringify({criterion:'Exact normalized printed token within 42 original pixels of a hand-marked label center; conflicts and equal labels at different locations retained. Not a model/CAD acceptance test.',reports},null,2)+'\n');
