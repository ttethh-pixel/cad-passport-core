import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile, readdir} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {basename,join,resolve} from 'node:path';
import {outerSupports143} from '../../mcp/vision/outer-supports143.mjs';

// Replay only the deterministic final datum stage against hash-verified
// rasters and matching interpretation outputs from the earlier benchmark.
// The reference CSV is used after the candidate returns to score the changes.
const [referencePath,manifestPath,...series] = process.argv.slice(2);
assert(referencePath && manifestPath && series.length,
  'node outer-supports143-probe.mjs ends.csv raster-manifest.json run-directory ...');
const require = createRequire(new URL('../../mcp/package.json',import.meta.url));
const {PNG} = require('pngjs');
const jpeg = require('jpeg-js');
const read = async path => JSON.parse(await readFile(path,'utf8'));
const panel = await read(new URL('../pilot-1.10.8/regions.json',import.meta.url));
const variants = await read(manifestPath);
const [header,...records] = (await readFile(referencePath,'utf8')).trim().split(/\r?\n/);
assert.equal(header,'run,id,n,side,expected,actual,source,label,transfer');
const references = records.map(row => row.split(','));
const report = [];
for (const dir of series) {
  const run = basename(resolve(dir));
  const changes = [], times = [];
  const jobs = (await readFile(join(dir,'jobs.jsonl'),'utf8')).trim().split(/\r?\n/).map(JSON.parse);
  for (const job of jobs) {
    const originalSha = variants.find(row => row.sha256 === job.sha)?.original ?? job.sha;
    const id = panel.find(row => row.sha256 === originalSha)?.id;
    assert(id,'Input SHA-256 is missing from the panel');
    const current = join(dir,String(job.index));
    const files = (await readdir(current)).filter(name => /^source\.(?:png|jpe?g)$/i.test(name));
    assert.equal(files.length,1);
    const image = await readFile(join(current,files[0]));
    assert.equal(createHash('sha256').update(image).digest('hex'),job.sha);
    const src = files[0].endsWith('.png') ? PNG.sync.read(image) : jpeg.decode(image,{useTArray:true});
    const sheet = await read(join(current,'interpret_sheet.json'));
    const original = structuredClone(sheet.dimensions);
    const start = performance.now();
    const changed = outerSupports143(src,sheet);
    times.push(performance.now()-start);
    let observed = 0;
    const currentDatums = sheet.dimensions.datums123 ?? [];
    const beforeDatums = original.datums123 ?? [];
    assert.equal(currentDatums.length,beforeDatums.length);
    for (const [index,datum] of currentDatums.entries()) {
      const prior = beforeDatums[index];
      assert.equal(datum.label_id,prior.label_id);
      for (const [side,evidence] of datum.evidence.entries()) {
        if (evidence.source === prior.evidence[side].source) {
          assert.deepEqual(evidence,prior.evidence[side]);
          continue;
        }
        observed++;
        assert.equal(prior.evidence[side].kind,'unknown');
        assert.equal(evidence.kind,'outer');
        assert.deepEqual(evidence.point_px,prior.evidence[side].point_px);
        const expected = references.filter(row =>
          row[0] === run && Number(row[1]) === id && row[3] === String(side) && row[7] === datum.label_id);
        assert.equal(expected.length,1,'Updated endpoint must have one independently scored target');
        changes.push({id,source_sha256:job.sha,index:job.index,label_id:datum.label_id,side,
          evidence:evidence.source,support_px:evidence.support_px,
          expected:expected[0][4], matches:expected[0][4] === evidence.kind});
      }
    }
    assert.equal(observed,changed);
    assert.deepEqual({...sheet.dimensions,datums123:beforeDatums},{...original,datums123:beforeDatums});
    assert.equal(sheet.ready_for_construction,false);
  }
  report.push({run,measurements:times.length,mean_ms:times.reduce((a,b)=>a+b,0)/times.length,
    max_ms:Math.max(...times),changes});
}
console.log(JSON.stringify(report,null,2));
