# Инженерные сценарии покрытия

77 базовых сцен из9 файлов; текущий каталог содержит33 маршрута,32 задействованы, но не одобрены. Последняя матрица:412/462 полных проходов. Ошибки/unknown сохранены. Справочник не меняет статус проверок.

Каждая запись отделяет входные сущности, независимую формулу и числовые planned targets fixture. derived означает вывод математического эталона из идеальной геометрии, не прошедшую CAD-приёмку; pending явно оставляет часть oracle открытой. Expected — не наблюдение, не доказательство и не источник формулы.

Работать только в собственном изолированном документе; пользовательский CAD не тестовая площадка. После любой мутации обновлять ссылки/revision из context/created_ref; $step/$query — зависимости, не рабочие CAD ID. При timeout/outcome_unknown сначала status/reconcile, без автоматического повторения.

Модельная measurement суммирует все итоговые TopLevel-solid, включая отдельно оставшиеся инструменты. tflex_measure(target_ref) измеряет конкретную операцию. Поглощённые Boolean-операнды не прибавлять к итогу. Площадь листа и длина wire — отдельные размерности.


Правило остановки при потере геометрии: перед изменением измерить свежие target/tool, включая каждый tool_refs, и владельцев face/edge. После построения LCS/плоскости/профиля проверить сохранность уже существующих solid. valid=false или Check13803 «Отсутствует геометрия» останавливает цепочку; старый bbox и успешное создание вспомогательного объекта не подтверждают solid. Пустые документы, sheet и wire проверяются по своей размерности, без требования solid-объёма. Ранний native guard и явный regenerate_document находятся только в [изолированном кандидате](../work/candidates/family5/docs/REGENERATION-CANDIDATE.md); установленная приёмка не заявлена.

Правило размещения: translate/rotate добавляются к истории объекта. В [hard1](../work/build-hard1-envelope.mjs) и сохранённых [ответах](../construction-logs/hard1-1794166217924/finish-6-result.json) повороты цилиндров сохраняли исходный центр, а следующий перенос с нулевым rotation применялся в уже преобразованном базисе. Например, translation_mm=[0,−10,−2.1221445] у tube1 сдвинул мировой X с 470 до 460, а не Y на −10. Поэтому не прибавлять мировую поправку к translation_mm вслепую. При известном и независимо проверенном базисе B использовать t_local=B⁻¹Δ_world; иначе сначала калибровать отдельную асимметричную заготовку. После каждого шага проверить ожидаемые мировые min/max и опорные точки, а не только V и size. Для сегмента между a и b сначала задать целевой центр (a+b)/2 и ось (b−a)/||b−a||. Симметричная заготовка в нуле не доказывает общую семантику центра или порядка Euler.

Фактические блокеры последней матрицы: [cut MRE](../coverage-runs/matrix-visible-001/chunk-033-run/geometry-loss-mre.json) имел V=18 до сохранения и V=0/Check13803 после открытия при совпавшем SHA; это различие состояний, без установленной причины. [Boolean chunk-034](../coverage-runs/matrix-visible-001/chunk-034-run/evidence.json) получил valid Intersect V=32 из двух valid входов V=64, но следующий независимый before-save tflex_measure стал invalid, ещё до Save; [taper chunk-036](../coverage-runs/matrix-visible-001/chunk-036-run/evidence.json) получил уже invalid исходный Cube до вызова taper; [taper chunk-039](../coverage-runs/matrix-visible-001/chunk-039-run/evidence.json) потерял пригодность после Open. Не объединять эти случаи в доказательство дефекта одной операции. Следующая диагностическая серия должна отдельно измерять входы, состояние после вспомогательных шагов, после feature, до/после Save и после фактического Close/Open, со свежими refs и native Check. Regeneration — отдельная явно запрошенная ветвь на закреплённой диагностической копии; её normal return не доказывает восстановление.

## node-1

Источник: [examples/coverage-0-construction.json](../examples/coverage-0-construction.json), точный ID `node-1`, suite `coverage-0-construction`.

Опорная точка для позиционирования детали; вариант node-1. Вход результата: {"position_mm":[1,2,3]}.

Входные параметры и опорные создаваемые сущности:

```json
{
  "parameters": {},
  "entities_and_steps": [
    {
      "step_key": "result",
      "operation": "create_node",
      "args": {
        "position_mm": [
          1,
          2,
          3
        ]
      }
    }
  ]
}
```

Последовательность и назначение шагов:

- 1. result / create_node: Задать абсолютную мировую опорную точку.

Oracle status: `derived`. P_world=position_mm; ошибка=||P_measured−P_world||. Solid-объём и площадь для узла неприменимы.

Область измерения: target:result; метрики узла/опоры/wire/surface,solid-объём неприменим.

Плановые метрики и абсолютные допуски fixture (НЕ наблюдения):

```json
{
  "kind": "node",
  "point_mm": [
    1,
    2,
    3
  ]
}
```

Ограничения:

- Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.
- Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.

## node-2

Источник: [examples/coverage-0-construction.json](../examples/coverage-0-construction.json), точный ID `node-2`, suite `coverage-0-construction`.

Опорная точка для позиционирования детали; вариант node-2. Вход результата: {"position_mm":[10,-20,30]}.

Входные параметры и опорные создаваемые сущности:

```json
{
  "parameters": {},
  "entities_and_steps": [
    {
      "step_key": "result",
      "operation": "create_node",
      "args": {
        "position_mm": [
          10,
          -20,
          30
        ]
      }
    }
  ]
}
```

Последовательность и назначение шагов:

- 1. result / create_node: Задать абсолютную мировую опорную точку.

Oracle status: `derived`. P_world=position_mm; ошибка=||P_measured−P_world||. Solid-объём и площадь для узла неприменимы.

Область измерения: target:result; метрики узла/опоры/wire/surface,solid-объём неприменим.

Плановые метрики и абсолютные допуски fixture (НЕ наблюдения):

```json
{
  "kind": "node",
  "point_mm": [
    10,
    -20,
    30
  ]
}
```

Ограничения:

- Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.
- Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.

## plane-front

Источник: [examples/coverage-0-construction.json](../examples/coverage-0-construction.json), точный ID `plane-front`, suite `coverage-0-construction`.

Базовая ориентированная плоскость Front; вариант plane-front. Вход результата: {"plane":"Front"}.

Входные параметры и опорные создаваемые сущности:

```json
{
  "parameters": {},
  "entities_and_steps": [
    {
      "step_key": "result",
      "operation": "create_standard_plane",
      "args": {
        "plane": "Front"
      }
    }
  ]
}
```

Последовательность и назначение шагов:

- 1. result / create_standard_plane: Создать ориентированную стандартную плоскость и проверить нормаль.

Oracle status: `derived`. Номинальные нормали именованной системы: Front=(0,1,0),Back=(0,−1,0),Top=(0,0,1),Bottom=(0,0,−1),Left=(1,0,0),Right=(−1,0,0). Сравнить n_measured·n_nominal≈1 и ||n_measured||≈1. Это опора, не материальная пластина.

Область измерения: target:result; метрики узла/опоры/wire/surface,solid-объём неприменим.

Плановые метрики и абсолютные допуски fixture (НЕ наблюдения):

```json
{
  "kind": "plane",
  "normal": [
    0,
    1,
    0
  ],
  "tolerance_direction": 0.000001
}
```

Ограничения:

- Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.
- Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.

## plane-back

Источник: [examples/coverage-0-construction.json](../examples/coverage-0-construction.json), точный ID `plane-back`, suite `coverage-0-construction`.

Базовая ориентированная плоскость Back; вариант plane-back. Вход результата: {"plane":"Back"}.

Входные параметры и опорные создаваемые сущности:

```json
{
  "parameters": {},
  "entities_and_steps": [
    {
      "step_key": "result",
      "operation": "create_standard_plane",
      "args": {
        "plane": "Back"
      }
    }
  ]
}
```

Последовательность и назначение шагов:

- 1. result / create_standard_plane: Создать ориентированную стандартную плоскость и проверить нормаль.

Oracle status: `derived`. Номинальные нормали именованной системы: Front=(0,1,0),Back=(0,−1,0),Top=(0,0,1),Bottom=(0,0,−1),Left=(1,0,0),Right=(−1,0,0). Сравнить n_measured·n_nominal≈1 и ||n_measured||≈1. Это опора, не материальная пластина.

Область измерения: target:result; метрики узла/опоры/wire/surface,solid-объём неприменим.

Плановые метрики и абсолютные допуски fixture (НЕ наблюдения):

```json
{
  "kind": "plane",
  "normal": [
    0,
    -1,
    0
  ],
  "tolerance_direction": 0.000001
}
```

Ограничения:

- Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.
- Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.

## plane-top

Источник: [examples/coverage-0-construction.json](../examples/coverage-0-construction.json), точный ID `plane-top`, suite `coverage-0-construction`.

Базовая ориентированная плоскость Top; вариант plane-top. Вход результата: {"plane":"Top"}.

Входные параметры и опорные создаваемые сущности:

```json
{
  "parameters": {},
  "entities_and_steps": [
    {
      "step_key": "result",
      "operation": "create_standard_plane",
      "args": {
        "plane": "Top"
      }
    }
  ]
}
```

Последовательность и назначение шагов:

- 1. result / create_standard_plane: Создать ориентированную стандартную плоскость и проверить нормаль.

Oracle status: `derived`. Номинальные нормали именованной системы: Front=(0,1,0),Back=(0,−1,0),Top=(0,0,1),Bottom=(0,0,−1),Left=(1,0,0),Right=(−1,0,0). Сравнить n_measured·n_nominal≈1 и ||n_measured||≈1. Это опора, не материальная пластина.

Область измерения: target:result; метрики узла/опоры/wire/surface,solid-объём неприменим.

Плановые метрики и абсолютные допуски fixture (НЕ наблюдения):

```json
{
  "kind": "plane",
  "normal": [
    0,
    0,
    1
  ],
  "tolerance_direction": 0.000001
}
```

Ограничения:

- Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.
- Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.

## plane-bottom

Источник: [examples/coverage-0-construction.json](../examples/coverage-0-construction.json), точный ID `plane-bottom`, suite `coverage-0-construction`.

Базовая ориентированная плоскость Bottom; вариант plane-bottom. Вход результата: {"plane":"Bottom"}.

Входные параметры и опорные создаваемые сущности:

```json
{
  "parameters": {},
  "entities_and_steps": [
    {
      "step_key": "result",
      "operation": "create_standard_plane",
      "args": {
        "plane": "Bottom"
      }
    }
  ]
}
```

Последовательность и назначение шагов:

- 1. result / create_standard_plane: Создать ориентированную стандартную плоскость и проверить нормаль.

Oracle status: `derived`. Номинальные нормали именованной системы: Front=(0,1,0),Back=(0,−1,0),Top=(0,0,1),Bottom=(0,0,−1),Left=(1,0,0),Right=(−1,0,0). Сравнить n_measured·n_nominal≈1 и ||n_measured||≈1. Это опора, не материальная пластина.

Область измерения: target:result; метрики узла/опоры/wire/surface,solid-объём неприменим.

Плановые метрики и абсолютные допуски fixture (НЕ наблюдения):

```json
{
  "kind": "plane",
  "normal": [
    0,
    0,
    -1
  ],
  "tolerance_direction": 0.000001
}
```

Ограничения:

- Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.
- Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.

## plane-left

Источник: [examples/coverage-0-construction.json](../examples/coverage-0-construction.json), точный ID `plane-left`, suite `coverage-0-construction`.

Базовая ориентированная плоскость Left; вариант plane-left. Вход результата: {"plane":"Left"}.

Входные параметры и опорные создаваемые сущности:

```json
{
  "parameters": {},
  "entities_and_steps": [
    {
      "step_key": "result",
      "operation": "create_standard_plane",
      "args": {
        "plane": "Left"
      }
    }
  ]
}
```

Последовательность и назначение шагов:

- 1. result / create_standard_plane: Создать ориентированную стандартную плоскость и проверить нормаль.

Oracle status: `derived`. Номинальные нормали именованной системы: Front=(0,1,0),Back=(0,−1,0),Top=(0,0,1),Bottom=(0,0,−1),Left=(1,0,0),Right=(−1,0,0). Сравнить n_measured·n_nominal≈1 и ||n_measured||≈1. Это опора, не материальная пластина.

Область измерения: target:result; метрики узла/опоры/wire/surface,solid-объём неприменим.

Плановые метрики и абсолютные допуски fixture (НЕ наблюдения):

```json
{
  "kind": "plane",
  "normal": [
    1,
    0,
    0
  ],
  "tolerance_direction": 0.000001
}
```

Ограничения:

- Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.
- Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.

## plane-right

Источник: [examples/coverage-0-construction.json](../examples/coverage-0-construction.json), точный ID `plane-right`, suite `coverage-0-construction`.

Базовая ориентированная плоскость Right; вариант plane-right. Вход результата: {"plane":"Right"}.

Входные параметры и опорные создаваемые сущности:

```json
{
  "parameters": {},
  "entities_and_steps": [
    {
      "step_key": "result",
      "operation": "create_standard_plane",
      "args": {
        "plane": "Right"
      }
    }
  ]
}
```

Последовательность и назначение шагов:

- 1. result / create_standard_plane: Создать ориентированную стандартную плоскость и проверить нормаль.

Oracle status: `derived`. Номинальные нормали именованной системы: Front=(0,1,0),Back=(0,−1,0),Top=(0,0,1),Bottom=(0,0,−1),Left=(1,0,0),Right=(−1,0,0). Сравнить n_measured·n_nominal≈1 и ||n_measured||≈1. Это опора, не материальная пластина.

Область измерения: target:result; метрики узла/опоры/wire/surface,solid-объём неприменим.

Плановые метрики и абсолютные допуски fixture (НЕ наблюдения):

```json
{
  "kind": "plane",
  "normal": [
    -1,
    0,
    0
  ],
  "tolerance_direction": 0.000001
}
```

Ограничения:

- Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.
- Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.

## lcs-1

Источник: [examples/coverage-0-construction.json](../examples/coverage-0-construction.json), точный ID `lcs-1`, suite `coverage-0-construction`.

Локальный базис для ориентированного размещения; вариант lcs-1. Вход результата: {"origin_mm":[1,2,3],"x_point_mm":[11,2,3],"y_point_mm":[1,12,3]}.

Входные параметры и опорные создаваемые сущности:

```json
{
  "parameters": {},
  "entities_and_steps": [
    {
      "step_key": "result",
      "operation": "create_points_lcs",
      "args": {
        "origin_mm": [
          1,
          2,
          3
        ],
        "x_point_mm": [
          11,
          2,
          3
        ],
        "y_point_mm": [
          1,
          12,
          3
        ]
      }
    }
  ]
}
```

Последовательность и назначение шагов:

- 1. result / create_points_lcs: Задать начало и базис ЛСК через три мировые точки.

Oracle status: `derived`. O=origin_mm; ex=normalize(x_point_mm−O); ez=normalize(ex×(y_point_mm−O)); ey=ez×ex. Для ЛСК: origin=O,оси ex,ey,ez. Для XY-плоскости: O_plane=O+offset_mm·ez,normal=ez,axis_x=ex.

Область измерения: target:result; метрики узла/опоры/wire/surface,solid-объём неприменим.

Плановые метрики и абсолютные допуски fixture (НЕ наблюдения):

```json
{
  "kind": "lcs",
  "origin_mm": [
    1,
    2,
    3
  ],
  "axis_x": [
    1,
    0,
    0
  ],
  "axis_y": [
    0,
    1,
    0
  ],
  "axis_z": [
    0,
    0,
    1
  ],
  "tolerance_direction": 0.000001
}
```

Ограничения:

- Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.
- Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.
- Точки должны быть различными и неколлинеарными. Смещение по нормали ЛСК не обязательно совпадает с мировой Z.

## lcs-2

Источник: [examples/coverage-0-construction.json](../examples/coverage-0-construction.json), точный ID `lcs-2`, suite `coverage-0-construction`.

Локальный базис для ориентированного размещения; вариант lcs-2. Вход результата: {"origin_mm":[10,-20,30],"x_point_mm":[10,-10,30],"y_point_mm":[0,-20,30]}.

Входные параметры и опорные создаваемые сущности:

```json
{
  "parameters": {},
  "entities_and_steps": [
    {
      "step_key": "result",
      "operation": "create_points_lcs",
      "args": {
        "origin_mm": [
          10,
          -20,
          30
        ],
        "x_point_mm": [
          10,
          -10,
          30
        ],
        "y_point_mm": [
          0,
          -20,
          30
        ]
      }
    }
  ]
}
```

Последовательность и назначение шагов:

- 1. result / create_points_lcs: Задать начало и базис ЛСК через три мировые точки.

Oracle status: `derived`. O=origin_mm; ex=normalize(x_point_mm−O); ez=normalize(ex×(y_point_mm−O)); ey=ez×ex. Для ЛСК: origin=O,оси ex,ey,ez. Для XY-плоскости: O_plane=O+offset_mm·ez,normal=ez,axis_x=ex.

Область измерения: target:result; метрики узла/опоры/wire/surface,solid-объём неприменим.

Плановые метрики и абсолютные допуски fixture (НЕ наблюдения):

```json
{
  "kind": "lcs",
  "origin_mm": [
    10,
    -20,
    30
  ],
  "axis_x": [
    0,
    1,
    0
  ],
  "axis_y": [
    -1,
    0,
    0
  ],
  "axis_z": [
    0,
    0,
    1
  ],
  "tolerance_direction": 0.000001
}
```

Ограничения:

- Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.
- Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.
- Точки должны быть различными и неколлинеарными. Смещение по нормали ЛСК не обязательно совпадает с мировой Z.

## cone-1

Источник: [examples/coverage-0-construction.json](../examples/coverage-0-construction.json), точный ID `cone-1`, suite `coverage-0-construction`.

Конический переход между двумя круглыми торцами; вариант cone-1. Вход результата: {"diameter1_mm":4,"diameter2_mm":10,"height_mm":20,"base_mm":[0,0,0]}.

Входные параметры и опорные создаваемые сущности:

```json
{
  "parameters": {},
  "entities_and_steps": [
    {
      "step_key": "result",
      "operation": "create_cone",
      "args": {
        "diameter1_mm": 4,
        "diameter2_mm": 10,
        "height_mm": 20,
        "base_mm": [
          0,
          0,
          0
        ]
      }
    }
  ]
}
```

Последовательность и назначение шагов:

- 1. result / create_cone: Создать конический переход с двумя разными торцами и заданной высотой.

Oracle status: `derived`. d1=diameter1_mm,d2=diameter2_mm,h=height_mm,B=base_mm; V=πh(d1²+d1d2+d2²)/12. При d2>d1≥0 и +Z: min=[Bx−d2/2,By−d2/2,Bz],max=[Bx+d2/2,By+d2/2,Bz+h]; центры торцов B и B+[0,0,h].

Область измерения: target:result; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём.

Плановые метрики и абсолютные допуски fixture (НЕ наблюдения):

```json
{
  "kind": "solid",
  "body_count": 1,
  "size_mm": [
    10,
    10,
    20
  ],
  "min_mm": [
    -5,
    -5,
    0
  ],
  "max_mm": [
    5,
    5,
    20
  ],
  "volume_mm3": 816.8140899333462,
  "tolerance_mm": 0.001,
  "tolerance_mm3": 0.002
}
```

Ограничения:

- Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.
- Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.

## cone-2

Источник: [examples/coverage-0-construction.json](../examples/coverage-0-construction.json), точный ID `cone-2`, suite `coverage-0-construction`.

Конический переход между двумя круглыми торцами; вариант cone-2. Вход результата: {"diameter1_mm":2,"diameter2_mm":8,"height_mm":10,"base_mm":[10,-20,30]}.

Входные параметры и опорные создаваемые сущности:

```json
{
  "parameters": {},
  "entities_and_steps": [
    {
      "step_key": "result",
      "operation": "create_cone",
      "args": {
        "diameter1_mm": 2,
        "diameter2_mm": 8,
        "height_mm": 10,
        "base_mm": [
          10,
          -20,
          30
        ]
      }
    }
  ]
}
```

Последовательность и назначение шагов:

- 1. result / create_cone: Создать конический переход с двумя разными торцами и заданной высотой.

Oracle status: `derived`. d1=diameter1_mm,d2=diameter2_mm,h=height_mm,B=base_mm; V=πh(d1²+d1d2+d2²)/12. При d2>d1≥0 и +Z: min=[Bx−d2/2,By−d2/2,Bz],max=[Bx+d2/2,By+d2/2,Bz+h]; центры торцов B и B+[0,0,h].

Область измерения: target:result; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём.

Плановые метрики и абсолютные допуски fixture (НЕ наблюдения):

```json
{
  "kind": "solid",
  "body_count": 1,
  "size_mm": [
    8,
    8,
    10
  ],
  "min_mm": [
    6,
    -24,
    30
  ],
  "max_mm": [
    14,
    -16,
    40
  ],
  "volume_mm3": 219.91148575128554,
  "tolerance_mm": 0.001,
  "tolerance_mm3": 0.002
}
```

Ограничения:

- Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.
- Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.

## cone-3

Источник: [examples/coverage-0-construction.json](../examples/coverage-0-construction.json), точный ID `cone-3`, suite `coverage-0-construction`.

Конический переход с вершиной; вариант cone-3. Вход результата: {"diameter1_mm":0,"diameter2_mm":6,"height_mm":12,"base_mm":[-3,4,5]}.

Входные параметры и опорные создаваемые сущности:

```json
{
  "parameters": {},
  "entities_and_steps": [
    {
      "step_key": "result",
      "operation": "create_cone",
      "args": {
        "diameter1_mm": 0,
        "diameter2_mm": 6,
        "height_mm": 12,
        "base_mm": [
          -3,
          4,
          5
        ]
      }
    }
  ]
}
```

Последовательность и назначение шагов:

- 1. result / create_cone: Создать конический переход с двумя разными торцами и заданной высотой.

Oracle status: `derived`. d1=diameter1_mm,d2=diameter2_mm,h=height_mm,B=base_mm; V=πh(d1²+d1d2+d2²)/12. При d2>d1≥0 и +Z: min=[Bx−d2/2,By−d2/2,Bz],max=[Bx+d2/2,By+d2/2,Bz+h]; центры торцов B и B+[0,0,h].

Область измерения: target:result; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём.

Плановые метрики и абсолютные допуски fixture (НЕ наблюдения):

```json
{
  "kind": "solid",
  "body_count": 1,
  "size_mm": [
    6,
    6,
    12
  ],
  "min_mm": [
    -6,
    1,
    5
  ],
  "max_mm": [
    0,
    7,
    17
  ],
  "volume_mm3": 113.09733552923255,
  "tolerance_mm": 0.001,
  "tolerance_mm3": 0.002
}
```

Ограничения:

- Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.
- Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.

## block-scale-1

Источник: [examples/coverage-1-primitives.json](../examples/coverage-1-primitives.json), точный ID `block-scale-1`, suite `coverage-1-primitives`.

Прямоугольная заготовка для контроля масштаба и центра; вариант block-scale-1. Вход результата: {"x_mm":1,"y_mm":2,"z_mm":3,"center_mm":[10,-5,7]}.

Входные параметры и опорные создаваемые сущности:

```json
{
  "parameters": {},
  "entities_and_steps": [
    {
      "step_key": "body",
      "operation": "create_block",
      "args": {
        "x_mm": 1,
        "y_mm": 2,
        "z_mm": 3,
        "center_mm": [
          10,
          -5,
          7
        ],
        "name": "body"
      }
    }
  ]
}
```

Последовательность и назначение шагов:

- 1. body / create_block: Создать материальную прямоугольную заготовку заданных полных размеров.

Oracle status: `derived`. a=x_mm,b=y_mm,c=z_mm,C=center_mm (при отсутствии [0,0,0]); V=abc; size=[a,b,c]; min/max=C∓[a,b,c]/2.

Область измерения: target:body; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём.

Плановые метрики и абсолютные допуски fixture (НЕ наблюдения):

```json
{
  "body_count": 1,
  "size_mm": [
    1,
    2,
    3
  ],
  "volume_mm3": 6,
  "min_mm": [
    9.5,
    -6,
    5.5
  ],
  "max_mm": [
    10.5,
    -4,
    8.5
  ],
  "tolerance_mm": 0.001,
  "tolerance_mm3": 0.003
}
```

Ограничения:

- Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.
- Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.

## block-scale-2

Источник: [examples/coverage-1-primitives.json](../examples/coverage-1-primitives.json), точный ID `block-scale-2`, suite `coverage-1-primitives`.

Прямоугольная заготовка для контроля масштаба и центра; вариант block-scale-2. Вход результата: {"x_mm":10,"y_mm":8,"z_mm":6,"center_mm":[10,-5,7]}.

Входные параметры и опорные создаваемые сущности:

```json
{
  "parameters": {},
  "entities_and_steps": [
    {
      "step_key": "body",
      "operation": "create_block",
      "args": {
        "x_mm": 10,
        "y_mm": 8,
        "z_mm": 6,
        "center_mm": [
          10,
          -5,
          7
        ],
        "name": "body"
      }
    }
  ]
}
```

Последовательность и назначение шагов:

- 1. body / create_block: Создать материальную прямоугольную заготовку заданных полных размеров.

Oracle status: `derived`. a=x_mm,b=y_mm,c=z_mm,C=center_mm (при отсутствии [0,0,0]); V=abc; size=[a,b,c]; min/max=C∓[a,b,c]/2.

Область измерения: target:body; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём.

Плановые метрики и абсолютные допуски fixture (НЕ наблюдения):

```json
{
  "body_count": 1,
  "size_mm": [
    10,
    8,
    6
  ],
  "volume_mm3": 480,
  "min_mm": [
    5,
    -9,
    4
  ],
  "max_mm": [
    15,
    -1,
    10
  ],
  "tolerance_mm": 0.001,
  "tolerance_mm3": 0.003
}
```

Ограничения:

- Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.
- Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.

## block-scale-3

Источник: [examples/coverage-1-primitives.json](../examples/coverage-1-primitives.json), точный ID `block-scale-3`, suite `coverage-1-primitives`.

Прямоугольная заготовка для контроля масштаба и центра; вариант block-scale-3. Вход результата: {"x_mm":40,"y_mm":20,"z_mm":10,"center_mm":[10,-5,7]}.

Входные параметры и опорные создаваемые сущности:

```json
{
  "parameters": {},
  "entities_and_steps": [
    {
      "step_key": "body",
      "operation": "create_block",
      "args": {
        "x_mm": 40,
        "y_mm": 20,
        "z_mm": 10,
        "center_mm": [
          10,
          -5,
          7
        ],
        "name": "body"
      }
    }
  ]
}
```

Последовательность и назначение шагов:

- 1. body / create_block: Создать материальную прямоугольную заготовку заданных полных размеров.

Oracle status: `derived`. a=x_mm,b=y_mm,c=z_mm,C=center_mm (при отсутствии [0,0,0]); V=abc; size=[a,b,c]; min/max=C∓[a,b,c]/2.

Область измерения: target:body; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём.

Плановые метрики и абсолютные допуски fixture (НЕ наблюдения):

```json
{
  "body_count": 1,
  "size_mm": [
    40,
    20,
    10
  ],
  "volume_mm3": 8000,
  "min_mm": [
    -10,
    -15,
    2
  ],
  "max_mm": [
    30,
    5,
    12
  ],
  "tolerance_mm": 0.001,
  "tolerance_mm3": 0.003
}
```

Ограничения:

- Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.
- Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.

## cylinder-x-scale-1

Источник: [examples/coverage-1-primitives.json](../examples/coverage-1-primitives.json), точный ID `cylinder-x-scale-1`, suite `coverage-1-primitives`.

Цилиндрическая заготовка с контролем осевой высоты; вариант cylinder-x-scale-1. Вход результата: {"diameter_mm":2,"height_mm":3,"axis":"X","center_mm":[10,20,30]}.

Входные параметры и опорные создаваемые сущности:

```json
{
  "parameters": {},
  "entities_and_steps": [
    {
      "step_key": "body",
      "operation": "create_cylinder",
      "args": {
        "diameter_mm": 2,
        "height_mm": 3,
        "axis": "X",
        "center_mm": [
          10,
          20,
          30
        ],
        "name": "body"
      }
    }
  ]
}
```

Последовательность и назначение шагов:

- 1. body / create_cylinder: Создать цилиндр по диаметру, полной высоте, центру и мировой оси.

Oracle status: `derived`. D=diameter_mm,H=height_mm,C=center_mm (при отсутствии [0,0,0]); V=πD²H/4; size: axis X→[H,D,D],Y→[D,H,D],Z→[D,D,H]; min/max=C∓size/2.

Область измерения: target:body; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём.

Плановые метрики и абсолютные допуски fixture (НЕ наблюдения):

```json
{
  "body_count": 1,
  "size_mm": [
    3,
    2,
    2
  ],
  "volume_mm3": 9.42477796076938,
  "min_mm": [
    8.5,
    19,
    29
  ],
  "max_mm": [
    11.5,
    21,
    31
  ],
  "tolerance_mm": 0.001,
  "tolerance_mm3": 0.003
}
```

Ограничения:

- Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.
- Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.

## cylinder-x-scale-10

Источник: [examples/coverage-1-primitives.json](../examples/coverage-1-primitives.json), точный ID `cylinder-x-scale-10`, suite `coverage-1-primitives`.

Цилиндрическая заготовка с контролем осевой высоты; вариант cylinder-x-scale-10. Вход результата: {"diameter_mm":20,"height_mm":30,"axis":"X","center_mm":[10,20,30]}.

Входные параметры и опорные создаваемые сущности:

```json
{
  "parameters": {},
  "entities_and_steps": [
    {
      "step_key": "body",
      "operation": "create_cylinder",
      "args": {
        "diameter_mm": 20,
        "height_mm": 30,
        "axis": "X",
        "center_mm": [
          10,
          20,
          30
        ],
        "name": "body"
      }
    }
  ]
}
```

Последовательность и назначение шагов:

- 1. body / create_cylinder: Создать цилиндр по диаметру, полной высоте, центру и мировой оси.

Oracle status: `derived`. D=diameter_mm,H=height_mm,C=center_mm (при отсутствии [0,0,0]); V=πD²H/4; size: axis X→[H,D,D],Y→[D,H,D],Z→[D,D,H]; min/max=C∓size/2.

Область измерения: target:body; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём.

Плановые метрики и абсолютные допуски fixture (НЕ наблюдения):

```json
{
  "body_count": 1,
  "size_mm": [
    30,
    20,
    20
  ],
  "volume_mm3": 9424.77796076938,
  "min_mm": [
    -5,
    10,
    20
  ],
  "max_mm": [
    25,
    30,
    40
  ],
  "tolerance_mm": 0.001,
  "tolerance_mm3": 0.003
}
```

Ограничения:

- Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.
- Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.

## cylinder-y-scale-1

Источник: [examples/coverage-1-primitives.json](../examples/coverage-1-primitives.json), точный ID `cylinder-y-scale-1`, suite `coverage-1-primitives`.

Цилиндрическая заготовка с контролем осевой высоты; вариант cylinder-y-scale-1. Вход результата: {"diameter_mm":2,"height_mm":3,"axis":"Y","center_mm":[10,20,30]}.

Входные параметры и опорные создаваемые сущности:

```json
{
  "parameters": {},
  "entities_and_steps": [
    {
      "step_key": "body",
      "operation": "create_cylinder",
      "args": {
        "diameter_mm": 2,
        "height_mm": 3,
        "axis": "Y",
        "center_mm": [
          10,
          20,
          30
        ],
        "name": "body"
      }
    }
  ]
}
```

Последовательность и назначение шагов:

- 1. body / create_cylinder: Создать цилиндр по диаметру, полной высоте, центру и мировой оси.

Oracle status: `derived`. D=diameter_mm,H=height_mm,C=center_mm (при отсутствии [0,0,0]); V=πD²H/4; size: axis X→[H,D,D],Y→[D,H,D],Z→[D,D,H]; min/max=C∓size/2.

Область измерения: target:body; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём.

Плановые метрики и абсолютные допуски fixture (НЕ наблюдения):

```json
{
  "body_count": 1,
  "size_mm": [
    2,
    3,
    2
  ],
  "volume_mm3": 9.42477796076938,
  "min_mm": [
    9,
    18.5,
    29
  ],
  "max_mm": [
    11,
    21.5,
    31
  ],
  "tolerance_mm": 0.001,
  "tolerance_mm3": 0.003
}
```

Ограничения:

- Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.
- Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.

## cylinder-y-scale-10

Источник: [examples/coverage-1-primitives.json](../examples/coverage-1-primitives.json), точный ID `cylinder-y-scale-10`, suite `coverage-1-primitives`.

Цилиндрическая заготовка с контролем осевой высоты; вариант cylinder-y-scale-10. Вход результата: {"diameter_mm":20,"height_mm":30,"axis":"Y","center_mm":[10,20,30]}.

Входные параметры и опорные создаваемые сущности:

```json
{
  "parameters": {},
  "entities_and_steps": [
    {
      "step_key": "body",
      "operation": "create_cylinder",
      "args": {
        "diameter_mm": 20,
        "height_mm": 30,
        "axis": "Y",
        "center_mm": [
          10,
          20,
          30
        ],
        "name": "body"
      }
    }
  ]
}
```

Последовательность и назначение шагов:

- 1. body / create_cylinder: Создать цилиндр по диаметру, полной высоте, центру и мировой оси.

Oracle status: `derived`. D=diameter_mm,H=height_mm,C=center_mm (при отсутствии [0,0,0]); V=πD²H/4; size: axis X→[H,D,D],Y→[D,H,D],Z→[D,D,H]; min/max=C∓size/2.

Область измерения: target:body; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём.

Плановые метрики и абсолютные допуски fixture (НЕ наблюдения):

```json
{
  "body_count": 1,
  "size_mm": [
    20,
    30,
    20
  ],
  "volume_mm3": 9424.77796076938,
  "min_mm": [
    0,
    5,
    20
  ],
  "max_mm": [
    20,
    35,
    40
  ],
  "tolerance_mm": 0.001,
  "tolerance_mm3": 0.003
}
```

Ограничения:

- Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.
- Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.

## cylinder-z-scale-1

Источник: [examples/coverage-1-primitives.json](../examples/coverage-1-primitives.json), точный ID `cylinder-z-scale-1`, suite `coverage-1-primitives`.

Цилиндрическая заготовка с контролем осевой высоты; вариант cylinder-z-scale-1. Вход результата: {"diameter_mm":2,"height_mm":3,"axis":"Z","center_mm":[10,20,30]}.

Входные параметры и опорные создаваемые сущности:

```json
{
  "parameters": {},
  "entities_and_steps": [
    {
      "step_key": "body",
      "operation": "create_cylinder",
      "args": {
        "diameter_mm": 2,
        "height_mm": 3,
        "axis": "Z",
        "center_mm": [
          10,
          20,
          30
        ],
        "name": "body"
      }
    }
  ]
}
```

Последовательность и назначение шагов:

- 1. body / create_cylinder: Создать цилиндр по диаметру, полной высоте, центру и мировой оси.

Oracle status: `derived`. D=diameter_mm,H=height_mm,C=center_mm (при отсутствии [0,0,0]); V=πD²H/4; size: axis X→[H,D,D],Y→[D,H,D],Z→[D,D,H]; min/max=C∓size/2.

Область измерения: target:body; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём.

Плановые метрики и абсолютные допуски fixture (НЕ наблюдения):

```json
{
  "body_count": 1,
  "size_mm": [
    2,
    2,
    3
  ],
  "volume_mm3": 9.42477796076938,
  "min_mm": [
    9,
    19,
    28.5
  ],
  "max_mm": [
    11,
    21,
    31.5
  ],
  "tolerance_mm": 0.001,
  "tolerance_mm3": 0.003
}
```

Ограничения:

- Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.
- Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.

## cylinder-z-scale-10

Источник: [examples/coverage-1-primitives.json](../examples/coverage-1-primitives.json), точный ID `cylinder-z-scale-10`, suite `coverage-1-primitives`.

Цилиндрическая заготовка с контролем осевой высоты; вариант cylinder-z-scale-10. Вход результата: {"diameter_mm":20,"height_mm":30,"axis":"Z","center_mm":[10,20,30]}.

Входные параметры и опорные создаваемые сущности:

```json
{
  "parameters": {},
  "entities_and_steps": [
    {
      "step_key": "body",
      "operation": "create_cylinder",
      "args": {
        "diameter_mm": 20,
        "height_mm": 30,
        "axis": "Z",
        "center_mm": [
          10,
          20,
          30
        ],
        "name": "body"
      }
    }
  ]
}
```

Последовательность и назначение шагов:

- 1. body / create_cylinder: Создать цилиндр по диаметру, полной высоте, центру и мировой оси.

Oracle status: `derived`. D=diameter_mm,H=height_mm,C=center_mm (при отсутствии [0,0,0]); V=πD²H/4; size: axis X→[H,D,D],Y→[D,H,D],Z→[D,D,H]; min/max=C∓size/2.

Область измерения: target:body; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём.

Плановые метрики и абсолютные допуски fixture (НЕ наблюдения):

```json
{
  "body_count": 1,
  "size_mm": [
    20,
    20,
    30
  ],
  "volume_mm3": 9424.77796076938,
  "min_mm": [
    0,
    10,
    15
  ],
  "max_mm": [
    20,
    30,
    45
  ],
  "tolerance_mm": 0.001,
  "tolerance_mm3": 0.003
}
```

Ограничения:

- Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.
- Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.

## boolean-unite

Источник: [examples/coverage-1-primitives.json](../examples/coverage-1-primitives.json), точный ID `boolean-unite`, suite `coverage-1-primitives`.

Соединение перекрывающихся прямоугольных заготовок; вариант boolean-unite. Вход результата: {"type":"Unite"}.

Входные параметры и опорные создаваемые сущности:

```json
{
  "parameters": {},
  "entities_and_steps": [
    {
      "step_key": "a",
      "operation": "create_block",
      "args": {
        "x_mm": 4,
        "y_mm": 4,
        "z_mm": 4,
        "center_mm": [
          0,
          0,
          0
        ],
        "name": "a"
      }
    },
    {
      "step_key": "b",
      "operation": "create_block",
      "args": {
        "x_mm": 4,
        "y_mm": 4,
        "z_mm": 4,
        "center_mm": [
          2,
          0,
          0
        ],
        "name": "b"
      }
    },
    {
      "step_key": "result",
      "operation": "boolean",
      "args": {
        "target_ref": {
          "$step": "a"
        },
        "tool_ref": {
          "$step": "b"
        },
        "type": "Unite",
        "name": "result"
      }
    }
  ]
}
```

Последовательность и назначение шагов:

- 1. a / create_block: Создать материальную прямоугольную заготовку заданных полных размеров.
- 2. b / create_block: Создать материальную прямоугольную заготовку заданных полных размеров.
- 3. result / boolean: Обработать именно пересечение заготовок, не прибавляя поглощённые инструменты повторно.

Oracle status: `derived`. Для каждого блока i: li=Ci−Si/2,ui=Ci+Si/2,Vi=SiX·SiY·SiZ. Пересечение: lI=max(lA,lB),uI=min(uA,uB),VI=∏j max(0,uIj−lIj). Unite: V=VA+VB−VI,bbox=[min(lA,lB),max(uA,uB)]. Intersect: V=VI,bbox=[lI,uI]. Subtract: V=VA−VI; здесь B перекрывает всю ширину YZ и правую часть A, поэтому bbox=[lA,(lBx,uAy,uAz)].

Область измерения: target:result; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём.

Плановые метрики и абсолютные допуски fixture (НЕ наблюдения):

```json
{
  "body_count": 1,
  "size_mm": [
    6,
    4,
    4
  ],
  "volume_mm3": 96,
  "min_mm": [
    -2,
    -2,
    -2
  ],
  "max_mm": [
    4,
    2,
    2
  ],
  "tolerance_mm": 0.001,
  "tolerance_mm3": 0.003
}
```

Ограничения:

- Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.
- Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.
- Формула bbox вычитания относится к полному перекрытию YZ в этих входах. До Boolean два TopLevel-solid; после измерять result и не прибавлять поглощённые операнды.
- Перед изменением измерить свежие target/tool и владельцев выбранных face/edge; после вспомогательных построений повторно проверить solid-модель. valid=false или Check13803 останавливает цепочку: совпадения bbox недостаточно. Это правило сценария; ранний native guard реализован только в изолированном family5-кандидате, не заявлен как установленный runtime.

## boolean-subtract

Источник: [examples/coverage-1-primitives.json](../examples/coverage-1-primitives.json), точный ID `boolean-subtract`, suite `coverage-1-primitives`.

Получение ступени отсечением перекрывающегося блока; вариант boolean-subtract. Вход результата: {"type":"Subtract"}.

Входные параметры и опорные создаваемые сущности:

```json
{
  "parameters": {},
  "entities_and_steps": [
    {
      "step_key": "a",
      "operation": "create_block",
      "args": {
        "x_mm": 4,
        "y_mm": 4,
        "z_mm": 4,
        "center_mm": [
          0,
          0,
          0
        ],
        "name": "a"
      }
    },
    {
      "step_key": "b",
      "operation": "create_block",
      "args": {
        "x_mm": 4,
        "y_mm": 4,
        "z_mm": 4,
        "center_mm": [
          2,
          0,
          0
        ],
        "name": "b"
      }
    },
    {
      "step_key": "result",
      "operation": "boolean",
      "args": {
        "target_ref": {
          "$step": "a"
        },
        "tool_ref": {
          "$step": "b"
        },
        "type": "Subtract",
        "name": "result"
      }
    }
  ]
}
```

Последовательность и назначение шагов:

- 1. a / create_block: Создать материальную прямоугольную заготовку заданных полных размеров.
- 2. b / create_block: Создать материальную прямоугольную заготовку заданных полных размеров.
- 3. result / boolean: Обработать именно пересечение заготовок, не прибавляя поглощённые инструменты повторно.

Oracle status: `derived`. Для каждого блока i: li=Ci−Si/2,ui=Ci+Si/2,Vi=SiX·SiY·SiZ. Пересечение: lI=max(lA,lB),uI=min(uA,uB),VI=∏j max(0,uIj−lIj). Unite: V=VA+VB−VI,bbox=[min(lA,lB),max(uA,uB)]. Intersect: V=VI,bbox=[lI,uI]. Subtract: V=VA−VI; здесь B перекрывает всю ширину YZ и правую часть A, поэтому bbox=[lA,(lBx,uAy,uAz)].

Область измерения: target:result; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём.

Плановые метрики и абсолютные допуски fixture (НЕ наблюдения):

```json
{
  "body_count": 1,
  "size_mm": [
    2,
    4,
    4
  ],
  "volume_mm3": 32,
  "min_mm": [
    -2,
    -2,
    -2
  ],
  "max_mm": [
    0,
    2,
    2
  ],
  "tolerance_mm": 0.001,
  "tolerance_mm3": 0.003
}
```

Ограничения:

- Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.
- Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.
- Формула bbox вычитания относится к полному перекрытию YZ в этих входах. До Boolean два TopLevel-solid; после измерять result и не прибавлять поглощённые операнды.
- Перед изменением измерить свежие target/tool и владельцев выбранных face/edge; после вспомогательных построений повторно проверить solid-модель. valid=false или Check13803 останавливает цепочку: совпадения bbox недостаточно. Это правило сценария; ранний native guard реализован только в изолированном family5-кандидате, не заявлен как установленный runtime.

## boolean-intersect

Источник: [examples/coverage-1-primitives.json](../examples/coverage-1-primitives.json), точный ID `boolean-intersect`, suite `coverage-1-primitives`.

Выделение общей зоны контакта блоков; вариант boolean-intersect. Вход результата: {"type":"Intersect"}.

Входные параметры и опорные создаваемые сущности:

```json
{
  "parameters": {},
  "entities_and_steps": [
    {
      "step_key": "a",
      "operation": "create_block",
      "args": {
        "x_mm": 4,
        "y_mm": 4,
        "z_mm": 4,
        "center_mm": [
          0,
          0,
          0
        ],
        "name": "a"
      }
    },
    {
      "step_key": "b",
      "operation": "create_block",
      "args": {
        "x_mm": 4,
        "y_mm": 4,
        "z_mm": 4,
        "center_mm": [
          2,
          0,
          0
        ],
        "name": "b"
      }
    },
    {
      "step_key": "result",
      "operation": "boolean",
      "args": {
        "target_ref": {
          "$step": "a"
        },
        "tool_ref": {
          "$step": "b"
        },
        "type": "Intersect",
        "name": "result"
      }
    }
  ]
}
```

Последовательность и назначение шагов:

- 1. a / create_block: Создать материальную прямоугольную заготовку заданных полных размеров.
- 2. b / create_block: Создать материальную прямоугольную заготовку заданных полных размеров.
- 3. result / boolean: Обработать именно пересечение заготовок, не прибавляя поглощённые инструменты повторно.

Oracle status: `derived`. Для каждого блока i: li=Ci−Si/2,ui=Ci+Si/2,Vi=SiX·SiY·SiZ. Пересечение: lI=max(lA,lB),uI=min(uA,uB),VI=∏j max(0,uIj−lIj). Unite: V=VA+VB−VI,bbox=[min(lA,lB),max(uA,uB)]. Intersect: V=VI,bbox=[lI,uI]. Subtract: V=VA−VI; здесь B перекрывает всю ширину YZ и правую часть A, поэтому bbox=[lA,(lBx,uAy,uAz)].

Область измерения: target:result; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём.

Плановые метрики и абсолютные допуски fixture (НЕ наблюдения):

```json
{
  "body_count": 1,
  "size_mm": [
    2,
    4,
    4
  ],
  "volume_mm3": 32,
  "min_mm": [
    0,
    -2,
    -2
  ],
  "max_mm": [
    2,
    2,
    2
  ],
  "tolerance_mm": 0.001,
  "tolerance_mm3": 0.003
}
```

Ограничения:

- Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.
- Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.
- Формула bbox вычитания относится к полному перекрытию YZ в этих входах. До Boolean два TopLevel-solid; после измерять result и не прибавлять поглощённые операнды.
- Перед изменением измерить свежие target/tool и владельцев выбранных face/edge; после вспомогательных построений повторно проверить solid-модель. valid=false или Check13803 останавливает цепочку: совпадения bbox недостаточно. Это правило сценария; ранний native guard реализован только в изолированном family5-кандидате, не заявлен как установленный runtime.

## transform-x-90

Источник: [examples/coverage-1-primitives.json](../examples/coverage-1-primitives.json), точный ID `transform-x-90`, suite `coverage-1-primitives`.

Переориентация детали четвертью оборота с заданным переносом свежей заготовки; вариант transform-x-90. Вход результата: {"translation_mm":[10,20,30],"rotation_deg":[90,0,0]}.

Входные параметры и опорные создаваемые сущности:

```json
{
  "parameters": {},
  "entities_and_steps": [
    {
      "step_key": "body",
      "operation": "create_block",
      "args": {
        "x_mm": 2,
        "y_mm": 4,
        "z_mm": 6,
        "center_mm": [
          0,
          0,
          0
        ],
        "name": "body"
      }
    },
    {
      "step_key": "moved",
      "operation": "transform_operation",
      "args": {
        "target_ref": {
          "$step": "body"
        },
        "translation_mm": [
          10,
          20,
          30
        ],
        "rotation_deg": [
          90,
          0,
          0
        ]
      }
    }
  ]
}
```

Последовательность и назначение шагов:

- 1. body / create_block: Создать материальную прямоугольную заготовку заданных полных размеров.
- 2. moved / transform_operation: Добавить четвертьоборот и перенос к свежей заготовке; проверить мировые габариты результата перед композицией.

Oracle status: `derived`. Только для этой fixture: свежая заготовка C=[0,0,0], один поворот 90° и исходный неповёрнутый базис переноса. V=abc; size при X=(a,c,b), при Y=(c,b,a), при Z=(b,a,c); min=t−size/2,max=t+size/2, t=translation_mm. Эти симметричные габариты не устанавливают центр вращения, знак поворота или порядок составных преобразований для произвольного тела.

Область измерения: target:moved; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём.

Плановые метрики и абсолютные допуски fixture (НЕ наблюдения):

```json
{
  "body_count": 1,
  "size_mm": [
    2,
    6,
    4
  ],
  "volume_mm3": 48,
  "min_mm": [
    9,
    17,
    28
  ],
  "max_mm": [
    11,
    23,
    32
  ],
  "tolerance_mm": 0.001,
  "tolerance_mm3": 0.003
}
```

Ограничения:

- Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.
- Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.
- Преобразование добавляется к истории. Наблюдения hard1 для уже повёрнутых цилиндров показывают перенос в преобразованном базисе; rotation_deg=[0,0,0] не делает следующий перенос мировым. Для требуемой мировой поправки Δ используйте t_local=B⁻¹Δ только при независимо проверенном текущем базисе B; иначе сначала отдельная калибровка. Проверять мировые min/max до следующего шага. Повтор новым UUID применяет преобразование ещё раз.

## transform-y-90

Источник: [examples/coverage-1-primitives.json](../examples/coverage-1-primitives.json), точный ID `transform-y-90`, suite `coverage-1-primitives`.

Переориентация детали четвертью оборота с заданным переносом свежей заготовки; вариант transform-y-90. Вход результата: {"translation_mm":[10,20,30],"rotation_deg":[0,90,0]}.

Входные параметры и опорные создаваемые сущности:

```json
{
  "parameters": {},
  "entities_and_steps": [
    {
      "step_key": "body",
      "operation": "create_block",
      "args": {
        "x_mm": 2,
        "y_mm": 4,
        "z_mm": 6,
        "center_mm": [
          0,
          0,
          0
        ],
        "name": "body"
      }
    },
    {
      "step_key": "moved",
      "operation": "transform_operation",
      "args": {
        "target_ref": {
          "$step": "body"
        },
        "translation_mm": [
          10,
          20,
          30
        ],
        "rotation_deg": [
          0,
          90,
          0
        ]
      }
    }
  ]
}
```

Последовательность и назначение шагов:

- 1. body / create_block: Создать материальную прямоугольную заготовку заданных полных размеров.
- 2. moved / transform_operation: Добавить четвертьоборот и перенос к свежей заготовке; проверить мировые габариты результата перед композицией.

Oracle status: `derived`. Только для этой fixture: свежая заготовка C=[0,0,0], один поворот 90° и исходный неповёрнутый базис переноса. V=abc; size при X=(a,c,b), при Y=(c,b,a), при Z=(b,a,c); min=t−size/2,max=t+size/2, t=translation_mm. Эти симметричные габариты не устанавливают центр вращения, знак поворота или порядок составных преобразований для произвольного тела.

Область измерения: target:moved; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём.

Плановые метрики и абсолютные допуски fixture (НЕ наблюдения):

```json
{
  "body_count": 1,
  "size_mm": [
    6,
    4,
    2
  ],
  "volume_mm3": 48,
  "min_mm": [
    7,
    18,
    29
  ],
  "max_mm": [
    13,
    22,
    31
  ],
  "tolerance_mm": 0.001,
  "tolerance_mm3": 0.003
}
```

Ограничения:

- Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.
- Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.
- Преобразование добавляется к истории. Наблюдения hard1 для уже повёрнутых цилиндров показывают перенос в преобразованном базисе; rotation_deg=[0,0,0] не делает следующий перенос мировым. Для требуемой мировой поправки Δ используйте t_local=B⁻¹Δ только при независимо проверенном текущем базисе B; иначе сначала отдельная калибровка. Проверять мировые min/max до следующего шага. Повтор новым UUID применяет преобразование ещё раз.

## transform-z-90

Источник: [examples/coverage-1-primitives.json](../examples/coverage-1-primitives.json), точный ID `transform-z-90`, suite `coverage-1-primitives`.

Переориентация детали четвертью оборота с заданным переносом свежей заготовки; вариант transform-z-90. Вход результата: {"translation_mm":[10,20,30],"rotation_deg":[0,0,90]}.

Входные параметры и опорные создаваемые сущности:

```json
{
  "parameters": {},
  "entities_and_steps": [
    {
      "step_key": "body",
      "operation": "create_block",
      "args": {
        "x_mm": 2,
        "y_mm": 4,
        "z_mm": 6,
        "center_mm": [
          0,
          0,
          0
        ],
        "name": "body"
      }
    },
    {
      "step_key": "moved",
      "operation": "transform_operation",
      "args": {
        "target_ref": {
          "$step": "body"
        },
        "translation_mm": [
          10,
          20,
          30
        ],
        "rotation_deg": [
          0,
          0,
          90
        ]
      }
    }
  ]
}
```

Последовательность и назначение шагов:

- 1. body / create_block: Создать материальную прямоугольную заготовку заданных полных размеров.
- 2. moved / transform_operation: Добавить четвертьоборот и перенос к свежей заготовке; проверить мировые габариты результата перед композицией.

Oracle status: `derived`. Только для этой fixture: свежая заготовка C=[0,0,0], один поворот 90° и исходный неповёрнутый базис переноса. V=abc; size при X=(a,c,b), при Y=(c,b,a), при Z=(b,a,c); min=t−size/2,max=t+size/2, t=translation_mm. Эти симметричные габариты не устанавливают центр вращения, знак поворота или порядок составных преобразований для произвольного тела.

Область измерения: target:moved; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём.

Плановые метрики и абсолютные допуски fixture (НЕ наблюдения):

```json
{
  "body_count": 1,
  "size_mm": [
    4,
    2,
    6
  ],
  "volume_mm3": 48,
  "min_mm": [
    8,
    19,
    27
  ],
  "max_mm": [
    12,
    21,
    33
  ],
  "tolerance_mm": 0.001,
  "tolerance_mm3": 0.003
}
```

Ограничения:

- Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.
- Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.
- Преобразование добавляется к истории. Наблюдения hard1 для уже повёрнутых цилиндров показывают перенос в преобразованном базисе; rotation_deg=[0,0,0] не делает следующий перенос мировым. Для требуемой мировой поправки Δ используйте t_local=B⁻¹Δ только при независимо проверенном текущем базисе B; иначе сначала отдельная калибровка. Проверять мировые min/max до следующего шага. Повтор новым UUID применяет преобразование ещё раз.

## rectangle-extrude-start-0

Источник: [examples/coverage-2-profiles.json](../examples/coverage-2-profiles.json), точный ID `rectangle-extrude-start-0`, suite `coverage-2-profiles`.

Прямоугольная плита с заданным начальным уровнем; вариант rectangle-extrude-start-0. Вход результата: {"depth_mm":4,"start_mm":0}.

Входные параметры и опорные создаваемые сущности:

```json
{
  "parameters": {},
  "entities_and_steps": [
    {
      "step_key": "profile",
      "operation": "create_rectangle_profile",
      "args": {
        "x_mm": 5,
        "y_mm": 3,
        "name": "rect"
      }
    },
    {
      "step_key": "body",
      "operation": "extrude",
      "args": {
        "profile_ref": {
          "$step": "profile"
        },
        "depth_mm": 4,
        "start_mm": 0,
        "name": "extruded"
      }
    }
  ]
}
```

Последовательность и назначение шагов:

- 1. profile / create_rectangle_profile: Подготовить замкнутый прямоугольный контур в локальном базисе рабочей плоскости.
- 2. body / extrude: Превратить площадь контура в объём заданной глубиной; отдельно сдвинуть результат по мировой Z.

Oracle status: `derived`. A=x_mm·y_mm; minXY=[−x_mm/2,−y_mm/2],maxXY=[x_mm/2,y_mm/2]; H=depth_mm,s=start_mm; V=A·H,minZ=s,maxZ=s+H,sizeZ=H. Перенос не меняет объём.

Область измерения: target:body; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём.

Плановые метрики и абсолютные допуски fixture (НЕ наблюдения):

```json
{
  "body_count": 1,
  "size_mm": [
    5,
    3,
    4
  ],
  "volume_mm3": 60,
  "min_mm": [
    -2.5,
    -1.5,
    0
  ],
  "max_mm": [
    2.5,
    1.5,
    4
  ],
  "tolerance_mm": 0.001,
  "tolerance_mm3": 0.003
}
```

Ограничения:

- Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.
- Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.
- Эти входы используют Top и +Z; другую плоскость нужно учитывать через её базис. Контур должен быть простым замкнутым.

## rectangle-extrude-start-7

Источник: [examples/coverage-2-profiles.json](../examples/coverage-2-profiles.json), точный ID `rectangle-extrude-start-7`, suite `coverage-2-profiles`.

Прямоугольная плита с заданным начальным уровнем; вариант rectangle-extrude-start-7. Вход результата: {"depth_mm":4,"start_mm":7}.

Входные параметры и опорные создаваемые сущности:

```json
{
  "parameters": {},
  "entities_and_steps": [
    {
      "step_key": "profile",
      "operation": "create_rectangle_profile",
      "args": {
        "x_mm": 5,
        "y_mm": 3,
        "name": "rect"
      }
    },
    {
      "step_key": "body",
      "operation": "extrude",
      "args": {
        "profile_ref": {
          "$step": "profile"
        },
        "depth_mm": 4,
        "start_mm": 7,
        "name": "extruded"
      }
    }
  ]
}
```

Последовательность и назначение шагов:

- 1. profile / create_rectangle_profile: Подготовить замкнутый прямоугольный контур в локальном базисе рабочей плоскости.
- 2. body / extrude: Превратить площадь контура в объём заданной глубиной; отдельно сдвинуть результат по мировой Z.

Oracle status: `derived`. A=x_mm·y_mm; minXY=[−x_mm/2,−y_mm/2],maxXY=[x_mm/2,y_mm/2]; H=depth_mm,s=start_mm; V=A·H,minZ=s,maxZ=s+H,sizeZ=H. Перенос не меняет объём.

Область измерения: target:body; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём.

Плановые метрики и абсолютные допуски fixture (НЕ наблюдения):

```json
{
  "body_count": 1,
  "size_mm": [
    5,
    3,
    4
  ],
  "volume_mm3": 60,
  "min_mm": [
    -2.5,
    -1.5,
    7
  ],
  "max_mm": [
    2.5,
    1.5,
    11
  ],
  "tolerance_mm": 0.001,
  "tolerance_mm3": 0.003
}
```

Ограничения:

- Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.
- Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.
- Эти входы используют Top и +Z; другую плоскость нужно учитывать через её базис. Контур должен быть простым замкнутым.

## circle-extrude-start-0

Источник: [examples/coverage-2-profiles.json](../examples/coverage-2-profiles.json), точный ID `circle-extrude-start-0`, suite `coverage-2-profiles`.

Круглая бобышка из листового круга; вариант circle-extrude-start-0. Вход результата: {"depth_mm":3,"start_mm":0}.

Входные параметры и опорные создаваемые сущности:

```json
{
  "parameters": {},
  "entities_and_steps": [
    {
      "step_key": "profile",
      "operation": "create_circle_profile",
      "args": {
        "diameter_mm": 4,
        "name": "circle"
      }
    },
    {
      "step_key": "body",
      "operation": "extrude",
      "args": {
        "profile_ref": {
          "$step": "profile"
        },
        "depth_mm": 3,
        "start_mm": 0,
        "name": "extruded"
      }
    }
  ]
}
```

Последовательность и назначение шагов:

- 1. profile / create_circle_profile: Подготовить круговое листовое сечение в заданной плоскости и положении.
- 2. body / extrude: Превратить площадь контура в объём заданной глубиной; отдельно сдвинуть результат по мировой Z.

Oracle status: `derived`. A=πD²/4,D=diameter_mm; minXY=[−D/2,−D/2],maxXY=[D/2,D/2]; H=depth_mm,s=start_mm; V=A·H,minZ=s,maxZ=s+H,sizeZ=H. Перенос не меняет объём.

Область измерения: target:body; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём.

Плановые метрики и абсолютные допуски fixture (НЕ наблюдения):

```json
{
  "body_count": 1,
  "size_mm": [
    4,
    4,
    3
  ],
  "volume_mm3": 37.69911184307752,
  "min_mm": [
    -2,
    -2,
    0
  ],
  "max_mm": [
    2,
    2,
    3
  ],
  "tolerance_mm": 0.001,
  "tolerance_mm3": 0.003
}
```

Ограничения:

- Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.
- Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.
- Эти входы используют Top и +Z; другую плоскость нужно учитывать через её базис. Контур должен быть простым замкнутым.

## circle-extrude-start-11

Источник: [examples/coverage-2-profiles.json](../examples/coverage-2-profiles.json), точный ID `circle-extrude-start-11`, suite `coverage-2-profiles`.

Круглая бобышка из листового круга; вариант circle-extrude-start-11. Вход результата: {"depth_mm":3,"start_mm":11}.

Входные параметры и опорные создаваемые сущности:

```json
{
  "parameters": {},
  "entities_and_steps": [
    {
      "step_key": "profile",
      "operation": "create_circle_profile",
      "args": {
        "diameter_mm": 4,
        "name": "circle"
      }
    },
    {
      "step_key": "body",
      "operation": "extrude",
      "args": {
        "profile_ref": {
          "$step": "profile"
        },
        "depth_mm": 3,
        "start_mm": 11,
        "name": "extruded"
      }
    }
  ]
}
```

Последовательность и назначение шагов:

- 1. profile / create_circle_profile: Подготовить круговое листовое сечение в заданной плоскости и положении.
- 2. body / extrude: Превратить площадь контура в объём заданной глубиной; отдельно сдвинуть результат по мировой Z.

Oracle status: `derived`. A=πD²/4,D=diameter_mm; minXY=[−D/2,−D/2],maxXY=[D/2,D/2]; H=depth_mm,s=start_mm; V=A·H,minZ=s,maxZ=s+H,sizeZ=H. Перенос не меняет объём.

Область измерения: target:body; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём.

Плановые метрики и абсолютные допуски fixture (НЕ наблюдения):

```json
{
  "body_count": 1,
  "size_mm": [
    4,
    4,
    3
  ],
  "volume_mm3": 37.69911184307752,
  "min_mm": [
    -2,
    -2,
    11
  ],
  "max_mm": [
    2,
    2,
    14
  ],
  "tolerance_mm": 0.001,
  "tolerance_mm3": 0.003
}
```

Ограничения:

- Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.
- Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.
- Эти входы используют Top и +Z; другую плоскость нужно учитывать через её базис. Контур должен быть простым замкнутым.

## triangle-extrude-start-0

Источник: [examples/coverage-2-profiles.json](../examples/coverage-2-profiles.json), точный ID `triangle-extrude-start-0`, suite `coverage-2-profiles`.

Треугольное ребро из замкнутого контура; вариант triangle-extrude-start-0. Вход результата: {"depth_mm":2,"start_mm":0}.

Входные параметры и опорные создаваемые сущности:

```json
{
  "parameters": {},
  "entities_and_steps": [
    {
      "step_key": "profile",
      "operation": "create_polygon_profile",
      "args": {
        "points_mm": [
          [
            0,
            0
          ],
          [
            -4,
            0
          ],
          [
            0,
            -3
          ]
        ],
        "name": "triangle"
      }
    },
    {
      "step_key": "body",
      "operation": "extrude",
      "args": {
        "profile_ref": {
          "$step": "profile"
        },
        "depth_mm": 2,
        "start_mm": 0,
        "name": "extruded"
      }
    }
  ]
}
```

Последовательность и назначение шагов:

- 1. profile / create_polygon_profile: Подготовить замкнутый контур из локальных вершин, сохраняя вогнутость.
- 2. body / extrude: Превратить площадь контура в объём заданной глубиной; отдельно сдвинуть результат по мировой Z.

Oracle status: `derived`. A=|Σi(ui·v(i+1)−u(i+1)·vi)|/2 с циклическим индексом; на проверенной Top мировые XY=[−u,−v],bboxXY — экстремумы преобразованных вершин; H=depth_mm,s=start_mm; V=A·H,minZ=s,maxZ=s+H,sizeZ=H. Перенос не меняет объём.

Область измерения: target:body; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём.

Плановые метрики и абсолютные допуски fixture (НЕ наблюдения):

```json
{
  "body_count": 1,
  "size_mm": [
    4,
    3,
    2
  ],
  "volume_mm3": 12,
  "min_mm": [
    0,
    0,
    0
  ],
  "max_mm": [
    4,
    3,
    2
  ],
  "tolerance_mm": 0.001,
  "tolerance_mm3": 0.003
}
```

Ограничения:

- Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.
- Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.
- Эти входы используют Top и +Z; другую плоскость нужно учитывать через её базис. Контур должен быть простым замкнутым.

## triangle-extrude-start-5

Источник: [examples/coverage-2-profiles.json](../examples/coverage-2-profiles.json), точный ID `triangle-extrude-start-5`, suite `coverage-2-profiles`.

Треугольное ребро из замкнутого контура; вариант triangle-extrude-start-5. Вход результата: {"depth_mm":2,"start_mm":5}.

Входные параметры и опорные создаваемые сущности:

```json
{
  "parameters": {},
  "entities_and_steps": [
    {
      "step_key": "profile",
      "operation": "create_polygon_profile",
      "args": {
        "points_mm": [
          [
            0,
            0
          ],
          [
            -4,
            0
          ],
          [
            0,
            -3
          ]
        ],
        "name": "triangle"
      }
    },
    {
      "step_key": "body",
      "operation": "extrude",
      "args": {
        "profile_ref": {
          "$step": "profile"
        },
        "depth_mm": 2,
        "start_mm": 5,
        "name": "extruded"
      }
    }
  ]
}
```

Последовательность и назначение шагов:

- 1. profile / create_polygon_profile: Подготовить замкнутый контур из локальных вершин, сохраняя вогнутость.
- 2. body / extrude: Превратить площадь контура в объём заданной глубиной; отдельно сдвинуть результат по мировой Z.

Oracle status: `derived`. A=|Σi(ui·v(i+1)−u(i+1)·vi)|/2 с циклическим индексом; на проверенной Top мировые XY=[−u,−v],bboxXY — экстремумы преобразованных вершин; H=depth_mm,s=start_mm; V=A·H,minZ=s,maxZ=s+H,sizeZ=H. Перенос не меняет объём.

Область измерения: target:body; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём.

Плановые метрики и абсолютные допуски fixture (НЕ наблюдения):

```json
{
  "body_count": 1,
  "size_mm": [
    4,
    3,
    2
  ],
  "volume_mm3": 12,
  "min_mm": [
    0,
    0,
    5
  ],
  "max_mm": [
    4,
    3,
    7
  ],
  "tolerance_mm": 0.001,
  "tolerance_mm3": 0.003
}
```

Ограничения:

- Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.
- Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.
- Эти входы используют Top и +Z; другую плоскость нужно учитывать через её базис. Контур должен быть простым замкнутым.

## concave-polygon-extrude

Источник: [examples/coverage-2-profiles.json](../examples/coverage-2-profiles.json), точный ID `concave-polygon-extrude`, suite `coverage-2-profiles`.

Г-образная призма из вогнутого контура; вариант concave-polygon-extrude. Вход результата: {"depth_mm":2,"start_mm":3}.

Входные параметры и опорные создаваемые сущности:

```json
{
  "parameters": {},
  "entities_and_steps": [
    {
      "step_key": "profile",
      "operation": "create_polygon_profile",
      "args": {
        "points_mm": [
          [
            0,
            0
          ],
          [
            -4,
            0
          ],
          [
            -4,
            -1
          ],
          [
            -1,
            -1
          ],
          [
            -1,
            -3
          ],
          [
            0,
            -3
          ]
        ],
        "name": "concave_l"
      }
    },
    {
      "step_key": "body",
      "operation": "extrude",
      "args": {
        "profile_ref": {
          "$step": "profile"
        },
        "depth_mm": 2,
        "start_mm": 3,
        "name": "extruded"
      }
    }
  ]
}
```

Последовательность и назначение шагов:

- 1. profile / create_polygon_profile: Подготовить замкнутый контур из локальных вершин, сохраняя вогнутость.
- 2. body / extrude: Превратить площадь контура в объём заданной глубиной; отдельно сдвинуть результат по мировой Z.

Oracle status: `derived`. A=|Σi(ui·v(i+1)−u(i+1)·vi)|/2 с циклическим индексом; на проверенной Top мировые XY=[−u,−v],bboxXY — экстремумы преобразованных вершин; H=depth_mm,s=start_mm; V=A·H,minZ=s,maxZ=s+H,sizeZ=H. Перенос не меняет объём.

Область измерения: target:body; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём.

Плановые метрики и абсолютные допуски fixture (НЕ наблюдения):

```json
{
  "body_count": 1,
  "size_mm": [
    4,
    3,
    2
  ],
  "volume_mm3": 12,
  "min_mm": [
    0,
    0,
    3
  ],
  "max_mm": [
    4,
    3,
    5
  ],
  "tolerance_mm": 0.001,
  "tolerance_mm3": 0.003
}
```

Ограничения:

- Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.
- Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.
- Эти входы используют Top и +Z; другую плоскость нужно учитывать через её базис. Контур должен быть простым замкнутым.

## block-top-rim-fillet

Источник: [examples/coverage-3-edges.json](../examples/coverage-3-edges.json), точный ID `block-top-rim-fillet`, suite `coverage-3-edges`.

Обработка верхней рамки прямоугольного блока радиусом; вариант block-top-rim-fillet. Вход результата: {"radius_mm":0.5}.

Входные параметры и опорные создаваемые сущности:

```json
{
  "parameters": {},
  "entities_and_steps": [
    {
      "step_key": "source",
      "operation": "create_block",
      "args": {
        "x_mm": 10,
        "y_mm": 8,
        "z_mm": 6,
        "center_mm": [
          0,
          0,
          0
        ],
        "name": "source"
      }
    },
    {
      "step_key": "rim",
      "operation": "tflex_list_edges",
      "args": {
        "target_ref": {
          "$step": "source"
        }
      },
      "selector": {
        "planes": [
          {
            "axis": "Z",
            "side": "max"
          }
        ],
        "expected_count": 4,
        "tolerance_mm": 0.001
      }
    },
    {
      "step_key": "finish",
      "operation": "fillet_edges",
      "args": {
        "edge_refs": {
          "$query": "rim"
        },
        "radius_mm": 0.5,
        "name": "finished"
      }
    },
    {
      "step_key": "result_measure",
      "operation": "tflex_measure",
      "args": {
        "target_ref": {
          "$step": "finish"
        }
      }
    }
  ]
}
```

Последовательность и назначение шагов:

- 1. source / create_block: Создать материальную прямоугольную заготовку заданных полных размеров.
- 2. rim / tflex_list_edges: Найти актуальные реальные рёбра по геометрическому selector и проверить их количество.
- 3. finish / fillet_edges: Заменить выбранные острые кромки реальными радиусными сопряжениями.
- 4. result_measure / tflex_measure: Измерить конкретный итоговый target отдельно от суммы всей модели.

Oracle status: `pending`. Из входов: V0=x_mm·y_mm·z_mm,bbox0=C±[x_mm,y_mm,z_mm]/2. Итоговый V=V0−V_removed; независимая формула V_removed для четырёх стыкующихся fillet пока не установлена. Expected.volume_mm3 не является формулой.

Почему pending: Четыре радиусных сопряжения встречаются в углах рамки. Для итогового объёма нужна независимо установленная геометрия угловых patches; сумма четырёх призматических снятий неверно учитывает углы.

Область измерения: target:finish; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём.

Плановые метрики и абсолютные допуски fixture (НЕ наблюдения):

```json
{
  "body_count": 1,
  "size_mm": [
    10,
    8,
    6
  ],
  "volume_mm3": 478.1164726012623,
  "min_mm": [
    -5,
    -4,
    -3
  ],
  "max_mm": [
    5,
    4,
    3
  ],
  "tolerance_mm": 0.001,
  "tolerance_mm3": 0.003
}
```

Ограничения:

- Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.
- Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.
- Selector выбирает реальные внешние выпуклые кромки, не постоянные индексы. Формулы ограничены малыми обработками без самопересечений; фаски здесь45°.

## block-top-rim-chamfer

Источник: [examples/coverage-3-edges.json](../examples/coverage-3-edges.json), точный ID `block-top-rim-chamfer`, suite `coverage-3-edges`.

Обработка верхней рамки прямоугольного блока фаской; вариант block-top-rim-chamfer. Вход результата: {"width_mm":0.5,"angle_deg":45}.

Входные параметры и опорные создаваемые сущности:

```json
{
  "parameters": {},
  "entities_and_steps": [
    {
      "step_key": "source",
      "operation": "create_block",
      "args": {
        "x_mm": 10,
        "y_mm": 8,
        "z_mm": 6,
        "center_mm": [
          0,
          0,
          0
        ],
        "name": "source"
      }
    },
    {
      "step_key": "rim",
      "operation": "tflex_list_edges",
      "args": {
        "target_ref": {
          "$step": "source"
        }
      },
      "selector": {
        "planes": [
          {
            "axis": "Z",
            "side": "max"
          }
        ],
        "expected_count": 4,
        "tolerance_mm": 0.001
      }
    },
    {
      "step_key": "finish",
      "operation": "chamfer_edges",
      "args": {
        "edge_refs": {
          "$query": "rim"
        },
        "width_mm": 0.5,
        "angle_deg": 45,
        "name": "finished"
      }
    },
    {
      "step_key": "result_measure",
      "operation": "tflex_measure",
      "args": {
        "target_ref": {
          "$step": "finish"
        }
      }
    }
  ]
}
```

Последовательность и назначение шагов:

- 1. source / create_block: Создать материальную прямоугольную заготовку заданных полных размеров.
- 2. rim / tflex_list_edges: Найти актуальные реальные рёбра по геометрическому selector и проверить их количество.
- 3. finish / chamfer_edges: Снять материал только с найденных кромок плоскими фасками.
- 4. result_measure / tflex_measure: Измерить конкретный итоговый target отдельно от суммы всей модели.

Oracle status: `derived`. a=x_mm,b=y_mm,c=z_mm,w=width_mm,angle_deg=45; ΔV=∫₀ʷ[ab−(a−2u)(b−2u)]du=(a+b)w²−4w³/3; V=abc−ΔV. При2w<min(a,b) bbox исходного блока сохраняется.

Область измерения: target:finish; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём.

Плановые метрики и абсолютные допуски fixture (НЕ наблюдения):

```json
{
  "body_count": 1,
  "size_mm": [
    10,
    8,
    6
  ],
  "volume_mm3": 475.66666666666663,
  "min_mm": [
    -5,
    -4,
    -3
  ],
  "max_mm": [
    5,
    4,
    3
  ],
  "tolerance_mm": 0.001,
  "tolerance_mm3": 0.003
}
```

Ограничения:

- Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.
- Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.
- Selector выбирает реальные внешние выпуклые кромки, не постоянные индексы. Формулы ограничены малыми обработками без самопересечений; фаски здесь45°.

## cylinder-top-ring-fillet

Источник: [examples/coverage-3-edges.json](../examples/coverage-3-edges.json), точный ID `cylinder-top-ring-fillet`, suite `coverage-3-edges`.

Обработка верхней круговой кромки цилиндра радиусом; вариант cylinder-top-ring-fillet. Вход результата: {"radius_mm":0.5}.

Входные параметры и опорные создаваемые сущности:

```json
{
  "parameters": {},
  "entities_and_steps": [
    {
      "step_key": "source",
      "operation": "create_cylinder",
      "args": {
        "diameter_mm": 10,
        "height_mm": 6,
        "axis": "Z",
        "center_mm": [
          0,
          0,
          0
        ],
        "name": "source"
      }
    },
    {
      "step_key": "rim",
      "operation": "tflex_list_edges",
      "args": {
        "target_ref": {
          "$step": "source"
        }
      },
      "selector": {
        "planes": [
          {
            "axis": "Z",
            "side": "max"
          }
        ],
        "expected_count": 1,
        "tolerance_mm": 0.001
      }
    },
    {
      "step_key": "finish",
      "operation": "fillet_edges",
      "args": {
        "edge_refs": {
          "$query": "rim"
        },
        "radius_mm": 0.5,
        "name": "finished"
      }
    },
    {
      "step_key": "result_measure",
      "operation": "tflex_measure",
      "args": {
        "target_ref": {
          "$step": "finish"
        }
      }
    }
  ]
}
```

Последовательность и назначение шагов:

- 1. source / create_cylinder: Создать цилиндр по диаметру, полной высоте, центру и мировой оси.
- 2. rim / tflex_list_edges: Найти актуальные реальные рёбра по геометрическому selector и проверить их количество.
- 3. finish / fillet_edges: Заменить выбранные острые кромки реальными радиусными сопряжениями.
- 4. result_measure / tflex_measure: Измерить конкретный итоговый target отдельно от суммы всей модели.

Oracle status: `derived`. R=diameter_mm/2,H=height_mm,V0=πR²H. r=radius_mm; ρ(u)=R−r+√(r²−u²),0≤u≤r; ΔV=π∫₀ʳ[R²−ρ(u)²]du=π[(2−π/2)Rr²+(π/2−5/3)r³]; V=V0−ΔV. При малой обработке внешний bbox остаётся D,D,H.

Область измерения: target:finish; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём.

Плановые метрики и абсолютные допуски fixture (НЕ наблюдения):

```json
{
  "body_count": 1,
  "size_mm": [
    10,
    10,
    6
  ],
  "volume_mm3": 469.59106734960517,
  "min_mm": [
    -5,
    -5,
    -3
  ],
  "max_mm": [
    5,
    5,
    3
  ],
  "tolerance_mm": 0.001,
  "tolerance_mm3": 0.003
}
```

Ограничения:

- Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.
- Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.
- Selector выбирает реальные внешние выпуклые кромки, не постоянные индексы. Формулы ограничены малыми обработками без самопересечений; фаски здесь45°.

## cylinder-top-ring-chamfer

Источник: [examples/coverage-3-edges.json](../examples/coverage-3-edges.json), точный ID `cylinder-top-ring-chamfer`, suite `coverage-3-edges`.

Обработка верхней круговой кромки цилиндра фаской; вариант cylinder-top-ring-chamfer. Вход результата: {"width_mm":0.5,"angle_deg":45}.

Входные параметры и опорные создаваемые сущности:

```json
{
  "parameters": {},
  "entities_and_steps": [
    {
      "step_key": "source",
      "operation": "create_cylinder",
      "args": {
        "diameter_mm": 10,
        "height_mm": 6,
        "axis": "Z",
        "center_mm": [
          0,
          0,
          0
        ],
        "name": "source"
      }
    },
    {
      "step_key": "rim",
      "operation": "tflex_list_edges",
      "args": {
        "target_ref": {
          "$step": "source"
        }
      },
      "selector": {
        "planes": [
          {
            "axis": "Z",
            "side": "max"
          }
        ],
        "expected_count": 1,
        "tolerance_mm": 0.001
      }
    },
    {
      "step_key": "finish",
      "operation": "chamfer_edges",
      "args": {
        "edge_refs": {
          "$query": "rim"
        },
        "width_mm": 0.5,
        "angle_deg": 45,
        "name": "finished"
      }
    },
    {
      "step_key": "result_measure",
      "operation": "tflex_measure",
      "args": {
        "target_ref": {
          "$step": "finish"
        }
      }
    }
  ]
}
```

Последовательность и назначение шагов:

- 1. source / create_cylinder: Создать цилиндр по диаметру, полной высоте, центру и мировой оси.
- 2. rim / tflex_list_edges: Найти актуальные реальные рёбра по геометрическому selector и проверить их количество.
- 3. finish / chamfer_edges: Снять материал только с найденных кромок плоскими фасками.
- 4. result_measure / tflex_measure: Измерить конкретный итоговый target отдельно от суммы всей модели.

Oracle status: `derived`. R=diameter_mm/2,H=height_mm,V0=πR²H. w=width_mm,angle_deg=45; ΔV=π(Rw²−w³/3),V=V0−ΔV — разность цилиндра и усечённого конуса верхнего слоя. При малой обработке внешний bbox остаётся D,D,H.

Область измерения: target:finish; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём.

Плановые метрики и абсолютные допуски fixture (НЕ наблюдения):

```json
{
  "body_count": 1,
  "size_mm": [
    10,
    10,
    6
  ],
  "volume_mm3": 467.44280691538137,
  "min_mm": [
    -5,
    -5,
    -3
  ],
  "max_mm": [
    5,
    5,
    3
  ],
  "tolerance_mm": 0.001,
  "tolerance_mm3": 0.003
}
```

Ограничения:

- Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.
- Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.
- Selector выбирает реальные внешние выпуклые кромки, не постоянные индексы. Формулы ограничены малыми обработками без самопересечений; фаски здесь45°.

## block-single-edge-fillet

Источник: [examples/coverage-3-edges.json](../examples/coverage-3-edges.json), точный ID `block-single-edge-fillet`, suite `coverage-3-edges`.

Обработка одного верхнего ребра радиусом; вариант block-single-edge-fillet. Вход результата: {"radius_mm":0.5}.

Входные параметры и опорные создаваемые сущности:

```json
{
  "parameters": {},
  "entities_and_steps": [
    {
      "step_key": "source",
      "operation": "create_block",
      "args": {
        "x_mm": 10,
        "y_mm": 8,
        "z_mm": 6,
        "center_mm": [
          0,
          0,
          0
        ],
        "name": "source"
      }
    },
    {
      "step_key": "rim",
      "operation": "tflex_list_edges",
      "args": {
        "target_ref": {
          "$step": "source"
        }
      },
      "selector": {
        "planes": [
          {
            "axis": "Z",
            "side": "max"
          },
          {
            "axis": "X",
            "side": "max"
          }
        ],
        "expected_count": 1,
        "tolerance_mm": 0.001
      }
    },
    {
      "step_key": "finish",
      "operation": "fillet_edges",
      "args": {
        "edge_refs": {
          "$query": "rim"
        },
        "radius_mm": 0.5,
        "name": "finished"
      }
    },
    {
      "step_key": "result_measure",
      "operation": "tflex_measure",
      "args": {
        "target_ref": {
          "$step": "finish"
        }
      }
    }
  ]
}
```

Последовательность и назначение шагов:

- 1. source / create_block: Создать материальную прямоугольную заготовку заданных полных размеров.
- 2. rim / tflex_list_edges: Найти актуальные реальные рёбра по геометрическому selector и проверить их количество.
- 3. finish / fillet_edges: Заменить выбранные острые кромки реальными радиусными сопряжениями.
- 4. result_measure / tflex_measure: Измерить конкретный итоговый target отдельно от суммы всей модели.

Oracle status: `derived`. a=x_mm,b=y_mm,c=z_mm; ребро при X=max,Z=max имеет длину b,V0=abc. r=radius_mm; ΔV=b·r²(1−π/4),V=V0−ΔV. При малом допустимом размере обработки bbox сохраняется.

Область измерения: target:finish; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём.

Плановые метрики и абсолютные допуски fixture (НЕ наблюдения):

```json
{
  "body_count": 1,
  "size_mm": [
    10,
    8,
    6
  ],
  "volume_mm3": 479.5707963267949,
  "min_mm": [
    -5,
    -4,
    -3
  ],
  "max_mm": [
    5,
    4,
    3
  ],
  "tolerance_mm": 0.001,
  "tolerance_mm3": 0.003
}
```

Ограничения:

- Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.
- Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.
- Selector выбирает реальные внешние выпуклые кромки, не постоянные индексы. Формулы ограничены малыми обработками без самопересечений; фаски здесь45°.

## block-single-edge-chamfer

Источник: [examples/coverage-3-edges.json](../examples/coverage-3-edges.json), точный ID `block-single-edge-chamfer`, suite `coverage-3-edges`.

Обработка одного верхнего ребра фаской; вариант block-single-edge-chamfer. Вход результата: {"width_mm":0.5,"angle_deg":45}.

Входные параметры и опорные создаваемые сущности:

```json
{
  "parameters": {},
  "entities_and_steps": [
    {
      "step_key": "source",
      "operation": "create_block",
      "args": {
        "x_mm": 10,
        "y_mm": 8,
        "z_mm": 6,
        "center_mm": [
          0,
          0,
          0
        ],
        "name": "source"
      }
    },
    {
      "step_key": "rim",
      "operation": "tflex_list_edges",
      "args": {
        "target_ref": {
          "$step": "source"
        }
      },
      "selector": {
        "planes": [
          {
            "axis": "Z",
            "side": "max"
          },
          {
            "axis": "X",
            "side": "max"
          }
        ],
        "expected_count": 1,
        "tolerance_mm": 0.001
      }
    },
    {
      "step_key": "finish",
      "operation": "chamfer_edges",
      "args": {
        "edge_refs": {
          "$query": "rim"
        },
        "width_mm": 0.5,
        "angle_deg": 45,
        "name": "finished"
      }
    },
    {
      "step_key": "result_measure",
      "operation": "tflex_measure",
      "args": {
        "target_ref": {
          "$step": "finish"
        }
      }
    }
  ]
}
```

Последовательность и назначение шагов:

- 1. source / create_block: Создать материальную прямоугольную заготовку заданных полных размеров.
- 2. rim / tflex_list_edges: Найти актуальные реальные рёбра по геометрическому selector и проверить их количество.
- 3. finish / chamfer_edges: Снять материал только с найденных кромок плоскими фасками.
- 4. result_measure / tflex_measure: Измерить конкретный итоговый target отдельно от суммы всей модели.

Oracle status: `derived`. a=x_mm,b=y_mm,c=z_mm; ребро при X=max,Z=max имеет длину b,V0=abc. w=width_mm,angle_deg=45; ΔV=bw²/2,V=V0−ΔV. При малом допустимом размере обработки bbox сохраняется.

Область измерения: target:finish; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём.

Плановые метрики и абсолютные допуски fixture (НЕ наблюдения):

```json
{
  "body_count": 1,
  "size_mm": [
    10,
    8,
    6
  ],
  "volume_mm3": 479,
  "min_mm": [
    -5,
    -4,
    -3
  ],
  "max_mm": [
    5,
    4,
    3
  ],
  "tolerance_mm": 0.001,
  "tolerance_mm3": 0.003
}
```

Ограничения:

- Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.
- Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.
- Selector выбирает реальные внешние выпуклые кромки, не постоянные индексы. Формулы ограничены малыми обработками без самопересечений; фаски здесь45°.

## sphere-1

Источник: [examples/coverage-4-family2.json](../examples/coverage-4-family2.json), точный ID `sphere-1`, suite `coverage-4-family2`.

Шаровая деталь с контролем перенесённого центра; вариант sphere-1. Вход результата: {"diameter_mm":10,"center_mm":[0,0,0]}.

Входные параметры и опорные создаваемые сущности:

```json
{
  "parameters": {},
  "entities_and_steps": [
    {
      "step_key": "result",
      "operation": "create_sphere",
      "args": {
        "diameter_mm": 10,
        "center_mm": [
          0,
          0,
          0
        ]
      }
    }
  ]
}
```

Последовательность и назначение шагов:

- 1. result / create_sphere: Создать шар по полному диаметру и мировому центру.

Oracle status: `derived`. D=diameter_mm,r=D/2,C=center_mm; V=4πr³/3=πD³/6; min/max=C∓[r,r,r],size=[D,D,D].

Область измерения: target:result; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём.

Плановые метрики и абсолютные допуски fixture (НЕ наблюдения):

```json
{
  "kind": "solid",
  "body_count": 1,
  "volume_mm3": 523.5987755982989,
  "min_mm": [
    -5,
    -5,
    -5
  ],
  "max_mm": [
    5,
    5,
    5
  ],
  "size_mm": [
    10,
    10,
    10
  ],
  "tolerance_mm": 0.001,
  "tolerance_mm3": 0.002
}
```

Ограничения:

- Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.
- Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.

## sphere-2

Источник: [examples/coverage-4-family2.json](../examples/coverage-4-family2.json), точный ID `sphere-2`, suite `coverage-4-family2`.

Шаровая деталь с контролем перенесённого центра; вариант sphere-2. Вход результата: {"diameter_mm":4,"center_mm":[10,-20,30]}.

Входные параметры и опорные создаваемые сущности:

```json
{
  "parameters": {},
  "entities_and_steps": [
    {
      "step_key": "result",
      "operation": "create_sphere",
      "args": {
        "diameter_mm": 4,
        "center_mm": [
          10,
          -20,
          30
        ]
      }
    }
  ]
}
```

Последовательность и назначение шагов:

- 1. result / create_sphere: Создать шар по полному диаметру и мировому центру.

Oracle status: `derived`. D=diameter_mm,r=D/2,C=center_mm; V=4πr³/3=πD³/6; min/max=C∓[r,r,r],size=[D,D,D].

Область измерения: target:result; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём.

Плановые метрики и абсолютные допуски fixture (НЕ наблюдения):

```json
{
  "kind": "solid",
  "body_count": 1,
  "volume_mm3": 33.510321638291124,
  "min_mm": [
    8,
    -22,
    28
  ],
  "max_mm": [
    12,
    -18,
    32
  ],
  "size_mm": [
    4,
    4,
    4
  ],
  "tolerance_mm": 0.001,
  "tolerance_mm3": 0.002
}
```

Ограничения:

- Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.
- Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.

## torus-1

Источник: [examples/coverage-4-family2.json](../examples/coverage-4-family2.json), точный ID `torus-1`, suite `coverage-4-family2`.

Кольцевой элемент с круглым сечением трубки; вариант torus-1. Вход результата: {"major_diameter_mm":20,"minor_diameter_mm":4,"center_mm":[0,0,0]}.

Входные параметры и опорные создаваемые сущности:

```json
{
  "parameters": {},
  "entities_and_steps": [
    {
      "step_key": "result",
      "operation": "create_torus",
      "args": {
        "major_diameter_mm": 20,
        "minor_diameter_mm": 4,
        "center_mm": [
          0,
          0,
          0
        ]
      }
    }
  ]
}
```

Последовательность и назначение шагов:

- 1. result / create_torus: Создать кольцевую деталь по диаметрам центровой окружности и трубки.

Oracle status: `derived`. R=major_diameter_mm/2,r=minor_diameter_mm/2,C=center_mm; V=2π²Rr²; size=[2(R+r),2(R+r),2r]; min/max=C∓[R+r,R+r,r]; внутренний диаметр=2(R−r).

Область измерения: target:result; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём.

Плановые метрики и абсолютные допуски fixture (НЕ наблюдения):

```json
{
  "kind": "solid",
  "body_count": 1,
  "volume_mm3": 789.5683520871487,
  "min_mm": [
    -12,
    -12,
    -2
  ],
  "max_mm": [
    12,
    12,
    2
  ],
  "size_mm": [
    24,
    24,
    4
  ],
  "tolerance_mm": 0.001,
  "tolerance_mm3": 0.002
}
```

Ограничения:

- Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.
- Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.
- R>r>0,ось +Z; major — диаметр центровой окружности, не наружный диаметр.

## torus-2

Источник: [examples/coverage-4-family2.json](../examples/coverage-4-family2.json), точный ID `torus-2`, suite `coverage-4-family2`.

Кольцевой элемент с круглым сечением трубки; вариант torus-2. Вход результата: {"major_diameter_mm":12,"minor_diameter_mm":2,"center_mm":[10,-20,30]}.

Входные параметры и опорные создаваемые сущности:

```json
{
  "parameters": {},
  "entities_and_steps": [
    {
      "step_key": "result",
      "operation": "create_torus",
      "args": {
        "major_diameter_mm": 12,
        "minor_diameter_mm": 2,
        "center_mm": [
          10,
          -20,
          30
        ]
      }
    }
  ]
}
```

Последовательность и назначение шагов:

- 1. result / create_torus: Создать кольцевую деталь по диаметрам центровой окружности и трубки.

Oracle status: `derived`. R=major_diameter_mm/2,r=minor_diameter_mm/2,C=center_mm; V=2π²Rr²; size=[2(R+r),2(R+r),2r]; min/max=C∓[R+r,R+r,r]; внутренний диаметр=2(R−r).

Область измерения: target:result; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём.

Плановые метрики и абсолютные допуски fixture (НЕ наблюдения):

```json
{
  "kind": "solid",
  "body_count": 1,
  "volume_mm3": 118.4352528130723,
  "min_mm": [
    3,
    -27,
    29
  ],
  "max_mm": [
    17,
    -13,
    31
  ],
  "size_mm": [
    14,
    14,
    2
  ],
  "tolerance_mm": 0.001,
  "tolerance_mm3": 0.002
}
```

Ограничения:

- Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.
- Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.
- R>r>0,ось +Z; major — диаметр центровой окружности, не наружный диаметр.

## revolve-front-z

Источник: [examples/coverage-4-family2.json](../examples/coverage-4-family2.json), точный ID `revolve-front-z`, suite `coverage-4-family2`.

Осесимметричная заготовка из прямоугольного радиального сечения вокруг Z; вариант revolve-front-z. Вход результата: {"axis_start_mm":[0,0,0],"axis_end_mm":[0,0,10],"angle_deg":360}.

Входные параметры и опорные создаваемые сущности:

```json
{
  "parameters": {},
  "entities_and_steps": [
    {
      "step_key": "profile",
      "operation": "create_rectangle_profile",
      "args": {
        "x_mm": 2,
        "y_mm": 7,
        "plane": "Front",
        "profile_translation_mm": [
          -1,
          0,
          3.5
        ]
      }
    },
    {
      "step_key": "result",
      "operation": "revolve_profile",
      "args": {
        "profile_ref": {
          "$step": "profile"
        },
        "axis_start_mm": [
          0,
          0,
          0
        ],
        "axis_end_mm": [
          0,
          0,
          10
        ],
        "angle_deg": 360
      }
    }
  ]
}
```

Последовательность и назначение шагов:

- 1. profile / create_rectangle_profile: Подготовить замкнутый прямоугольный контур в локальном базисе рабочей плоскости.
- 2. result / revolve_profile: Повернуть листовой профиль вокруг мировой оси на полный оборот.

Oracle status: `derived`. Для заданной области одна радиальная граница лежит на оси: R=profile.x_mm,H=profile.y_mm,V=πR²H. В кольцевом случае V=π(Rout²−Rin²)H. На Front данной сцены bbox=[−R,−R,0]..[R,R,H]; на Top данной сцены bbox=[−R,−H,−R]..[R,0,R]. Границы следуют из plane,profile_translation_mm и мировой оси.

Область измерения: target:result; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём.

Плановые метрики и абсолютные допуски fixture (НЕ наблюдения):

```json
{
  "kind": "solid",
  "body_count": 1,
  "volume_mm3": 87.96459430051421,
  "min_mm": [
    -2,
    -2,
    0
  ],
  "max_mm": [
    2,
    2,
    7
  ],
  "size_mm": [
    4,
    4,
    7
  ],
  "tolerance_mm": 0.001,
  "tolerance_mm3": 0.002
}
```

Ограничения:

- Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.
- Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.
- Только полный оборот360°. Маппинг локальных координат зависит от рабочей плоскости; область не пересекает ось внутренностью.

## revolve-top-y

Источник: [examples/coverage-4-family2.json](../examples/coverage-4-family2.json), точный ID `revolve-top-y`, suite `coverage-4-family2`.

Осесимметричная заготовка из прямоугольного радиального сечения вокруг Y; вариант revolve-top-y. Вход результата: {"axis_start_mm":[0,0,0],"axis_end_mm":[0,10,0],"angle_deg":360}.

Входные параметры и опорные создаваемые сущности:

```json
{
  "parameters": {},
  "entities_and_steps": [
    {
      "step_key": "profile",
      "operation": "create_rectangle_profile",
      "args": {
        "x_mm": 3,
        "y_mm": 11,
        "plane": "Top",
        "profile_translation_mm": [
          -1.5,
          -5.5,
          0
        ]
      }
    },
    {
      "step_key": "result",
      "operation": "revolve_profile",
      "args": {
        "profile_ref": {
          "$step": "profile"
        },
        "axis_start_mm": [
          0,
          0,
          0
        ],
        "axis_end_mm": [
          0,
          10,
          0
        ],
        "angle_deg": 360
      }
    }
  ]
}
```

Последовательность и назначение шагов:

- 1. profile / create_rectangle_profile: Подготовить замкнутый прямоугольный контур в локальном базисе рабочей плоскости.
- 2. result / revolve_profile: Повернуть листовой профиль вокруг мировой оси на полный оборот.

Oracle status: `derived`. Для заданной области одна радиальная граница лежит на оси: R=profile.x_mm,H=profile.y_mm,V=πR²H. В кольцевом случае V=π(Rout²−Rin²)H. На Front данной сцены bbox=[−R,−R,0]..[R,R,H]; на Top данной сцены bbox=[−R,−H,−R]..[R,0,R]. Границы следуют из plane,profile_translation_mm и мировой оси.

Область измерения: target:result; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём.

Плановые метрики и абсолютные допуски fixture (НЕ наблюдения):

```json
{
  "kind": "solid",
  "body_count": 1,
  "volume_mm3": 311.01767270538954,
  "min_mm": [
    -3,
    -11,
    -3
  ],
  "max_mm": [
    3,
    0,
    3
  ],
  "size_mm": [
    6,
    11,
    6
  ],
  "tolerance_mm": 0.001,
  "tolerance_mm3": 0.002
}
```

Ограничения:

- Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.
- Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.
- Только полный оборот360°. Маппинг локальных координат зависит от рабочей плоскости; область не пересекает ось внутренностью.

## sweep-z-1

Источник: [examples/coverage-4-family2.json](../examples/coverage-4-family2.json), точный ID `sweep-z-1`, suite `coverage-4-family2`.

Прямой круглый стержень между заданными мировыми точками; вариант sweep-z-1. Вход результата: {"path_points_mm":[[0,0,0],[0,0,12]]}.

Входные параметры и опорные создаваемые сущности:

```json
{
  "parameters": {},
  "entities_and_steps": [
    {
      "step_key": "profile",
      "operation": "create_circle_profile",
      "args": {
        "diameter_mm": 4,
        "plane": "Top",
        "profile_translation_mm": [
          0,
          0,
          0
        ]
      }
    },
    {
      "step_key": "result",
      "operation": "sweep_profile",
      "args": {
        "profile_ref": {
          "$step": "profile"
        },
        "path_points_mm": [
          [
            0,
            0,
            0
          ],
          [
            0,
            0,
            12
          ]
        ]
      }
    }
  ]
}
```

Последовательность и назначение шагов:

- 1. profile / create_circle_profile: Подготовить круговое листовое сечение в заданной плоскости и положении.
- 2. result / sweep_profile: Перенести сечение вдоль прямой направляющей с постоянной площадью сечения.

Oracle status: `derived`. r=profile.diameter_mm/2,P0=path_points_mm[0],P1=path_points_mm[1]; L=||P1−P0||,V=πr²L. Здесь P1−P0=(0,0,L),bbox=[P0x−r,P0y−r,P0z]..[P0x+r,P0y+r,P1z].

Область измерения: target:result; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём.

Плановые метрики и абсолютные допуски fixture (НЕ наблюдения):

```json
{
  "kind": "solid",
  "body_count": 1,
  "volume_mm3": 150.79644737231007,
  "min_mm": [
    -2,
    -2,
    0
  ],
  "max_mm": [
    2,
    2,
    12
  ],
  "size_mm": [
    4,
    4,
    12
  ],
  "tolerance_mm": 0.001,
  "tolerance_mm3": 0.002
}
```

Ограничения:

- Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.
- Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.
- Профиль перпендикулярен пути и находится в начале. Криволинейный путь и самопересечения этим эталоном не покрыты.

## sweep-z-2

Источник: [examples/coverage-4-family2.json](../examples/coverage-4-family2.json), точный ID `sweep-z-2`, suite `coverage-4-family2`.

Прямой круглый стержень между заданными мировыми точками; вариант sweep-z-2. Вход результата: {"path_points_mm":[[10,-20,30],[10,-20,37]]}.

Входные параметры и опорные создаваемые сущности:

```json
{
  "parameters": {},
  "entities_and_steps": [
    {
      "step_key": "profile",
      "operation": "create_circle_profile",
      "args": {
        "diameter_mm": 2,
        "plane": "Top",
        "profile_translation_mm": [
          10,
          -20,
          30
        ]
      }
    },
    {
      "step_key": "result",
      "operation": "sweep_profile",
      "args": {
        "profile_ref": {
          "$step": "profile"
        },
        "path_points_mm": [
          [
            10,
            -20,
            30
          ],
          [
            10,
            -20,
            37
          ]
        ]
      }
    }
  ]
}
```

Последовательность и назначение шагов:

- 1. profile / create_circle_profile: Подготовить круговое листовое сечение в заданной плоскости и положении.
- 2. result / sweep_profile: Перенести сечение вдоль прямой направляющей с постоянной площадью сечения.

Oracle status: `derived`. r=profile.diameter_mm/2,P0=path_points_mm[0],P1=path_points_mm[1]; L=||P1−P0||,V=πr²L. Здесь P1−P0=(0,0,L),bbox=[P0x−r,P0y−r,P0z]..[P0x+r,P0y+r,P1z].

Область измерения: target:result; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём.

Плановые метрики и абсолютные допуски fixture (НЕ наблюдения):

```json
{
  "kind": "solid",
  "body_count": 1,
  "volume_mm3": 21.991148575128552,
  "min_mm": [
    9,
    -21,
    30
  ],
  "max_mm": [
    11,
    -19,
    37
  ],
  "size_mm": [
    2,
    2,
    7
  ],
  "tolerance_mm": 0.001,
  "tolerance_mm3": 0.002
}
```

Ограничения:

- Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.
- Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.
- Профиль перпендикулярен пути и находится в начале. Криволинейный путь и самопересечения этим эталоном не покрыты.

## loft-circles-1

Источник: [examples/coverage-4-family2.json](../examples/coverage-4-family2.json), точный ID `loft-circles-1`, suite `coverage-4-family2`.

Прямой переход между соосными круглыми сечениями; вариант loft-circles-1. Вход результата: {}.

Входные параметры и опорные создаваемые сущности:

```json
{
  "parameters": {},
  "entities_and_steps": [
    {
      "step_key": "lower",
      "operation": "create_circle_profile",
      "args": {
        "diameter_mm": 4,
        "plane": "Top",
        "profile_translation_mm": [
          0,
          0,
          0
        ]
      }
    },
    {
      "step_key": "upper",
      "operation": "create_circle_profile",
      "args": {
        "diameter_mm": 10,
        "plane": "Top",
        "profile_translation_mm": [
          0,
          0,
          12
        ]
      }
    },
    {
      "step_key": "result",
      "operation": "loft_profiles",
      "args": {
        "profile_refs": [
          {
            "$step": "lower"
          },
          {
            "$step": "upper"
          }
        ]
      }
    }
  ]
}
```

Последовательность и назначение шагов:

- 1. lower / create_circle_profile: Подготовить круговое листовое сечение в заданной плоскости и положении.
- 2. upper / create_circle_profile: Подготовить круговое листовое сечение в заданной плоскости и положении.
- 3. result / loft_profiles: Соединить два сечения линейным переходом с учётом размеров и расстояния.

Oracle status: `derived`. r0=lower.diameter_mm/2,r1=upper.diameter_mm/2,h=|upper.profile_translation_mm[2]−lower.profile_translation_mm[2]|; V=πh(r0²+r0r1+r1²)/3=π∫₀ʰ[r0+(r1−r0)z/h]²dz; bboxXY=Cxy±max(r0,r1),Z от центра нижнего до центра верхнего круга. Для НЕгомотетичных прямоугольников иной эталон: V=h∫₀¹(a0+Δa·t)(b0+Δb·t)dt=h[a0b0+(a0Δb+b0Δa)/2+ΔaΔb/3].

Область измерения: target:result; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём.

Плановые метрики и абсолютные допуски fixture (НЕ наблюдения):

```json
{
  "kind": "solid",
  "body_count": 1,
  "volume_mm3": 490.0884539600077,
  "min_mm": [
    -5,
    -5,
    0
  ],
  "max_mm": [
    5,
    5,
    12
  ],
  "size_mm": [
    10,
    10,
    12
  ],
  "tolerance_mm": 0.001,
  "tolerance_mm3": 0.002
}
```

Ограничения:

- Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.
- Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.
- В этой сцене именно круги; прямоугольный integral приведён для различения, не подменяет входные сущности. Нужны соосность и параллельность.

## loft-circles-2

Источник: [examples/coverage-4-family2.json](../examples/coverage-4-family2.json), точный ID `loft-circles-2`, suite `coverage-4-family2`.

Прямой переход между соосными круглыми сечениями; вариант loft-circles-2. Вход результата: {}.

Входные параметры и опорные создаваемые сущности:

```json
{
  "parameters": {},
  "entities_and_steps": [
    {
      "step_key": "lower",
      "operation": "create_circle_profile",
      "args": {
        "diameter_mm": 2,
        "plane": "Top",
        "profile_translation_mm": [
          10,
          -20,
          30
        ]
      }
    },
    {
      "step_key": "upper",
      "operation": "create_circle_profile",
      "args": {
        "diameter_mm": 6,
        "plane": "Top",
        "profile_translation_mm": [
          10,
          -20,
          37
        ]
      }
    },
    {
      "step_key": "result",
      "operation": "loft_profiles",
      "args": {
        "profile_refs": [
          {
            "$step": "lower"
          },
          {
            "$step": "upper"
          }
        ]
      }
    }
  ]
}
```

Последовательность и назначение шагов:

- 1. lower / create_circle_profile: Подготовить круговое листовое сечение в заданной плоскости и положении.
- 2. upper / create_circle_profile: Подготовить круговое листовое сечение в заданной плоскости и положении.
- 3. result / loft_profiles: Соединить два сечения линейным переходом с учётом размеров и расстояния.

Oracle status: `derived`. r0=lower.diameter_mm/2,r1=upper.diameter_mm/2,h=|upper.profile_translation_mm[2]−lower.profile_translation_mm[2]|; V=πh(r0²+r0r1+r1²)/3=π∫₀ʰ[r0+(r1−r0)z/h]²dz; bboxXY=Cxy±max(r0,r1),Z от центра нижнего до центра верхнего круга. Для НЕгомотетичных прямоугольников иной эталон: V=h∫₀¹(a0+Δa·t)(b0+Δb·t)dt=h[a0b0+(a0Δb+b0Δa)/2+ΔaΔb/3].

Область измерения: target:result; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём.

Плановые метрики и абсолютные допуски fixture (НЕ наблюдения):

```json
{
  "kind": "solid",
  "body_count": 1,
  "volume_mm3": 95.29497715889039,
  "min_mm": [
    7,
    -23,
    30
  ],
  "max_mm": [
    13,
    -17,
    37
  ],
  "size_mm": [
    6,
    6,
    7
  ],
  "tolerance_mm": 0.001,
  "tolerance_mm3": 0.002
}
```

Ограничения:

- Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.
- Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.
- В этой сцене именно круги; прямоугольный integral приведён для различения, не подменяет входные сущности. Нужны соосность и параллельность.

## path-straight-xy

Источник: [examples/coverage-5-family3.json](../examples/coverage-5-family3.json), точный ID `path-straight-xy`, suite `coverage-5-family3`.

Прямая направляющая с независимым контролем длины; вариант path-straight-xy. Вход результата: {"points_mm":[[0,0,0],[3,4,0]]}.

Входные параметры и опорные создаваемые сущности:

```json
{
  "parameters": {},
  "entities_and_steps": [
    {
      "step_key": "result",
      "operation": "create_polyline_path",
      "args": {
        "points_mm": [
          [
            0,
            0,
            0
          ],
          [
            3,
            4,
            0
          ]
        ]
      }
    }
  ]
}
```

Последовательность и назначение шагов:

- 1. result / create_polyline_path: Построить открытую цепь прямых сегментов по порядку мировых точек.

Oracle status: `derived`. Pi=points_mm[i]; L=Σi||P(i+1)−Pi||; bbox_j=[min_i Pij,max_i Pij]. Последнюю точку не соединять с первой. Одна связная открытая цепь даёт один wire, не solid.

Область измерения: target:result; метрики узла/опоры/wire/surface,solid-объём неприменим.

Плановые метрики и абсолютные допуски fixture (НЕ наблюдения):

```json
{
  "kind": "curve",
  "wire_count": 1,
  "length_mm": 5,
  "min_mm": [
    0,
    0,
    0
  ],
  "max_mm": [
    3,
    4,
    0
  ],
  "size_mm": [
    3,
    4,
    0
  ],
  "tolerance_mm": 0.001
}
```

Ограничения:

- Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.
- Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.

## path-bent-translated

Источник: [examples/coverage-5-family3.json](../examples/coverage-5-family3.json), точный ID `path-bent-translated`, suite `coverage-5-family3`.

Ломаная направляющая с независимым контролем длины; вариант path-bent-translated. Вход результата: {"points_mm":[[10,-20,30],[13,-20,30],[13,-16,30]]}.

Входные параметры и опорные создаваемые сущности:

```json
{
  "parameters": {},
  "entities_and_steps": [
    {
      "step_key": "result",
      "operation": "create_polyline_path",
      "args": {
        "points_mm": [
          [
            10,
            -20,
            30
          ],
          [
            13,
            -20,
            30
          ],
          [
            13,
            -16,
            30
          ]
        ]
      }
    }
  ]
}
```

Последовательность и назначение шагов:

- 1. result / create_polyline_path: Построить открытую цепь прямых сегментов по порядку мировых точек.

Oracle status: `derived`. Pi=points_mm[i]; L=Σi||P(i+1)−Pi||; bbox_j=[min_i Pij,max_i Pij]. Последнюю точку не соединять с первой. Одна связная открытая цепь даёт один wire, не solid.

Область измерения: target:result; метрики узла/опоры/wire/surface,solid-объём неприменим.

Плановые метрики и абсолютные допуски fixture (НЕ наблюдения):

```json
{
  "kind": "curve",
  "wire_count": 1,
  "length_mm": 7,
  "min_mm": [
    10,
    -20,
    30
  ],
  "max_mm": [
    13,
    -16,
    30
  ],
  "size_mm": [
    3,
    4,
    0
  ],
  "tolerance_mm": 0.001
}
```

Ограничения:

- Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.
- Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.

## lcs-plane-offset-positive

Источник: [examples/coverage-5-family3.json](../examples/coverage-5-family3.json), точный ID `lcs-plane-offset-positive`, suite `coverage-5-family3`.

Рабочая плоскость с управляемым отступом от ЛСК; вариант lcs-plane-offset-positive. Вход результата: {"orientation":"XY","offset_mm":5}.

Входные параметры и опорные создаваемые сущности:

```json
{
  "parameters": {},
  "entities_and_steps": [
    {
      "step_key": "frame",
      "operation": "create_points_lcs",
      "args": {
        "origin_mm": [
          1,
          2,
          3
        ],
        "x_point_mm": [
          11,
          2,
          3
        ],
        "y_point_mm": [
          1,
          12,
          3
        ]
      }
    },
    {
      "step_key": "result",
      "operation": "create_lcs_plane",
      "args": {
        "lcs_ref": {
          "$step": "frame"
        },
        "orientation": "XY",
        "offset_mm": 5
      }
    }
  ]
}
```

Последовательность и назначение шагов:

- 1. frame / create_points_lcs: Задать начало и базис ЛСК через три мировые точки.
- 2. result / create_lcs_plane: Получить XY-плоскость ЛСК со знаковым отступом вдоль нормали.

Oracle status: `derived`. O=origin_mm; ex=normalize(x_point_mm−O); ez=normalize(ex×(y_point_mm−O)); ey=ez×ex. Для ЛСК: origin=O,оси ex,ey,ez. Для XY-плоскости: O_plane=O+offset_mm·ez,normal=ez,axis_x=ex.

Область измерения: target:result; метрики узла/опоры/wire/surface,solid-объём неприменим.

Плановые метрики и абсолютные допуски fixture (НЕ наблюдения):

```json
{
  "kind": "plane",
  "normal": [
    0,
    0,
    1
  ],
  "origin_mm": [
    1,
    2,
    8
  ],
  "axis_x": [
    1,
    0,
    0
  ],
  "tolerance_mm": 0.001,
  "tolerance_direction": 0.000001
}
```

Ограничения:

- Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.
- Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.
- Точки должны быть различными и неколлинеарными. Смещение по нормали ЛСК не обязательно совпадает с мировой Z.

## lcs-plane-rotated-offset-negative

Источник: [examples/coverage-5-family3.json](../examples/coverage-5-family3.json), точный ID `lcs-plane-rotated-offset-negative`, suite `coverage-5-family3`.

Рабочая плоскость с управляемым отступом от ЛСК; вариант lcs-plane-rotated-offset-negative. Вход результата: {"orientation":"XY","offset_mm":-2}.

Входные параметры и опорные создаваемые сущности:

```json
{
  "parameters": {},
  "entities_and_steps": [
    {
      "step_key": "frame",
      "operation": "create_points_lcs",
      "args": {
        "origin_mm": [
          10,
          -20,
          30
        ],
        "x_point_mm": [
          10,
          -10,
          30
        ],
        "y_point_mm": [
          0,
          -20,
          30
        ]
      }
    },
    {
      "step_key": "result",
      "operation": "create_lcs_plane",
      "args": {
        "lcs_ref": {
          "$step": "frame"
        },
        "orientation": "XY",
        "offset_mm": -2
      }
    }
  ]
}
```

Последовательность и назначение шагов:

- 1. frame / create_points_lcs: Задать начало и базис ЛСК через три мировые точки.
- 2. result / create_lcs_plane: Получить XY-плоскость ЛСК со знаковым отступом вдоль нормали.

Oracle status: `derived`. O=origin_mm; ex=normalize(x_point_mm−O); ez=normalize(ex×(y_point_mm−O)); ey=ez×ex. Для ЛСК: origin=O,оси ex,ey,ez. Для XY-плоскости: O_plane=O+offset_mm·ez,normal=ez,axis_x=ex.

Область измерения: target:result; метрики узла/опоры/wire/surface,solid-объём неприменим.

Плановые метрики и абсолютные допуски fixture (НЕ наблюдения):

```json
{
  "kind": "plane",
  "normal": [
    0,
    0,
    1
  ],
  "origin_mm": [
    10,
    -20,
    28
  ],
  "axis_x": [
    0,
    1,
    0
  ],
  "tolerance_mm": 0.001,
  "tolerance_direction": 0.000001
}
```

Ограничения:

- Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.
- Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.
- Точки должны быть различными и неколлинеарными. Смещение по нормали ЛСК не обязательно совпадает с мировой Z.

## sheet-straight-x-extrude-z

Источник: [examples/coverage-5-family3.json](../examples/coverage-5-family3.json), точный ID `sheet-straight-x-extrude-z`, suite `coverage-5-family3`.

Листовая стенка выдавливанием прямого отрезка; вариант sheet-straight-x-extrude-z. Вход результата: {"axis_start_mm":[0,0,0],"axis_end_mm":[0,0,1],"depth_mm":4}.

Входные параметры и опорные создаваемые сущности:

```json
{
  "parameters": {},
  "entities_and_steps": [
    {
      "step_key": "path",
      "operation": "create_polyline_path",
      "args": {
        "points_mm": [
          [
            0,
            0,
            0
          ],
          [
            5,
            0,
            0
          ]
        ]
      }
    },
    {
      "step_key": "result",
      "operation": "extrude_curve_surface",
      "args": {
        "path_ref": {
          "$step": "path"
        },
        "axis_start_mm": [
          0,
          0,
          0
        ],
        "axis_end_mm": [
          0,
          0,
          1
        ],
        "depth_mm": 4
      }
    }
  ]
}
```

Последовательность и назначение шагов:

- 1. path / create_polyline_path: Построить открытую цепь прямых сегментов по порядку мировых точек.
- 2. result / extrude_curve_surface: Протянуть открытую кривую вдоль явного направления и получить поверхность, а не тонкий solid.

Oracle status: `derived`. v=P1−P0 по points_mm пути,d=normalize(axis_end_mm−axis_start_mm),H=depth_mm; A=H·||v×d||. Здесь v⊥d,поэтому A=H·||v||. Bbox — экстремумы P0,P1,P0+Hd,P1+Hd. Solid-объём отсутствует.

Область измерения: target:result; метрики узла/опоры/wire/surface,solid-объём неприменим.

Плановые метрики и абсолютные допуски fixture (НЕ наблюдения):

```json
{
  "kind": "surface",
  "surface_count": 1,
  "area_mm2": 20,
  "min_mm": [
    0,
    0,
    0
  ],
  "max_mm": [
    5,
    0,
    4
  ],
  "size_mm": [
    5,
    0,
    4
  ],
  "tolerance_mm": 0.001,
  "tolerance_mm2": 0.002
}
```

Ограничения:

- Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.
- Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.
- Четыре угла описывают только один прямой сегмент. Для ломаной суммировать площади по сегментам и проверять наложения.

## sheet-diagonal-translated-extrude-z

Источник: [examples/coverage-5-family3.json](../examples/coverage-5-family3.json), точный ID `sheet-diagonal-translated-extrude-z`, suite `coverage-5-family3`.

Листовая стенка выдавливанием диагонального отрезка; вариант sheet-diagonal-translated-extrude-z. Вход результата: {"axis_start_mm":[10,-20,30],"axis_end_mm":[10,-20,31],"depth_mm":2}.

Входные параметры и опорные создаваемые сущности:

```json
{
  "parameters": {},
  "entities_and_steps": [
    {
      "step_key": "path",
      "operation": "create_polyline_path",
      "args": {
        "points_mm": [
          [
            10,
            -20,
            30
          ],
          [
            13,
            -16,
            30
          ]
        ]
      }
    },
    {
      "step_key": "result",
      "operation": "extrude_curve_surface",
      "args": {
        "path_ref": {
          "$step": "path"
        },
        "axis_start_mm": [
          10,
          -20,
          30
        ],
        "axis_end_mm": [
          10,
          -20,
          31
        ],
        "depth_mm": 2
      }
    }
  ]
}
```

Последовательность и назначение шагов:

- 1. path / create_polyline_path: Построить открытую цепь прямых сегментов по порядку мировых точек.
- 2. result / extrude_curve_surface: Протянуть открытую кривую вдоль явного направления и получить поверхность, а не тонкий solid.

Oracle status: `derived`. v=P1−P0 по points_mm пути,d=normalize(axis_end_mm−axis_start_mm),H=depth_mm; A=H·||v×d||. Здесь v⊥d,поэтому A=H·||v||. Bbox — экстремумы P0,P1,P0+Hd,P1+Hd. Solid-объём отсутствует.

Область измерения: target:result; метрики узла/опоры/wire/surface,solid-объём неприменим.

Плановые метрики и абсолютные допуски fixture (НЕ наблюдения):

```json
{
  "kind": "surface",
  "surface_count": 1,
  "area_mm2": 10,
  "min_mm": [
    10,
    -20,
    30
  ],
  "max_mm": [
    13,
    -16,
    32
  ],
  "size_mm": [
    3,
    4,
    2
  ],
  "tolerance_mm": 0.001,
  "tolerance_mm2": 0.002
}
```

Ограничения:

- Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.
- Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.
- Четыре угла описывают только один прямой сегмент. Для ломаной суммировать площади по сегментам и проверять наложения.

## helical-right-z-r4-p1-n5

Источник: [examples/coverage-6-helical.json](../examples/coverage-6-helical.json), точный ID `helical-right-z-r4-p1-n5`, suite `coverage-6-helical`.

Самостоятельный физический винтовой виток с треугольным сечением; вариант helical-right-z-r4-p1-n5. Вход результата: {"points_mm":[[-0.3,-0.3],[0.3,0],[-0.3,0.3]],"radius_mm":4,"pitch_mm":1,"turns":5,"sections_per_turn":96,"handedness":"right","origin_mm":[0,0,0],"axis":"Z","initial_phase_deg":180,"max_sampled_deviation_mm":0.002}.

Входные параметры и опорные создаваемые сущности:

```json
{
  "parameters": {},
  "entities_and_steps": [
    {
      "step_key": "helix",
      "operation": "create_helical_sweep",
      "args": {
        "name": "owned_helix",
        "points_mm": [
          [
            -0.3,
            -0.3
          ],
          [
            0.3,
            0
          ],
          [
            -0.3,
            0.3
          ]
        ],
        "radius_mm": 4,
        "pitch_mm": 1,
        "turns": 5,
        "sections_per_turn": 96,
        "handedness": "right",
        "origin_mm": [
          0,
          0,
          0
        ],
        "axis": "Z",
        "initial_phase_deg": 180,
        "max_sampled_deviation_mm": 0.002
      }
    }
  ]
}
```

Последовательность и назначение шагов:

- 1. helix / create_helical_sweep: Интерполировать непрерывный физический виток по сечениям; плотность влияет на приближение.

Oracle status: `derived`. ri=radius_mm+points_mm[i][0],zi=points_mm[i][1]; ci=ri·z(i+1)−r(i+1)·zi; A=|Σci|/2; r_centroid=Σ(ri+r(i+1))ci/(3Σci). Номинальный объём идеальной винтовой протяжки V_nom=A·r_centroid·2π·turns. Номинальная длина спирали вершины Li=turns·√((2πri)²+pitch_mm²); осевой ход=pitch_mm·turns. Фаза и рука определяют ориентацию/знак хода, не модуль объёма.

Область измерения: target:helix; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём.

Плановые метрики и абсолютные допуски fixture (НЕ наблюдения):

```json
{
  "kind": "helical_solid",
  "body_count": 1,
  "volume_mm3": 22.0539804282,
  "tolerance_mm3": 0.002,
  "construction": {
    "name": "owned_helix",
    "points_mm": [
      [
        -0.3,
        -0.3
      ],
      [
        0.3,
        0
      ],
      [
        -0.3,
        0.3
      ]
    ],
    "radius_mm": 4,
    "pitch_mm": 1,
    "turns": 5,
    "sections_per_turn": 96,
    "handedness": "right",
    "origin_mm": [
      0,
      0,
      0
    ],
    "axis": "Z",
    "initial_phase_deg": 180,
    "max_sampled_deviation_mm": 0.002
  }
}
```

Ограничения:

- Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.
- Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.
- Это nominal-эталон, не точная формула объёма интерполированного BRep. Проверять sampled deviation, знак хода и покрытие всех вершин; выборка не даёт глобального error bound. Виток не является готовой метрической резьбой.

## shell-inward-closed-l10

Источник: [examples/coverage-7-family4.json](../examples/coverage-7-family4.json), точный ID `shell-inward-closed-l10`, suite `coverage-7-family4`.

Закрытый полый корпус с внутренней полостью; вариант shell-inward-closed-l10. Вход результата: {"thickness_mm":1,"side":"inward"}.

Входные параметры и опорные создаваемые сущности:

```json
{
  "parameters": {},
  "entities_and_steps": [
    {
      "step_key": "source",
      "operation": "create_block",
      "args": {
        "x_mm": 10,
        "y_mm": 10,
        "z_mm": 10,
        "center_mm": [
          0,
          0,
          0
        ],
        "name": "source_cube"
      }
    },
    {
      "step_key": "result",
      "operation": "shell_body",
      "args": {
        "target_ref": {
          "$step": "source"
        },
        "thickness_mm": 1,
        "side": "inward"
      }
    }
  ]
}
```

Последовательность и назначение шагов:

- 1. source / create_block: Создать материальную прямоугольную заготовку заданных полных размеров.
- 2. result / shell_body: Сместить стенки внутрь или наружу; при удалении верхней грани открыть полость.

Oracle status: `derived`. L=source.x_mm=source.y_mm=source.z_mm,t=thickness_mm,C=source.center_mm; V=L³−(L−2t)³; min/max=C∓[L/2,L/2,L/2],size=[L,L,L].

Область измерения: target:result; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём.

Плановые метрики и абсолютные допуски fixture (НЕ наблюдения):

```json
{
  "body_count": 1,
  "volume_mm3": 488,
  "min_mm": [
    -5,
    -5,
    -5
  ],
  "max_mm": [
    5,
    5,
    5
  ],
  "size_mm": [
    10,
    10,
    10
  ],
  "tolerance_mm": 0.001,
  "tolerance_mm3": 0.003,
  "native_body_check_clean": true
}
```

Ограничения:

- Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.
- Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.
- Удаляется именно Z=max грань. Inward требует0<2t<L. Наружный эталон предполагает плоское продолжение стенок без скруглённых offset-углов. Перенос центра не меняет объём.

## shell-inward-top-open-l10

Источник: [examples/coverage-7-family4.json](../examples/coverage-7-family4.json), точный ID `shell-inward-top-open-l10`, suite `coverage-7-family4`.

Корпус-стакан с верхним входом с внутренней полостью; вариант shell-inward-top-open-l10. Вход результата: {"thickness_mm":1,"side":"inward"}.

Входные параметры и опорные создаваемые сущности:

```json
{
  "parameters": {},
  "entities_and_steps": [
    {
      "step_key": "source",
      "operation": "create_block",
      "args": {
        "x_mm": 10,
        "y_mm": 10,
        "z_mm": 10,
        "center_mm": [
          0,
          0,
          0
        ],
        "name": "source_cube"
      }
    },
    {
      "step_key": "top",
      "operation": "tflex_list_faces",
      "args": {
        "target_ref": {
          "$step": "source"
        }
      },
      "selector": {
        "planes": [
          {
            "axis": "Z",
            "side": "max"
          }
        ],
        "expected_count": 1,
        "tolerance_mm": 0.001
      }
    },
    {
      "step_key": "result",
      "operation": "shell_body",
      "args": {
        "target_ref": {
          "$step": "source"
        },
        "thickness_mm": 1,
        "side": "inward",
        "remove_face_refs": [
          {
            "$query": "top"
          }
        ]
      }
    }
  ]
}
```

Последовательность и назначение шагов:

- 1. source / create_block: Создать материальную прямоугольную заготовку заданных полных размеров.
- 2. top / tflex_list_faces: Найти реальные грани по геометрическому selector; не копировать условные индексы.
- 3. result / shell_body: Сместить стенки внутрь или наружу; при удалении верхней грани открыть полость.

Oracle status: `derived`. L=source.x_mm=source.y_mm=source.z_mm,t=thickness_mm,C=source.center_mm; V=L³−(L−2t)²(L−t); min/max=C∓[L/2,L/2,L/2],size=[L,L,L].

Область измерения: target:result; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём.

Плановые метрики и абсолютные допуски fixture (НЕ наблюдения):

```json
{
  "body_count": 1,
  "volume_mm3": 424,
  "min_mm": [
    -5,
    -5,
    -5
  ],
  "max_mm": [
    5,
    5,
    5
  ],
  "size_mm": [
    10,
    10,
    10
  ],
  "tolerance_mm": 0.001,
  "tolerance_mm3": 0.003,
  "native_body_check_clean": true
}
```

Ограничения:

- Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.
- Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.
- Удаляется именно Z=max грань. Inward требует0<2t<L. Наружный эталон предполагает плоское продолжение стенок без скруглённых offset-углов. Перенос центра не меняет объём.

## shell-outward-closed-l10

Источник: [examples/coverage-7-family4.json](../examples/coverage-7-family4.json), точный ID `shell-outward-closed-l10`, suite `coverage-7-family4`.

Закрытый полый корпус с наружным наращиванием стенок; вариант shell-outward-closed-l10. Вход результата: {"thickness_mm":1,"side":"outward"}.

Входные параметры и опорные создаваемые сущности:

```json
{
  "parameters": {},
  "entities_and_steps": [
    {
      "step_key": "source",
      "operation": "create_block",
      "args": {
        "x_mm": 10,
        "y_mm": 10,
        "z_mm": 10,
        "center_mm": [
          0,
          0,
          0
        ],
        "name": "source_cube"
      }
    },
    {
      "step_key": "result",
      "operation": "shell_body",
      "args": {
        "target_ref": {
          "$step": "source"
        },
        "thickness_mm": 1,
        "side": "outward"
      }
    }
  ]
}
```

Последовательность и назначение шагов:

- 1. source / create_block: Создать материальную прямоугольную заготовку заданных полных размеров.
- 2. result / shell_body: Сместить стенки внутрь или наружу; при удалении верхней грани открыть полость.

Oracle status: `derived`. L=source.x_mm=source.y_mm=source.z_mm,t=thickness_mm,C=source.center_mm; V=(L+2t)³−L³; min/max=C∓[L/2+t,L/2+t,L/2+t],size=[L+2t,L+2t,L+2t].

Область измерения: target:result; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём.

Плановые метрики и абсолютные допуски fixture (НЕ наблюдения):

```json
{
  "body_count": 1,
  "volume_mm3": 728,
  "min_mm": [
    -6,
    -6,
    -6
  ],
  "max_mm": [
    6,
    6,
    6
  ],
  "size_mm": [
    12,
    12,
    12
  ],
  "tolerance_mm": 0.001,
  "tolerance_mm3": 0.003,
  "native_body_check_clean": true
}
```

Ограничения:

- Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.
- Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.
- Удаляется именно Z=max грань. Inward требует0<2t<L. Наружный эталон предполагает плоское продолжение стенок без скруглённых offset-углов. Перенос центра не меняет объём.

## shell-outward-top-open-l10

Источник: [examples/coverage-7-family4.json](../examples/coverage-7-family4.json), точный ID `shell-outward-top-open-l10`, suite `coverage-7-family4`.

Корпус-стакан с верхним входом с наружным наращиванием стенок; вариант shell-outward-top-open-l10. Вход результата: {"thickness_mm":1,"side":"outward"}.

Входные параметры и опорные создаваемые сущности:

```json
{
  "parameters": {},
  "entities_and_steps": [
    {
      "step_key": "source",
      "operation": "create_block",
      "args": {
        "x_mm": 10,
        "y_mm": 10,
        "z_mm": 10,
        "center_mm": [
          0,
          0,
          0
        ],
        "name": "source_cube"
      }
    },
    {
      "step_key": "top",
      "operation": "tflex_list_faces",
      "args": {
        "target_ref": {
          "$step": "source"
        }
      },
      "selector": {
        "planes": [
          {
            "axis": "Z",
            "side": "max"
          }
        ],
        "expected_count": 1,
        "tolerance_mm": 0.001
      }
    },
    {
      "step_key": "result",
      "operation": "shell_body",
      "args": {
        "target_ref": {
          "$step": "source"
        },
        "thickness_mm": 1,
        "side": "outward",
        "remove_face_refs": [
          {
            "$query": "top"
          }
        ]
      }
    }
  ]
}
```

Последовательность и назначение шагов:

- 1. source / create_block: Создать материальную прямоугольную заготовку заданных полных размеров.
- 2. top / tflex_list_faces: Найти реальные грани по геометрическому selector; не копировать условные индексы.
- 3. result / shell_body: Сместить стенки внутрь или наружу; при удалении верхней грани открыть полость.

Oracle status: `derived`. L=source.x_mm=source.y_mm=source.z_mm,t=thickness_mm,C=source.center_mm; V=(L+2t)²(L+t)−L³; min=C−[L/2+t,L/2+t,L/2+t],max=C+[L/2+t,L/2+t,L/2],size=[L+2t,L+2t,L+t].

Область измерения: target:result; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём.

Плановые метрики и абсолютные допуски fixture (НЕ наблюдения):

```json
{
  "body_count": 1,
  "volume_mm3": 584,
  "min_mm": [
    -6,
    -6,
    -6
  ],
  "max_mm": [
    6,
    6,
    5
  ],
  "size_mm": [
    12,
    12,
    11
  ],
  "tolerance_mm": 0.001,
  "tolerance_mm3": 0.003,
  "native_body_check_clean": true
}
```

Ограничения:

- Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.
- Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.
- Удаляется именно Z=max грань. Inward требует0<2t<L. Наружный эталон предполагает плоское продолжение стенок без скруглённых offset-углов. Перенос центра не меняет объём.

## shell-inward-closed-l6-translated

Источник: [examples/coverage-7-family4.json](../examples/coverage-7-family4.json), точный ID `shell-inward-closed-l6-translated`, suite `coverage-7-family4`.

Закрытый полый корпус с внутренней полостью; вариант shell-inward-closed-l6-translated. Вход результата: {"thickness_mm":0.5,"side":"inward"}.

Входные параметры и опорные создаваемые сущности:

```json
{
  "parameters": {},
  "entities_and_steps": [
    {
      "step_key": "source",
      "operation": "create_block",
      "args": {
        "x_mm": 6,
        "y_mm": 6,
        "z_mm": 6,
        "center_mm": [
          10,
          -20,
          30
        ],
        "name": "source_cube"
      }
    },
    {
      "step_key": "result",
      "operation": "shell_body",
      "args": {
        "target_ref": {
          "$step": "source"
        },
        "thickness_mm": 0.5,
        "side": "inward"
      }
    }
  ]
}
```

Последовательность и назначение шагов:

- 1. source / create_block: Создать материальную прямоугольную заготовку заданных полных размеров.
- 2. result / shell_body: Сместить стенки внутрь или наружу; при удалении верхней грани открыть полость.

Oracle status: `derived`. L=source.x_mm=source.y_mm=source.z_mm,t=thickness_mm,C=source.center_mm; V=L³−(L−2t)³; min/max=C∓[L/2,L/2,L/2],size=[L,L,L].

Область измерения: target:result; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём.

Плановые метрики и абсолютные допуски fixture (НЕ наблюдения):

```json
{
  "body_count": 1,
  "volume_mm3": 91,
  "min_mm": [
    7,
    -23,
    27
  ],
  "max_mm": [
    13,
    -17,
    33
  ],
  "size_mm": [
    6,
    6,
    6
  ],
  "tolerance_mm": 0.001,
  "tolerance_mm3": 0.003,
  "native_body_check_clean": true
}
```

Ограничения:

- Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.
- Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.
- Удаляется именно Z=max грань. Inward требует0<2t<L. Наружный эталон предполагает плоское продолжение стенок без скруглённых offset-углов. Перенос центра не меняет объём.

## shell-inward-top-open-l6-translated

Источник: [examples/coverage-7-family4.json](../examples/coverage-7-family4.json), точный ID `shell-inward-top-open-l6-translated`, suite `coverage-7-family4`.

Корпус-стакан с верхним входом с внутренней полостью; вариант shell-inward-top-open-l6-translated. Вход результата: {"thickness_mm":0.5,"side":"inward"}.

Входные параметры и опорные создаваемые сущности:

```json
{
  "parameters": {},
  "entities_and_steps": [
    {
      "step_key": "source",
      "operation": "create_block",
      "args": {
        "x_mm": 6,
        "y_mm": 6,
        "z_mm": 6,
        "center_mm": [
          10,
          -20,
          30
        ],
        "name": "source_cube"
      }
    },
    {
      "step_key": "top",
      "operation": "tflex_list_faces",
      "args": {
        "target_ref": {
          "$step": "source"
        }
      },
      "selector": {
        "planes": [
          {
            "axis": "Z",
            "side": "max"
          }
        ],
        "expected_count": 1,
        "tolerance_mm": 0.001
      }
    },
    {
      "step_key": "result",
      "operation": "shell_body",
      "args": {
        "target_ref": {
          "$step": "source"
        },
        "thickness_mm": 0.5,
        "side": "inward",
        "remove_face_refs": [
          {
            "$query": "top"
          }
        ]
      }
    }
  ]
}
```

Последовательность и назначение шагов:

- 1. source / create_block: Создать материальную прямоугольную заготовку заданных полных размеров.
- 2. top / tflex_list_faces: Найти реальные грани по геометрическому selector; не копировать условные индексы.
- 3. result / shell_body: Сместить стенки внутрь или наружу; при удалении верхней грани открыть полость.

Oracle status: `derived`. L=source.x_mm=source.y_mm=source.z_mm,t=thickness_mm,C=source.center_mm; V=L³−(L−2t)²(L−t); min/max=C∓[L/2,L/2,L/2],size=[L,L,L].

Область измерения: target:result; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём.

Плановые метрики и абсолютные допуски fixture (НЕ наблюдения):

```json
{
  "body_count": 1,
  "volume_mm3": 78.5,
  "min_mm": [
    7,
    -23,
    27
  ],
  "max_mm": [
    13,
    -17,
    33
  ],
  "size_mm": [
    6,
    6,
    6
  ],
  "tolerance_mm": 0.001,
  "tolerance_mm3": 0.003,
  "native_body_check_clean": true
}
```

Ограничения:

- Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.
- Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.
- Удаляется именно Z=max грань. Inward требует0<2t<L. Наружный эталон предполагает плоское продолжение стенок без скруглённых offset-углов. Перенос центра не меняет объём.

## shell-outward-closed-l6-translated

Источник: [examples/coverage-7-family4.json](../examples/coverage-7-family4.json), точный ID `shell-outward-closed-l6-translated`, suite `coverage-7-family4`.

Закрытый полый корпус с наружным наращиванием стенок; вариант shell-outward-closed-l6-translated. Вход результата: {"thickness_mm":0.5,"side":"outward"}.

Входные параметры и опорные создаваемые сущности:

```json
{
  "parameters": {},
  "entities_and_steps": [
    {
      "step_key": "source",
      "operation": "create_block",
      "args": {
        "x_mm": 6,
        "y_mm": 6,
        "z_mm": 6,
        "center_mm": [
          10,
          -20,
          30
        ],
        "name": "source_cube"
      }
    },
    {
      "step_key": "result",
      "operation": "shell_body",
      "args": {
        "target_ref": {
          "$step": "source"
        },
        "thickness_mm": 0.5,
        "side": "outward"
      }
    }
  ]
}
```

Последовательность и назначение шагов:

- 1. source / create_block: Создать материальную прямоугольную заготовку заданных полных размеров.
- 2. result / shell_body: Сместить стенки внутрь или наружу; при удалении верхней грани открыть полость.

Oracle status: `derived`. L=source.x_mm=source.y_mm=source.z_mm,t=thickness_mm,C=source.center_mm; V=(L+2t)³−L³; min/max=C∓[L/2+t,L/2+t,L/2+t],size=[L+2t,L+2t,L+2t].

Область измерения: target:result; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём.

Плановые метрики и абсолютные допуски fixture (НЕ наблюдения):

```json
{
  "body_count": 1,
  "volume_mm3": 127,
  "min_mm": [
    6.5,
    -23.5,
    26.5
  ],
  "max_mm": [
    13.5,
    -16.5,
    33.5
  ],
  "size_mm": [
    7,
    7,
    7
  ],
  "tolerance_mm": 0.001,
  "tolerance_mm3": 0.003,
  "native_body_check_clean": true
}
```

Ограничения:

- Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.
- Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.
- Удаляется именно Z=max грань. Inward требует0<2t<L. Наружный эталон предполагает плоское продолжение стенок без скруглённых offset-углов. Перенос центра не меняет объём.

## shell-outward-top-open-l6-translated

Источник: [examples/coverage-7-family4.json](../examples/coverage-7-family4.json), точный ID `shell-outward-top-open-l6-translated`, suite `coverage-7-family4`.

Корпус-стакан с верхним входом с наружным наращиванием стенок; вариант shell-outward-top-open-l6-translated. Вход результата: {"thickness_mm":0.5,"side":"outward"}.

Входные параметры и опорные создаваемые сущности:

```json
{
  "parameters": {},
  "entities_and_steps": [
    {
      "step_key": "source",
      "operation": "create_block",
      "args": {
        "x_mm": 6,
        "y_mm": 6,
        "z_mm": 6,
        "center_mm": [
          10,
          -20,
          30
        ],
        "name": "source_cube"
      }
    },
    {
      "step_key": "top",
      "operation": "tflex_list_faces",
      "args": {
        "target_ref": {
          "$step": "source"
        }
      },
      "selector": {
        "planes": [
          {
            "axis": "Z",
            "side": "max"
          }
        ],
        "expected_count": 1,
        "tolerance_mm": 0.001
      }
    },
    {
      "step_key": "result",
      "operation": "shell_body",
      "args": {
        "target_ref": {
          "$step": "source"
        },
        "thickness_mm": 0.5,
        "side": "outward",
        "remove_face_refs": [
          {
            "$query": "top"
          }
        ]
      }
    }
  ]
}
```

Последовательность и назначение шагов:

- 1. source / create_block: Создать материальную прямоугольную заготовку заданных полных размеров.
- 2. top / tflex_list_faces: Найти реальные грани по геометрическому selector; не копировать условные индексы.
- 3. result / shell_body: Сместить стенки внутрь или наружу; при удалении верхней грани открыть полость.

Oracle status: `derived`. L=source.x_mm=source.y_mm=source.z_mm,t=thickness_mm,C=source.center_mm; V=(L+2t)²(L+t)−L³; min=C−[L/2+t,L/2+t,L/2+t],max=C+[L/2+t,L/2+t,L/2],size=[L+2t,L+2t,L+t].

Область измерения: target:result; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём.

Плановые метрики и абсолютные допуски fixture (НЕ наблюдения):

```json
{
  "body_count": 1,
  "volume_mm3": 102.5,
  "min_mm": [
    6.5,
    -23.5,
    26.5
  ],
  "max_mm": [
    13.5,
    -16.5,
    33
  ],
  "size_mm": [
    7,
    7,
    6.5
  ],
  "tolerance_mm": 0.001,
  "tolerance_mm3": 0.003,
  "native_body_check_clean": true
}
```

Ограничения:

- Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.
- Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.
- Удаляется именно Z=max грань. Inward требует0<2t<L. Наружный эталон предполагает плоское продолжение стенок без скруглённых offset-углов. Перенос центра не меняет объём.

## cut-z-positive-l10

Источник: [examples/coverage-7-family4.json](../examples/coverage-7-family4.json), точный ID `cut-z-positive-l10`, suite `coverage-7-family4`.

Обрезка кубической заготовки с сохранением верхнего слоя; вариант cut-z-positive-l10. Вход результата: {"keep_side":"positive_normal"}.

Входные параметры и опорные создаваемые сущности:

```json
{
  "parameters": {},
  "entities_and_steps": [
    {
      "step_key": "source",
      "operation": "create_block",
      "args": {
        "x_mm": 10,
        "y_mm": 10,
        "z_mm": 10,
        "center_mm": [
          0,
          0,
          0
        ],
        "name": "source_cube"
      }
    },
    {
      "step_key": "frame",
      "operation": "create_points_lcs",
      "args": {
        "origin_mm": [
          0,
          0,
          0
        ],
        "x_point_mm": [
          10,
          0,
          0
        ],
        "y_point_mm": [
          0,
          10,
          0
        ]
      }
    },
    {
      "step_key": "plane",
      "operation": "create_lcs_plane",
      "args": {
        "lcs_ref": {
          "$step": "frame"
        },
        "orientation": "XY",
        "offset_mm": 1
      }
    },
    {
      "step_key": "result",
      "operation": "cut_by_plane",
      "args": {
        "target_ref": {
          "$step": "source"
        },
        "plane_ref": {
          "$step": "plane"
        },
        "keep_side": "positive_normal"
      }
    }
  ]
}
```

Последовательность и назначение шагов:

- 1. source / create_block: Создать материальную прямоугольную заготовку заданных полных размеров.
- 2. frame / create_points_lcs: Задать начало и базис ЛСК через три мировые точки.
- 3. plane / create_lcs_plane: Получить XY-плоскость ЛСК со знаковым отступом вдоль нормали.
- 4. result / cut_by_plane: Оставить выбранное полупространство относительно настоящей плоскости и её нормали.

Oracle status: `derived`. L=source.x_mm,C=source.center_mm;n=eZ_LCS,q=origin_LCS+offset_mm·n. Здесь n=(0,0,1),zmin=Cz−L/2,zmax=Cz+L/2. Positive: zlo=max(zmin,qz),zhi=zmax; negative: zlo=zmin,zhi=min(zmax,qz). H=max(0,zhi−zlo),V=L²H; bboxXY=Cxy±L/2,bboxZ=[zlo,zhi] приH>0.

Область измерения: target:result; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём.

Плановые метрики и абсолютные допуски fixture (НЕ наблюдения):

```json
{
  "body_count": 1,
  "volume_mm3": 400,
  "min_mm": [
    -5,
    -5,
    1
  ],
  "max_mm": [
    5,
    5,
    5
  ],
  "size_mm": [
    10,
    10,
    4
  ],
  "tolerance_mm": 0.001,
  "tolerance_mm3": 0.003,
  "native_body_check_clean": true
}
```

Ограничения:

- Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.
- Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.
- Полупространство определяется знаком n·(P−q). Формула горизонтального слоя не переносится на произвольный наклонный срез.
- Перед изменением измерить свежие target/tool и владельцев выбранных face/edge; после вспомогательных построений повторно проверить solid-модель. valid=false или Check13803 останавливает цепочку: совпадения bbox недостаточно. Это правило сценария; ранний native guard реализован только в изолированном family5-кандидате, не заявлен как установленный runtime.

## cut-z-negative-l10

Источник: [examples/coverage-7-family4.json](../examples/coverage-7-family4.json), точный ID `cut-z-negative-l10`, suite `coverage-7-family4`.

Обрезка кубической заготовки с сохранением нижнего слоя; вариант cut-z-negative-l10. Вход результата: {"keep_side":"negative_normal"}.

Входные параметры и опорные создаваемые сущности:

```json
{
  "parameters": {},
  "entities_and_steps": [
    {
      "step_key": "source",
      "operation": "create_block",
      "args": {
        "x_mm": 10,
        "y_mm": 10,
        "z_mm": 10,
        "center_mm": [
          0,
          0,
          0
        ],
        "name": "source_cube"
      }
    },
    {
      "step_key": "frame",
      "operation": "create_points_lcs",
      "args": {
        "origin_mm": [
          0,
          0,
          0
        ],
        "x_point_mm": [
          10,
          0,
          0
        ],
        "y_point_mm": [
          0,
          10,
          0
        ]
      }
    },
    {
      "step_key": "plane",
      "operation": "create_lcs_plane",
      "args": {
        "lcs_ref": {
          "$step": "frame"
        },
        "orientation": "XY",
        "offset_mm": 1
      }
    },
    {
      "step_key": "result",
      "operation": "cut_by_plane",
      "args": {
        "target_ref": {
          "$step": "source"
        },
        "plane_ref": {
          "$step": "plane"
        },
        "keep_side": "negative_normal"
      }
    }
  ]
}
```

Последовательность и назначение шагов:

- 1. source / create_block: Создать материальную прямоугольную заготовку заданных полных размеров.
- 2. frame / create_points_lcs: Задать начало и базис ЛСК через три мировые точки.
- 3. plane / create_lcs_plane: Получить XY-плоскость ЛСК со знаковым отступом вдоль нормали.
- 4. result / cut_by_plane: Оставить выбранное полупространство относительно настоящей плоскости и её нормали.

Oracle status: `derived`. L=source.x_mm,C=source.center_mm;n=eZ_LCS,q=origin_LCS+offset_mm·n. Здесь n=(0,0,1),zmin=Cz−L/2,zmax=Cz+L/2. Positive: zlo=max(zmin,qz),zhi=zmax; negative: zlo=zmin,zhi=min(zmax,qz). H=max(0,zhi−zlo),V=L²H; bboxXY=Cxy±L/2,bboxZ=[zlo,zhi] приH>0.

Область измерения: target:result; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём.

Плановые метрики и абсолютные допуски fixture (НЕ наблюдения):

```json
{
  "body_count": 1,
  "volume_mm3": 600,
  "min_mm": [
    -5,
    -5,
    -5
  ],
  "max_mm": [
    5,
    5,
    1
  ],
  "size_mm": [
    10,
    10,
    6
  ],
  "tolerance_mm": 0.001,
  "tolerance_mm3": 0.003,
  "native_body_check_clean": true
}
```

Ограничения:

- Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.
- Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.
- Полупространство определяется знаком n·(P−q). Формула горизонтального слоя не переносится на произвольный наклонный срез.
- Перед изменением измерить свежие target/tool и владельцев выбранных face/edge; после вспомогательных построений повторно проверить solid-модель. valid=false или Check13803 останавливает цепочку: совпадения bbox недостаточно. Это правило сценария; ранний native guard реализован только в изолированном family5-кандидате, не заявлен как установленный runtime.

## cut-z-positive-l6-translated

Источник: [examples/coverage-7-family4.json](../examples/coverage-7-family4.json), точный ID `cut-z-positive-l6-translated`, suite `coverage-7-family4`.

Обрезка кубической заготовки с сохранением верхнего слоя; вариант cut-z-positive-l6-translated. Вход результата: {"keep_side":"positive_normal"}.

Входные параметры и опорные создаваемые сущности:

```json
{
  "parameters": {},
  "entities_and_steps": [
    {
      "step_key": "source",
      "operation": "create_block",
      "args": {
        "x_mm": 6,
        "y_mm": 6,
        "z_mm": 6,
        "center_mm": [
          10,
          -20,
          30
        ],
        "name": "source_cube"
      }
    },
    {
      "step_key": "frame",
      "operation": "create_points_lcs",
      "args": {
        "origin_mm": [
          10,
          -20,
          30
        ],
        "x_point_mm": [
          20,
          -20,
          30
        ],
        "y_point_mm": [
          10,
          -10,
          30
        ]
      }
    },
    {
      "step_key": "plane",
      "operation": "create_lcs_plane",
      "args": {
        "lcs_ref": {
          "$step": "frame"
        },
        "orientation": "XY",
        "offset_mm": -1
      }
    },
    {
      "step_key": "result",
      "operation": "cut_by_plane",
      "args": {
        "target_ref": {
          "$step": "source"
        },
        "plane_ref": {
          "$step": "plane"
        },
        "keep_side": "positive_normal"
      }
    }
  ]
}
```

Последовательность и назначение шагов:

- 1. source / create_block: Создать материальную прямоугольную заготовку заданных полных размеров.
- 2. frame / create_points_lcs: Задать начало и базис ЛСК через три мировые точки.
- 3. plane / create_lcs_plane: Получить XY-плоскость ЛСК со знаковым отступом вдоль нормали.
- 4. result / cut_by_plane: Оставить выбранное полупространство относительно настоящей плоскости и её нормали.

Oracle status: `derived`. L=source.x_mm,C=source.center_mm;n=eZ_LCS,q=origin_LCS+offset_mm·n. Здесь n=(0,0,1),zmin=Cz−L/2,zmax=Cz+L/2. Positive: zlo=max(zmin,qz),zhi=zmax; negative: zlo=zmin,zhi=min(zmax,qz). H=max(0,zhi−zlo),V=L²H; bboxXY=Cxy±L/2,bboxZ=[zlo,zhi] приH>0.

Область измерения: target:result; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём.

Плановые метрики и абсолютные допуски fixture (НЕ наблюдения):

```json
{
  "body_count": 1,
  "volume_mm3": 144,
  "min_mm": [
    7,
    -23,
    29
  ],
  "max_mm": [
    13,
    -17,
    33
  ],
  "size_mm": [
    6,
    6,
    4
  ],
  "tolerance_mm": 0.001,
  "tolerance_mm3": 0.003,
  "native_body_check_clean": true
}
```

Ограничения:

- Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.
- Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.
- Полупространство определяется знаком n·(P−q). Формула горизонтального слоя не переносится на произвольный наклонный срез.
- Перед изменением измерить свежие target/tool и владельцев выбранных face/edge; после вспомогательных построений повторно проверить solid-модель. valid=false или Check13803 останавливает цепочку: совпадения bbox недостаточно. Это правило сценария; ранний native guard реализован только в изолированном family5-кандидате, не заявлен как установленный runtime.

## cut-z-negative-l6-translated

Источник: [examples/coverage-7-family4.json](../examples/coverage-7-family4.json), точный ID `cut-z-negative-l6-translated`, suite `coverage-7-family4`.

Обрезка кубической заготовки с сохранением нижнего слоя; вариант cut-z-negative-l6-translated. Вход результата: {"keep_side":"negative_normal"}.

Входные параметры и опорные создаваемые сущности:

```json
{
  "parameters": {},
  "entities_and_steps": [
    {
      "step_key": "source",
      "operation": "create_block",
      "args": {
        "x_mm": 6,
        "y_mm": 6,
        "z_mm": 6,
        "center_mm": [
          10,
          -20,
          30
        ],
        "name": "source_cube"
      }
    },
    {
      "step_key": "frame",
      "operation": "create_points_lcs",
      "args": {
        "origin_mm": [
          10,
          -20,
          30
        ],
        "x_point_mm": [
          20,
          -20,
          30
        ],
        "y_point_mm": [
          10,
          -10,
          30
        ]
      }
    },
    {
      "step_key": "plane",
      "operation": "create_lcs_plane",
      "args": {
        "lcs_ref": {
          "$step": "frame"
        },
        "orientation": "XY",
        "offset_mm": -1
      }
    },
    {
      "step_key": "result",
      "operation": "cut_by_plane",
      "args": {
        "target_ref": {
          "$step": "source"
        },
        "plane_ref": {
          "$step": "plane"
        },
        "keep_side": "negative_normal"
      }
    }
  ]
}
```

Последовательность и назначение шагов:

- 1. source / create_block: Создать материальную прямоугольную заготовку заданных полных размеров.
- 2. frame / create_points_lcs: Задать начало и базис ЛСК через три мировые точки.
- 3. plane / create_lcs_plane: Получить XY-плоскость ЛСК со знаковым отступом вдоль нормали.
- 4. result / cut_by_plane: Оставить выбранное полупространство относительно настоящей плоскости и её нормали.

Oracle status: `derived`. L=source.x_mm,C=source.center_mm;n=eZ_LCS,q=origin_LCS+offset_mm·n. Здесь n=(0,0,1),zmin=Cz−L/2,zmax=Cz+L/2. Positive: zlo=max(zmin,qz),zhi=zmax; negative: zlo=zmin,zhi=min(zmax,qz). H=max(0,zhi−zlo),V=L²H; bboxXY=Cxy±L/2,bboxZ=[zlo,zhi] приH>0.

Область измерения: target:result; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём.

Плановые метрики и абсолютные допуски fixture (НЕ наблюдения):

```json
{
  "body_count": 1,
  "volume_mm3": 72,
  "min_mm": [
    7,
    -23,
    27
  ],
  "max_mm": [
    13,
    -17,
    29
  ],
  "size_mm": [
    6,
    6,
    2
  ],
  "tolerance_mm": 0.001,
  "tolerance_mm3": 0.003,
  "native_body_check_clean": true
}
```

Ограничения:

- Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.
- Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.
- Полупространство определяется знаком n·(P−q). Формула горизонтального слоя не переносится на произвольный наклонный срез.
- Перед изменением измерить свежие target/tool и владельцев выбранных face/edge; после вспомогательных построений повторно проверить solid-модель. valid=false или Check13803 останавливает цепочку: совпадения bbox недостаточно. Это правило сценария; ранний native guard реализован только в изолированном family5-кандидате, не заявлен как установленный runtime.

## taper-inward-l10

Источник: [examples/coverage-7-family4.json](../examples/coverage-7-family4.json), точный ID `taper-inward-l10`, suite `coverage-7-family4`.

Технологический уклон единственной +X-стенки внутрь; вариант taper-inward-l10. Вход результата: {"angle_deg":10,"reverse_angle":false}.

Входные параметры и опорные создаваемые сущности:

```json
{
  "parameters": {},
  "entities_and_steps": [
    {
      "step_key": "source",
      "operation": "create_block",
      "args": {
        "x_mm": 10,
        "y_mm": 10,
        "z_mm": 10,
        "center_mm": [
          0,
          0,
          0
        ],
        "name": "source_cube"
      }
    },
    {
      "step_key": "frame",
      "operation": "create_points_lcs",
      "args": {
        "origin_mm": [
          0,
          0,
          -5
        ],
        "x_point_mm": [
          10,
          0,
          -5
        ],
        "y_point_mm": [
          0,
          10,
          -5
        ]
      }
    },
    {
      "step_key": "plane",
      "operation": "create_lcs_plane",
      "args": {
        "lcs_ref": {
          "$step": "frame"
        },
        "orientation": "XY",
        "offset_mm": 0
      }
    },
    {
      "step_key": "neutral",
      "operation": "tflex_list_faces",
      "args": {
        "target_ref": {
          "$step": "source"
        }
      },
      "selector": {
        "planes": [
          {
            "axis": "Z",
            "side": "min"
          }
        ],
        "expected_count": 1,
        "tolerance_mm": 0.001
      }
    },
    {
      "step_key": "draft",
      "operation": "tflex_list_faces",
      "args": {
        "target_ref": {
          "$step": "source"
        }
      },
      "selector": {
        "planes": [
          {
            "axis": "X",
            "side": "max"
          }
        ],
        "expected_count": 1,
        "tolerance_mm": 0.001
      }
    },
    {
      "step_key": "result",
      "operation": "taper_face",
      "args": {
        "target_ref": {
          "$step": "source"
        },
        "reference_face_ref": {
          "$query": "neutral"
        },
        "draft_face_ref": {
          "$query": "draft"
        },
        "fixed_plane_ref": {
          "$step": "plane"
        },
        "angle_deg": 10,
        "reverse_angle": false
      }
    }
  ]
}
```

Последовательность и назначение шагов:

- 1. source / create_block: Создать материальную прямоугольную заготовку заданных полных размеров.
- 2. frame / create_points_lcs: Задать начало и базис ЛСК через три мировые точки.
- 3. plane / create_lcs_plane: Получить XY-плоскость ЛСК со знаковым отступом вдоль нормали.
- 4. neutral / tflex_list_faces: Найти реальные грани по геометрическому selector; не копировать условные индексы.
- 5. draft / tflex_list_faces: Найти реальные грани по геометрическому selector; не копировать условные индексы.
- 6. result / taper_face: Наклонить одну боковую грань относительно нижней опоры и нейтральной плоскости.

Oracle status: `derived`. L=source.x_mm,C=source.center_mm,θ=angle_deg·π/180,k=tanθ; σ=+1 при reverse_angle=true,иначе−1 для данной пары граней. От нижней опоры z∈[0,L]: Xwidth(z)=L+σkz,A(z)=L(L+σkz); V=∫₀ᴸA(z)dz=L³+σL³k/2. Xmin=Cx−L/2,Xmax=Cx+L/2+max(0,σLk); Y/Z=C±L/2. Нижнее ребро +X неподвижно.

Область измерения: target:result; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём.

Плановые метрики и абсолютные допуски fixture (НЕ наблюдения):

```json
{
  "body_count": 1,
  "volume_mm3": 911.8365096457675,
  "min_mm": [
    -5,
    -5,
    -5
  ],
  "max_mm": [
    5,
    5,
    5
  ],
  "size_mm": [
    10,
    10,
    10
  ],
  "tolerance_mm": 0.001,
  "tolerance_mm3": 0.003,
  "native_body_check_clean": true
}
```

Ограничения:

- Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.
- Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.
- Только +X грань,нижняя Z=min опора,+Z направление. Для других граней знак reverse нельзя переносить автоматически; верхняя ширина должна оставаться положительной.
- Перед изменением измерить свежие target/tool и владельцев выбранных face/edge; после вспомогательных построений повторно проверить solid-модель. valid=false или Check13803 останавливает цепочку: совпадения bbox недостаточно. Это правило сценария; ранний native guard реализован только в изолированном family5-кандидате, не заявлен как установленный runtime.

## taper-outward-l10

Источник: [examples/coverage-7-family4.json](../examples/coverage-7-family4.json), точный ID `taper-outward-l10`, suite `coverage-7-family4`.

Технологический уклон единственной +X-стенки наружу; вариант taper-outward-l10. Вход результата: {"angle_deg":10,"reverse_angle":true}.

Входные параметры и опорные создаваемые сущности:

```json
{
  "parameters": {},
  "entities_and_steps": [
    {
      "step_key": "source",
      "operation": "create_block",
      "args": {
        "x_mm": 10,
        "y_mm": 10,
        "z_mm": 10,
        "center_mm": [
          0,
          0,
          0
        ],
        "name": "source_cube"
      }
    },
    {
      "step_key": "frame",
      "operation": "create_points_lcs",
      "args": {
        "origin_mm": [
          0,
          0,
          -5
        ],
        "x_point_mm": [
          10,
          0,
          -5
        ],
        "y_point_mm": [
          0,
          10,
          -5
        ]
      }
    },
    {
      "step_key": "plane",
      "operation": "create_lcs_plane",
      "args": {
        "lcs_ref": {
          "$step": "frame"
        },
        "orientation": "XY",
        "offset_mm": 0
      }
    },
    {
      "step_key": "neutral",
      "operation": "tflex_list_faces",
      "args": {
        "target_ref": {
          "$step": "source"
        }
      },
      "selector": {
        "planes": [
          {
            "axis": "Z",
            "side": "min"
          }
        ],
        "expected_count": 1,
        "tolerance_mm": 0.001
      }
    },
    {
      "step_key": "draft",
      "operation": "tflex_list_faces",
      "args": {
        "target_ref": {
          "$step": "source"
        }
      },
      "selector": {
        "planes": [
          {
            "axis": "X",
            "side": "max"
          }
        ],
        "expected_count": 1,
        "tolerance_mm": 0.001
      }
    },
    {
      "step_key": "result",
      "operation": "taper_face",
      "args": {
        "target_ref": {
          "$step": "source"
        },
        "reference_face_ref": {
          "$query": "neutral"
        },
        "draft_face_ref": {
          "$query": "draft"
        },
        "fixed_plane_ref": {
          "$step": "plane"
        },
        "angle_deg": 10,
        "reverse_angle": true
      }
    }
  ]
}
```

Последовательность и назначение шагов:

- 1. source / create_block: Создать материальную прямоугольную заготовку заданных полных размеров.
- 2. frame / create_points_lcs: Задать начало и базис ЛСК через три мировые точки.
- 3. plane / create_lcs_plane: Получить XY-плоскость ЛСК со знаковым отступом вдоль нормали.
- 4. neutral / tflex_list_faces: Найти реальные грани по геометрическому selector; не копировать условные индексы.
- 5. draft / tflex_list_faces: Найти реальные грани по геометрическому selector; не копировать условные индексы.
- 6. result / taper_face: Наклонить одну боковую грань относительно нижней опоры и нейтральной плоскости.

Oracle status: `derived`. L=source.x_mm,C=source.center_mm,θ=angle_deg·π/180,k=tanθ; σ=+1 при reverse_angle=true,иначе−1 для данной пары граней. От нижней опоры z∈[0,L]: Xwidth(z)=L+σkz,A(z)=L(L+σkz); V=∫₀ᴸA(z)dz=L³+σL³k/2. Xmin=Cx−L/2,Xmax=Cx+L/2+max(0,σLk); Y/Z=C±L/2. Нижнее ребро +X неподвижно.

Область измерения: target:result; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём.

Плановые метрики и абсолютные допуски fixture (НЕ наблюдения):

```json
{
  "body_count": 1,
  "volume_mm3": 1088.1634903542324,
  "min_mm": [
    -5,
    -5,
    -5
  ],
  "max_mm": [
    6.76326980708465,
    5,
    5
  ],
  "size_mm": [
    11.76326980708465,
    10,
    10
  ],
  "tolerance_mm": 0.001,
  "tolerance_mm3": 0.003,
  "native_body_check_clean": true
}
```

Ограничения:

- Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.
- Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.
- Только +X грань,нижняя Z=min опора,+Z направление. Для других граней знак reverse нельзя переносить автоматически; верхняя ширина должна оставаться положительной.
- Перед изменением измерить свежие target/tool и владельцев выбранных face/edge; после вспомогательных построений повторно проверить solid-модель. valid=false или Check13803 останавливает цепочку: совпадения bbox недостаточно. Это правило сценария; ранний native guard реализован только в изолированном family5-кандидате, не заявлен как установленный runtime.

## taper-inward-l6-translated

Источник: [examples/coverage-7-family4.json](../examples/coverage-7-family4.json), точный ID `taper-inward-l6-translated`, suite `coverage-7-family4`.

Технологический уклон единственной +X-стенки внутрь; вариант taper-inward-l6-translated. Вход результата: {"angle_deg":5,"reverse_angle":false}.

Входные параметры и опорные создаваемые сущности:

```json
{
  "parameters": {},
  "entities_and_steps": [
    {
      "step_key": "source",
      "operation": "create_block",
      "args": {
        "x_mm": 6,
        "y_mm": 6,
        "z_mm": 6,
        "center_mm": [
          10,
          -20,
          30
        ],
        "name": "source_cube"
      }
    },
    {
      "step_key": "frame",
      "operation": "create_points_lcs",
      "args": {
        "origin_mm": [
          10,
          -20,
          27
        ],
        "x_point_mm": [
          20,
          -20,
          27
        ],
        "y_point_mm": [
          10,
          -10,
          27
        ]
      }
    },
    {
      "step_key": "plane",
      "operation": "create_lcs_plane",
      "args": {
        "lcs_ref": {
          "$step": "frame"
        },
        "orientation": "XY",
        "offset_mm": 0
      }
    },
    {
      "step_key": "neutral",
      "operation": "tflex_list_faces",
      "args": {
        "target_ref": {
          "$step": "source"
        }
      },
      "selector": {
        "planes": [
          {
            "axis": "Z",
            "side": "min"
          }
        ],
        "expected_count": 1,
        "tolerance_mm": 0.001
      }
    },
    {
      "step_key": "draft",
      "operation": "tflex_list_faces",
      "args": {
        "target_ref": {
          "$step": "source"
        }
      },
      "selector": {
        "planes": [
          {
            "axis": "X",
            "side": "max"
          }
        ],
        "expected_count": 1,
        "tolerance_mm": 0.001
      }
    },
    {
      "step_key": "result",
      "operation": "taper_face",
      "args": {
        "target_ref": {
          "$step": "source"
        },
        "reference_face_ref": {
          "$query": "neutral"
        },
        "draft_face_ref": {
          "$query": "draft"
        },
        "fixed_plane_ref": {
          "$step": "plane"
        },
        "angle_deg": 5,
        "reverse_angle": false
      }
    }
  ]
}
```

Последовательность и назначение шагов:

- 1. source / create_block: Создать материальную прямоугольную заготовку заданных полных размеров.
- 2. frame / create_points_lcs: Задать начало и базис ЛСК через три мировые точки.
- 3. plane / create_lcs_plane: Получить XY-плоскость ЛСК со знаковым отступом вдоль нормали.
- 4. neutral / tflex_list_faces: Найти реальные грани по геометрическому selector; не копировать условные индексы.
- 5. draft / tflex_list_faces: Найти реальные грани по геометрическому selector; не копировать условные индексы.
- 6. result / taper_face: Наклонить одну боковую грань относительно нижней опоры и нейтральной плоскости.

Oracle status: `derived`. L=source.x_mm,C=source.center_mm,θ=angle_deg·π/180,k=tanθ; σ=+1 при reverse_angle=true,иначе−1 для данной пары граней. От нижней опоры z∈[0,L]: Xwidth(z)=L+σkz,A(z)=L(L+σkz); V=∫₀ᴸA(z)dz=L³+σL³k/2. Xmin=Cx−L/2,Xmax=Cx+L/2+max(0,σLk); Y/Z=C±L/2. Нижнее ребро +X неподвижно.

Область измерения: target:result; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём.

Плановые метрики и абсолютные допуски fixture (НЕ наблюдения):

```json
{
  "body_count": 1,
  "volume_mm3": 206.55122433920022,
  "min_mm": [
    7,
    -23,
    27
  ],
  "max_mm": [
    13,
    -17,
    33
  ],
  "size_mm": [
    6,
    6,
    6
  ],
  "tolerance_mm": 0.001,
  "tolerance_mm3": 0.003,
  "native_body_check_clean": true
}
```

Ограничения:

- Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.
- Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.
- Только +X грань,нижняя Z=min опора,+Z направление. Для других граней знак reverse нельзя переносить автоматически; верхняя ширина должна оставаться положительной.
- Перед изменением измерить свежие target/tool и владельцев выбранных face/edge; после вспомогательных построений повторно проверить solid-модель. valid=false или Check13803 останавливает цепочку: совпадения bbox недостаточно. Это правило сценария; ранний native guard реализован только в изолированном family5-кандидате, не заявлен как установленный runtime.

## taper-outward-l6-translated

Источник: [examples/coverage-7-family4.json](../examples/coverage-7-family4.json), точный ID `taper-outward-l6-translated`, suite `coverage-7-family4`.

Технологический уклон единственной +X-стенки наружу; вариант taper-outward-l6-translated. Вход результата: {"angle_deg":5,"reverse_angle":true}.

Входные параметры и опорные создаваемые сущности:

```json
{
  "parameters": {},
  "entities_and_steps": [
    {
      "step_key": "source",
      "operation": "create_block",
      "args": {
        "x_mm": 6,
        "y_mm": 6,
        "z_mm": 6,
        "center_mm": [
          10,
          -20,
          30
        ],
        "name": "source_cube"
      }
    },
    {
      "step_key": "frame",
      "operation": "create_points_lcs",
      "args": {
        "origin_mm": [
          10,
          -20,
          27
        ],
        "x_point_mm": [
          20,
          -20,
          27
        ],
        "y_point_mm": [
          10,
          -10,
          27
        ]
      }
    },
    {
      "step_key": "plane",
      "operation": "create_lcs_plane",
      "args": {
        "lcs_ref": {
          "$step": "frame"
        },
        "orientation": "XY",
        "offset_mm": 0
      }
    },
    {
      "step_key": "neutral",
      "operation": "tflex_list_faces",
      "args": {
        "target_ref": {
          "$step": "source"
        }
      },
      "selector": {
        "planes": [
          {
            "axis": "Z",
            "side": "min"
          }
        ],
        "expected_count": 1,
        "tolerance_mm": 0.001
      }
    },
    {
      "step_key": "draft",
      "operation": "tflex_list_faces",
      "args": {
        "target_ref": {
          "$step": "source"
        }
      },
      "selector": {
        "planes": [
          {
            "axis": "X",
            "side": "max"
          }
        ],
        "expected_count": 1,
        "tolerance_mm": 0.001
      }
    },
    {
      "step_key": "result",
      "operation": "taper_face",
      "args": {
        "target_ref": {
          "$step": "source"
        },
        "reference_face_ref": {
          "$query": "neutral"
        },
        "draft_face_ref": {
          "$query": "draft"
        },
        "fixed_plane_ref": {
          "$step": "plane"
        },
        "angle_deg": 5,
        "reverse_angle": true
      }
    }
  ]
}
```

Последовательность и назначение шагов:

- 1. source / create_block: Создать материальную прямоугольную заготовку заданных полных размеров.
- 2. frame / create_points_lcs: Задать начало и базис ЛСК через три мировые точки.
- 3. plane / create_lcs_plane: Получить XY-плоскость ЛСК со знаковым отступом вдоль нормали.
- 4. neutral / tflex_list_faces: Найти реальные грани по геометрическому selector; не копировать условные индексы.
- 5. draft / tflex_list_faces: Найти реальные грани по геометрическому selector; не копировать условные индексы.
- 6. result / taper_face: Наклонить одну боковую грань относительно нижней опоры и нейтральной плоскости.

Oracle status: `derived`. L=source.x_mm,C=source.center_mm,θ=angle_deg·π/180,k=tanθ; σ=+1 при reverse_angle=true,иначе−1 для данной пары граней. От нижней опоры z∈[0,L]: Xwidth(z)=L+σkz,A(z)=L(L+σkz); V=∫₀ᴸA(z)dz=L³+σL³k/2. Xmin=Cx−L/2,Xmax=Cx+L/2+max(0,σLk); Y/Z=C±L/2. Нижнее ребро +X неподвижно.

Область измерения: target:result; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём.

Плановые метрики и абсолютные допуски fixture (НЕ наблюдения):

```json
{
  "body_count": 1,
  "volume_mm3": 225.44877566079978,
  "min_mm": [
    7,
    -23,
    27
  ],
  "max_mm": [
    13.524931981155545,
    -17,
    33
  ],
  "size_mm": [
    6.524931981155545,
    6,
    6
  ],
  "tolerance_mm": 0.001,
  "tolerance_mm3": 0.003,
  "native_body_check_clean": true
}
```

Ограничения:

- Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.
- Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.
- Только +X грань,нижняя Z=min опора,+Z направление. Для других граней знак reverse нельзя переносить автоматически; верхняя ширина должна оставаться положительной.
- Перед изменением измерить свежие target/tool и владельцев выбранных face/edge; после вспомогательных построений повторно проверить solid-модель. valid=false или Check13803 останавливает цепочку: совпадения bbox недостаточно. Это правило сценария; ранний native guard реализован только в изолированном family5-кандидате, не заявлен как установленный runtime.

## cube5-through-hole2

Источник: [examples/coverage-scenes.json](../examples/coverage-scenes.json), точный ID `cube5-through-hole2`, suite `coverage-scenes`.

Кубическая деталь с сквозным центральным отверстием; вариант cube5-through-hole2. Вход результата: {"diameter_mm":2,"axis":"Z","mode":"through"}.

Входные параметры и опорные создаваемые сущности:

```json
{
  "parameters": {
    "side_mm": 5,
    "diameter_mm": 2
  },
  "entities_and_steps": [
    {
      "step_key": "cube",
      "operation": "create_block",
      "args": {
        "x_mm": 5,
        "y_mm": 5,
        "z_mm": 5,
        "name": "coverage_cube5"
      }
    },
    {
      "step_key": "hole",
      "operation": "hole",
      "args": {
        "target_ref": {
          "$step": "cube"
        },
        "diameter_mm": 2,
        "axis": "Z",
        "mode": "through",
        "name": "coverage_through2"
      }
    }
  ]
}
```

Последовательность и назначение шагов:

- 1. cube / create_block: Создать материальную прямоугольную заготовку заданных полных размеров.
- 2. hole / hole: Вычесть центральный осевой цилиндр; режим определяет полную или ограниченную глубину канала.

Oracle status: `derived`. L=side_mm,D=diameter_mm,r=D/2. Сквозной: V=L³−πr²L. Глухой: V=L³−πr²depth_mm. При0<D<L и0<depth<L внешние min/max=∓[L/2,L/2,L/2],size=[L,L,L].

Область измерения: target:hole; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём.

Плановые метрики и абсолютные допуски fixture (НЕ наблюдения):

```json
{
  "body_count": 1,
  "size_mm": [
    5,
    5,
    5
  ],
  "volume_mm3": 109.29203673205103,
  "tolerance_mm": 0.001,
  "tolerance_mm3": 0.002
}
```

Ограничения:

- Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.
- Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.
- Канал целиком внутри поперечного сечения. При частичном пересечении нельзя вычитать полный объём цилиндра.

## cube5-blind-hole2

Источник: [examples/coverage-scenes.json](../examples/coverage-scenes.json), точный ID `cube5-blind-hole2`, suite `coverage-scenes`.

Кубическая деталь с глухим центральным отверстием; вариант cube5-blind-hole2. Вход результата: {"diameter_mm":2,"axis":"Z","mode":"blind","depth_mm":2}.

Входные параметры и опорные создаваемые сущности:

```json
{
  "parameters": {
    "side_mm": 5,
    "diameter_mm": 2,
    "depth_mm": 2
  },
  "entities_and_steps": [
    {
      "step_key": "cube",
      "operation": "create_block",
      "args": {
        "x_mm": 5,
        "y_mm": 5,
        "z_mm": 5,
        "name": "coverage_blind_cube5"
      }
    },
    {
      "step_key": "hole",
      "operation": "hole",
      "args": {
        "target_ref": {
          "$step": "cube"
        },
        "diameter_mm": 2,
        "axis": "Z",
        "mode": "blind",
        "depth_mm": 2,
        "name": "coverage_blind2"
      }
    }
  ]
}
```

Последовательность и назначение шагов:

- 1. cube / create_block: Создать материальную прямоугольную заготовку заданных полных размеров.
- 2. hole / hole: Вычесть центральный осевой цилиндр; режим определяет полную или ограниченную глубину канала.

Oracle status: `derived`. L=side_mm,D=diameter_mm,r=D/2. Сквозной: V=L³−πr²L. Глухой: V=L³−πr²depth_mm. При0<D<L и0<depth<L внешние min/max=∓[L/2,L/2,L/2],size=[L,L,L].

Область измерения: target:hole; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём.

Плановые метрики и абсолютные допуски fixture (НЕ наблюдения):

```json
{
  "body_count": 1,
  "size_mm": [
    5,
    5,
    5
  ],
  "volume_mm3": 118.7168146928204,
  "tolerance_mm": 0.001,
  "tolerance_mm3": 0.002
}
```

Ограничения:

- Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.
- Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.
- Канал целиком внутри поперечного сечения. При частичном пересечении нельзя вычитать полный объём цилиндра.

## cylinder-d10-h6

Источник: [examples/coverage-scenes.json](../examples/coverage-scenes.json), точный ID `cylinder-d10-h6`, suite `coverage-scenes`.

Цилиндрическая заготовка с контролем осевой высоты; вариант cylinder-d10-h6. Вход результата: {"diameter_mm":10,"height_mm":6,"axis":"Z"}.

Входные параметры и опорные создаваемые сущности:

```json
{
  "parameters": {
    "diameter_mm": 10,
    "height_mm": 6
  },
  "entities_and_steps": [
    {
      "step_key": "cylinder",
      "operation": "create_cylinder",
      "args": {
        "diameter_mm": 10,
        "height_mm": 6,
        "axis": "Z",
        "name": "coverage_cylinder"
      }
    }
  ]
}
```

Последовательность и назначение шагов:

- 1. cylinder / create_cylinder: Создать цилиндр по диаметру, полной высоте, центру и мировой оси.

Oracle status: `derived`. D=diameter_mm,H=height_mm,C=center_mm (при отсутствии [0,0,0]); V=πD²H/4; size: axis X→[H,D,D],Y→[D,H,D],Z→[D,D,H]; min/max=C∓size/2.

Область измерения: target:cylinder; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём.

Плановые метрики и абсолютные допуски fixture (НЕ наблюдения):

```json
{
  "body_count": 1,
  "size_mm": [
    10,
    10,
    6
  ],
  "volume_mm3": 471.23889803846896,
  "tolerance_mm": 0.001,
  "tolerance_mm3": 0.002
}
```

Ограничения:

- Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.
- Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.
