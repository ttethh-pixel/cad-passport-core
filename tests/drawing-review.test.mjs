import test from 'node:test';
import assert from 'node:assert/strict';
import {reviewDrawing} from '../mcp/drawing-review.mjs';

test('drawing review preserves linked dimensions and reports omissions and ambiguity', () => {
  const features = [{id:'hole', label:'Ступенчатое отверстие', required:['diameter','depth'], parameters:{
    diameter:{value:'Ø15',status:'confirmed',candidate_ids:['d1']},
    position:{value:10,status:'estimated',source_box:[20,40,15,10]}
  }}];
  const report = reviewDrawing(['d1','d2','d3'], features, ['d3']);
  assert.deepEqual(report.features, features);
  assert.deepEqual(report.missing, [{feature_id:'hole',parameter:'depth'}]);
  assert.deepEqual(report.uncertain, [{feature_id:'hole',parameter:'position',status:'estimated'}]);
  assert.deepEqual(report.unassigned_candidate_ids, ['d2']);
  assert.equal(report.needs_review, true);
  assert.throws(() => reviewDrawing(['d2'], features), /Unavailable OCR candidate: d1/);
});

test('manual reading with a source box survives OCR returning no candidates', () => {
  const report = reviewDrawing([], [{id:'rib',label:'Ребро',required:['thickness'],parameters:{
    thickness:{value:10,status:'confirmed',source_box:[400,450,35,30]}
  }}]);
  assert.equal(report.no_ocr_candidates, true);
  assert.equal(report.complete_for_listed_features, true);
});
