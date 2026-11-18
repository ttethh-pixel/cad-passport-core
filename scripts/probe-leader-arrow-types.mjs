import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { createLeaderSettings, runLeaderProbe } from './probe-leader-associativity.mjs';

const execute = promisify(execFile);
const options = {windowsHide: true, timeout: 30000};
const usage = 'Usage: node scripts/probe-leader-arrow-types.mjs <dedicated-empty-cad-pid> <output-directory>';
const dpi = 600;
const halfCropSizeMm = 10;
const stages = [
  ['before', 'baselinePdf'],
  ['after', 'updatedPdf'],
  ['afterReopen', 'reopenedPdf'],
];

function matchingPoint(left, right) {
  return Array.isArray(left) && Array.isArray(right) && left.length === 2 && right.length === 2 &&
    left.every((value, axis) => Math.abs(value - right[axis]) <= 0.001);
}

export function getArrowTipCrop(pdfInfo, point) {
  const mediaBox = pdfInfo.match(/^MediaBox:\s+0(?:\.0+)?\s+0(?:\.0+)?\s+(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)\s*$/m);
  if (!/^Pages:\s+1\s*$/m.test(pdfInfo) || !/^Page rot:\s+0\s*$/m.test(pdfInfo) || !mediaBox) {
    throw new Error('Expected a single unrotated test PDF page with a zero-origin MediaBox');
  }
  const [widthMm, heightMm] = mediaBox.slice(1).map(value => Number(value) * 25.4 / 72);
  if (Math.abs(widthMm - 420) > 0.1 || Math.abs(heightMm - 297) > 0.1) {
    throw new Error('Expected the landscape A3 test sheet');
  }
  if (!Array.isArray(point) || point.length !== 2 || !point.every(Number.isFinite) ||
      point[0] < halfCropSizeMm || point[0] > widthMm - halfCropSizeMm ||
      point[1] < halfCropSizeMm || point[1] > heightMm - halfCropSizeMm) {
    throw new Error('Expected a finite tip point with room for a 20 mm crop on the sheet');
  }
  const pixelsPerMm = dpi / 25.4;
  const x = Math.floor((point[0] - halfCropSizeMm) * pixelsPerMm);
  const y = Math.floor((heightMm - point[1] - halfCropSizeMm) * pixelsPerMm);
  const size = Math.ceil(2 * halfCropSizeMm * pixelsPerMm);
  return {x, y, size};
}

async function renderTip(pdf, point) {
  const {stdout} = await execute('pdfinfo', ['-box', pdf], options);
  const {x, y, size} = getArrowTipCrop(stdout, point);
  const prefix = pdf.slice(0, -4) + '-arrow-tip';
  await execute('pdftoppm', ['-f', '1', '-l', '1', '-singlefile', '-r', String(dpi),
    '-x', String(x), '-y', String(y), '-W', String(size), '-H', String(size), '-png', pdf, prefix], options);
  const png = prefix + '.png';
  const sha256 = createHash('sha256').update(await readFile(png)).digest('hex');
  return {png, sha256, crop_px: [x, y, size, size], dpi};
}

async function compareExports(cases) {
  const comparisons = {};
  for (const [stage, pdfKey] of stages) {
    const baseline = cases.baseline.observations[stage];
    const point = baseline.arrow_point_on_sheet_candidate_mm;
    const observations = Object.values(cases).map(result => result.observations[stage]);
    const crops = {};
    for (const [name, result] of Object.entries(cases)) {
      crops[name] = await renderTip(result.files[pdfKey].file, point);
    }
    comparisons[stage] = {
      crops,
      baseline_matches_no_arrow: crops.baseline.sha256 === crops.no_arrow.sha256,
      candidate_matches_baseline: crops.candidate.sha256 === crops.baseline.sha256,
      candidate_matches_no_arrow: crops.candidate.sha256 === crops.no_arrow.sha256,
      same_reported_geometry: observations.every(item =>
        matchingPoint(point, item.arrow_point_on_sheet_candidate_mm) &&
        matchingPoint(baseline.shelf_point_on_sheet_candidate_mm, item.shelf_point_on_sheet_candidate_mm)),
      same_crop: Object.values(crops).every(crop => crop.crop_px.every((value, axis) => value === crops.baseline.crop_px[axis])),
      same_reported_size_inputs: ['arrow_own_size', 'page_default_arrow_size'].every(key =>
        Number.isFinite(baseline.note?.[key]) && observations.every(item => item.note?.[key] === baseline.note[key])),
    };
  }
  return comparisons;
}

async function main(args) {
  if (args.length === 1 && args[0] === '--help') {
    console.log(usage);
    console.log('Requires pdfinfo and pdftoppm on PATH, bridge drawing annotations version 23, and a visible dedicated CAD with no open documents.');
    console.log('Each trial creates, exports, saves and reopens its own document. The PNG crops require a visual check for the shape and contact point.');
    return;
  }
  const [pidText, output] = args;
  const pid = Number(pidText);
  if (args.length !== 2 || !Number.isSafeInteger(pid) || pid < 1 || !output) throw new Error(usage);
  const directory = path.resolve(output, `leader-arrow-types-${randomUUID()}`);
  await mkdir(path.dirname(directory), {recursive: true});
  await mkdir(directory);
  const reportPath = path.join(directory, 'report.json');
  const report = {pid, status: 'started', cases: {}};
  try {
    await Promise.all(['pdfinfo', 'pdftoppm'].map(command => execute(command, ['-v'], options)));
    const variants = {no_arrow: -1, baseline: 0, candidate: 3};
    for (const [name, arrow_type] of Object.entries(variants)) {
      const endLeader = {...createLeaderSettings(), arrow_type};
      report.cases[name] = await runLeaderProbe(pid, path.join(directory, name), endLeader, report.instance_id);
      report.instance_id = report.cases[name].instance_id;
    }
    report.comparisons = await compareExports(report.cases);
    report.status = Object.values(report.cases).every(result => result.status === 'native_checks_passed') &&
      Object.values(report.comparisons).every(stage =>
        stage.same_reported_size_inputs && stage.same_reported_geometry && stage.same_crop)
      ? 'native_checks_passed' : 'native_checks_failed';
    report.printed_appearance = 'pending_visual_review';
    if (report.status !== 'native_checks_passed') process.exitCode = 1;
    console.log(JSON.stringify({report: reportPath, status: report.status, printed_appearance: report.printed_appearance}));
  } catch (error) {
    report.status = 'stopped';
    report.error = error.message;
    throw new Error(`${error.message}. Report: ${reportPath}`);
  } finally {
    await writeFile(reportPath, JSON.stringify(report, null, 2) + '\n', {flag: 'wx'});
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
