import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {stat} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import path from 'node:path';

const run = promisify(execFile);
const ocrWorker = fileURLToPath(new URL('./TflexDrawingOcr.exe', import.meta.url));
const dimensionLike = /[0-9]/u;

export async function runDrawingWorker(imagePath, mode, {box='',engine='windows'}={}) {
  if (process.platform !== 'win32') throw Error('Drawing OCR requires Windows.');
  if (typeof imagePath !== 'string' || !path.isAbsolute(imagePath) || imagePath.startsWith('\\\\') ||
      !/\.(?:png|jpe?g|bmp)$/iu.test(imagePath)) throw Error('Supply an absolute local JPG, PNG or BMP path.');
  const file = await stat(imagePath);
  if (!file.isFile() || file.size > 32 * 1024 * 1024) throw Error('Drawing must be a file no larger than 32 MiB.');
  try {
    const {stdout} = await run(ocrWorker,[imagePath,mode,box,engine],
      {windowsHide:true,timeout:65000,maxBuffer:12*1024*1024,encoding:'utf8'});
    return stdout.trim();
  } catch (error) {
    let diagnostic;
    try { diagnostic=JSON.parse(error.stderr); } catch { }
    const failure=Error(diagnostic?.message??'Не удалось запустить модуль обработки чертежа.');
    failure.code=diagnostic?.code??'drawing_worker_failed';
    throw failure;
  }
}

function validateFragmentBox(box) {
  if (!Array.isArray(box) || box.length !== 4 || !box.every(n => Number.isSafeInteger(n) && n >= 0) ||
      box[2] === 0 || box[3] === 0) {
    throw Error('Use an integer box [x,y,width,height] with positive dimensions.');
  }
}

export async function drawingFragment(imagePath, box) {
  validateFragmentBox(box);
  return {box, png: await runDrawingWorker(imagePath, 'fragment', {box:box.join(',')})};
}

export async function readDrawingStrokes(imagePath, box, includeCircles=false) {
  validateFragmentBox(box);
  const result = JSON.parse(await runDrawingWorker(imagePath,'strokes',{box:box.join(','),...(includeCircles&&{engine:'circles'})}));
  if (!Array.isArray(result.box) || result.box.length!==4 || result.box.some((value,index)=>value!==box[index]) ||
      !Array.isArray(result.strokes) || result.strokes.length>64) {
    throw Error('Unexpected raster stroke result.');
  }
  if(!includeCircles){
    const glyph=result.glyph_rows;
    if(glyph!==undefined&&(!Array.isArray(glyph)||box[2]>24||box[3]>24||glyph.length!==box[3]||
      glyph.some(row=>!Number.isSafeInteger(row)||row<0||row>=2**box[2])))
      throw Error('Unexpected raster glyph result.');
    return {strokes:result.strokes,truncated:result.truncated===true,...(glyph&&{glyph_rows:glyph})};
  }
  const circles=result.circles??[];
  if(!Array.isArray(circles)||circles.length>24||circles.some(row=>
    !Array.isArray(row?.center_px)||row.center_px.length!==2||!row.center_px.every(Number.isFinite)||
    !Number.isFinite(row.radius_px)||row.radius_px<=0||!Number.isInteger(row.samples)||
    row.samples<43||row.samples>48||!Number.isInteger(row.exact_samples)||row.exact_samples<27||
    row.exact_samples>row.samples||row.center_px.some((value,axis)=>
      value-row.radius_px<box[axis]-1||value+row.radius_px>box[axis]+box[axis+2]+1)))
    throw Error('Unexpected raster circle result.');
  const diagonals=result.parallel_diagonal_runs;
  if(diagonals!==undefined&&(!Array.isArray(diagonals)||diagonals.length!==2||
      !diagonals.every(value=>Number.isInteger(value)&&value>=0&&value<=200)))
    throw Error('Unexpected parallel diagonal result.');
  return {strokes:result.strokes,truncated:result.truncated===true,circles,
    ...(diagonals!==undefined&&{parallel_diagonal_runs:diagonals})};
}

export async function readDrawingRadialTraces(imagePath, traces) {
  const result=JSON.parse(await runDrawingWorker(imagePath,'radial_traces',{box:JSON.stringify(traces)}));
  const offAxisOffsets=[-20,-15,-12,-8,-5,-3,3,5,8,12,15,20];
  if(!Array.isArray(result)||result.length!==traces.length||result.some((trace,index)=>{
    const requested=traces[index];
    const [start,end]=requested.radius_range_px;
    const offAxis=trace?.off_axis_ink;
    const invalidArcSamples=offAxis!==undefined&&(!Array.isArray(offAxis)||offAxis.length!==offAxisOffsets.length||
      offAxis.some((row,index)=>row?.offset_deg!==offAxisOffsets[index]||!Array.isArray(row.ink_radii_px)||
        row.ink_radii_px.length>end-start+1||row.ink_radii_px.some((radius,inkIndex)=>
          !Number.isSafeInteger(radius)||radius<start||radius>end||(inkIndex>0&&radius<=row.ink_radii_px[inkIndex-1]))));
    return invalidArcSamples||Object.keys(requested).some(key=>
      !Array.isArray(trace?.[key])||trace[key].length!==2||
      trace[key].some((value,axis)=>value!==requested[key][axis]))||
      !Array.isArray(trace.samples)||trace.samples.length!==end-start+1||
      trace.samples.some((row,offset)=>!Array.isArray(row)||row.length!==3||
        !row.every(Number.isSafeInteger)||row[0]!==start+offset||row[1]<0||row[1]>row[2]||row[2]>17);
  }))throw Error('Unexpected raster radial trace result.');
  return result;
}

export async function readDrawingDimensionCandidates(imagePath, {width,height}) {
  const result=JSON.parse(await runDrawingWorker(imagePath,'dimension_candidates',{engine:'tesseract'}));
  if (result.width!==width || result.height!==height || !Array.isArray(result.candidates) ||
      result.candidates.length>96 || typeof result.truncated!=='boolean') {
    throw Error('Unexpected numeric drawing candidate result.');
  }
  const candidates=result.candidates.map(({text,angle,box,confidence})=>{
    if (typeof text!=='string' || !/^[+-]?\d{1,7}(?:[.,]\d{1,6})?$/u.test(text) ||
        ![0,90,270].includes(angle) || !Number.isFinite(confidence) || confidence<0 || confidence>100 ||
        !Array.isArray(box) || box.length!==4 || !box.every(Number.isFinite) ||
        box[0]<0 || box[1]<0 || box[2]<=0 || box[3]<=0 || box[0]+box[2]>width || box[1]+box[3]>height) {
      throw Error('Invalid numeric OCR reading.');
    }
    return {text,angle,box,confidence};
  });
  return {candidates,truncated:result.truncated};
}

export async function readDrawingRegion(imagePath, box, engine = 'auto', reading = 'text', rotation, recognize = analyzeDrawing) {
  if (!['text','digits'].includes(reading)) throw Error('Unknown regional OCR reading mode.');
  const digits = reading === 'digits';
  const oriented = rotation !== undefined;
  const mode = oriented ? (digits ? 'region_oriented_digits' : 'region_oriented') :
    (digits ? 'region_digits' : 'region');
  const read = await recognize(imagePath,mode,digits || oriented ? 'tesseract' : engine,box,rotation);
  const [left, top, regionWidth, regionHeight] = box;
  const candidates = read.candidates.flatMap(({text,angle,box:[x,y,width,height]}) => {
    const x0 = Math.max(0, Math.floor(x));
    const y0 = Math.max(0, Math.floor(y));
    const x1 = Math.min(regionWidth, Math.ceil(x+width));
    const y1 = Math.min(regionHeight, Math.ceil(y+height));
    if (x1 <= x0 || y1 <= y0) return [];
    return [{text,angle,box:[left+x0,top+y0,x1-x0,y1-y0]}];
  });
  return {engine:read.engine, elapsed_ms:read.elapsed_ms, verification_required:true, ...(digits && {reading}), ...(oriented && {rotation_deg:rotation}), candidates};
}

export function readingAnnotations(words, candidateIds) {
  // Keep neighbouring OCR words as context without minting new dimension IDs.
  const rows=[];
  const upright=words.filter(word=>word.angle===0);
  for (const word of upright.sort((a,b)=>a.box[1]-b.box[1])) {
    const [,y,,h]=word.box;
    const row=rows.find(line=>{
      const [,top,,height]=line[0].box;
      return Math.abs(2*y+h-2*top-height)<=Math.min(h,height);
    });
    if (row) row.push(word);
    else rows.push([word]);
  }
  const annotations=[];
  const add=group=>{
    const ids=group.flatMap(word=>candidateIds.has(word)?[candidateIds.get(word)]:[]);
    if (!ids.length || !group.some(word=>!candidateIds.has(word)&&/\p{L}/u.test(word.text))) return;
    const text=group.map(word=>word.text).join(' ');
    if (text.length>180) return;
    const left=Math.min(...group.map(word=>word.box[0]));
    const top=Math.min(...group.map(word=>word.box[1]));
    const right=Math.max(...group.map(word=>word.box[0]+word.box[2]));
    const bottom=Math.max(...group.map(word=>word.box[1]+word.box[3]));
    annotations.push({text,box:[left,top,right-left,bottom-top],candidate_ids:[...new Set(ids)]});
  };
  for (const row of rows) {
    let group=[];
    for (const word of row.sort((a,b)=>a.box[0]-b.box[0])) {
      const previous=group.at(-1);
      if (previous&&word.box[0]-previous.box[0]-previous.box[2]>2.5*Math.max(previous.box[3],word.box[3])) {
        add(group);
        group=[];
      }
      group.push(word);
    }
    add(group);
  }
  return annotations;
}

export async function analyzeDrawing(imagePath, mode = 'tiles', engine = 'auto', box, rotation) {
  const oriented = ['region_oriented','region_oriented_digits'].includes(mode);
  const digits = mode === 'region_digits' || mode === 'region_oriented_digits';
  if (!oriented && !['sheet', 'tiles', 'region', 'region_digits'].includes(mode)) throw Error('Unknown OCR mode.');
  if (mode === 'region' || digits || oriented) validateFragmentBox(box);
  if (oriented && (!Number.isInteger(rotation) || Math.abs(rotation)>180 || Math.max(box[2],box[3])>256)) {
    throw Error('Use a rotation from -180 to 180 degrees and a crop up to 256 pixels per side.');
  }
  if (oriented && engine !== 'tesseract') throw Error('Oriented rereading requires Tesseract.');
  if (digits && engine !== 'tesseract') throw Error('Numeric rereading requires Tesseract.');
  if (!['auto', 'windows', 'tesseract'].includes(engine)) throw Error('Unknown OCR engine.');
  if (engine === 'auto') {
    const started = performance.now();
    let primary;
    try { primary = await analyzeDrawing(imagePath, mode, 'windows', box); }
    catch (error) {
      if (!['ocr_unavailable','ocr_timeout'].includes(error.code)) throw error;
    }
    if (primary?.candidates.length > 2) return primary;
    try {
      const alternative = await analyzeDrawing(imagePath, mode, 'tesseract', box);
      if (!primary || alternative.candidates.length > primary.candidates.length) {
        return {...alternative, elapsed_ms:Math.round(performance.now()-started), fallback_from:'windows'};
      }
    } catch (error) {
      if (!primary || !['ocr_unavailable','ocr_timeout'].includes(error.code)) throw error;
    }
    return {...primary, elapsed_ms:Math.round(performance.now()-started)};
  }
  const started = performance.now();
  const stdout = await runDrawingWorker(imagePath, mode, {engine, ...(box && {box:(oriented ? [...box,rotation] : box).join(',')})});
  const result = JSON.parse(stdout);
  const {width, height, language, regions} = result;
  const fragments = regions.map(({id, box}) => ({id, box}));
  const candidates = [];
  const annotations = new Map();
  const candidatePattern = digits ? /^[+-]?[0-9]+(?:[.,][0-9]+)?$/ : dimensionLike;
  for (const region of regions) {
    const candidateIds=new Map();
    for (const word of region.words.filter(word => candidatePattern.test(word.text))) {
      const [x, y, w, h] = word.box;
      const duplicate = candidates.find(item => {
        if (item.text !== word.text) return false;
        const [a, b, c, d] = item.box;
        const overlap = Math.max(0, Math.min(x+w,a+c)-Math.max(x,a)) *
          Math.max(0, Math.min(y+h,b+d)-Math.max(y,b));
        return overlap >= 0.65 * Math.max(w*h,c*d);
      });
      const candidate=duplicate??{id: 'd'+(candidates.length+1),fragment_id:region.id,...word};
      if (!duplicate) candidates.push(candidate);
      candidateIds.set(word,candidate.id);
    }
    for (const line of readingAnnotations(region.words,candidateIds)) {
      annotations.set(JSON.stringify([line.text,line.candidate_ids]),line);
    }
  }
  return {mode, width, height, language, engine:result.engine, elapsed_ms: Math.round(performance.now()-started),
    fragments, candidates, annotations:[...annotations.values()], coordinate_format: '[x,y,width,height] in source pixels'};
}

function combinePassportRecognition(...results) {
  const candidates = [];
  const annotations = new Map();
  const fragments = [];
  const engines = [...new Set(results.map(result=>result.engine).filter(Boolean))];
  for (const [index,result] of results.entries()) {
    const ids = new Map();
    const prefix = `${result.engine}:${result.mode??index}:`;
    const fragmentIds = new Map((result.fragments??[]).map(fragment=>[fragment.id,prefix+fragment.id]));
    fragments.push(...(result.fragments??[]).map(fragment=>({...fragment,id:fragmentIds.get(fragment.id)})));
    for (const candidate of result.candidates) {
      const [x,y,w,h] = candidate.box;
      let match = candidates.find(existing=>{
        if (existing.text!==candidate.text) return false;
        const [a,b,c,d] = existing.box;
        const overlap = Math.max(0,Math.min(x+w,a+c)-Math.max(x,a))*
          Math.max(0,Math.min(y+h,b+d)-Math.max(y,b));
        return overlap>=0.55*Math.min(w*h,c*d);
      });
      const reading={text:candidate.text,box:candidate.box,angle:candidate.angle??0,
        ...(candidate.confidence!==undefined&&{confidence:candidate.confidence}),
        source:candidate.source??result.mode??'external_ocr',ocr_engine:result.engine};
      if (!match) {
        const fragmentId=fragmentIds.get(candidate.fragment_id)??candidate.fragment_id;
        match = {...candidate,id:'d'+(candidates.length+1),ocr_engine:result.engine,
          source:reading.source,readings:[reading],
          ...(fragmentId!==undefined&&{fragment_id:fragmentId})};
        candidates.push(match);
      } else if (!match.readings.some(previous=>JSON.stringify(previous)===JSON.stringify(reading))) {
        // Keep numeric angle/confidence/provenance even if its token duplicates a sheet reading.
        match.readings.push(reading);
      }
      ids.set(candidate.id,match.id);
    }
    for (const row of result.annotations??[]) {
      const candidateIds = [...new Set(row.candidate_ids.map(id=>ids.get(id)).filter(Boolean))];
      if (candidateIds.length) annotations.set(JSON.stringify([row.text,candidateIds]),{...row,candidate_ids:candidateIds});
    }
  }
  return {...results[0],engine:engines.join('+'),fragments,candidates,annotations:[...annotations.values()]};
}

export async function analyzePassportDrawing(imagePath, recognize=analyzeDrawing,
  {detailed=false,tesseractFirst=false,engine='auto',readNumeric=readDrawingDimensionCandidates}={}) {
  if (!['auto','windows','tesseract'].includes(engine)) throw Error('Unknown external OCR engine.');
  const started=performance.now();
  const warnings=[];
  const recoverable=error=>['ocr_unavailable','ocr_timeout'].includes(error.code);
  const warning=(stage,error)=>warnings.push({stage,code:error.code,message:error.message});
  let sheets=[];
  // Sheet recognition is primary. Preserve fatal errors and the legacy detailed
  // dual-engine availability policy; supplemental evidence never replaces it.
  if (detailed&&engine==='auto') {
    const primary=await Promise.allSettled(['windows','tesseract'].map(value=>recognize(imagePath,'sheet',value)));
    for (let i=0;i<primary.length;i++) {
      const result=primary[i];
      if (result.status==='fulfilled') sheets.push({...result.value,mode:'sheet'});
      else if (!recoverable(result.reason)) throw result.reason;
      else warning(`sheet:${['windows','tesseract'][i]}`,result.reason);
    }
    if (!sheets.length) throw primary[0].reason;
  } else {
    let first;
    try {
      first=await recognize(imagePath,'sheet',engine!=='auto'?engine:tesseractFirst?'tesseract':undefined);
    } catch(error) {
      if(engine!=='auto'||!tesseractFirst||!recoverable(error))throw error;
      warning('sheet:tesseract',error);
      first=await recognize(imagePath,'sheet','windows');
    }
    sheets=[{...first,mode:'sheet'}];
  }
  const {width,height}=sheets[0];
  const numericEligible=Number.isSafeInteger(width)&&Number.isSafeInteger(height)&&
    width>0&&height>0&&width*height<=4000000;
  // Start tiles and bounded numeric OCR together, but consume in fixed order so
  // candidate IDs and annotation remaps are independent of completion order.
  const tasks=sheets.map(sheet=>({stage:`tiles:${sheet.engine}`,run:()=>recognize(imagePath,'tiles',sheet.engine)}));
  if(numericEligible)tasks.push({stage:'dimension_candidates',run:()=>readNumeric(imagePath,{width,height})});
  const supplemental=await Promise.allSettled(tasks.map(task=>Promise.resolve().then(task.run)));
  const results=[...sheets];
  for(let i=0;i<supplemental.length;i++) {
    const item=supplemental[i],stage=tasks[i].stage;
    if(item.status==='rejected') {
      if(!recoverable(item.reason))throw item.reason;
      warning(stage,item.reason);
      continue;
    }
    if(stage==='dimension_candidates') {
      const numeric=item.value;
      const candidates=numeric.candidates.filter(row=>row.confidence>=35).map((row,index)=>({
        ...row,id:'numeric'+(index+1),source:row.source??'dimension_candidates',
      }));
      if(candidates.length)results.push({engine:'tesseract',mode:'dimension_candidates',fragments:[],annotations:[],candidates});
      if(numeric.truncated)warnings.push({stage,code:'ocr_truncated',message:'Numeric candidate limit reached.'});
    } else results.push({...item.value,mode:'tiles'});
  }
  const result=combinePassportRecognition(...results);
  return {...result,elapsed_ms:Math.round(performance.now()-started),warnings};
}

// Keep evidence links explicit. Proximity alone cannot assign a dimension to a CAD feature.
export function reviewDrawing(candidateIds, features, ignoredIds = [], passport, allowAssumptions = false) {
  if (![candidateIds, features, ignoredIds].every(Array.isArray)) throw Error('Expected arrays of candidates, features and ignored IDs.');
  const known = new Set(candidateIds);
  const used = new Set();
  const excluded = new Set(ignoredIds);
  for (const id of excluded) if (!known.has(id)) throw Error(`Unknown ignored candidate: ${id}`);
  const missing = [];
  const uncertain = [];
  const assumptions = [];
  const featureIds = new Set();
  for (const feature of features) {
    if (!feature.id || featureIds.has(feature.id)) throw Error('Feature IDs must be unique.');
    if (!Array.isArray(feature.required) || !feature.parameters ||
        typeof feature.parameters!=='object' || Array.isArray(feature.parameters)) {
      throw Error('Feature '+JSON.stringify(feature.id)+
        ' requires a required array of parameter names and a parameters object keyed by those names.');
    }
    featureIds.add(feature.id);
    for (const key of new Set([...feature.required, ...Object.keys(feature.parameters)])) {
      const parameter = Object.hasOwn(feature.parameters, key) ? feature.parameters[key] : null;
      if (!parameter) { missing.push({feature_id: feature.id, parameter: key}); continue; }
      for (const id of parameter.candidate_ids ?? []) {
        if (!known.has(id) || excluded.has(id)) throw Error(`Unavailable OCR candidate: ${id}`);
        used.add(id);
      }
      const box = parameter.source_box;
      const hasBox = Array.isArray(box) && box.length === 4 &&
        box.every((value, index) => Number.isFinite(value) && (index < 2 ? value >= 0 : value > 0));
      const hasEvidence = parameter.candidate_ids?.length || hasBox;
      const hasValue = Number.isFinite(parameter.value) ||
        typeof parameter.value === 'string' && !!parameter.value.trim();
      const explained = typeof parameter.note === 'string' && !!parameter.note.trim();
      const assumed = parameter.status === 'assumed' && allowAssumptions === true && explained && hasValue;
      if (assumed) assumptions.push({feature_id:feature.id,parameter:key,value:parameter.value,
        unit:parameter.unit,note:parameter.note});
      if (!hasValue || !(parameter.status === 'confirmed' && hasEvidence ||
          parameter.status === 'derived' && explained || assumed)) {
        uncertain.push({feature_id: feature.id, parameter: key, status: parameter.status});
      }
    }
  }
  const unassigned = [...known].filter(id => !used.has(id) && !excluded.has(id));
  const issues = [];
  if (passport) {
    if (passport.source_requirements !== undefined) {
      const expected = passport.source_requirements;
      if (!Array.isArray(expected) || expected.length > 500) throw Error('Invalid independent source requirements.');
      const byId = new Map();
      for (const item of expected) {
        if (!item || [item.id,item.feature_id,item.description].some(s => typeof s !== 'string' || !s.trim()) ||
            (item.expected_value !== undefined && !(Number.isFinite(item.expected_value) ||
              typeof item.expected_value === 'string' && item.expected_value.trim())) ||
            byId.has(item.id) || (item.box !== undefined && !(Array.isArray(item.box) && item.box.length === 4 &&
              item.box.every((n,i) => Number.isFinite(n) && (i < 2 ? n >= 0 : n > 0))))) {
          throw Error('Independent source requirements need unique IDs, a feature, a description and valid optional bounds.');
        }
        byId.set(item.id,item);
      }
      const linked = new Set();
      for (const feature of features) for (const [parameter,value] of Object.entries(feature.parameters)) {
        const ids = value.requirement_ids ?? [];
        if (!Array.isArray(ids)) throw Error('Expected an array of source requirement IDs.');
        for (const id of ids) {
          const item = byId.get(id);
          if (item?.feature_id !== feature.id) {
            issues.push({code:'REQUIREMENT_LINK_MISMATCH',id,feature_id:feature.id,parameter});
            continue;
          }
          linked.add(id);
          if (item.expected_value !== undefined && item.expected_value !== value.value) {
            issues.push({code:'SOURCE_REQUIREMENT_VALUE_MISMATCH',id,feature_id:feature.id,parameter,
              expected_value:item.expected_value,observed_value:value.value ?? null,...(item.box && {box:item.box})});
          }
        }
      }
      for (const item of expected) if (!linked.has(item.id)) {
        issues.push({code:'SOURCE_REQUIREMENT_UNACCOUNTED',id:item.id,feature_id:item.feature_id,
          description:item.description,...(item.box && {box:item.box})});
      }
    }
    const views = new Map(passport.views.map(view => [view.id, view]));
    if (views.size !== passport.views.length) throw Error('View IDs must be unique.');
    if (!passport.views.some(view => ['view','section','detail','isometry'].includes(view.kind))) {
      issues.push({code:'NO_GEOMETRY_VIEW'});
    }
    for (const view of passport.views) if (!view.reviewed) issues.push({code:'VIEW_UNREVIEWED',id:view.id});
    for (const gap of passport.gaps) issues.push({code:'GAP',question:gap.question,box:gap.box});
    const planned = new Set();
    for (const step of passport.steps) {
      if (!step.feature_ids.length || !step.operation.trim() || !step.check.trim()) issues.push({code:'STEP_INCOMPLETE',id:step.id});
      for (const id of step.feature_ids) {
        if (!featureIds.has(id)) issues.push({code:'STEP_FEATURE_UNKNOWN',id});
        else planned.add(id);
      }
    }
    for (const feature of features) {
      if (!feature.view_ids?.length || feature.view_ids.some(id =>
        !['view','section','detail','isometry'].includes(views.get(id)?.kind))) {
        issues.push({code:'FEATURE_VIEW_MISSING',id:feature.id});
      }
      if (!planned.has(feature.id)) issues.push({code:'FEATURE_UNPLANNED',id:feature.id});
    }
  }
  return {features, missing, uncertain, assumptions, unassigned_candidate_ids: unassigned,
    no_ocr_candidates: !known.size,
    ...(passport && {passport, issues}),
    complete_for_listed_features: features.length > 0 && !missing.length && !uncertain.length,
    needs_review: !features.length || !!(missing.length || uncertain.length || unassigned.length || issues.length)};
}
