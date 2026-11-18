import assert from 'node:assert/strict';
import test from 'node:test';
import {auditPassport} from '../mcp/drawing-passport.mjs';
import {checkDrawingRequirements} from '../mcp/drawing-requirements.mjs';

const sketch = {kind:'approved_drawing', reference:'Втулка ВТ.01, рев. 2, лист 1'};
const outer = {id:'outer', kind:'geometry', description:'Наружный диаметр Ø40',
  source:{...sketch, locator:'Торцевой вид, выноска Ø40'}};
const bore = {id:'bore', kind:'geometry', description:'Сквозное отверстие Ø20',
  source:{...sketch, locator:'Разрез А–А, выноска Ø20'}};
const material = {id:'material', kind:'manufacturing', description:'Уточнить материал'};
const outerReview = {id:'outer', state:'checked', evidence:'GRB rev. 5, торцевой вид, размер #42'};
const measurement = {kind:'model_measurement', reference:'Втулка.grb, рев. 5', locator:'Операция #12'};
const tolerance = {id:'tolerance', kind:'tolerance', description:'Допуск наружного диаметра ±0,2 мм'};
const toleranceReview = {id:'tolerance', state:'checked', evidence:'GRB rev. 5, торцевой вид, допуск размера #42'};

test('a ready passport can omit a bore and the separate requirements check catches it', () => {
  const sheet = {width:120, height:120, points:[[36,40],[69,40]]};
  const passport = auditPassport(sheet, {
    candidate_ids:[],
    features:[{id:'outer', required:['diameter'], view_ids:['end'],
      parameters:{diameter:{status:'confirmed', value:40, source_box:[30,36,10,8]}}}],
    passport:{views:[{id:'end', kind:'view', reviewed:true, box:[0,0,120,120]}],
      steps:[{id:'outer', operation:'check outer diameter', check:'Ø40', feature_ids:['outer']}], gaps:[]}
  });
  assert.equal(passport.automatic_review.mode, 'ready');

  const report = checkDrawingRequirements({requirements:[outer,bore], reviews:[outerReview]});
  assert.equal(report.complete_for_listed_requirements, false);
  assert.deepEqual(report.issues, [{id:'bore', reason:'not_reviewed'}]);
  assert.equal(report.entries[0].confirmed, true);
  assert.equal(report.entries[1].confirmed, false);
  assert.deepEqual(report.entries[1].source, bore.source);
});

test('an absent or empty checklist stays open even when reviews are supplied', () => {
  const expected = {disposition:'training_draft', complete_for_listed_requirements:false, entries:[],
    issues:[{reason:'missing_requirements'}]};
  assert.deepEqual(checkDrawingRequirements(), expected);
  assert.deepEqual(checkDrawingRequirements({requirements:[], reviews:[outerReview]}), expected);
});

test('missing sources and unresolved reviews stay visible as independent issues', () => {
  const report = checkDrawingRequirements({requirements:[outer,bore,material], reviews:[
    outerReview, {id:'bore', state:'unresolved', evidence:'Проверить сквозной проход на разрезе'},
    {id:'material', state:'checked', evidence:'Поле материала заполнено на листе'}
  ]});
  assert.deepEqual(report.issues, [
    {id:'bore', reason:'unresolved'}, {id:'material', reason:'missing_source'}
  ]);
  assert.deepEqual(report.entries.map(item => item.confirmed), [true,false,false]);
  assert.equal(report.entries[2].source, null);
});

test('a model measurement can support nominal geometry and is ineligible for material or tolerances', () => {
  const report = checkDrawingRequirements({
    requirements:[{...outer, kind:'nominal_geometry', source:measurement},
      {...material, source:measurement}, {...tolerance, source:measurement}],
    reviews:[outerReview, {id:'material', state:'checked', evidence:'Надпись на листе'}, toleranceReview]
  });
  assert.deepEqual(report.issues, [
    {id:'material', reason:'ineligible_source'}, {id:'tolerance', reason:'ineligible_source'}
  ]);
  assert.deepEqual(report.entries.map(item => item.confirmed), [true,false,false]);
  assert.equal(report.complete_for_listed_requirements, false);
});

test('an unclassified geometry requirement stays open when sourced from a model measurement', () => {
  const requirement = {...outer, description:'Наружный диаметр Ø40 ±0,2', source:measurement};
  const report = checkDrawingRequirements({requirements:[requirement], reviews:[outerReview]});
  assert.deepEqual(report.issues, [{id:'outer', reason:'ambiguous_geometry_requirement'}]);
  assert.equal(report.complete_for_listed_requirements, false);
  assert.deepEqual(report.entries[0], {
    ...requirement, review_state:'checked', evidence:outerReview.evidence, confirmed:false
  });
});

test('nominal geometry and a separately sourced tolerance can both be confirmed', () => {
  const report = checkDrawingRequirements({
    requirements:[{...outer, kind:'nominal_geometry', source:measurement},
      {...tolerance, source:{...sketch, locator:'Торцевой вид, предельные отклонения для Ø40'}}],
    reviews:[outerReview, toleranceReview]
  });
  assert.deepEqual(report.issues, []);
  assert.deepEqual(report.entries.map(item => item.confirmed), [true,true]);
  assert.equal(report.complete_for_listed_requirements, true);
});

test('all evidenced entries complete the supplied checklist while keeping the draft status', () => {
  const report = checkDrawingRequirements({requirements:[outer,bore], reviews:[
    outerReview, {id:'bore', state:'checked', evidence:'GRB rev. 5, разрез А–А, размер #45'}
  ]});
  assert.equal(report.complete_for_listed_requirements, true);
  assert.equal(report.disposition, 'training_draft');
  assert.deepEqual(report.issues, []);
  assert.equal(report.entries[0].evidence, outerReview.evidence);
});

test('duplicates, unknown review IDs and checked entries without evidence fail closed', () => {
  assert.throws(() => checkDrawingRequirements({requirements:[outer,outer]}), /unique ID/);
  assert.throws(() => checkDrawingRequirements({requirements:[outer], reviews:[outerReview,outerReview]}),
    /unique requirement ID/);
  assert.throws(() => checkDrawingRequirements({requirements:[bore], reviews:[outerReview]}),
    /unique requirement ID/);
  assert.throws(() => checkDrawingRequirements({requirements:[outer], reviews:[{...outerReview, evidence:' '}]}),
    /need evidence/);
  const report = checkDrawingRequirements({
    requirements:[{...outer, source:{...outer.source, locator:' '}}], reviews:[outerReview]
  });
  assert.deepEqual(report.issues, [{id:'outer', reason:'invalid_source'}]);
});

test('runtime validates checklist and review types even with no listed requirements', () => {
  assert.throws(() => checkDrawingRequirements([]), /checklist object/);
  assert.throws(() => checkDrawingRequirements({requirements:null}), /Expected arrays/);
  assert.throws(() => checkDrawingRequirements({reviews:null}), /Expected arrays/);
  assert.throws(() => checkDrawingRequirements({reviews:[null]}), /unique requirement ID/);
  assert.throws(() => checkDrawingRequirements({requirements:[], reviews:[{
    id:'outer', state:'unresolved', evidence:{checked:true}
  }]}), /unique requirement ID/);
  assert.throws(() => checkDrawingRequirements({requirements:Array(501).fill(outer)}), /at most 500/);
  assert.throws(() => checkDrawingRequirements({reviews:Array(501).fill(outerReview)}), /at most 500/);
});

test('caller-supplied confirmation flags cannot alter or appear in a report', () => {
  assert.throws(() => checkDrawingRequirements({requirements:[outer], complete_for_listed_requirements:true}),
    /checklist object/);
  assert.throws(() => checkDrawingRequirements({requirements:[{...outer, confirmed:true}]}), /unique ID/);
  assert.throws(() => checkDrawingRequirements({requirements:[outer], reviews:[{...outerReview, confirmed:true}]}),
    /unique requirement ID/);
  for (const source of [null, [], {...outer.source, confirmed:true}, {...outer.source, locator:42}]) {
    const report = checkDrawingRequirements({requirements:[{...outer, source}], reviews:[outerReview]});
    assert.deepEqual(report.issues, [{id:'outer', reason:'invalid_source'}]);
    assert.equal(report.entries[0].source, null);
    assert.equal(report.entries[0].confirmed, false);
    assert.equal(report.complete_for_listed_requirements, false);
  }
});
