import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {stat} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import path from 'node:path';

const run = promisify(execFile);
const ocrScript = fileURLToPath(new URL('./drawing-ocr.ps1', import.meta.url));
const dimensionLike = /[0-9]/u;

export async function runDrawingScript(imagePath, mode, extra = []) {
  if (process.platform !== 'win32') throw Error('Drawing OCR requires Windows.');
  if (typeof imagePath !== 'string' || !path.isAbsolute(imagePath) || imagePath.startsWith('\\\\') ||
      !/\.(?:png|jpe?g|bmp)$/iu.test(imagePath)) throw Error('Supply an absolute local JPG, PNG or BMP path.');
  const file = await stat(imagePath);
  if (!file.isFile() || file.size > 32 * 1024 * 1024) throw Error('Drawing must be a file no larger than 32 MiB.');
  const {stdout} = await run('powershell.exe', [
    '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', ocrScript,
    '-ImagePath', imagePath, '-Mode', mode, ...extra
  ], {windowsHide: true, timeout: 45000, maxBuffer: 12 * 1024 * 1024,
    env: {...process.env, OMP_THREAD_LIMIT: '1'}});
  return stdout.trim();
}

export async function drawingFragment(imagePath, box) {
  if (!Array.isArray(box) || box.length !== 4 || !box.every(n => Number.isSafeInteger(n) && n >= 0)) {
    throw Error('Use an integer box [x,y,width,height].');
  }
  return {box, png: await runDrawingScript(imagePath, 'fragment', ['-Box', box.join(',')])};
}

export async function analyzeDrawing(imagePath, mode = 'tiles', engine = 'auto') {
  if (!['sheet', 'tiles'].includes(mode)) throw Error('Unknown OCR mode.');
  if (!['auto', 'windows', 'tesseract'].includes(engine)) throw Error('Unknown OCR engine.');
  if (engine === 'auto') {
    const started = performance.now();
    let primary;
    try { primary = await analyzeDrawing(imagePath, mode, 'windows'); }
    catch (error) {
      if (!error.stderr?.includes('Windows OCR language is unavailable')) throw error;
    }
    if (primary?.candidates.length > 2) return primary;
    try {
      const alternative = await analyzeDrawing(imagePath, mode, 'tesseract');
      if (!primary || alternative.candidates.length > primary.candidates.length) {
        return {...alternative, elapsed_ms:Math.round(performance.now()-started), fallback_from:'windows'};
      }
    } catch (error) {
      if (!primary || !error.stderr?.includes('Tesseract was not found')) throw error;
    }
    return {...primary, elapsed_ms:Math.round(performance.now()-started)};
  }
  const started = performance.now();
  const stdout = await runDrawingScript(imagePath, mode, ['-Engine', engine]);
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

// Keep evidence links explicit. Proximity alone cannot assign a dimension to a CAD feature.
export function reviewDrawing(candidateIds, features, ignoredIds = [], passport) {
  if (![candidateIds, features, ignoredIds].every(Array.isArray)) throw Error('Expected arrays of candidates, features and ignored IDs.');
  const known = new Set(candidateIds);
  const used = new Set();
  const excluded = new Set(ignoredIds);
  for (const id of excluded) if (!known.has(id)) throw Error(`Unknown ignored candidate: ${id}`);
  const missing = [];
  const uncertain = [];
  const featureIds = new Set();
  for (const feature of features) {
    if (!feature.id || featureIds.has(feature.id)) throw Error('Feature IDs must be unique.');
    if (!Array.isArray(feature.required) || !feature.parameters || Array.isArray(feature.parameters)) {
      throw Error('Each feature needs required keys and a parameter object.');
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
      if (parameter.status !== 'confirmed' || !hasEvidence || parameter.value == null || parameter.value === '') {
        uncertain.push({feature_id: feature.id, parameter: key, status: parameter.status});
      }
    }
  }
  const unassigned = [...known].filter(id => !used.has(id) && !excluded.has(id));
  const issues = [];
  if (passport) {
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
  return {features, missing, uncertain, unassigned_candidate_ids: unassigned,
    no_ocr_candidates: !known.size,
    ...(passport && {passport, issues}),
    complete_for_listed_features: features.length > 0 && !missing.length && !uncertain.length,
    needs_review: !features.length || !!(missing.length || uncertain.length || unassigned.length || issues.length)};
}
