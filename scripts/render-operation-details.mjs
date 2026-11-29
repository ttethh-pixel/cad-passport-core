import {writeFile} from 'node:fs/promises';
import {operations} from '../mcp/catalog.mjs';

const cell = value => String(value ?? '—').replaceAll('|', '\\|').replaceAll('\n', ' ');
const bullets = items => (items || []).map(item => '- ' + item).join('\n');

function parameterRows(schema, prefix = '') {
  const rows = [];
  for (const [name, field] of Object.entries(schema.properties || {})) {
    const fullName = prefix + name;
    const type = field.enum?.join(', ') || field.type;
    const required = schema.required?.includes(name) ? 'да' : 'нет';
    rows.push('| ' + [fullName, type, required, field.description].map(cell).join(' | ') + ' |');
    // expected and CAD reference contracts are shared across operations and are available from describe_operation.
    if (field.properties && name !== 'expected' && !field.properties.document_id) {
      rows.push(...parameterRows(field, fullName + '.'));
    }
  }
  return rows;
}

function renderOperation(operation) {
  const guidance = operation.guidance || {};
  const sections = [
    '## ' + operation.id + ' — ' + operation.title,
    operation.purpose,
    'Статус **' + operation.status + '**. Тип результата **' + operation.result_kind + '**.',
  ];
  function section(title, ...parts) {
    const content = parts.filter(Boolean);
    if (content.length) sections.push('### ' + title, ...content);
  }
  section('Выбор и предварительные условия',
    guidance.when_to_use !== operation.purpose && guidance.when_to_use,
    bullets(guidance.prerequisites || guidance.before), guidance.avoid_when);
  const rows = parameterRows(operation.inputSchema);
  section('Параметры', rows.length
    ? ['| Параметр | Тип / варианты | Обязателен в объекте | Значение |', '|---|---|---|---|', ...rows].join('\n')
    : 'Аргументы операции — пустой объект {}.');
  section('Размещение и продолжение', guidance.coordinates, bullets(guidance.steps_and_hints),
    bullets(guidance.composition || guidance.next_actions));
  section('Проверки', bullets(guidance.verification || guidance.after));
  section('Примеры аргументов', ...(operation.examples || []).map(example =>
    [example.description, '```json\n' + JSON.stringify(example.args || example, null, 2) + '\n```'].filter(Boolean).join('\n\n')),
    operation.example_unavailable_reason);
  section('Ограничения и ошибки', bullets(operation.limitations), bullets(guidance.typical_errors));
  section('Источники API', bullets(operation.sources.map(source => source.member)));
  return sections.join('\n\n');
}

const introduction = `# Подробные описания функций MCP

Справочник генерируется из [mcp/catalog.mjs](../mcp/catalog.mjs) командой \`node scripts/render-operation-details.mjs\`. Полную схему конкретной операции возвращает \`tflex_describe_operation\`. Параметры вложенного объекта обязательны в пределах этого объекта при его передаче. Координаты и ссылки в примерах иллюстрируют конкретную модель.

Для работы в существующей детали закрепите её документ и экземпляр CAD. При вызове \`tflex_run\` передайте \`id\`, \`args\`, UUID v4 мутации и ожидаемые \`document_id\` и \`expected_revision\` закреплённой детали. Создание и открытие документа требуют явного действия пользователя. После изменения берите свежие ссылки из текущей ревизии и заново разрешайте топологию по измерениям. ID и индексы в примерах условны.

Поля \`expected.volume_mm3\`, \`body_count\` и \`size_mm\` относятся к модели в целом. Объём одного выбранного тела можно проверить через \`tflex_measure(target_ref)\`. У вычитания отдельно учитывайте объём поглощённого инструмента. Результат операции проверяйте метрикой соответствующего типа геометрии. При неизвестном исходе сначала сверьте UUID в журнале. Для сохранённых точных вариантов используйте \`tflex_find_recipes\` с \`operation_id\`, затем \`tflex_describe_recipe\`. Допустимые режимы конкретной сборки проверяйте по \`acceptance.verified_modes\`.

Источники API приведены по локальным CHM/XML T-FLEX CAD 17. Для режима с исследовательской пометкой отдельно требуется нативная проверка на установленном мосте.`;

const sections = operations.map(renderOperation);
await writeFile(new URL('../docs/OPERATIONS.md', import.meta.url), [introduction, ...sections].join('\n\n') + '\n');
console.log('Rendered ' + operations.length + ' detailed operation descriptions');
