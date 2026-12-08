import test from 'node:test';
import assert from 'node:assert/strict';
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

test('unrelated intent does not return a CAD operation', () => {
  const result = findOperations({query: 'Приготовить яблочный пирог'});
  assert.equal(result.total, 0);
  assert.deepEqual(result.operations, []);
});
