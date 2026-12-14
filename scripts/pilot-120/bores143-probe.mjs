import fs from 'node:fs';
import path from 'node:path';
import {decode} from '../../mcp/dsh-raster.mjs';
import {graphics} from '../../mcp/vision/graphics.mjs';
import {steppedBores143} from '../../mcp/vision/bores143.mjs';

const [, , ...runs] = process.argv;
if (!runs.length) throw Error('Pass one or more existing MCP raster run directories');

process.env.TFLEX_STUDY_118 = 'combined';
for (const run of runs) {
  const jobs = fs.readFileSync(path.join(run, 'jobs.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
  for (const {index, sha} of jobs) {
    const dir = path.join(run, String(index));
    const source = fs.readdirSync(dir).find(name => /^source\.(?:png|jpe?g)$/i.test(name));
    const src = await decode(path.join(dir, source));
    const sheet = JSON.parse(fs.readFileSync(path.join(dir, 'interpret_sheet.json'), 'utf8'));
    const vectors = await graphics(src);
    const started = performance.now();
    const candidates = steppedBores143(src, sheet, vectors);
    console.log(JSON.stringify({run: path.basename(run), index, sha, material_bores: sheet.material.bores.length,
      processing_ms: +(performance.now() - started).toFixed(3), candidates}));
  }
}
