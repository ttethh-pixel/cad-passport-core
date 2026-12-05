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

export async function readDrawingRegion(imagePath, box, engine = 'auto') {
  const read = await analyzeDrawing(imagePath,'region',engine,box);
  const [left, top, regionWidth, regionHeight] = box;
  const candidates = read.candidates.flatMap(({text,angle,box:[x,y,width,height]}) => {
    const x0 = Math.max(0, Math.floor(x));
    const y0 = Math.max(0, Math.floor(y));
    const x1 = Math.min(regionWidth, Math.ceil(x+width));
    const y1 = Math.min(regionHeight, Math.ceil(y+height));
    if (x1 <= x0 || y1 <= y0) return [];
    return [{text,angle,box:[left+x0,top+y0,x1-x0,y1-y0]}];
  });
  return {engine:read.engine, elapsed_ms:read.elapsed_ms, verification_required:true, candidates};
}

export async function analyzeDrawing(imagePath, mode = 'tiles', engine = 'auto', box) {
  if (!['sheet', 'tiles', 'region'].includes(mode)) throw Error('Unknown OCR mode.');
  if (mode === 'region') validateFragmentBox(box);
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
  const stdout = await runDrawingWorker(imagePath, mode, {engine, ...(box && {box:box.join(',')})});
  const result = JSON.parse(stdout);
  const {width, height, language, regions} = result;
  const fragments = regions.map(({id, box}) => ({id, box}));
  const candidates = [];
  for (const region of regions) {
    for (const word of region.words.filter(word => dimensionLike.test(word.text))) {
      const [x, y, w, h] = word.box;
      const duplicate = candidates.find(item => {
        if (item.text !== word.text) return false;
        const [a, b, c, d] = item.box;
        const overlap = Math.max(0, Math.min(x+w,a+c)-Math.max(x,a)) *
          Math.max(0, Math.min(y+h,b+d)-Math.max(y,b));
        return overlap >= 0.65 * Math.max(w*h,c*d);
      });
      if (!duplicate) candidates.push({id: `d${candidates.length+1}`, fragment_id: region.id, ...word});
    }
  }
  return {mode, width, height, language, engine:result.engine, elapsed_ms: Math.round(performance.now()-started),
    fragments, candidates, coordinate_format: '[x,y,width,height] in source pixels'};
}

export async function analyzePassportDrawing(imagePath, recognize=analyzeDrawing) {
  const first=await recognize(imagePath,'sheet');
  const distinctValues=result=>new Set(result.candidates.map(({text})=>text.trim())).size;
  if(distinctValues(first)>2)return first;
  try {
    const tiled=await recognize(imagePath,'tiles',first.engine);
    if(distinctValues(tiled)>distinctValues(first))return tiled;
  } catch(error) {
    if(!['ocr_unavailable','ocr_timeout'].includes(error.code))throw error;
  }
  return first;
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
