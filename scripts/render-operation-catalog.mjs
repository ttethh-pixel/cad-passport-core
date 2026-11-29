import {writeFile} from 'node:fs/promises';
import {operations} from '../mcp/catalog.mjs';

const cell = value => String(value ?? '').replaceAll('|', '\\|').replaceAll('\n', ' ');
const rows = operations.map(operation =>
  '| ' + [operation.id, operation.title, operation.result_kind, operation.status].map(cell).join(' | ') + ' |');

const text = `# Каталог операций T-FLEX MCP

Этот файл сформирован из [mcp/catalog.mjs](../mcp/catalog.mjs) командой \`node scripts/render-operation-catalog.mjs\`.

В каталоге **${operations.length} операций** для \`tflex_run\`, включая управление документами, аннотации и экспериментальные действия. У каждой операции свои условия доступа. Ограничения, допустимые аргументы и диагностические отказы приведены в [подробном справочнике](OPERATIONS.md).

Статус разработки указан в таблице. Испытанные режимы с именной приёмкой на текущей сборке возвращаются в \`acceptance.verified_modes\`. Для \`experimental_unverified\` требуется явно включённый исследовательский режим.

| ID | Назначение | Тип результата | Состояние реализации |
|---|---|---|---|
${rows.join('\n')}

## Как применять

Найдите операцию через \`tflex_find_operations\`, затем получите полную схему через \`tflex_describe_operation\`. После изменения используйте свежие ссылки из контекста закреплённого документа. Проверяйте объём и число тел для solid, длину кривой для curve, площадь и число листовых тел для surface. Плоскости и ЛСК проверяйте по расположению и направлениям. Для документа с чертежом проверяйте виды и их геометрию, связи размеров и итоговый PDF.

\`tflex_list_acceptance_batches\` показывает результаты сверки исходников, DLL, доказательств двух проходов и именной проверки. При неизвестном исходе мутации сверьте её UUID через status/reconcile. Для недоступного процесса сохранённый журнал допускает чтение через \`tflex_inspect_instance_journal\`. Для повторного действия нужен известный исход и подтверждение фактического состояния модели.

Сводку учёта документации и приёмки инженерных возможностей возвращает \`tflex_get_coverage\`.\n`;

await writeFile(new URL('../docs/OPERATIONS-STATUS.md', import.meta.url), text);
console.log('Rendered ' + operations.length + ' operations');
