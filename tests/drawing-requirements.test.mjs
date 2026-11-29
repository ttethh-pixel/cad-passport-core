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

test('input context, geometry links and explicit units survive a ready checklist', () => {
  const context = {model:'session 8, document 3, revision 5', text:'Выполнить чертёж', image:'drawing.png',
    passport:'passport revision 2', specification:'spec rev 1', constraints:{format:'A4', scale:'1:2', sheet_count:1, required_content:['вид', 'разрез']}};
  const report = checkDrawingRequirements({context, requirements:[{...outer, value:40, quantity:'length', feature_ids:['outer'], confidence:0.95}], reviews:[outerReview]});
  assert.deepEqual(report.context, context);
  assert.equal(report.entries[0].unit, 'mm');
  assert.deepEqual(report.entries[0].feature_ids, ['outer']);
  assert.equal(report.complete_for_listed_requirements, true);
  assert.match(report.completeness, /independent review/);
  assert.equal(checkDrawingRequirements({requirements:[{...outer, quantity:'angle', unit:'rad'}], reviews:[outerReview]}).entries[0].unit, 'rad');
});

test('conflicts, proposals and template material are collected into one clarification request', () => {
  const report = checkDrawingRequirements({requirements:[
    {...outer, value:40, sources:[{...outer.source, value:42}]},
    {...bore, status:'proposed'},
    {...material, source:{kind:'template_auto', reference:'Шаблон', locator:'Материал'}}
  ], reviews:[outerReview, {id:'bore', state:'checked', evidence:'Лист'}, {id:'material', state:'checked', evidence:'Поле'}]});
  assert.deepEqual(report.entries.map(item => item.confirmed), [false,false,false]);
  assert.deepEqual(report.issues.map(item => item.reason), ['source_conflict','proposed','unconfirmed_template_value']);
  assert.equal(report.clarification_request.questions.length, 3);
  assert.equal(report.complete_for_listed_requirements, false);
});

test('manufacturing records retain source, standard and general or local applicability', () => {
  const standard = {designation:'ГОСТ пример', edition:'2023', clause:'1.2', source:'профиль'};
  const source = {kind:'approved_specification', reference:'Спецификация 2', locator:'п. 4'};
  const requirements = [
    {id:'roughness',kind:'manufacturing',category:'roughness',description:'Общая шероховатость',value:'Ra 3,2',source,standard,application:{scope:'general'}},
    {id:'datum',kind:'tolerance',category:'datum',description:'База А',value:'A',source,standard,application:{scope:'local',target:'face-7'}},
    {id:'mass',kind:'manufacturing',category:'mass',description:'Масса',value:5,source:{kind:'template_auto',reference:'рамка',locator:'масса'},standard,application:{scope:'general'}},
    {id:'material',kind:'manufacturing',category:'material',description:'Материал',application:{scope:'local'},standard:{designation:'ГОСТ пример'}}
  ];
  const reviews = requirements.map(item => ({id:item.id,state:'checked',evidence:'осмотр',
    ...(item.id==='datum' && {observed_target:'face-7'})}));
  const report = checkDrawingRequirements({requirements,reviews});
  assert.deepEqual(report.entries[1].application, {scope:'local',target:'face-7'});
  assert.deepEqual(report.entries[0].standard, standard);
  assert.deepEqual(report.entries.map(entry => entry.confirmed), [true,true,false,false]);
  assert.deepEqual(report.issues.map(issue => issue.reason), ['unconfirmed_template_value','missing_value','missing_application','missing_standard','missing_source']);
  assert.throws(() => checkDrawingRequirements({requirements:[{...requirements[0],kind:'nominal_geometry'}]}), /Invalid requirement details/);
});

test('nominals with explicit fit or tolerance and unproved local attachments remain open',()=>{
  for (const value of ['Ø40 ±0,2','Ø80 +0,07','Ø122−2','Ø55h9']) {
    const nominal={...outer,kind:'nominal_geometry',value};
    assert.ok(checkDrawingRequirements({requirements:[nominal],reviews:[outerReview]}).issues.some(i=>i.reason==='split_nominal_and_tolerance'));
  }
  for (const [category,kind] of [['roughness','manufacturing'],['datum','tolerance'],['geometric_tolerance','tolerance']]) {
    const requirement={...outer,category,kind,value:'из исходного чертежа',application:{scope:'local',target:'уступ-А'},
      standard:{designation:'Учебный профиль',edition:'1'}};
    const check=review=>checkDrawingRequirements({requirements:[requirement],reviews:[review]});
    assert.ok(check(outerReview).issues.some(i=>i.reason==='missing_observed_target'));
    assert.ok(check({...outerReview,observed_target:'торец-Б'}).issues.some(i=>i.reason==='local_target_mismatch'));
    assert.equal(check({...outerReview,observed_target:'уступ-А'}).entries[0].confirmed,true);
  }
});
