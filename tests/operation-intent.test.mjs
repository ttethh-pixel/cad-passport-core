import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {findOperations, operations} from '../mcp/catalog.mjs';

test('every catalog operation is reachable by its exact ID', () => {
  for (const {id} of operations) {
    const result = findOperations({query: id});
    assert.equal(result.total, 1, id);
    assert.deepEqual(result.operations.map(operation => operation.id), [id], id);
  }
});

const intentCases = [
  ['Сними фаску на выбранных рёбрах', 'chamfer_edges'],
  ['Скругли рёбра детали', 'fillet_edges'],
  ['Построй усечённый конус', 'create_cone'],
  ['Сделай куб со стороной 20 мм', 'create_block'],
  ['Создай сферу диаметром 30 мм', 'create_sphere'],
  ['Вращение профиля вокруг оси', 'revolve_profile'],
  ['Построить тело по сечениям', 'loft_profiles'],
  ['Выдавить профиль на 15 мм', 'extrude'],
  ['Вычесть одно тело из другого', 'boolean'],
  ['Просверлить сквозное цилиндрическое отверстие', 'hole'],
  ['Согнуть лист по двум точкам', 'bend_sheet_metal'],
  ['Добавь исходный лист для последующего сгиба', 'create_sheet_metal_stock'],
  ['Создай листовую заготовку под гибку', 'create_sheet_metal_stock'],
  ['Добавь второй лист чертежа со штатной форматкой', 'add_subsequent_drawing_sheet'],
  ['Развернуть профиль листа', 'create_sheet_development_profile'],
  ['Импортировать одно тело STEP', 'import_step'],
  ['Сохранить документ', 'save_document'],
  ['Сместить существующий базовый вид', 'move_drawing_view'],
  ['Изменить масштаб торцевого вида', 'scale_drawing_view'],
  ['Добавить диаметральный размер', 'add_end_diameter_dimension'],
  ['Угловой шаг отверстий', 'add_pitch_step_dimension'],
  ['counterbore', 'boolean'],
  ['PrismaticBlock', 'create_block'],
];

for (const [query, expected] of intentCases) {
  test(`operation search prefers ${expected} for "${query}"`, () => {
    const result = findOperations({query, limit: 1});
    assert.deepEqual(result.operations.map(operation => operation.id), [expected]);
  });
}

test('a request for an unspecified sheet leaves the operation undetermined', () => {
  const result = findOperations({query: 'Добавь лист'});
  assert.equal(result.total, 0);
  assert.deepEqual(result.operations, []);
});

test('unrelated intent does not return a CAD operation', () => {
  const result = findOperations({query: 'Приготовить яблочный пирог'});
  assert.equal(result.total, 0);
  assert.deepEqual(result.operations, []);
});

test('Qwen fixtures cover every operation and retrieve the expected choices', async () => {
  const filenames = ['qwen-operation-intent', 'qwen-operation-intent-construction',
    'qwen-operation-intent-document-drawing', 'qwen-operation-intent-features'];
  const suites = await Promise.all(filenames.map(async filename=>{
    const content = await readFile(new URL('./fixtures/'+filename+'.json', import.meta.url), 'utf8');
    return JSON.parse(content.replace(/^\uFEFF/, ''));
  }));
  const coverage = new Map(operations.map(({id})=>[id,0]));
  for (const {request,expected} of suites.flat()) {
    if (!expected.length) continue;
    for (const id of expected) {
      assert.ok(coverage.has(id), id);
      coverage.set(id,coverage.get(id)+1);
    }
    const candidates = findOperations({query:request,limit:5}).operations.map(({id})=>id);
    assert.ok(expected.some(id=>candidates.includes(id)), request+' → '+JSON.stringify(candidates));
  }
  for (const [id,count] of coverage) assert.ok(count>=3, id+' needs at least three reviewed prompts');
});

test('every operation exposes a model-facing selection hint', () => {
  for (const operation of operations) {
    assert.ok(operation.guidance?.when_to_use?.trim(), operation.id);
  }
});
