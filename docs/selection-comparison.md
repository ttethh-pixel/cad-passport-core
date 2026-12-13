# Правки по выделению в T-FLEX CAD 17

Сопоставлены [T-FLEX-mcp-chat 0.2.15](https://github.com/ttethh-pixel/T-FLEX-mcp-chat/tree/41f4d08a03c5e89ecad5103e59bcc876731d1b49) и [Harness 1.10.9 до начала работ](https://github.com/ttethh-pixel/tflex-mcp-harness/tree/0ceb0b40ea1122f658538ffc2df690fa3cdbf419). Это сравнение кода, каталогов и ответов серверов на запрос `tools/list`. Испытания на открытой модели учитываются отдельно.

## Что уже было в Harness

| Проверка | Старый чат | Harness с `--dsh-vision` |
|---|---:|---:|
| Идентификаторы операций в экспорте `operations` из `mcp/catalog.mjs` | 89 | 90 |
| Инструменты MCP после `initialize` | 85 | 134 |
| Общие инструменты | 79 | 79 |

Все 89 идентификаторов остались в каталоге. Добавлена операция `create_scalloped_profile`. Доступность каждого действия зависит от статуса, версии загруженного моста, режима работы и документа. Шесть инструментов старого разбора растра [скрыты в режиме Harness](https://github.com/ttethh-pixel/tflex-mcp-harness/blob/0ceb0b40ea1122f658538ffc2df690fa3cdbf419/mcp/engineer-server.mjs#L71-L72). Для правки 3D-модели они не нужны.

В Harness уже есть [чтение текущего выделения](https://github.com/ttethh-pixel/tflex-mcp-harness/blob/0ceb0b40ea1122f658538ffc2df690fa3cdbf419/mcp/engineer-server.mjs#L259), [обмер граней](https://github.com/ttethh-pixel/tflex-mcp-harness/blob/0ceb0b40ea1122f658538ffc2df690fa3cdbf419/mcp/engineer-server.mjs#L305) и [учебное изменение диаметра](https://github.com/ttethh-pixel/tflex-mcp-harness/blob/0ceb0b40ea1122f658538ffc2df690fa3cdbf419/mcp/catalog.mjs#L267-L270). Отдельно существовали сценарии Python, которые связывали эти вызовы с действиями пользователя.

## Что делал старый чат

1. [Снимок цели](https://github.com/ttethh-pixel/T-FLEX-mcp-chat/blob/41f4d08a03c5e89ecad5103e59bcc876731d1b49/src/app.py#L4266-L4281) передавался в запрос вместе с документом и ревизией. [Мост](https://github.com/ttethh-pixel/T-FLEX-mcp-chat/blob/41f4d08a03c5e89ecad5103e59bcc876731d1b49/bridge/Engineering.Selection.cs#L14-L84) читает до 24 элементов. Для грани или ребра он возвращает ссылку, только если топология найдена ровно один раз среди тел операции. Просто прочитать текущее выделение после ответа модели недостаточно для фиксации цели в момент отправки.
2. [Правка сквозного отверстия](https://github.com/ttethh-pixel/T-FLEX-mcp-chat/blob/41f4d08a03c5e89ecad5103e59bcc876731d1b49/src/drawing_diameter.py#L144-L226) получала явные старый и новый диаметры. Python искал единственную итоговую булеву операцию и её цилиндр по имени, проверял стенку и обмер. [Условие вызова](https://github.com/ttethh-pixel/T-FLEX-mcp-chat/blob/41f4d08a03c5e89ecad5103e59bcc876731d1b49/src/backend.py#L3556-L3563) требовало исследовательского режима. [Нативная защита](https://github.com/ttethh-pixel/T-FLEX-mcp-chat/blob/41f4d08a03c5e89ecad5103e59bcc876731d1b49/bridge/Engineering.cs#L1374-L1379) требовала собственный документ сеанса. Поддержаны только учебная втулка Ø40 × 20 или плита 40 × 40 × 20 с центральным каналом. Привязка по ссылке на выбранную стенку в этой функции отсутствует.
3. [Сверление по выбранной плоской грани](https://github.com/ttethh-pixel/T-FLEX-mcp-chat/blob/41f4d08a03c5e89ecad5103e59bcc876731d1b49/src/side_blind_bore.py#L144-L217) создаёт новый канал. Для глухого варианта проверяется блок с шестью гранями. [Фаска или скругление](https://github.com/ttethh-pixel/T-FLEX-mcp-chat/blob/41f4d08a03c5e89ecad5103e59bcc876731d1b49/src/edge_finish.py#L192-L215) сверяет ссылку на одно ребро необработанного блока. При переносе полезны проверки до и после операции.
4. [Перемещение вида и размерной линии](https://github.com/ttethh-pixel/T-FLEX-mcp-chat/blob/41f4d08a03c5e89ecad5103e59bcc876731d1b49/src/drawing_view_edit.py#L135-L238) использует идентификатор объекта листа. [Повтор на копии GRB](https://github.com/ttethh-pixel/T-FLEX-mcp-chat/blob/41f4d08a03c5e89ecad5103e59bcc876731d1b49/src/replay_selection.py#L14-L146) сопоставляет геометрические признаки. Старый индекс грани переносить между документами нельзя.
5. Дополнительные кандидаты для переноса — [обмер и правка осесимметричной детали и кругового массива](https://github.com/ttethh-pixel/T-FLEX-mcp-chat/blob/41f4d08a03c5e89ecad5103e59bcc876731d1b49/src/step_axial.py#L588-L730), [линейный массив](https://github.com/ttethh-pixel/T-FLEX-mcp-chat/blob/41f4d08a03c5e89ecad5103e59bcc876731d1b49/src/linear_bore_edit.py#L49) и [параметрическая ширина плиты](https://github.com/ttethh-pixel/T-FLEX-mcp-chat/blob/41f4d08a03c5e89ecad5103e59bcc876731d1b49/src/parametric_plate_edit.py#L27). Для каждого следует явно различать правку одного экземпляра, исходной операции и всей группы.

В проверенных снимках `qwen-bench` (3233388) и `experiment/qwen-passport-first` (0edf5d7) дерево `bridge` и обработчик `drawing_diameter.py` совпадают с 41f4d08. В [историческом 1358142](https://github.com/ttethh-pixel/T-FLEX-mcp-chat/tree/1358142ece234a38a2b97a87f72ce09af286731a) обработчик также совпадает. Различия моста касаются, в частности, проекций и профилей. В снимке совместимости 154ac6b файл этого обработчика отсутствует.

## Очерёдность переноса

1. Проверять одну выделенную внутреннюю цилиндрическую грань и владельца в текущей ревизии. Для «увеличь радиус на 2 мм» получить новый диаметр D + 4 мм. При нескольких зависимых отверстиях или неизвестном владельце запросить уточнение. Проверить итоговый диаметр, ось, глубину и неизменность остальных элементов. При неизвестном исходе свериться с журналом по UUID до любых повторов.
2. Расширить поддерживаемые типы операций на отдельных контрольных моделях. Добавить скругление и фаску одного ребра, затем сверление от плоской грани.
3. Перенести повтор на копии, работу с элементами листа и связанными массивами после проверки однозначности повторного сопоставления. Отдельно проверять сохранённый и открытый заново GRB.
