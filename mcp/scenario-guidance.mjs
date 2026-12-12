/** Data only: independent engineering formulas for77 base scenes; no CAD/IO/dispatch or acceptance claims. */
export const scenarioGuidance = {
  "node-1": {
    "source_scene_id": "node-1",
    "source_suite": "coverage-0-construction",
    "source_file": "examples/coverage-0-construction.json",
    "purpose_ru": "Опорная точка для позиционирования детали; вариант node-1. Вход результата: {\"position_mm\":[1,2,3]}.",
    "why_steps_ru": [
      "1. result / create_node: Задать абсолютную мировую опорную точку."
    ],
    "oracle_status": "derived",
    "oracle_formula_ru": "P_world=position_mm; ошибка=||P_measured−P_world||. Solid-объём и площадь для узла неприменимы.",
    "oracle_inputs": {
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
    },
    "oracle_pending_reason_ru": null,
    "limitations_ru": [
      "Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.",
      "Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID."
    ],
    "measurement_scope_ru": "target:result; метрики узла/опоры/wire/surface,solid-объём неприменим",
    "fixture_expected": {
      "kind": "node",
      "point_mm": [
        1,
        2,
        3
      ]
    },
    "fixture_expected_status": "planned_targets_not_observed",
    "acceptance_status": "not_approved"
  },
  "node-2": {
    "source_scene_id": "node-2",
    "source_suite": "coverage-0-construction",
    "source_file": "examples/coverage-0-construction.json",
    "purpose_ru": "Опорная точка для позиционирования детали; вариант node-2. Вход результата: {\"position_mm\":[10,-20,30]}.",
    "why_steps_ru": [
      "1. result / create_node: Задать абсолютную мировую опорную точку."
    ],
    "oracle_status": "derived",
    "oracle_formula_ru": "P_world=position_mm; ошибка=||P_measured−P_world||. Solid-объём и площадь для узла неприменимы.",
    "oracle_inputs": {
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
    },
    "oracle_pending_reason_ru": null,
    "limitations_ru": [
      "Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.",
      "Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID."
    ],
    "measurement_scope_ru": "target:result; метрики узла/опоры/wire/surface,solid-объём неприменим",
    "fixture_expected": {
      "kind": "node",
      "point_mm": [
        10,
        -20,
        30
      ]
    },
    "fixture_expected_status": "planned_targets_not_observed",
    "acceptance_status": "not_approved"
  },
  "plane-front": {
    "source_scene_id": "plane-front",
    "source_suite": "coverage-0-construction",
    "source_file": "examples/coverage-0-construction.json",
    "purpose_ru": "Базовая ориентированная плоскость Front; вариант plane-front. Вход результата: {\"plane\":\"Front\"}.",
    "why_steps_ru": [
      "1. result / create_standard_plane: Создать ориентированную стандартную плоскость и проверить нормаль."
    ],
    "oracle_status": "derived",
    "oracle_formula_ru": "Номинальные нормали именованной системы: Front=(0,1,0),Back=(0,−1,0),Top=(0,0,1),Bottom=(0,0,−1),Left=(1,0,0),Right=(−1,0,0). Сравнить n_measured·n_nominal≈1 и ||n_measured||≈1. Это опора, не материальная пластина.",
    "oracle_inputs": {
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
    },
    "oracle_pending_reason_ru": null,
    "limitations_ru": [
      "Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.",
      "Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID."
    ],
    "measurement_scope_ru": "target:result; метрики узла/опоры/wire/surface,solid-объём неприменим",
    "fixture_expected": {
      "kind": "plane",
      "normal": [
        0,
        1,
        0
      ],
      "tolerance_direction": 0.000001
    },
    "fixture_expected_status": "planned_targets_not_observed",
    "acceptance_status": "not_approved"
  },
  "plane-back": {
    "source_scene_id": "plane-back",
    "source_suite": "coverage-0-construction",
    "source_file": "examples/coverage-0-construction.json",
    "purpose_ru": "Базовая ориентированная плоскость Back; вариант plane-back. Вход результата: {\"plane\":\"Back\"}.",
    "why_steps_ru": [
      "1. result / create_standard_plane: Создать ориентированную стандартную плоскость и проверить нормаль."
    ],
    "oracle_status": "derived",
    "oracle_formula_ru": "Номинальные нормали именованной системы: Front=(0,1,0),Back=(0,−1,0),Top=(0,0,1),Bottom=(0,0,−1),Left=(1,0,0),Right=(−1,0,0). Сравнить n_measured·n_nominal≈1 и ||n_measured||≈1. Это опора, не материальная пластина.",
    "oracle_inputs": {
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
    },
    "oracle_pending_reason_ru": null,
    "limitations_ru": [
      "Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.",
      "Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID."
    ],
    "measurement_scope_ru": "target:result; метрики узла/опоры/wire/surface,solid-объём неприменим",
    "fixture_expected": {
      "kind": "plane",
      "normal": [
        0,
        -1,
        0
      ],
      "tolerance_direction": 0.000001
    },
    "fixture_expected_status": "planned_targets_not_observed",
    "acceptance_status": "not_approved"
  },
  "plane-top": {
    "source_scene_id": "plane-top",
    "source_suite": "coverage-0-construction",
    "source_file": "examples/coverage-0-construction.json",
    "purpose_ru": "Базовая ориентированная плоскость Top; вариант plane-top. Вход результата: {\"plane\":\"Top\"}.",
    "why_steps_ru": [
      "1. result / create_standard_plane: Создать ориентированную стандартную плоскость и проверить нормаль."
    ],
    "oracle_status": "derived",
    "oracle_formula_ru": "Номинальные нормали именованной системы: Front=(0,1,0),Back=(0,−1,0),Top=(0,0,1),Bottom=(0,0,−1),Left=(1,0,0),Right=(−1,0,0). Сравнить n_measured·n_nominal≈1 и ||n_measured||≈1. Это опора, не материальная пластина.",
    "oracle_inputs": {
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
    },
    "oracle_pending_reason_ru": null,
    "limitations_ru": [
      "Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.",
      "Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID."
    ],
    "measurement_scope_ru": "target:result; метрики узла/опоры/wire/surface,solid-объём неприменим",
    "fixture_expected": {
      "kind": "plane",
      "normal": [
        0,
        0,
        1
      ],
      "tolerance_direction": 0.000001
    },
    "fixture_expected_status": "planned_targets_not_observed",
    "acceptance_status": "not_approved"
  },
  "plane-bottom": {
    "source_scene_id": "plane-bottom",
    "source_suite": "coverage-0-construction",
    "source_file": "examples/coverage-0-construction.json",
    "purpose_ru": "Базовая ориентированная плоскость Bottom; вариант plane-bottom. Вход результата: {\"plane\":\"Bottom\"}.",
    "why_steps_ru": [
      "1. result / create_standard_plane: Создать ориентированную стандартную плоскость и проверить нормаль."
    ],
    "oracle_status": "derived",
    "oracle_formula_ru": "Номинальные нормали именованной системы: Front=(0,1,0),Back=(0,−1,0),Top=(0,0,1),Bottom=(0,0,−1),Left=(1,0,0),Right=(−1,0,0). Сравнить n_measured·n_nominal≈1 и ||n_measured||≈1. Это опора, не материальная пластина.",
    "oracle_inputs": {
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
    },
    "oracle_pending_reason_ru": null,
    "limitations_ru": [
      "Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.",
      "Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID."
    ],
    "measurement_scope_ru": "target:result; метрики узла/опоры/wire/surface,solid-объём неприменим",
    "fixture_expected": {
      "kind": "plane",
      "normal": [
        0,
        0,
        -1
      ],
      "tolerance_direction": 0.000001
    },
    "fixture_expected_status": "planned_targets_not_observed",
    "acceptance_status": "not_approved"
  },
  "plane-left": {
    "source_scene_id": "plane-left",
    "source_suite": "coverage-0-construction",
    "source_file": "examples/coverage-0-construction.json",
    "purpose_ru": "Базовая ориентированная плоскость Left; вариант plane-left. Вход результата: {\"plane\":\"Left\"}.",
    "why_steps_ru": [
      "1. result / create_standard_plane: Создать ориентированную стандартную плоскость и проверить нормаль."
    ],
    "oracle_status": "derived",
    "oracle_formula_ru": "Номинальные нормали именованной системы: Front=(0,1,0),Back=(0,−1,0),Top=(0,0,1),Bottom=(0,0,−1),Left=(1,0,0),Right=(−1,0,0). Сравнить n_measured·n_nominal≈1 и ||n_measured||≈1. Это опора, не материальная пластина.",
    "oracle_inputs": {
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
    },
    "oracle_pending_reason_ru": null,
    "limitations_ru": [
      "Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.",
      "Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID."
    ],
    "measurement_scope_ru": "target:result; метрики узла/опоры/wire/surface,solid-объём неприменим",
    "fixture_expected": {
      "kind": "plane",
      "normal": [
        1,
        0,
        0
      ],
      "tolerance_direction": 0.000001
    },
    "fixture_expected_status": "planned_targets_not_observed",
    "acceptance_status": "not_approved"
  },
  "plane-right": {
    "source_scene_id": "plane-right",
    "source_suite": "coverage-0-construction",
    "source_file": "examples/coverage-0-construction.json",
    "purpose_ru": "Базовая ориентированная плоскость Right; вариант plane-right. Вход результата: {\"plane\":\"Right\"}.",
    "why_steps_ru": [
      "1. result / create_standard_plane: Создать ориентированную стандартную плоскость и проверить нормаль."
    ],
    "oracle_status": "derived",
    "oracle_formula_ru": "Номинальные нормали именованной системы: Front=(0,1,0),Back=(0,−1,0),Top=(0,0,1),Bottom=(0,0,−1),Left=(1,0,0),Right=(−1,0,0). Сравнить n_measured·n_nominal≈1 и ||n_measured||≈1. Это опора, не материальная пластина.",
    "oracle_inputs": {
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
    },
    "oracle_pending_reason_ru": null,
    "limitations_ru": [
      "Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.",
      "Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID."
    ],
    "measurement_scope_ru": "target:result; метрики узла/опоры/wire/surface,solid-объём неприменим",
    "fixture_expected": {
      "kind": "plane",
      "normal": [
        -1,
        0,
        0
      ],
      "tolerance_direction": 0.000001
    },
    "fixture_expected_status": "planned_targets_not_observed",
    "acceptance_status": "not_approved"
  },
  "lcs-1": {
    "source_scene_id": "lcs-1",
    "source_suite": "coverage-0-construction",
    "source_file": "examples/coverage-0-construction.json",
    "purpose_ru": "Локальный базис для ориентированного размещения; вариант lcs-1. Вход результата: {\"origin_mm\":[1,2,3],\"x_point_mm\":[11,2,3],\"y_point_mm\":[1,12,3]}.",
    "why_steps_ru": [
      "1. result / create_points_lcs: Задать начало и базис ЛСК через три мировые точки."
    ],
    "oracle_status": "derived",
    "oracle_formula_ru": "O=origin_mm; ex=normalize(x_point_mm−O); ez=normalize(ex×(y_point_mm−O)); ey=ez×ex. Для ЛСК: origin=O,оси ex,ey,ez. Для XY-плоскости: O_plane=O+offset_mm·ez,normal=ez,axis_x=ex.",
    "oracle_inputs": {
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
    },
    "oracle_pending_reason_ru": null,
    "limitations_ru": [
      "Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.",
      "Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.",
      "Точки должны быть различными и неколлинеарными. Смещение по нормали ЛСК не обязательно совпадает с мировой Z."
    ],
    "measurement_scope_ru": "target:result; метрики узла/опоры/wire/surface,solid-объём неприменим",
    "fixture_expected": {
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
    },
    "fixture_expected_status": "planned_targets_not_observed",
    "acceptance_status": "not_approved"
  },
  "lcs-2": {
    "source_scene_id": "lcs-2",
    "source_suite": "coverage-0-construction",
    "source_file": "examples/coverage-0-construction.json",
    "purpose_ru": "Локальный базис для ориентированного размещения; вариант lcs-2. Вход результата: {\"origin_mm\":[10,-20,30],\"x_point_mm\":[10,-10,30],\"y_point_mm\":[0,-20,30]}.",
    "why_steps_ru": [
      "1. result / create_points_lcs: Задать начало и базис ЛСК через три мировые точки."
    ],
    "oracle_status": "derived",
    "oracle_formula_ru": "O=origin_mm; ex=normalize(x_point_mm−O); ez=normalize(ex×(y_point_mm−O)); ey=ez×ex. Для ЛСК: origin=O,оси ex,ey,ez. Для XY-плоскости: O_plane=O+offset_mm·ez,normal=ez,axis_x=ex.",
    "oracle_inputs": {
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
    },
    "oracle_pending_reason_ru": null,
    "limitations_ru": [
      "Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.",
      "Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.",
      "Точки должны быть различными и неколлинеарными. Смещение по нормали ЛСК не обязательно совпадает с мировой Z."
    ],
    "measurement_scope_ru": "target:result; метрики узла/опоры/wire/surface,solid-объём неприменим",
    "fixture_expected": {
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
    },
    "fixture_expected_status": "planned_targets_not_observed",
    "acceptance_status": "not_approved"
  },
  "cone-1": {
    "source_scene_id": "cone-1",
    "source_suite": "coverage-0-construction",
    "source_file": "examples/coverage-0-construction.json",
    "purpose_ru": "Конический переход между двумя круглыми торцами; вариант cone-1. Вход результата: {\"diameter1_mm\":4,\"diameter2_mm\":10,\"height_mm\":20,\"base_mm\":[0,0,0]}.",
    "why_steps_ru": [
      "1. result / create_cone: Создать конический переход с двумя разными торцами и заданной высотой."
    ],
    "oracle_status": "derived",
    "oracle_formula_ru": "d1=diameter1_mm,d2=diameter2_mm,h=height_mm,B=base_mm; V=πh(d1²+d1d2+d2²)/12. При d2>d1≥0 и +Z: min=[Bx−d2/2,By−d2/2,Bz],max=[Bx+d2/2,By+d2/2,Bz+h]; центры торцов B и B+[0,0,h].",
    "oracle_inputs": {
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
    },
    "oracle_pending_reason_ru": null,
    "limitations_ru": [
      "Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.",
      "Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID."
    ],
    "measurement_scope_ru": "target:result; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём",
    "fixture_expected": {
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
    },
    "fixture_expected_status": "planned_targets_not_observed",
    "acceptance_status": "not_approved"
  },
  "cone-2": {
    "source_scene_id": "cone-2",
    "source_suite": "coverage-0-construction",
    "source_file": "examples/coverage-0-construction.json",
    "purpose_ru": "Конический переход между двумя круглыми торцами; вариант cone-2. Вход результата: {\"diameter1_mm\":2,\"diameter2_mm\":8,\"height_mm\":10,\"base_mm\":[10,-20,30]}.",
    "why_steps_ru": [
      "1. result / create_cone: Создать конический переход с двумя разными торцами и заданной высотой."
    ],
    "oracle_status": "derived",
    "oracle_formula_ru": "d1=diameter1_mm,d2=diameter2_mm,h=height_mm,B=base_mm; V=πh(d1²+d1d2+d2²)/12. При d2>d1≥0 и +Z: min=[Bx−d2/2,By−d2/2,Bz],max=[Bx+d2/2,By+d2/2,Bz+h]; центры торцов B и B+[0,0,h].",
    "oracle_inputs": {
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
    },
    "oracle_pending_reason_ru": null,
    "limitations_ru": [
      "Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.",
      "Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID."
    ],
    "measurement_scope_ru": "target:result; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём",
    "fixture_expected": {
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
    },
    "fixture_expected_status": "planned_targets_not_observed",
    "acceptance_status": "not_approved"
  },
  "cone-3": {
    "source_scene_id": "cone-3",
    "source_suite": "coverage-0-construction",
    "source_file": "examples/coverage-0-construction.json",
    "purpose_ru": "Конический переход с вершиной; вариант cone-3. Вход результата: {\"diameter1_mm\":0,\"diameter2_mm\":6,\"height_mm\":12,\"base_mm\":[-3,4,5]}.",
    "why_steps_ru": [
      "1. result / create_cone: Создать конический переход с двумя разными торцами и заданной высотой."
    ],
    "oracle_status": "derived",
    "oracle_formula_ru": "d1=diameter1_mm,d2=diameter2_mm,h=height_mm,B=base_mm; V=πh(d1²+d1d2+d2²)/12. При d2>d1≥0 и +Z: min=[Bx−d2/2,By−d2/2,Bz],max=[Bx+d2/2,By+d2/2,Bz+h]; центры торцов B и B+[0,0,h].",
    "oracle_inputs": {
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
    },
    "oracle_pending_reason_ru": null,
    "limitations_ru": [
      "Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.",
      "Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID."
    ],
    "measurement_scope_ru": "target:result; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём",
    "fixture_expected": {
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
    },
    "fixture_expected_status": "planned_targets_not_observed",
    "acceptance_status": "not_approved"
  },
  "block-scale-1": {
    "source_scene_id": "block-scale-1",
    "source_suite": "coverage-1-primitives",
    "source_file": "examples/coverage-1-primitives.json",
    "purpose_ru": "Прямоугольная заготовка для контроля масштаба и центра; вариант block-scale-1. Вход результата: {\"x_mm\":1,\"y_mm\":2,\"z_mm\":3,\"center_mm\":[10,-5,7]}.",
    "why_steps_ru": [
      "1. body / create_block: Создать материальную прямоугольную заготовку заданных полных размеров."
    ],
    "oracle_status": "derived",
    "oracle_formula_ru": "a=x_mm,b=y_mm,c=z_mm,C=center_mm (при отсутствии [0,0,0]); V=abc; size=[a,b,c]; min/max=C∓[a,b,c]/2.",
    "oracle_inputs": {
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
    },
    "oracle_pending_reason_ru": null,
    "limitations_ru": [
      "Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.",
      "Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID."
    ],
    "measurement_scope_ru": "target:body; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём",
    "fixture_expected": {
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
    },
    "fixture_expected_status": "planned_targets_not_observed",
    "acceptance_status": "not_approved"
  },
  "block-scale-2": {
    "source_scene_id": "block-scale-2",
    "source_suite": "coverage-1-primitives",
    "source_file": "examples/coverage-1-primitives.json",
    "purpose_ru": "Прямоугольная заготовка для контроля масштаба и центра; вариант block-scale-2. Вход результата: {\"x_mm\":10,\"y_mm\":8,\"z_mm\":6,\"center_mm\":[10,-5,7]}.",
    "why_steps_ru": [
      "1. body / create_block: Создать материальную прямоугольную заготовку заданных полных размеров."
    ],
    "oracle_status": "derived",
    "oracle_formula_ru": "a=x_mm,b=y_mm,c=z_mm,C=center_mm (при отсутствии [0,0,0]); V=abc; size=[a,b,c]; min/max=C∓[a,b,c]/2.",
    "oracle_inputs": {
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
    },
    "oracle_pending_reason_ru": null,
    "limitations_ru": [
      "Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.",
      "Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID."
    ],
    "measurement_scope_ru": "target:body; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём",
    "fixture_expected": {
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
    },
    "fixture_expected_status": "planned_targets_not_observed",
    "acceptance_status": "not_approved"
  },
  "block-scale-3": {
    "source_scene_id": "block-scale-3",
    "source_suite": "coverage-1-primitives",
    "source_file": "examples/coverage-1-primitives.json",
    "purpose_ru": "Прямоугольная заготовка для контроля масштаба и центра; вариант block-scale-3. Вход результата: {\"x_mm\":40,\"y_mm\":20,\"z_mm\":10,\"center_mm\":[10,-5,7]}.",
    "why_steps_ru": [
      "1. body / create_block: Создать материальную прямоугольную заготовку заданных полных размеров."
    ],
    "oracle_status": "derived",
    "oracle_formula_ru": "a=x_mm,b=y_mm,c=z_mm,C=center_mm (при отсутствии [0,0,0]); V=abc; size=[a,b,c]; min/max=C∓[a,b,c]/2.",
    "oracle_inputs": {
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
    },
    "oracle_pending_reason_ru": null,
    "limitations_ru": [
      "Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.",
      "Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID."
    ],
    "measurement_scope_ru": "target:body; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём",
    "fixture_expected": {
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
    },
    "fixture_expected_status": "planned_targets_not_observed",
    "acceptance_status": "not_approved"
  },
  "cylinder-x-scale-1": {
    "source_scene_id": "cylinder-x-scale-1",
    "source_suite": "coverage-1-primitives",
    "source_file": "examples/coverage-1-primitives.json",
    "purpose_ru": "Цилиндрическая заготовка с контролем осевой высоты; вариант cylinder-x-scale-1. Вход результата: {\"diameter_mm\":2,\"height_mm\":3,\"axis\":\"X\",\"center_mm\":[10,20,30]}.",
    "why_steps_ru": [
      "1. body / create_cylinder: Создать цилиндр по диаметру, полной высоте, центру и мировой оси."
    ],
    "oracle_status": "derived",
    "oracle_formula_ru": "D=diameter_mm,H=height_mm,C=center_mm (при отсутствии [0,0,0]); V=πD²H/4; size: axis X→[H,D,D],Y→[D,H,D],Z→[D,D,H]; min/max=C∓size/2.",
    "oracle_inputs": {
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
    },
    "oracle_pending_reason_ru": null,
    "limitations_ru": [
      "Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.",
      "Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID."
    ],
    "measurement_scope_ru": "target:body; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём",
    "fixture_expected": {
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
    },
    "fixture_expected_status": "planned_targets_not_observed",
    "acceptance_status": "not_approved"
  },
  "cylinder-x-scale-10": {
    "source_scene_id": "cylinder-x-scale-10",
    "source_suite": "coverage-1-primitives",
    "source_file": "examples/coverage-1-primitives.json",
    "purpose_ru": "Цилиндрическая заготовка с контролем осевой высоты; вариант cylinder-x-scale-10. Вход результата: {\"diameter_mm\":20,\"height_mm\":30,\"axis\":\"X\",\"center_mm\":[10,20,30]}.",
    "why_steps_ru": [
      "1. body / create_cylinder: Создать цилиндр по диаметру, полной высоте, центру и мировой оси."
    ],
    "oracle_status": "derived",
    "oracle_formula_ru": "D=diameter_mm,H=height_mm,C=center_mm (при отсутствии [0,0,0]); V=πD²H/4; size: axis X→[H,D,D],Y→[D,H,D],Z→[D,D,H]; min/max=C∓size/2.",
    "oracle_inputs": {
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
    },
    "oracle_pending_reason_ru": null,
    "limitations_ru": [
      "Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.",
      "Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID."
    ],
    "measurement_scope_ru": "target:body; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём",
    "fixture_expected": {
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
    },
    "fixture_expected_status": "planned_targets_not_observed",
    "acceptance_status": "not_approved"
  },
  "cylinder-y-scale-1": {
    "source_scene_id": "cylinder-y-scale-1",
    "source_suite": "coverage-1-primitives",
    "source_file": "examples/coverage-1-primitives.json",
    "purpose_ru": "Цилиндрическая заготовка с контролем осевой высоты; вариант cylinder-y-scale-1. Вход результата: {\"diameter_mm\":2,\"height_mm\":3,\"axis\":\"Y\",\"center_mm\":[10,20,30]}.",
    "why_steps_ru": [
      "1. body / create_cylinder: Создать цилиндр по диаметру, полной высоте, центру и мировой оси."
    ],
    "oracle_status": "derived",
    "oracle_formula_ru": "D=diameter_mm,H=height_mm,C=center_mm (при отсутствии [0,0,0]); V=πD²H/4; size: axis X→[H,D,D],Y→[D,H,D],Z→[D,D,H]; min/max=C∓size/2.",
    "oracle_inputs": {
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
    },
    "oracle_pending_reason_ru": null,
    "limitations_ru": [
      "Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.",
      "Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID."
    ],
    "measurement_scope_ru": "target:body; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём",
    "fixture_expected": {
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
    },
    "fixture_expected_status": "planned_targets_not_observed",
    "acceptance_status": "not_approved"
  },
  "cylinder-y-scale-10": {
    "source_scene_id": "cylinder-y-scale-10",
    "source_suite": "coverage-1-primitives",
    "source_file": "examples/coverage-1-primitives.json",
    "purpose_ru": "Цилиндрическая заготовка с контролем осевой высоты; вариант cylinder-y-scale-10. Вход результата: {\"diameter_mm\":20,\"height_mm\":30,\"axis\":\"Y\",\"center_mm\":[10,20,30]}.",
    "why_steps_ru": [
      "1. body / create_cylinder: Создать цилиндр по диаметру, полной высоте, центру и мировой оси."
    ],
    "oracle_status": "derived",
    "oracle_formula_ru": "D=diameter_mm,H=height_mm,C=center_mm (при отсутствии [0,0,0]); V=πD²H/4; size: axis X→[H,D,D],Y→[D,H,D],Z→[D,D,H]; min/max=C∓size/2.",
    "oracle_inputs": {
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
    },
    "oracle_pending_reason_ru": null,
    "limitations_ru": [
      "Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.",
      "Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID."
    ],
    "measurement_scope_ru": "target:body; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём",
    "fixture_expected": {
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
    },
    "fixture_expected_status": "planned_targets_not_observed",
    "acceptance_status": "not_approved"
  },
  "cylinder-z-scale-1": {
    "source_scene_id": "cylinder-z-scale-1",
    "source_suite": "coverage-1-primitives",
    "source_file": "examples/coverage-1-primitives.json",
    "purpose_ru": "Цилиндрическая заготовка с контролем осевой высоты; вариант cylinder-z-scale-1. Вход результата: {\"diameter_mm\":2,\"height_mm\":3,\"axis\":\"Z\",\"center_mm\":[10,20,30]}.",
    "why_steps_ru": [
      "1. body / create_cylinder: Создать цилиндр по диаметру, полной высоте, центру и мировой оси."
    ],
    "oracle_status": "derived",
    "oracle_formula_ru": "D=diameter_mm,H=height_mm,C=center_mm (при отсутствии [0,0,0]); V=πD²H/4; size: axis X→[H,D,D],Y→[D,H,D],Z→[D,D,H]; min/max=C∓size/2.",
    "oracle_inputs": {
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
    },
    "oracle_pending_reason_ru": null,
    "limitations_ru": [
      "Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.",
      "Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID."
    ],
    "measurement_scope_ru": "target:body; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём",
    "fixture_expected": {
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
    },
    "fixture_expected_status": "planned_targets_not_observed",
    "acceptance_status": "not_approved"
  },
  "cylinder-z-scale-10": {
    "source_scene_id": "cylinder-z-scale-10",
    "source_suite": "coverage-1-primitives",
    "source_file": "examples/coverage-1-primitives.json",
    "purpose_ru": "Цилиндрическая заготовка с контролем осевой высоты; вариант cylinder-z-scale-10. Вход результата: {\"diameter_mm\":20,\"height_mm\":30,\"axis\":\"Z\",\"center_mm\":[10,20,30]}.",
    "why_steps_ru": [
      "1. body / create_cylinder: Создать цилиндр по диаметру, полной высоте, центру и мировой оси."
    ],
    "oracle_status": "derived",
    "oracle_formula_ru": "D=diameter_mm,H=height_mm,C=center_mm (при отсутствии [0,0,0]); V=πD²H/4; size: axis X→[H,D,D],Y→[D,H,D],Z→[D,D,H]; min/max=C∓size/2.",
    "oracle_inputs": {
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
    },
    "oracle_pending_reason_ru": null,
    "limitations_ru": [
      "Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.",
      "Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID."
    ],
    "measurement_scope_ru": "target:body; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём",
    "fixture_expected": {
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
    },
    "fixture_expected_status": "planned_targets_not_observed",
    "acceptance_status": "not_approved"
  },
  "boolean-unite": {
    "source_scene_id": "boolean-unite",
    "source_suite": "coverage-1-primitives",
    "source_file": "examples/coverage-1-primitives.json",
    "purpose_ru": "Соединение перекрывающихся прямоугольных заготовок; вариант boolean-unite. Вход результата: {\"type\":\"Unite\"}.",
    "why_steps_ru": [
      "1. a / create_block: Создать материальную прямоугольную заготовку заданных полных размеров.",
      "2. b / create_block: Создать материальную прямоугольную заготовку заданных полных размеров.",
      "3. result / boolean: Обработать именно пересечение заготовок, не прибавляя поглощённые инструменты повторно."
    ],
    "oracle_status": "derived",
    "oracle_formula_ru": "Для каждого блока i: li=Ci−Si/2,ui=Ci+Si/2,Vi=SiX·SiY·SiZ. Пересечение: lI=max(lA,lB),uI=min(uA,uB),VI=∏j max(0,uIj−lIj). Unite: V=VA+VB−VI,bbox=[min(lA,lB),max(uA,uB)]. Intersect: V=VI,bbox=[lI,uI]. Subtract: V=VA−VI; здесь B перекрывает всю ширину YZ и правую часть A, поэтому bbox=[lA,(lBx,uAy,uAz)].",
    "oracle_inputs": {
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
    },
    "oracle_pending_reason_ru": null,
    "limitations_ru": [
      "Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.",
      "Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.",
      "Формула bbox вычитания относится к полному перекрытию YZ в этих входах. До Boolean два TopLevel-solid; после измерять result и не прибавлять поглощённые операнды.",
      "Перед изменением измерить свежие target/tool и владельцев выбранных face/edge; после вспомогательных построений повторно проверить solid-модель. valid=false или Check13803 останавливает цепочку: совпадения bbox недостаточно. Это правило сценария; ранний native guard реализован только в изолированном family5-кандидате, не заявлен как установленный runtime."
    ],
    "measurement_scope_ru": "target:result; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём",
    "fixture_expected": {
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
    },
    "fixture_expected_status": "planned_targets_not_observed",
    "acceptance_status": "not_approved"
  },
  "boolean-subtract": {
    "source_scene_id": "boolean-subtract",
    "source_suite": "coverage-1-primitives",
    "source_file": "examples/coverage-1-primitives.json",
    "purpose_ru": "Получение ступени отсечением перекрывающегося блока; вариант boolean-subtract. Вход результата: {\"type\":\"Subtract\"}.",
    "why_steps_ru": [
      "1. a / create_block: Создать материальную прямоугольную заготовку заданных полных размеров.",
      "2. b / create_block: Создать материальную прямоугольную заготовку заданных полных размеров.",
      "3. result / boolean: Обработать именно пересечение заготовок, не прибавляя поглощённые инструменты повторно."
    ],
    "oracle_status": "derived",
    "oracle_formula_ru": "Для каждого блока i: li=Ci−Si/2,ui=Ci+Si/2,Vi=SiX·SiY·SiZ. Пересечение: lI=max(lA,lB),uI=min(uA,uB),VI=∏j max(0,uIj−lIj). Unite: V=VA+VB−VI,bbox=[min(lA,lB),max(uA,uB)]. Intersect: V=VI,bbox=[lI,uI]. Subtract: V=VA−VI; здесь B перекрывает всю ширину YZ и правую часть A, поэтому bbox=[lA,(lBx,uAy,uAz)].",
    "oracle_inputs": {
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
    },
    "oracle_pending_reason_ru": null,
    "limitations_ru": [
      "Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.",
      "Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.",
      "Формула bbox вычитания относится к полному перекрытию YZ в этих входах. До Boolean два TopLevel-solid; после измерять result и не прибавлять поглощённые операнды.",
      "Перед изменением измерить свежие target/tool и владельцев выбранных face/edge; после вспомогательных построений повторно проверить solid-модель. valid=false или Check13803 останавливает цепочку: совпадения bbox недостаточно. Это правило сценария; ранний native guard реализован только в изолированном family5-кандидате, не заявлен как установленный runtime."
    ],
    "measurement_scope_ru": "target:result; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём",
    "fixture_expected": {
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
    },
    "fixture_expected_status": "planned_targets_not_observed",
    "acceptance_status": "not_approved"
  },
  "boolean-intersect": {
    "source_scene_id": "boolean-intersect",
    "source_suite": "coverage-1-primitives",
    "source_file": "examples/coverage-1-primitives.json",
    "purpose_ru": "Выделение общей зоны контакта блоков; вариант boolean-intersect. Вход результата: {\"type\":\"Intersect\"}.",
    "why_steps_ru": [
      "1. a / create_block: Создать материальную прямоугольную заготовку заданных полных размеров.",
      "2. b / create_block: Создать материальную прямоугольную заготовку заданных полных размеров.",
      "3. result / boolean: Обработать именно пересечение заготовок, не прибавляя поглощённые инструменты повторно."
    ],
    "oracle_status": "derived",
    "oracle_formula_ru": "Для каждого блока i: li=Ci−Si/2,ui=Ci+Si/2,Vi=SiX·SiY·SiZ. Пересечение: lI=max(lA,lB),uI=min(uA,uB),VI=∏j max(0,uIj−lIj). Unite: V=VA+VB−VI,bbox=[min(lA,lB),max(uA,uB)]. Intersect: V=VI,bbox=[lI,uI]. Subtract: V=VA−VI; здесь B перекрывает всю ширину YZ и правую часть A, поэтому bbox=[lA,(lBx,uAy,uAz)].",
    "oracle_inputs": {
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
    },
    "oracle_pending_reason_ru": null,
    "limitations_ru": [
      "Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.",
      "Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.",
      "Формула bbox вычитания относится к полному перекрытию YZ в этих входах. До Boolean два TopLevel-solid; после измерять result и не прибавлять поглощённые операнды.",
      "Перед изменением измерить свежие target/tool и владельцев выбранных face/edge; после вспомогательных построений повторно проверить solid-модель. valid=false или Check13803 останавливает цепочку: совпадения bbox недостаточно. Это правило сценария; ранний native guard реализован только в изолированном family5-кандидате, не заявлен как установленный runtime."
    ],
    "measurement_scope_ru": "target:result; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём",
    "fixture_expected": {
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
    },
    "fixture_expected_status": "planned_targets_not_observed",
    "acceptance_status": "not_approved"
  },
  "transform-x-90": {
    "source_scene_id": "transform-x-90",
    "source_suite": "coverage-1-primitives",
    "source_file": "examples/coverage-1-primitives.json",
    "purpose_ru": "Переориентация детали четвертью оборота с заданным переносом свежей заготовки; вариант transform-x-90. Вход результата: {\"translation_mm\":[10,20,30],\"rotation_deg\":[90,0,0]}.",
    "why_steps_ru": [
      "1. body / create_block: Создать материальную прямоугольную заготовку заданных полных размеров.",
      "2. moved / transform_operation: Добавить четвертьоборот и перенос к свежей заготовке; проверить мировые габариты результата перед композицией."
    ],
    "oracle_status": "derived",
    "oracle_formula_ru": "Только для этой fixture: свежая заготовка C=[0,0,0], один поворот 90° и исходный неповёрнутый базис переноса. V=abc; size при X=(a,c,b), при Y=(c,b,a), при Z=(b,a,c); min=t−size/2,max=t+size/2, t=translation_mm. Эти симметричные габариты не устанавливают центр вращения, знак поворота или порядок составных преобразований для произвольного тела.",
    "oracle_inputs": {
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
    },
    "oracle_pending_reason_ru": null,
    "limitations_ru": [
      "Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.",
      "Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.",
      "Преобразование добавляется к истории. Наблюдения hard1 для уже повёрнутых цилиндров показывают перенос в преобразованном базисе; rotation_deg=[0,0,0] не делает следующий перенос мировым. Для требуемой мировой поправки Δ используйте t_local=B⁻¹Δ только при независимо проверенном текущем базисе B; иначе сначала отдельная калибровка. Проверять мировые min/max до следующего шага. Повтор новым UUID применяет преобразование ещё раз."
    ],
    "measurement_scope_ru": "target:moved; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём",
    "fixture_expected": {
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
    },
    "fixture_expected_status": "planned_targets_not_observed",
    "acceptance_status": "not_approved"
  },
  "transform-y-90": {
    "source_scene_id": "transform-y-90",
    "source_suite": "coverage-1-primitives",
    "source_file": "examples/coverage-1-primitives.json",
    "purpose_ru": "Переориентация детали четвертью оборота с заданным переносом свежей заготовки; вариант transform-y-90. Вход результата: {\"translation_mm\":[10,20,30],\"rotation_deg\":[0,90,0]}.",
    "why_steps_ru": [
      "1. body / create_block: Создать материальную прямоугольную заготовку заданных полных размеров.",
      "2. moved / transform_operation: Добавить четвертьоборот и перенос к свежей заготовке; проверить мировые габариты результата перед композицией."
    ],
    "oracle_status": "derived",
    "oracle_formula_ru": "Только для этой fixture: свежая заготовка C=[0,0,0], один поворот 90° и исходный неповёрнутый базис переноса. V=abc; size при X=(a,c,b), при Y=(c,b,a), при Z=(b,a,c); min=t−size/2,max=t+size/2, t=translation_mm. Эти симметричные габариты не устанавливают центр вращения, знак поворота или порядок составных преобразований для произвольного тела.",
    "oracle_inputs": {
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
    },
    "oracle_pending_reason_ru": null,
    "limitations_ru": [
      "Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.",
      "Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.",
      "Преобразование добавляется к истории. Наблюдения hard1 для уже повёрнутых цилиндров показывают перенос в преобразованном базисе; rotation_deg=[0,0,0] не делает следующий перенос мировым. Для требуемой мировой поправки Δ используйте t_local=B⁻¹Δ только при независимо проверенном текущем базисе B; иначе сначала отдельная калибровка. Проверять мировые min/max до следующего шага. Повтор новым UUID применяет преобразование ещё раз."
    ],
    "measurement_scope_ru": "target:moved; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём",
    "fixture_expected": {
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
    },
    "fixture_expected_status": "planned_targets_not_observed",
    "acceptance_status": "not_approved"
  },
  "transform-z-90": {
    "source_scene_id": "transform-z-90",
    "source_suite": "coverage-1-primitives",
    "source_file": "examples/coverage-1-primitives.json",
    "purpose_ru": "Переориентация детали четвертью оборота с заданным переносом свежей заготовки; вариант transform-z-90. Вход результата: {\"translation_mm\":[10,20,30],\"rotation_deg\":[0,0,90]}.",
    "why_steps_ru": [
      "1. body / create_block: Создать материальную прямоугольную заготовку заданных полных размеров.",
      "2. moved / transform_operation: Добавить четвертьоборот и перенос к свежей заготовке; проверить мировые габариты результата перед композицией."
    ],
    "oracle_status": "derived",
    "oracle_formula_ru": "Только для этой fixture: свежая заготовка C=[0,0,0], один поворот 90° и исходный неповёрнутый базис переноса. V=abc; size при X=(a,c,b), при Y=(c,b,a), при Z=(b,a,c); min=t−size/2,max=t+size/2, t=translation_mm. Эти симметричные габариты не устанавливают центр вращения, знак поворота или порядок составных преобразований для произвольного тела.",
    "oracle_inputs": {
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
    },
    "oracle_pending_reason_ru": null,
    "limitations_ru": [
      "Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.",
      "Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.",
      "Преобразование добавляется к истории. Наблюдения hard1 для уже повёрнутых цилиндров показывают перенос в преобразованном базисе; rotation_deg=[0,0,0] не делает следующий перенос мировым. Для требуемой мировой поправки Δ используйте t_local=B⁻¹Δ только при независимо проверенном текущем базисе B; иначе сначала отдельная калибровка. Проверять мировые min/max до следующего шага. Повтор новым UUID применяет преобразование ещё раз."
    ],
    "measurement_scope_ru": "target:moved; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём",
    "fixture_expected": {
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
    },
    "fixture_expected_status": "planned_targets_not_observed",
    "acceptance_status": "not_approved"
  },
  "rectangle-extrude-start-0": {
    "source_scene_id": "rectangle-extrude-start-0",
    "source_suite": "coverage-2-profiles",
    "source_file": "examples/coverage-2-profiles.json",
    "purpose_ru": "Прямоугольная плита с заданным начальным уровнем; вариант rectangle-extrude-start-0. Вход результата: {\"depth_mm\":4,\"start_mm\":0}.",
    "why_steps_ru": [
      "1. profile / create_rectangle_profile: Подготовить замкнутый прямоугольный контур в локальном базисе рабочей плоскости.",
      "2. body / extrude: Превратить площадь контура в объём заданной глубиной; отдельно сдвинуть результат по мировой Z."
    ],
    "oracle_status": "derived",
    "oracle_formula_ru": "A=x_mm·y_mm; minXY=[−x_mm/2,−y_mm/2],maxXY=[x_mm/2,y_mm/2]; H=depth_mm,s=start_mm; V=A·H,minZ=s,maxZ=s+H,sizeZ=H. Перенос не меняет объём.",
    "oracle_inputs": {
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
    },
    "oracle_pending_reason_ru": null,
    "limitations_ru": [
      "Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.",
      "Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.",
      "Эти входы используют Top и +Z; другую плоскость нужно учитывать через её базис. Контур должен быть простым замкнутым."
    ],
    "measurement_scope_ru": "target:body; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём",
    "fixture_expected": {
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
    },
    "fixture_expected_status": "planned_targets_not_observed",
    "acceptance_status": "not_approved"
  },
  "rectangle-extrude-start-7": {
    "source_scene_id": "rectangle-extrude-start-7",
    "source_suite": "coverage-2-profiles",
    "source_file": "examples/coverage-2-profiles.json",
    "purpose_ru": "Прямоугольная плита с заданным начальным уровнем; вариант rectangle-extrude-start-7. Вход результата: {\"depth_mm\":4,\"start_mm\":7}.",
    "why_steps_ru": [
      "1. profile / create_rectangle_profile: Подготовить замкнутый прямоугольный контур в локальном базисе рабочей плоскости.",
      "2. body / extrude: Превратить площадь контура в объём заданной глубиной; отдельно сдвинуть результат по мировой Z."
    ],
    "oracle_status": "derived",
    "oracle_formula_ru": "A=x_mm·y_mm; minXY=[−x_mm/2,−y_mm/2],maxXY=[x_mm/2,y_mm/2]; H=depth_mm,s=start_mm; V=A·H,minZ=s,maxZ=s+H,sizeZ=H. Перенос не меняет объём.",
    "oracle_inputs": {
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
    },
    "oracle_pending_reason_ru": null,
    "limitations_ru": [
      "Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.",
      "Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.",
      "Эти входы используют Top и +Z; другую плоскость нужно учитывать через её базис. Контур должен быть простым замкнутым."
    ],
    "measurement_scope_ru": "target:body; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём",
    "fixture_expected": {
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
    },
    "fixture_expected_status": "planned_targets_not_observed",
    "acceptance_status": "not_approved"
  },
  "circle-extrude-start-0": {
    "source_scene_id": "circle-extrude-start-0",
    "source_suite": "coverage-2-profiles",
    "source_file": "examples/coverage-2-profiles.json",
    "purpose_ru": "Круглая бобышка из листового круга; вариант circle-extrude-start-0. Вход результата: {\"depth_mm\":3,\"start_mm\":0}.",
    "why_steps_ru": [
      "1. profile / create_circle_profile: Подготовить круговое листовое сечение в заданной плоскости и положении.",
      "2. body / extrude: Превратить площадь контура в объём заданной глубиной; отдельно сдвинуть результат по мировой Z."
    ],
    "oracle_status": "derived",
    "oracle_formula_ru": "A=πD²/4,D=diameter_mm; minXY=[−D/2,−D/2],maxXY=[D/2,D/2]; H=depth_mm,s=start_mm; V=A·H,minZ=s,maxZ=s+H,sizeZ=H. Перенос не меняет объём.",
    "oracle_inputs": {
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
    },
    "oracle_pending_reason_ru": null,
    "limitations_ru": [
      "Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.",
      "Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.",
      "Эти входы используют Top и +Z; другую плоскость нужно учитывать через её базис. Контур должен быть простым замкнутым."
    ],
    "measurement_scope_ru": "target:body; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём",
    "fixture_expected": {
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
    },
    "fixture_expected_status": "planned_targets_not_observed",
    "acceptance_status": "not_approved"
  },
  "circle-extrude-start-11": {
    "source_scene_id": "circle-extrude-start-11",
    "source_suite": "coverage-2-profiles",
    "source_file": "examples/coverage-2-profiles.json",
    "purpose_ru": "Круглая бобышка из листового круга; вариант circle-extrude-start-11. Вход результата: {\"depth_mm\":3,\"start_mm\":11}.",
    "why_steps_ru": [
      "1. profile / create_circle_profile: Подготовить круговое листовое сечение в заданной плоскости и положении.",
      "2. body / extrude: Превратить площадь контура в объём заданной глубиной; отдельно сдвинуть результат по мировой Z."
    ],
    "oracle_status": "derived",
    "oracle_formula_ru": "A=πD²/4,D=diameter_mm; minXY=[−D/2,−D/2],maxXY=[D/2,D/2]; H=depth_mm,s=start_mm; V=A·H,minZ=s,maxZ=s+H,sizeZ=H. Перенос не меняет объём.",
    "oracle_inputs": {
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
    },
    "oracle_pending_reason_ru": null,
    "limitations_ru": [
      "Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.",
      "Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.",
      "Эти входы используют Top и +Z; другую плоскость нужно учитывать через её базис. Контур должен быть простым замкнутым."
    ],
    "measurement_scope_ru": "target:body; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём",
    "fixture_expected": {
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
    },
    "fixture_expected_status": "planned_targets_not_observed",
    "acceptance_status": "not_approved"
  },
  "triangle-extrude-start-0": {
    "source_scene_id": "triangle-extrude-start-0",
    "source_suite": "coverage-2-profiles",
    "source_file": "examples/coverage-2-profiles.json",
    "purpose_ru": "Треугольное ребро из замкнутого контура; вариант triangle-extrude-start-0. Вход результата: {\"depth_mm\":2,\"start_mm\":0}.",
    "why_steps_ru": [
      "1. profile / create_polygon_profile: Подготовить замкнутый контур из локальных вершин, сохраняя вогнутость.",
      "2. body / extrude: Превратить площадь контура в объём заданной глубиной; отдельно сдвинуть результат по мировой Z."
    ],
    "oracle_status": "derived",
    "oracle_formula_ru": "A=|Σi(ui·v(i+1)−u(i+1)·vi)|/2 с циклическим индексом; на проверенной Top мировые XY=[−u,−v],bboxXY — экстремумы преобразованных вершин; H=depth_mm,s=start_mm; V=A·H,minZ=s,maxZ=s+H,sizeZ=H. Перенос не меняет объём.",
    "oracle_inputs": {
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
    },
    "oracle_pending_reason_ru": null,
    "limitations_ru": [
      "Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.",
      "Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.",
      "Эти входы используют Top и +Z; другую плоскость нужно учитывать через её базис. Контур должен быть простым замкнутым."
    ],
    "measurement_scope_ru": "target:body; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём",
    "fixture_expected": {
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
    },
    "fixture_expected_status": "planned_targets_not_observed",
    "acceptance_status": "not_approved"
  },
  "triangle-extrude-start-5": {
    "source_scene_id": "triangle-extrude-start-5",
    "source_suite": "coverage-2-profiles",
    "source_file": "examples/coverage-2-profiles.json",
    "purpose_ru": "Треугольное ребро из замкнутого контура; вариант triangle-extrude-start-5. Вход результата: {\"depth_mm\":2,\"start_mm\":5}.",
    "why_steps_ru": [
      "1. profile / create_polygon_profile: Подготовить замкнутый контур из локальных вершин, сохраняя вогнутость.",
      "2. body / extrude: Превратить площадь контура в объём заданной глубиной; отдельно сдвинуть результат по мировой Z."
    ],
    "oracle_status": "derived",
    "oracle_formula_ru": "A=|Σi(ui·v(i+1)−u(i+1)·vi)|/2 с циклическим индексом; на проверенной Top мировые XY=[−u,−v],bboxXY — экстремумы преобразованных вершин; H=depth_mm,s=start_mm; V=A·H,minZ=s,maxZ=s+H,sizeZ=H. Перенос не меняет объём.",
    "oracle_inputs": {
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
    },
    "oracle_pending_reason_ru": null,
    "limitations_ru": [
      "Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.",
      "Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.",
      "Эти входы используют Top и +Z; другую плоскость нужно учитывать через её базис. Контур должен быть простым замкнутым."
    ],
    "measurement_scope_ru": "target:body; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём",
    "fixture_expected": {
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
    },
    "fixture_expected_status": "planned_targets_not_observed",
    "acceptance_status": "not_approved"
  },
  "concave-polygon-extrude": {
    "source_scene_id": "concave-polygon-extrude",
    "source_suite": "coverage-2-profiles",
    "source_file": "examples/coverage-2-profiles.json",
    "purpose_ru": "Г-образная призма из вогнутого контура; вариант concave-polygon-extrude. Вход результата: {\"depth_mm\":2,\"start_mm\":3}.",
    "why_steps_ru": [
      "1. profile / create_polygon_profile: Подготовить замкнутый контур из локальных вершин, сохраняя вогнутость.",
      "2. body / extrude: Превратить площадь контура в объём заданной глубиной; отдельно сдвинуть результат по мировой Z."
    ],
    "oracle_status": "derived",
    "oracle_formula_ru": "A=|Σi(ui·v(i+1)−u(i+1)·vi)|/2 с циклическим индексом; на проверенной Top мировые XY=[−u,−v],bboxXY — экстремумы преобразованных вершин; H=depth_mm,s=start_mm; V=A·H,minZ=s,maxZ=s+H,sizeZ=H. Перенос не меняет объём.",
    "oracle_inputs": {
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
    },
    "oracle_pending_reason_ru": null,
    "limitations_ru": [
      "Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.",
      "Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.",
      "Эти входы используют Top и +Z; другую плоскость нужно учитывать через её базис. Контур должен быть простым замкнутым."
    ],
    "measurement_scope_ru": "target:body; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём",
    "fixture_expected": {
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
    },
    "fixture_expected_status": "planned_targets_not_observed",
    "acceptance_status": "not_approved"
  },
  "block-top-rim-fillet": {
    "source_scene_id": "block-top-rim-fillet",
    "source_suite": "coverage-3-edges",
    "source_file": "examples/coverage-3-edges.json",
    "purpose_ru": "Обработка верхней рамки прямоугольного блока радиусом; вариант block-top-rim-fillet. Вход результата: {\"radius_mm\":0.5}.",
    "why_steps_ru": [
      "1. source / create_block: Создать материальную прямоугольную заготовку заданных полных размеров.",
      "2. rim / tflex_list_edges: Найти актуальные реальные рёбра по геометрическому selector и проверить их количество.",
      "3. finish / fillet_edges: Заменить выбранные острые кромки реальными радиусными сопряжениями.",
      "4. result_measure / tflex_measure: Измерить конкретный итоговый target отдельно от суммы всей модели."
    ],
    "oracle_status": "pending",
    "oracle_formula_ru": "Из входов: V0=x_mm·y_mm·z_mm,bbox0=C±[x_mm,y_mm,z_mm]/2. Итоговый V=V0−V_removed; независимая формула V_removed для четырёх стыкующихся fillet пока не установлена. Expected.volume_mm3 не является формулой.",
    "oracle_inputs": {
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
    },
    "oracle_pending_reason_ru": "Четыре радиусных сопряжения встречаются в углах рамки. Для итогового объёма нужна независимо установленная геометрия угловых patches; сумма четырёх призматических снятий неверно учитывает углы.",
    "limitations_ru": [
      "Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.",
      "Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.",
      "Selector выбирает реальные внешние выпуклые кромки, не постоянные индексы. Формулы ограничены малыми обработками без самопересечений; фаски здесь45°."
    ],
    "measurement_scope_ru": "target:finish; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём",
    "fixture_expected": {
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
    },
    "fixture_expected_status": "planned_targets_not_observed",
    "acceptance_status": "not_approved"
  },
  "block-top-rim-chamfer": {
    "source_scene_id": "block-top-rim-chamfer",
    "source_suite": "coverage-3-edges",
    "source_file": "examples/coverage-3-edges.json",
    "purpose_ru": "Обработка верхней рамки прямоугольного блока фаской; вариант block-top-rim-chamfer. Вход результата: {\"width_mm\":0.5,\"angle_deg\":45}.",
    "why_steps_ru": [
      "1. source / create_block: Создать материальную прямоугольную заготовку заданных полных размеров.",
      "2. rim / tflex_list_edges: Найти актуальные реальные рёбра по геометрическому selector и проверить их количество.",
      "3. finish / chamfer_edges: Снять материал только с найденных кромок плоскими фасками.",
      "4. result_measure / tflex_measure: Измерить конкретный итоговый target отдельно от суммы всей модели."
    ],
    "oracle_status": "derived",
    "oracle_formula_ru": "a=x_mm,b=y_mm,c=z_mm,w=width_mm,angle_deg=45; ΔV=∫₀ʷ[ab−(a−2u)(b−2u)]du=(a+b)w²−4w³/3; V=abc−ΔV. При2w<min(a,b) bbox исходного блока сохраняется.",
    "oracle_inputs": {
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
    },
    "oracle_pending_reason_ru": null,
    "limitations_ru": [
      "Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.",
      "Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.",
      "Selector выбирает реальные внешние выпуклые кромки, не постоянные индексы. Формулы ограничены малыми обработками без самопересечений; фаски здесь45°."
    ],
    "measurement_scope_ru": "target:finish; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём",
    "fixture_expected": {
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
    },
    "fixture_expected_status": "planned_targets_not_observed",
    "acceptance_status": "not_approved"
  },
  "cylinder-top-ring-fillet": {
    "source_scene_id": "cylinder-top-ring-fillet",
    "source_suite": "coverage-3-edges",
    "source_file": "examples/coverage-3-edges.json",
    "purpose_ru": "Обработка верхней круговой кромки цилиндра радиусом; вариант cylinder-top-ring-fillet. Вход результата: {\"radius_mm\":0.5}.",
    "why_steps_ru": [
      "1. source / create_cylinder: Создать цилиндр по диаметру, полной высоте, центру и мировой оси.",
      "2. rim / tflex_list_edges: Найти актуальные реальные рёбра по геометрическому selector и проверить их количество.",
      "3. finish / fillet_edges: Заменить выбранные острые кромки реальными радиусными сопряжениями.",
      "4. result_measure / tflex_measure: Измерить конкретный итоговый target отдельно от суммы всей модели."
    ],
    "oracle_status": "derived",
    "oracle_formula_ru": "R=diameter_mm/2,H=height_mm,V0=πR²H. r=radius_mm; ρ(u)=R−r+√(r²−u²),0≤u≤r; ΔV=π∫₀ʳ[R²−ρ(u)²]du=π[(2−π/2)Rr²+(π/2−5/3)r³]; V=V0−ΔV. При малой обработке внешний bbox остаётся D,D,H.",
    "oracle_inputs": {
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
    },
    "oracle_pending_reason_ru": null,
    "limitations_ru": [
      "Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.",
      "Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.",
      "Selector выбирает реальные внешние выпуклые кромки, не постоянные индексы. Формулы ограничены малыми обработками без самопересечений; фаски здесь45°."
    ],
    "measurement_scope_ru": "target:finish; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём",
    "fixture_expected": {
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
    },
    "fixture_expected_status": "planned_targets_not_observed",
    "acceptance_status": "not_approved"
  },
  "cylinder-top-ring-chamfer": {
    "source_scene_id": "cylinder-top-ring-chamfer",
    "source_suite": "coverage-3-edges",
    "source_file": "examples/coverage-3-edges.json",
    "purpose_ru": "Обработка верхней круговой кромки цилиндра фаской; вариант cylinder-top-ring-chamfer. Вход результата: {\"width_mm\":0.5,\"angle_deg\":45}.",
    "why_steps_ru": [
      "1. source / create_cylinder: Создать цилиндр по диаметру, полной высоте, центру и мировой оси.",
      "2. rim / tflex_list_edges: Найти актуальные реальные рёбра по геометрическому selector и проверить их количество.",
      "3. finish / chamfer_edges: Снять материал только с найденных кромок плоскими фасками.",
      "4. result_measure / tflex_measure: Измерить конкретный итоговый target отдельно от суммы всей модели."
    ],
    "oracle_status": "derived",
    "oracle_formula_ru": "R=diameter_mm/2,H=height_mm,V0=πR²H. w=width_mm,angle_deg=45; ΔV=π(Rw²−w³/3),V=V0−ΔV — разность цилиндра и усечённого конуса верхнего слоя. При малой обработке внешний bbox остаётся D,D,H.",
    "oracle_inputs": {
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
    },
    "oracle_pending_reason_ru": null,
    "limitations_ru": [
      "Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.",
      "Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.",
      "Selector выбирает реальные внешние выпуклые кромки, не постоянные индексы. Формулы ограничены малыми обработками без самопересечений; фаски здесь45°."
    ],
    "measurement_scope_ru": "target:finish; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём",
    "fixture_expected": {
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
    },
    "fixture_expected_status": "planned_targets_not_observed",
    "acceptance_status": "not_approved"
  },
  "block-single-edge-fillet": {
    "source_scene_id": "block-single-edge-fillet",
    "source_suite": "coverage-3-edges",
    "source_file": "examples/coverage-3-edges.json",
    "purpose_ru": "Обработка одного верхнего ребра радиусом; вариант block-single-edge-fillet. Вход результата: {\"radius_mm\":0.5}.",
    "why_steps_ru": [
      "1. source / create_block: Создать материальную прямоугольную заготовку заданных полных размеров.",
      "2. rim / tflex_list_edges: Найти актуальные реальные рёбра по геометрическому selector и проверить их количество.",
      "3. finish / fillet_edges: Заменить выбранные острые кромки реальными радиусными сопряжениями.",
      "4. result_measure / tflex_measure: Измерить конкретный итоговый target отдельно от суммы всей модели."
    ],
    "oracle_status": "derived",
    "oracle_formula_ru": "a=x_mm,b=y_mm,c=z_mm; ребро при X=max,Z=max имеет длину b,V0=abc. r=radius_mm; ΔV=b·r²(1−π/4),V=V0−ΔV. При малом допустимом размере обработки bbox сохраняется.",
    "oracle_inputs": {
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
    },
    "oracle_pending_reason_ru": null,
    "limitations_ru": [
      "Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.",
      "Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.",
      "Selector выбирает реальные внешние выпуклые кромки, не постоянные индексы. Формулы ограничены малыми обработками без самопересечений; фаски здесь45°."
    ],
    "measurement_scope_ru": "target:finish; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём",
    "fixture_expected": {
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
    },
    "fixture_expected_status": "planned_targets_not_observed",
    "acceptance_status": "not_approved"
  },
  "block-single-edge-chamfer": {
    "source_scene_id": "block-single-edge-chamfer",
    "source_suite": "coverage-3-edges",
    "source_file": "examples/coverage-3-edges.json",
    "purpose_ru": "Обработка одного верхнего ребра фаской; вариант block-single-edge-chamfer. Вход результата: {\"width_mm\":0.5,\"angle_deg\":45}.",
    "why_steps_ru": [
      "1. source / create_block: Создать материальную прямоугольную заготовку заданных полных размеров.",
      "2. rim / tflex_list_edges: Найти актуальные реальные рёбра по геометрическому selector и проверить их количество.",
      "3. finish / chamfer_edges: Снять материал только с найденных кромок плоскими фасками.",
      "4. result_measure / tflex_measure: Измерить конкретный итоговый target отдельно от суммы всей модели."
    ],
    "oracle_status": "derived",
    "oracle_formula_ru": "a=x_mm,b=y_mm,c=z_mm; ребро при X=max,Z=max имеет длину b,V0=abc. w=width_mm,angle_deg=45; ΔV=bw²/2,V=V0−ΔV. При малом допустимом размере обработки bbox сохраняется.",
    "oracle_inputs": {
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
    },
    "oracle_pending_reason_ru": null,
    "limitations_ru": [
      "Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.",
      "Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.",
      "Selector выбирает реальные внешние выпуклые кромки, не постоянные индексы. Формулы ограничены малыми обработками без самопересечений; фаски здесь45°."
    ],
    "measurement_scope_ru": "target:finish; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём",
    "fixture_expected": {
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
    },
    "fixture_expected_status": "planned_targets_not_observed",
    "acceptance_status": "not_approved"
  },
  "sphere-1": {
    "source_scene_id": "sphere-1",
    "source_suite": "coverage-4-family2",
    "source_file": "examples/coverage-4-family2.json",
    "purpose_ru": "Шаровая деталь с контролем перенесённого центра; вариант sphere-1. Вход результата: {\"diameter_mm\":10,\"center_mm\":[0,0,0]}.",
    "why_steps_ru": [
      "1. result / create_sphere: Создать шар по полному диаметру и мировому центру."
    ],
    "oracle_status": "derived",
    "oracle_formula_ru": "D=diameter_mm,r=D/2,C=center_mm; V=4πr³/3=πD³/6; min/max=C∓[r,r,r],size=[D,D,D].",
    "oracle_inputs": {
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
    },
    "oracle_pending_reason_ru": null,
    "limitations_ru": [
      "Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.",
      "Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID."
    ],
    "measurement_scope_ru": "target:result; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём",
    "fixture_expected": {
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
    },
    "fixture_expected_status": "planned_targets_not_observed",
    "acceptance_status": "not_approved"
  },
  "sphere-2": {
    "source_scene_id": "sphere-2",
    "source_suite": "coverage-4-family2",
    "source_file": "examples/coverage-4-family2.json",
    "purpose_ru": "Шаровая деталь с контролем перенесённого центра; вариант sphere-2. Вход результата: {\"diameter_mm\":4,\"center_mm\":[10,-20,30]}.",
    "why_steps_ru": [
      "1. result / create_sphere: Создать шар по полному диаметру и мировому центру."
    ],
    "oracle_status": "derived",
    "oracle_formula_ru": "D=diameter_mm,r=D/2,C=center_mm; V=4πr³/3=πD³/6; min/max=C∓[r,r,r],size=[D,D,D].",
    "oracle_inputs": {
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
    },
    "oracle_pending_reason_ru": null,
    "limitations_ru": [
      "Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.",
      "Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID."
    ],
    "measurement_scope_ru": "target:result; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём",
    "fixture_expected": {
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
    },
    "fixture_expected_status": "planned_targets_not_observed",
    "acceptance_status": "not_approved"
  },
  "torus-1": {
    "source_scene_id": "torus-1",
    "source_suite": "coverage-4-family2",
    "source_file": "examples/coverage-4-family2.json",
    "purpose_ru": "Кольцевой элемент с круглым сечением трубки; вариант torus-1. Вход результата: {\"major_diameter_mm\":20,\"minor_diameter_mm\":4,\"center_mm\":[0,0,0]}.",
    "why_steps_ru": [
      "1. result / create_torus: Создать кольцевую деталь по диаметрам центровой окружности и трубки."
    ],
    "oracle_status": "derived",
    "oracle_formula_ru": "R=major_diameter_mm/2,r=minor_diameter_mm/2,C=center_mm; V=2π²Rr²; size=[2(R+r),2(R+r),2r]; min/max=C∓[R+r,R+r,r]; внутренний диаметр=2(R−r).",
    "oracle_inputs": {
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
    },
    "oracle_pending_reason_ru": null,
    "limitations_ru": [
      "Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.",
      "Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.",
      "R>r>0,ось +Z; major — диаметр центровой окружности, не наружный диаметр."
    ],
    "measurement_scope_ru": "target:result; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём",
    "fixture_expected": {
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
    },
    "fixture_expected_status": "planned_targets_not_observed",
    "acceptance_status": "not_approved"
  },
  "torus-2": {
    "source_scene_id": "torus-2",
    "source_suite": "coverage-4-family2",
    "source_file": "examples/coverage-4-family2.json",
    "purpose_ru": "Кольцевой элемент с круглым сечением трубки; вариант torus-2. Вход результата: {\"major_diameter_mm\":12,\"minor_diameter_mm\":2,\"center_mm\":[10,-20,30]}.",
    "why_steps_ru": [
      "1. result / create_torus: Создать кольцевую деталь по диаметрам центровой окружности и трубки."
    ],
    "oracle_status": "derived",
    "oracle_formula_ru": "R=major_diameter_mm/2,r=minor_diameter_mm/2,C=center_mm; V=2π²Rr²; size=[2(R+r),2(R+r),2r]; min/max=C∓[R+r,R+r,r]; внутренний диаметр=2(R−r).",
    "oracle_inputs": {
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
    },
    "oracle_pending_reason_ru": null,
    "limitations_ru": [
      "Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.",
      "Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.",
      "R>r>0,ось +Z; major — диаметр центровой окружности, не наружный диаметр."
    ],
    "measurement_scope_ru": "target:result; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём",
    "fixture_expected": {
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
    },
    "fixture_expected_status": "planned_targets_not_observed",
    "acceptance_status": "not_approved"
  },
  "revolve-front-z": {
    "source_scene_id": "revolve-front-z",
    "source_suite": "coverage-4-family2",
    "source_file": "examples/coverage-4-family2.json",
    "purpose_ru": "Осесимметричная заготовка из прямоугольного радиального сечения вокруг Z; вариант revolve-front-z. Вход результата: {\"axis_start_mm\":[0,0,0],\"axis_end_mm\":[0,0,10],\"angle_deg\":360}.",
    "why_steps_ru": [
      "1. profile / create_rectangle_profile: Подготовить замкнутый прямоугольный контур в локальном базисе рабочей плоскости.",
      "2. result / revolve_profile: Повернуть листовой профиль вокруг мировой оси на полный оборот."
    ],
    "oracle_status": "derived",
    "oracle_formula_ru": "Для заданной области одна радиальная граница лежит на оси: R=profile.x_mm,H=profile.y_mm,V=πR²H. В кольцевом случае V=π(Rout²−Rin²)H. На Front данной сцены bbox=[−R,−R,0]..[R,R,H]; на Top данной сцены bbox=[−R,−H,−R]..[R,0,R]. Границы следуют из plane,profile_translation_mm и мировой оси.",
    "oracle_inputs": {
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
    },
    "oracle_pending_reason_ru": null,
    "limitations_ru": [
      "Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.",
      "Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.",
      "Только полный оборот360°. Маппинг локальных координат зависит от рабочей плоскости; область не пересекает ось внутренностью."
    ],
    "measurement_scope_ru": "target:result; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём",
    "fixture_expected": {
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
    },
    "fixture_expected_status": "planned_targets_not_observed",
    "acceptance_status": "not_approved"
  },
  "revolve-top-y": {
    "source_scene_id": "revolve-top-y",
    "source_suite": "coverage-4-family2",
    "source_file": "examples/coverage-4-family2.json",
    "purpose_ru": "Осесимметричная заготовка из прямоугольного радиального сечения вокруг Y; вариант revolve-top-y. Вход результата: {\"axis_start_mm\":[0,0,0],\"axis_end_mm\":[0,10,0],\"angle_deg\":360}.",
    "why_steps_ru": [
      "1. profile / create_rectangle_profile: Подготовить замкнутый прямоугольный контур в локальном базисе рабочей плоскости.",
      "2. result / revolve_profile: Повернуть листовой профиль вокруг мировой оси на полный оборот."
    ],
    "oracle_status": "derived",
    "oracle_formula_ru": "Для заданной области одна радиальная граница лежит на оси: R=profile.x_mm,H=profile.y_mm,V=πR²H. В кольцевом случае V=π(Rout²−Rin²)H. На Front данной сцены bbox=[−R,−R,0]..[R,R,H]; на Top данной сцены bbox=[−R,−H,−R]..[R,0,R]. Границы следуют из plane,profile_translation_mm и мировой оси.",
    "oracle_inputs": {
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
    },
    "oracle_pending_reason_ru": null,
    "limitations_ru": [
      "Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.",
      "Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.",
      "Только полный оборот360°. Маппинг локальных координат зависит от рабочей плоскости; область не пересекает ось внутренностью."
    ],
    "measurement_scope_ru": "target:result; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём",
    "fixture_expected": {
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
    },
    "fixture_expected_status": "planned_targets_not_observed",
    "acceptance_status": "not_approved"
  },
  "sweep-z-1": {
    "source_scene_id": "sweep-z-1",
    "source_suite": "coverage-4-family2",
    "source_file": "examples/coverage-4-family2.json",
    "purpose_ru": "Прямой круглый стержень между заданными мировыми точками; вариант sweep-z-1. Вход результата: {\"path_points_mm\":[[0,0,0],[0,0,12]]}.",
    "why_steps_ru": [
      "1. profile / create_circle_profile: Подготовить круговое листовое сечение в заданной плоскости и положении.",
      "2. result / sweep_profile: Перенести сечение вдоль прямой направляющей с постоянной площадью сечения."
    ],
    "oracle_status": "derived",
    "oracle_formula_ru": "r=profile.diameter_mm/2,P0=path_points_mm[0],P1=path_points_mm[1]; L=||P1−P0||,V=πr²L. Здесь P1−P0=(0,0,L),bbox=[P0x−r,P0y−r,P0z]..[P0x+r,P0y+r,P1z].",
    "oracle_inputs": {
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
    },
    "oracle_pending_reason_ru": null,
    "limitations_ru": [
      "Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.",
      "Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.",
      "Профиль перпендикулярен пути и находится в начале. Криволинейный путь и самопересечения этим эталоном не покрыты."
    ],
    "measurement_scope_ru": "target:result; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём",
    "fixture_expected": {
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
    },
    "fixture_expected_status": "planned_targets_not_observed",
    "acceptance_status": "not_approved"
  },
  "sweep-z-2": {
    "source_scene_id": "sweep-z-2",
    "source_suite": "coverage-4-family2",
    "source_file": "examples/coverage-4-family2.json",
    "purpose_ru": "Прямой круглый стержень между заданными мировыми точками; вариант sweep-z-2. Вход результата: {\"path_points_mm\":[[10,-20,30],[10,-20,37]]}.",
    "why_steps_ru": [
      "1. profile / create_circle_profile: Подготовить круговое листовое сечение в заданной плоскости и положении.",
      "2. result / sweep_profile: Перенести сечение вдоль прямой направляющей с постоянной площадью сечения."
    ],
    "oracle_status": "derived",
    "oracle_formula_ru": "r=profile.diameter_mm/2,P0=path_points_mm[0],P1=path_points_mm[1]; L=||P1−P0||,V=πr²L. Здесь P1−P0=(0,0,L),bbox=[P0x−r,P0y−r,P0z]..[P0x+r,P0y+r,P1z].",
    "oracle_inputs": {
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
    },
    "oracle_pending_reason_ru": null,
    "limitations_ru": [
      "Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.",
      "Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.",
      "Профиль перпендикулярен пути и находится в начале. Криволинейный путь и самопересечения этим эталоном не покрыты."
    ],
    "measurement_scope_ru": "target:result; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём",
    "fixture_expected": {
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
    },
    "fixture_expected_status": "planned_targets_not_observed",
    "acceptance_status": "not_approved"
  },
  "loft-circles-1": {
    "source_scene_id": "loft-circles-1",
    "source_suite": "coverage-4-family2",
    "source_file": "examples/coverage-4-family2.json",
    "purpose_ru": "Прямой переход между соосными круглыми сечениями; вариант loft-circles-1. Вход результата: {}.",
    "why_steps_ru": [
      "1. lower / create_circle_profile: Подготовить круговое листовое сечение в заданной плоскости и положении.",
      "2. upper / create_circle_profile: Подготовить круговое листовое сечение в заданной плоскости и положении.",
      "3. result / loft_profiles: Соединить два сечения линейным переходом с учётом размеров и расстояния."
    ],
    "oracle_status": "derived",
    "oracle_formula_ru": "r0=lower.diameter_mm/2,r1=upper.diameter_mm/2,h=|upper.profile_translation_mm[2]−lower.profile_translation_mm[2]|; V=πh(r0²+r0r1+r1²)/3=π∫₀ʰ[r0+(r1−r0)z/h]²dz; bboxXY=Cxy±max(r0,r1),Z от центра нижнего до центра верхнего круга. Для НЕгомотетичных прямоугольников иной эталон: V=h∫₀¹(a0+Δa·t)(b0+Δb·t)dt=h[a0b0+(a0Δb+b0Δa)/2+ΔaΔb/3].",
    "oracle_inputs": {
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
    },
    "oracle_pending_reason_ru": null,
    "limitations_ru": [
      "Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.",
      "Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.",
      "В этой сцене именно круги; прямоугольный integral приведён для различения, не подменяет входные сущности. Нужны соосность и параллельность."
    ],
    "measurement_scope_ru": "target:result; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём",
    "fixture_expected": {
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
    },
    "fixture_expected_status": "planned_targets_not_observed",
    "acceptance_status": "not_approved"
  },
  "loft-circles-2": {
    "source_scene_id": "loft-circles-2",
    "source_suite": "coverage-4-family2",
    "source_file": "examples/coverage-4-family2.json",
    "purpose_ru": "Прямой переход между соосными круглыми сечениями; вариант loft-circles-2. Вход результата: {}.",
    "why_steps_ru": [
      "1. lower / create_circle_profile: Подготовить круговое листовое сечение в заданной плоскости и положении.",
      "2. upper / create_circle_profile: Подготовить круговое листовое сечение в заданной плоскости и положении.",
      "3. result / loft_profiles: Соединить два сечения линейным переходом с учётом размеров и расстояния."
    ],
    "oracle_status": "derived",
    "oracle_formula_ru": "r0=lower.diameter_mm/2,r1=upper.diameter_mm/2,h=|upper.profile_translation_mm[2]−lower.profile_translation_mm[2]|; V=πh(r0²+r0r1+r1²)/3=π∫₀ʰ[r0+(r1−r0)z/h]²dz; bboxXY=Cxy±max(r0,r1),Z от центра нижнего до центра верхнего круга. Для НЕгомотетичных прямоугольников иной эталон: V=h∫₀¹(a0+Δa·t)(b0+Δb·t)dt=h[a0b0+(a0Δb+b0Δa)/2+ΔaΔb/3].",
    "oracle_inputs": {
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
    },
    "oracle_pending_reason_ru": null,
    "limitations_ru": [
      "Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.",
      "Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.",
      "В этой сцене именно круги; прямоугольный integral приведён для различения, не подменяет входные сущности. Нужны соосность и параллельность."
    ],
    "measurement_scope_ru": "target:result; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём",
    "fixture_expected": {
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
    },
    "fixture_expected_status": "planned_targets_not_observed",
    "acceptance_status": "not_approved"
  },
  "path-straight-xy": {
    "source_scene_id": "path-straight-xy",
    "source_suite": "coverage-5-family3",
    "source_file": "examples/coverage-5-family3.json",
    "purpose_ru": "Прямая направляющая с независимым контролем длины; вариант path-straight-xy. Вход результата: {\"points_mm\":[[0,0,0],[3,4,0]]}.",
    "why_steps_ru": [
      "1. result / create_polyline_path: Построить открытую цепь прямых сегментов по порядку мировых точек."
    ],
    "oracle_status": "derived",
    "oracle_formula_ru": "Pi=points_mm[i]; L=Σi||P(i+1)−Pi||; bbox_j=[min_i Pij,max_i Pij]. Последнюю точку не соединять с первой. Одна связная открытая цепь даёт один wire, не solid.",
    "oracle_inputs": {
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
    },
    "oracle_pending_reason_ru": null,
    "limitations_ru": [
      "Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.",
      "Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID."
    ],
    "measurement_scope_ru": "target:result; метрики узла/опоры/wire/surface,solid-объём неприменим",
    "fixture_expected": {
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
    },
    "fixture_expected_status": "planned_targets_not_observed",
    "acceptance_status": "not_approved"
  },
  "path-bent-translated": {
    "source_scene_id": "path-bent-translated",
    "source_suite": "coverage-5-family3",
    "source_file": "examples/coverage-5-family3.json",
    "purpose_ru": "Ломаная направляющая с независимым контролем длины; вариант path-bent-translated. Вход результата: {\"points_mm\":[[10,-20,30],[13,-20,30],[13,-16,30]]}.",
    "why_steps_ru": [
      "1. result / create_polyline_path: Построить открытую цепь прямых сегментов по порядку мировых точек."
    ],
    "oracle_status": "derived",
    "oracle_formula_ru": "Pi=points_mm[i]; L=Σi||P(i+1)−Pi||; bbox_j=[min_i Pij,max_i Pij]. Последнюю точку не соединять с первой. Одна связная открытая цепь даёт один wire, не solid.",
    "oracle_inputs": {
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
    },
    "oracle_pending_reason_ru": null,
    "limitations_ru": [
      "Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.",
      "Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID."
    ],
    "measurement_scope_ru": "target:result; метрики узла/опоры/wire/surface,solid-объём неприменим",
    "fixture_expected": {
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
    },
    "fixture_expected_status": "planned_targets_not_observed",
    "acceptance_status": "not_approved"
  },
  "lcs-plane-offset-positive": {
    "source_scene_id": "lcs-plane-offset-positive",
    "source_suite": "coverage-5-family3",
    "source_file": "examples/coverage-5-family3.json",
    "purpose_ru": "Рабочая плоскость с управляемым отступом от ЛСК; вариант lcs-plane-offset-positive. Вход результата: {\"orientation\":\"XY\",\"offset_mm\":5}.",
    "why_steps_ru": [
      "1. frame / create_points_lcs: Задать начало и базис ЛСК через три мировые точки.",
      "2. result / create_lcs_plane: Получить XY-плоскость ЛСК со знаковым отступом вдоль нормали."
    ],
    "oracle_status": "derived",
    "oracle_formula_ru": "O=origin_mm; ex=normalize(x_point_mm−O); ez=normalize(ex×(y_point_mm−O)); ey=ez×ex. Для ЛСК: origin=O,оси ex,ey,ez. Для XY-плоскости: O_plane=O+offset_mm·ez,normal=ez,axis_x=ex.",
    "oracle_inputs": {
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
    },
    "oracle_pending_reason_ru": null,
    "limitations_ru": [
      "Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.",
      "Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.",
      "Точки должны быть различными и неколлинеарными. Смещение по нормали ЛСК не обязательно совпадает с мировой Z."
    ],
    "measurement_scope_ru": "target:result; метрики узла/опоры/wire/surface,solid-объём неприменим",
    "fixture_expected": {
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
    },
    "fixture_expected_status": "planned_targets_not_observed",
    "acceptance_status": "not_approved"
  },
  "lcs-plane-rotated-offset-negative": {
    "source_scene_id": "lcs-plane-rotated-offset-negative",
    "source_suite": "coverage-5-family3",
    "source_file": "examples/coverage-5-family3.json",
    "purpose_ru": "Рабочая плоскость с управляемым отступом от ЛСК; вариант lcs-plane-rotated-offset-negative. Вход результата: {\"orientation\":\"XY\",\"offset_mm\":-2}.",
    "why_steps_ru": [
      "1. frame / create_points_lcs: Задать начало и базис ЛСК через три мировые точки.",
      "2. result / create_lcs_plane: Получить XY-плоскость ЛСК со знаковым отступом вдоль нормали."
    ],
    "oracle_status": "derived",
    "oracle_formula_ru": "O=origin_mm; ex=normalize(x_point_mm−O); ez=normalize(ex×(y_point_mm−O)); ey=ez×ex. Для ЛСК: origin=O,оси ex,ey,ez. Для XY-плоскости: O_plane=O+offset_mm·ez,normal=ez,axis_x=ex.",
    "oracle_inputs": {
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
    },
    "oracle_pending_reason_ru": null,
    "limitations_ru": [
      "Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.",
      "Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.",
      "Точки должны быть различными и неколлинеарными. Смещение по нормали ЛСК не обязательно совпадает с мировой Z."
    ],
    "measurement_scope_ru": "target:result; метрики узла/опоры/wire/surface,solid-объём неприменим",
    "fixture_expected": {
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
    },
    "fixture_expected_status": "planned_targets_not_observed",
    "acceptance_status": "not_approved"
  },
  "sheet-straight-x-extrude-z": {
    "source_scene_id": "sheet-straight-x-extrude-z",
    "source_suite": "coverage-5-family3",
    "source_file": "examples/coverage-5-family3.json",
    "purpose_ru": "Листовая стенка выдавливанием прямого отрезка; вариант sheet-straight-x-extrude-z. Вход результата: {\"axis_start_mm\":[0,0,0],\"axis_end_mm\":[0,0,1],\"depth_mm\":4}.",
    "why_steps_ru": [
      "1. path / create_polyline_path: Построить открытую цепь прямых сегментов по порядку мировых точек.",
      "2. result / extrude_curve_surface: Протянуть открытую кривую вдоль явного направления и получить поверхность, а не тонкий solid."
    ],
    "oracle_status": "derived",
    "oracle_formula_ru": "v=P1−P0 по points_mm пути,d=normalize(axis_end_mm−axis_start_mm),H=depth_mm; A=H·||v×d||. Здесь v⊥d,поэтому A=H·||v||. Bbox — экстремумы P0,P1,P0+Hd,P1+Hd. Solid-объём отсутствует.",
    "oracle_inputs": {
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
    },
    "oracle_pending_reason_ru": null,
    "limitations_ru": [
      "Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.",
      "Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.",
      "Четыре угла описывают только один прямой сегмент. Для ломаной суммировать площади по сегментам и проверять наложения."
    ],
    "measurement_scope_ru": "target:result; метрики узла/опоры/wire/surface,solid-объём неприменим",
    "fixture_expected": {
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
    },
    "fixture_expected_status": "planned_targets_not_observed",
    "acceptance_status": "not_approved"
  },
  "sheet-diagonal-translated-extrude-z": {
    "source_scene_id": "sheet-diagonal-translated-extrude-z",
    "source_suite": "coverage-5-family3",
    "source_file": "examples/coverage-5-family3.json",
    "purpose_ru": "Листовая стенка выдавливанием диагонального отрезка; вариант sheet-diagonal-translated-extrude-z. Вход результата: {\"axis_start_mm\":[10,-20,30],\"axis_end_mm\":[10,-20,31],\"depth_mm\":2}.",
    "why_steps_ru": [
      "1. path / create_polyline_path: Построить открытую цепь прямых сегментов по порядку мировых точек.",
      "2. result / extrude_curve_surface: Протянуть открытую кривую вдоль явного направления и получить поверхность, а не тонкий solid."
    ],
    "oracle_status": "derived",
    "oracle_formula_ru": "v=P1−P0 по points_mm пути,d=normalize(axis_end_mm−axis_start_mm),H=depth_mm; A=H·||v×d||. Здесь v⊥d,поэтому A=H·||v||. Bbox — экстремумы P0,P1,P0+Hd,P1+Hd. Solid-объём отсутствует.",
    "oracle_inputs": {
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
    },
    "oracle_pending_reason_ru": null,
    "limitations_ru": [
      "Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.",
      "Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.",
      "Четыре угла описывают только один прямой сегмент. Для ломаной суммировать площади по сегментам и проверять наложения."
    ],
    "measurement_scope_ru": "target:result; метрики узла/опоры/wire/surface,solid-объём неприменим",
    "fixture_expected": {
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
    },
    "fixture_expected_status": "planned_targets_not_observed",
    "acceptance_status": "not_approved"
  },
  "helical-right-z-r4-p1-n5": {
    "source_scene_id": "helical-right-z-r4-p1-n5",
    "source_suite": "coverage-6-helical",
    "source_file": "examples/coverage-6-helical.json",
    "purpose_ru": "Самостоятельный физический винтовой виток с треугольным сечением; вариант helical-right-z-r4-p1-n5. Вход результата: {\"points_mm\":[[-0.3,-0.3],[0.3,0],[-0.3,0.3]],\"radius_mm\":4,\"pitch_mm\":1,\"turns\":5,\"sections_per_turn\":96,\"handedness\":\"right\",\"origin_mm\":[0,0,0],\"axis\":\"Z\",\"initial_phase_deg\":180,\"max_sampled_deviation_mm\":0.002}.",
    "why_steps_ru": [
      "1. helix / create_helical_sweep: Интерполировать непрерывный физический виток по сечениям; плотность влияет на приближение."
    ],
    "oracle_status": "derived",
    "oracle_formula_ru": "ri=radius_mm+points_mm[i][0],zi=points_mm[i][1]; ci=ri·z(i+1)−r(i+1)·zi; A=|Σci|/2; r_centroid=Σ(ri+r(i+1))ci/(3Σci). Номинальный объём идеальной винтовой протяжки V_nom=A·r_centroid·2π·turns. Номинальная длина спирали вершины Li=turns·√((2πri)²+pitch_mm²); осевой ход=pitch_mm·turns. Фаза и рука определяют ориентацию/знак хода, не модуль объёма.",
    "oracle_inputs": {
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
    },
    "oracle_pending_reason_ru": null,
    "limitations_ru": [
      "Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.",
      "Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.",
      "Это nominal-эталон, не точная формула объёма интерполированного BRep. Проверять sampled deviation, знак хода и покрытие всех вершин; выборка не даёт глобального error bound. Виток не является готовой метрической резьбой."
    ],
    "measurement_scope_ru": "target:helix; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём",
    "fixture_expected": {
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
    },
    "fixture_expected_status": "planned_targets_not_observed",
    "acceptance_status": "not_approved"
  },
  "shell-inward-closed-l10": {
    "source_scene_id": "shell-inward-closed-l10",
    "source_suite": "coverage-7-family4",
    "source_file": "examples/coverage-7-family4.json",
    "purpose_ru": "Закрытый полый корпус с внутренней полостью; вариант shell-inward-closed-l10. Вход результата: {\"thickness_mm\":1,\"side\":\"inward\"}.",
    "why_steps_ru": [
      "1. source / create_block: Создать материальную прямоугольную заготовку заданных полных размеров.",
      "2. result / shell_body: Сместить стенки внутрь или наружу; при удалении верхней грани открыть полость."
    ],
    "oracle_status": "derived",
    "oracle_formula_ru": "L=source.x_mm=source.y_mm=source.z_mm,t=thickness_mm,C=source.center_mm; V=L³−(L−2t)³; min/max=C∓[L/2,L/2,L/2],size=[L,L,L].",
    "oracle_inputs": {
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
    },
    "oracle_pending_reason_ru": null,
    "limitations_ru": [
      "Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.",
      "Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.",
      "Удаляется именно Z=max грань. Inward требует0<2t<L. Наружный эталон предполагает плоское продолжение стенок без скруглённых offset-углов. Перенос центра не меняет объём."
    ],
    "measurement_scope_ru": "target:result; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём",
    "fixture_expected": {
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
    },
    "fixture_expected_status": "planned_targets_not_observed",
    "acceptance_status": "not_approved"
  },
  "shell-inward-top-open-l10": {
    "source_scene_id": "shell-inward-top-open-l10",
    "source_suite": "coverage-7-family4",
    "source_file": "examples/coverage-7-family4.json",
    "purpose_ru": "Корпус-стакан с верхним входом с внутренней полостью; вариант shell-inward-top-open-l10. Вход результата: {\"thickness_mm\":1,\"side\":\"inward\"}.",
    "why_steps_ru": [
      "1. source / create_block: Создать материальную прямоугольную заготовку заданных полных размеров.",
      "2. top / tflex_list_faces: Найти реальные грани по геометрическому selector; не копировать условные индексы.",
      "3. result / shell_body: Сместить стенки внутрь или наружу; при удалении верхней грани открыть полость."
    ],
    "oracle_status": "derived",
    "oracle_formula_ru": "L=source.x_mm=source.y_mm=source.z_mm,t=thickness_mm,C=source.center_mm; V=L³−(L−2t)²(L−t); min/max=C∓[L/2,L/2,L/2],size=[L,L,L].",
    "oracle_inputs": {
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
    },
    "oracle_pending_reason_ru": null,
    "limitations_ru": [
      "Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.",
      "Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.",
      "Удаляется именно Z=max грань. Inward требует0<2t<L. Наружный эталон предполагает плоское продолжение стенок без скруглённых offset-углов. Перенос центра не меняет объём."
    ],
    "measurement_scope_ru": "target:result; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём",
    "fixture_expected": {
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
    },
    "fixture_expected_status": "planned_targets_not_observed",
    "acceptance_status": "not_approved"
  },
  "shell-outward-closed-l10": {
    "source_scene_id": "shell-outward-closed-l10",
    "source_suite": "coverage-7-family4",
    "source_file": "examples/coverage-7-family4.json",
    "purpose_ru": "Закрытый полый корпус с наружным наращиванием стенок; вариант shell-outward-closed-l10. Вход результата: {\"thickness_mm\":1,\"side\":\"outward\"}.",
    "why_steps_ru": [
      "1. source / create_block: Создать материальную прямоугольную заготовку заданных полных размеров.",
      "2. result / shell_body: Сместить стенки внутрь или наружу; при удалении верхней грани открыть полость."
    ],
    "oracle_status": "derived",
    "oracle_formula_ru": "L=source.x_mm=source.y_mm=source.z_mm,t=thickness_mm,C=source.center_mm; V=(L+2t)³−L³; min/max=C∓[L/2+t,L/2+t,L/2+t],size=[L+2t,L+2t,L+2t].",
    "oracle_inputs": {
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
    },
    "oracle_pending_reason_ru": null,
    "limitations_ru": [
      "Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.",
      "Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.",
      "Удаляется именно Z=max грань. Inward требует0<2t<L. Наружный эталон предполагает плоское продолжение стенок без скруглённых offset-углов. Перенос центра не меняет объём."
    ],
    "measurement_scope_ru": "target:result; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём",
    "fixture_expected": {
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
    },
    "fixture_expected_status": "planned_targets_not_observed",
    "acceptance_status": "not_approved"
  },
  "shell-outward-top-open-l10": {
    "source_scene_id": "shell-outward-top-open-l10",
    "source_suite": "coverage-7-family4",
    "source_file": "examples/coverage-7-family4.json",
    "purpose_ru": "Корпус-стакан с верхним входом с наружным наращиванием стенок; вариант shell-outward-top-open-l10. Вход результата: {\"thickness_mm\":1,\"side\":\"outward\"}.",
    "why_steps_ru": [
      "1. source / create_block: Создать материальную прямоугольную заготовку заданных полных размеров.",
      "2. top / tflex_list_faces: Найти реальные грани по геометрическому selector; не копировать условные индексы.",
      "3. result / shell_body: Сместить стенки внутрь или наружу; при удалении верхней грани открыть полость."
    ],
    "oracle_status": "derived",
    "oracle_formula_ru": "L=source.x_mm=source.y_mm=source.z_mm,t=thickness_mm,C=source.center_mm; V=(L+2t)²(L+t)−L³; min=C−[L/2+t,L/2+t,L/2+t],max=C+[L/2+t,L/2+t,L/2],size=[L+2t,L+2t,L+t].",
    "oracle_inputs": {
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
    },
    "oracle_pending_reason_ru": null,
    "limitations_ru": [
      "Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.",
      "Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.",
      "Удаляется именно Z=max грань. Inward требует0<2t<L. Наружный эталон предполагает плоское продолжение стенок без скруглённых offset-углов. Перенос центра не меняет объём."
    ],
    "measurement_scope_ru": "target:result; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём",
    "fixture_expected": {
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
    },
    "fixture_expected_status": "planned_targets_not_observed",
    "acceptance_status": "not_approved"
  },
  "shell-inward-closed-l6-translated": {
    "source_scene_id": "shell-inward-closed-l6-translated",
    "source_suite": "coverage-7-family4",
    "source_file": "examples/coverage-7-family4.json",
    "purpose_ru": "Закрытый полый корпус с внутренней полостью; вариант shell-inward-closed-l6-translated. Вход результата: {\"thickness_mm\":0.5,\"side\":\"inward\"}.",
    "why_steps_ru": [
      "1. source / create_block: Создать материальную прямоугольную заготовку заданных полных размеров.",
      "2. result / shell_body: Сместить стенки внутрь или наружу; при удалении верхней грани открыть полость."
    ],
    "oracle_status": "derived",
    "oracle_formula_ru": "L=source.x_mm=source.y_mm=source.z_mm,t=thickness_mm,C=source.center_mm; V=L³−(L−2t)³; min/max=C∓[L/2,L/2,L/2],size=[L,L,L].",
    "oracle_inputs": {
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
    },
    "oracle_pending_reason_ru": null,
    "limitations_ru": [
      "Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.",
      "Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.",
      "Удаляется именно Z=max грань. Inward требует0<2t<L. Наружный эталон предполагает плоское продолжение стенок без скруглённых offset-углов. Перенос центра не меняет объём."
    ],
    "measurement_scope_ru": "target:result; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём",
    "fixture_expected": {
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
    },
    "fixture_expected_status": "planned_targets_not_observed",
    "acceptance_status": "not_approved"
  },
  "shell-inward-top-open-l6-translated": {
    "source_scene_id": "shell-inward-top-open-l6-translated",
    "source_suite": "coverage-7-family4",
    "source_file": "examples/coverage-7-family4.json",
    "purpose_ru": "Корпус-стакан с верхним входом с внутренней полостью; вариант shell-inward-top-open-l6-translated. Вход результата: {\"thickness_mm\":0.5,\"side\":\"inward\"}.",
    "why_steps_ru": [
      "1. source / create_block: Создать материальную прямоугольную заготовку заданных полных размеров.",
      "2. top / tflex_list_faces: Найти реальные грани по геометрическому selector; не копировать условные индексы.",
      "3. result / shell_body: Сместить стенки внутрь или наружу; при удалении верхней грани открыть полость."
    ],
    "oracle_status": "derived",
    "oracle_formula_ru": "L=source.x_mm=source.y_mm=source.z_mm,t=thickness_mm,C=source.center_mm; V=L³−(L−2t)²(L−t); min/max=C∓[L/2,L/2,L/2],size=[L,L,L].",
    "oracle_inputs": {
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
    },
    "oracle_pending_reason_ru": null,
    "limitations_ru": [
      "Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.",
      "Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.",
      "Удаляется именно Z=max грань. Inward требует0<2t<L. Наружный эталон предполагает плоское продолжение стенок без скруглённых offset-углов. Перенос центра не меняет объём."
    ],
    "measurement_scope_ru": "target:result; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём",
    "fixture_expected": {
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
    },
    "fixture_expected_status": "planned_targets_not_observed",
    "acceptance_status": "not_approved"
  },
  "shell-outward-closed-l6-translated": {
    "source_scene_id": "shell-outward-closed-l6-translated",
    "source_suite": "coverage-7-family4",
    "source_file": "examples/coverage-7-family4.json",
    "purpose_ru": "Закрытый полый корпус с наружным наращиванием стенок; вариант shell-outward-closed-l6-translated. Вход результата: {\"thickness_mm\":0.5,\"side\":\"outward\"}.",
    "why_steps_ru": [
      "1. source / create_block: Создать материальную прямоугольную заготовку заданных полных размеров.",
      "2. result / shell_body: Сместить стенки внутрь или наружу; при удалении верхней грани открыть полость."
    ],
    "oracle_status": "derived",
    "oracle_formula_ru": "L=source.x_mm=source.y_mm=source.z_mm,t=thickness_mm,C=source.center_mm; V=(L+2t)³−L³; min/max=C∓[L/2+t,L/2+t,L/2+t],size=[L+2t,L+2t,L+2t].",
    "oracle_inputs": {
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
    },
    "oracle_pending_reason_ru": null,
    "limitations_ru": [
      "Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.",
      "Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.",
      "Удаляется именно Z=max грань. Inward требует0<2t<L. Наружный эталон предполагает плоское продолжение стенок без скруглённых offset-углов. Перенос центра не меняет объём."
    ],
    "measurement_scope_ru": "target:result; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём",
    "fixture_expected": {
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
    },
    "fixture_expected_status": "planned_targets_not_observed",
    "acceptance_status": "not_approved"
  },
  "shell-outward-top-open-l6-translated": {
    "source_scene_id": "shell-outward-top-open-l6-translated",
    "source_suite": "coverage-7-family4",
    "source_file": "examples/coverage-7-family4.json",
    "purpose_ru": "Корпус-стакан с верхним входом с наружным наращиванием стенок; вариант shell-outward-top-open-l6-translated. Вход результата: {\"thickness_mm\":0.5,\"side\":\"outward\"}.",
    "why_steps_ru": [
      "1. source / create_block: Создать материальную прямоугольную заготовку заданных полных размеров.",
      "2. top / tflex_list_faces: Найти реальные грани по геометрическому selector; не копировать условные индексы.",
      "3. result / shell_body: Сместить стенки внутрь или наружу; при удалении верхней грани открыть полость."
    ],
    "oracle_status": "derived",
    "oracle_formula_ru": "L=source.x_mm=source.y_mm=source.z_mm,t=thickness_mm,C=source.center_mm; V=(L+2t)²(L+t)−L³; min=C−[L/2+t,L/2+t,L/2+t],max=C+[L/2+t,L/2+t,L/2],size=[L+2t,L+2t,L+t].",
    "oracle_inputs": {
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
    },
    "oracle_pending_reason_ru": null,
    "limitations_ru": [
      "Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.",
      "Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.",
      "Удаляется именно Z=max грань. Inward требует0<2t<L. Наружный эталон предполагает плоское продолжение стенок без скруглённых offset-углов. Перенос центра не меняет объём."
    ],
    "measurement_scope_ru": "target:result; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём",
    "fixture_expected": {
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
    },
    "fixture_expected_status": "planned_targets_not_observed",
    "acceptance_status": "not_approved"
  },
  "cut-z-positive-l10": {
    "source_scene_id": "cut-z-positive-l10",
    "source_suite": "coverage-7-family4",
    "source_file": "examples/coverage-7-family4.json",
    "purpose_ru": "Обрезка кубической заготовки с сохранением верхнего слоя; вариант cut-z-positive-l10. Вход результата: {\"keep_side\":\"positive_normal\"}.",
    "why_steps_ru": [
      "1. source / create_block: Создать материальную прямоугольную заготовку заданных полных размеров.",
      "2. frame / create_points_lcs: Задать начало и базис ЛСК через три мировые точки.",
      "3. plane / create_lcs_plane: Получить XY-плоскость ЛСК со знаковым отступом вдоль нормали.",
      "4. result / cut_by_plane: Оставить выбранное полупространство относительно настоящей плоскости и её нормали."
    ],
    "oracle_status": "derived",
    "oracle_formula_ru": "L=source.x_mm,C=source.center_mm;n=eZ_LCS,q=origin_LCS+offset_mm·n. Здесь n=(0,0,1),zmin=Cz−L/2,zmax=Cz+L/2. Positive: zlo=max(zmin,qz),zhi=zmax; negative: zlo=zmin,zhi=min(zmax,qz). H=max(0,zhi−zlo),V=L²H; bboxXY=Cxy±L/2,bboxZ=[zlo,zhi] приH>0.",
    "oracle_inputs": {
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
    },
    "oracle_pending_reason_ru": null,
    "limitations_ru": [
      "Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.",
      "Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.",
      "Полупространство определяется знаком n·(P−q). Формула горизонтального слоя не переносится на произвольный наклонный срез.",
      "Перед изменением измерить свежие target/tool и владельцев выбранных face/edge; после вспомогательных построений повторно проверить solid-модель. valid=false или Check13803 останавливает цепочку: совпадения bbox недостаточно. Это правило сценария; ранний native guard реализован только в изолированном family5-кандидате, не заявлен как установленный runtime."
    ],
    "measurement_scope_ru": "target:result; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём",
    "fixture_expected": {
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
    },
    "fixture_expected_status": "planned_targets_not_observed",
    "acceptance_status": "not_approved"
  },
  "cut-z-negative-l10": {
    "source_scene_id": "cut-z-negative-l10",
    "source_suite": "coverage-7-family4",
    "source_file": "examples/coverage-7-family4.json",
    "purpose_ru": "Обрезка кубической заготовки с сохранением нижнего слоя; вариант cut-z-negative-l10. Вход результата: {\"keep_side\":\"negative_normal\"}.",
    "why_steps_ru": [
      "1. source / create_block: Создать материальную прямоугольную заготовку заданных полных размеров.",
      "2. frame / create_points_lcs: Задать начало и базис ЛСК через три мировые точки.",
      "3. plane / create_lcs_plane: Получить XY-плоскость ЛСК со знаковым отступом вдоль нормали.",
      "4. result / cut_by_plane: Оставить выбранное полупространство относительно настоящей плоскости и её нормали."
    ],
    "oracle_status": "derived",
    "oracle_formula_ru": "L=source.x_mm,C=source.center_mm;n=eZ_LCS,q=origin_LCS+offset_mm·n. Здесь n=(0,0,1),zmin=Cz−L/2,zmax=Cz+L/2. Positive: zlo=max(zmin,qz),zhi=zmax; negative: zlo=zmin,zhi=min(zmax,qz). H=max(0,zhi−zlo),V=L²H; bboxXY=Cxy±L/2,bboxZ=[zlo,zhi] приH>0.",
    "oracle_inputs": {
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
    },
    "oracle_pending_reason_ru": null,
    "limitations_ru": [
      "Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.",
      "Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.",
      "Полупространство определяется знаком n·(P−q). Формула горизонтального слоя не переносится на произвольный наклонный срез.",
      "Перед изменением измерить свежие target/tool и владельцев выбранных face/edge; после вспомогательных построений повторно проверить solid-модель. valid=false или Check13803 останавливает цепочку: совпадения bbox недостаточно. Это правило сценария; ранний native guard реализован только в изолированном family5-кандидате, не заявлен как установленный runtime."
    ],
    "measurement_scope_ru": "target:result; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём",
    "fixture_expected": {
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
    },
    "fixture_expected_status": "planned_targets_not_observed",
    "acceptance_status": "not_approved"
  },
  "cut-z-positive-l6-translated": {
    "source_scene_id": "cut-z-positive-l6-translated",
    "source_suite": "coverage-7-family4",
    "source_file": "examples/coverage-7-family4.json",
    "purpose_ru": "Обрезка кубической заготовки с сохранением верхнего слоя; вариант cut-z-positive-l6-translated. Вход результата: {\"keep_side\":\"positive_normal\"}.",
    "why_steps_ru": [
      "1. source / create_block: Создать материальную прямоугольную заготовку заданных полных размеров.",
      "2. frame / create_points_lcs: Задать начало и базис ЛСК через три мировые точки.",
      "3. plane / create_lcs_plane: Получить XY-плоскость ЛСК со знаковым отступом вдоль нормали.",
      "4. result / cut_by_plane: Оставить выбранное полупространство относительно настоящей плоскости и её нормали."
    ],
    "oracle_status": "derived",
    "oracle_formula_ru": "L=source.x_mm,C=source.center_mm;n=eZ_LCS,q=origin_LCS+offset_mm·n. Здесь n=(0,0,1),zmin=Cz−L/2,zmax=Cz+L/2. Positive: zlo=max(zmin,qz),zhi=zmax; negative: zlo=zmin,zhi=min(zmax,qz). H=max(0,zhi−zlo),V=L²H; bboxXY=Cxy±L/2,bboxZ=[zlo,zhi] приH>0.",
    "oracle_inputs": {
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
    },
    "oracle_pending_reason_ru": null,
    "limitations_ru": [
      "Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.",
      "Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.",
      "Полупространство определяется знаком n·(P−q). Формула горизонтального слоя не переносится на произвольный наклонный срез.",
      "Перед изменением измерить свежие target/tool и владельцев выбранных face/edge; после вспомогательных построений повторно проверить solid-модель. valid=false или Check13803 останавливает цепочку: совпадения bbox недостаточно. Это правило сценария; ранний native guard реализован только в изолированном family5-кандидате, не заявлен как установленный runtime."
    ],
    "measurement_scope_ru": "target:result; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём",
    "fixture_expected": {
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
    },
    "fixture_expected_status": "planned_targets_not_observed",
    "acceptance_status": "not_approved"
  },
  "cut-z-negative-l6-translated": {
    "source_scene_id": "cut-z-negative-l6-translated",
    "source_suite": "coverage-7-family4",
    "source_file": "examples/coverage-7-family4.json",
    "purpose_ru": "Обрезка кубической заготовки с сохранением нижнего слоя; вариант cut-z-negative-l6-translated. Вход результата: {\"keep_side\":\"negative_normal\"}.",
    "why_steps_ru": [
      "1. source / create_block: Создать материальную прямоугольную заготовку заданных полных размеров.",
      "2. frame / create_points_lcs: Задать начало и базис ЛСК через три мировые точки.",
      "3. plane / create_lcs_plane: Получить XY-плоскость ЛСК со знаковым отступом вдоль нормали.",
      "4. result / cut_by_plane: Оставить выбранное полупространство относительно настоящей плоскости и её нормали."
    ],
    "oracle_status": "derived",
    "oracle_formula_ru": "L=source.x_mm,C=source.center_mm;n=eZ_LCS,q=origin_LCS+offset_mm·n. Здесь n=(0,0,1),zmin=Cz−L/2,zmax=Cz+L/2. Positive: zlo=max(zmin,qz),zhi=zmax; negative: zlo=zmin,zhi=min(zmax,qz). H=max(0,zhi−zlo),V=L²H; bboxXY=Cxy±L/2,bboxZ=[zlo,zhi] приH>0.",
    "oracle_inputs": {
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
    },
    "oracle_pending_reason_ru": null,
    "limitations_ru": [
      "Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.",
      "Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.",
      "Полупространство определяется знаком n·(P−q). Формула горизонтального слоя не переносится на произвольный наклонный срез.",
      "Перед изменением измерить свежие target/tool и владельцев выбранных face/edge; после вспомогательных построений повторно проверить solid-модель. valid=false или Check13803 останавливает цепочку: совпадения bbox недостаточно. Это правило сценария; ранний native guard реализован только в изолированном family5-кандидате, не заявлен как установленный runtime."
    ],
    "measurement_scope_ru": "target:result; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём",
    "fixture_expected": {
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
    },
    "fixture_expected_status": "planned_targets_not_observed",
    "acceptance_status": "not_approved"
  },
  "taper-inward-l10": {
    "source_scene_id": "taper-inward-l10",
    "source_suite": "coverage-7-family4",
    "source_file": "examples/coverage-7-family4.json",
    "purpose_ru": "Технологический уклон единственной +X-стенки внутрь; вариант taper-inward-l10. Вход результата: {\"angle_deg\":10,\"reverse_angle\":false}.",
    "why_steps_ru": [
      "1. source / create_block: Создать материальную прямоугольную заготовку заданных полных размеров.",
      "2. frame / create_points_lcs: Задать начало и базис ЛСК через три мировые точки.",
      "3. plane / create_lcs_plane: Получить XY-плоскость ЛСК со знаковым отступом вдоль нормали.",
      "4. neutral / tflex_list_faces: Найти реальные грани по геометрическому selector; не копировать условные индексы.",
      "5. draft / tflex_list_faces: Найти реальные грани по геометрическому selector; не копировать условные индексы.",
      "6. result / taper_face: Наклонить одну боковую грань относительно нижней опоры и нейтральной плоскости."
    ],
    "oracle_status": "derived",
    "oracle_formula_ru": "L=source.x_mm,C=source.center_mm,θ=angle_deg·π/180,k=tanθ; σ=+1 при reverse_angle=true,иначе−1 для данной пары граней. От нижней опоры z∈[0,L]: Xwidth(z)=L+σkz,A(z)=L(L+σkz); V=∫₀ᴸA(z)dz=L³+σL³k/2. Xmin=Cx−L/2,Xmax=Cx+L/2+max(0,σLk); Y/Z=C±L/2. Нижнее ребро +X неподвижно.",
    "oracle_inputs": {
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
    },
    "oracle_pending_reason_ru": null,
    "limitations_ru": [
      "Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.",
      "Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.",
      "Только +X грань,нижняя Z=min опора,+Z направление. Для других граней знак reverse нельзя переносить автоматически; верхняя ширина должна оставаться положительной.",
      "Перед изменением измерить свежие target/tool и владельцев выбранных face/edge; после вспомогательных построений повторно проверить solid-модель. valid=false или Check13803 останавливает цепочку: совпадения bbox недостаточно. Это правило сценария; ранний native guard реализован только в изолированном family5-кандидате, не заявлен как установленный runtime."
    ],
    "measurement_scope_ru": "target:result; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём",
    "fixture_expected": {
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
    },
    "fixture_expected_status": "planned_targets_not_observed",
    "acceptance_status": "not_approved"
  },
  "taper-outward-l10": {
    "source_scene_id": "taper-outward-l10",
    "source_suite": "coverage-7-family4",
    "source_file": "examples/coverage-7-family4.json",
    "purpose_ru": "Технологический уклон единственной +X-стенки наружу; вариант taper-outward-l10. Вход результата: {\"angle_deg\":10,\"reverse_angle\":true}.",
    "why_steps_ru": [
      "1. source / create_block: Создать материальную прямоугольную заготовку заданных полных размеров.",
      "2. frame / create_points_lcs: Задать начало и базис ЛСК через три мировые точки.",
      "3. plane / create_lcs_plane: Получить XY-плоскость ЛСК со знаковым отступом вдоль нормали.",
      "4. neutral / tflex_list_faces: Найти реальные грани по геометрическому selector; не копировать условные индексы.",
      "5. draft / tflex_list_faces: Найти реальные грани по геометрическому selector; не копировать условные индексы.",
      "6. result / taper_face: Наклонить одну боковую грань относительно нижней опоры и нейтральной плоскости."
    ],
    "oracle_status": "derived",
    "oracle_formula_ru": "L=source.x_mm,C=source.center_mm,θ=angle_deg·π/180,k=tanθ; σ=+1 при reverse_angle=true,иначе−1 для данной пары граней. От нижней опоры z∈[0,L]: Xwidth(z)=L+σkz,A(z)=L(L+σkz); V=∫₀ᴸA(z)dz=L³+σL³k/2. Xmin=Cx−L/2,Xmax=Cx+L/2+max(0,σLk); Y/Z=C±L/2. Нижнее ребро +X неподвижно.",
    "oracle_inputs": {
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
    },
    "oracle_pending_reason_ru": null,
    "limitations_ru": [
      "Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.",
      "Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.",
      "Только +X грань,нижняя Z=min опора,+Z направление. Для других граней знак reverse нельзя переносить автоматически; верхняя ширина должна оставаться положительной.",
      "Перед изменением измерить свежие target/tool и владельцев выбранных face/edge; после вспомогательных построений повторно проверить solid-модель. valid=false или Check13803 останавливает цепочку: совпадения bbox недостаточно. Это правило сценария; ранний native guard реализован только в изолированном family5-кандидате, не заявлен как установленный runtime."
    ],
    "measurement_scope_ru": "target:result; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём",
    "fixture_expected": {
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
    },
    "fixture_expected_status": "planned_targets_not_observed",
    "acceptance_status": "not_approved"
  },
  "taper-inward-l6-translated": {
    "source_scene_id": "taper-inward-l6-translated",
    "source_suite": "coverage-7-family4",
    "source_file": "examples/coverage-7-family4.json",
    "purpose_ru": "Технологический уклон единственной +X-стенки внутрь; вариант taper-inward-l6-translated. Вход результата: {\"angle_deg\":5,\"reverse_angle\":false}.",
    "why_steps_ru": [
      "1. source / create_block: Создать материальную прямоугольную заготовку заданных полных размеров.",
      "2. frame / create_points_lcs: Задать начало и базис ЛСК через три мировые точки.",
      "3. plane / create_lcs_plane: Получить XY-плоскость ЛСК со знаковым отступом вдоль нормали.",
      "4. neutral / tflex_list_faces: Найти реальные грани по геометрическому selector; не копировать условные индексы.",
      "5. draft / tflex_list_faces: Найти реальные грани по геометрическому selector; не копировать условные индексы.",
      "6. result / taper_face: Наклонить одну боковую грань относительно нижней опоры и нейтральной плоскости."
    ],
    "oracle_status": "derived",
    "oracle_formula_ru": "L=source.x_mm,C=source.center_mm,θ=angle_deg·π/180,k=tanθ; σ=+1 при reverse_angle=true,иначе−1 для данной пары граней. От нижней опоры z∈[0,L]: Xwidth(z)=L+σkz,A(z)=L(L+σkz); V=∫₀ᴸA(z)dz=L³+σL³k/2. Xmin=Cx−L/2,Xmax=Cx+L/2+max(0,σLk); Y/Z=C±L/2. Нижнее ребро +X неподвижно.",
    "oracle_inputs": {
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
    },
    "oracle_pending_reason_ru": null,
    "limitations_ru": [
      "Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.",
      "Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.",
      "Только +X грань,нижняя Z=min опора,+Z направление. Для других граней знак reverse нельзя переносить автоматически; верхняя ширина должна оставаться положительной.",
      "Перед изменением измерить свежие target/tool и владельцев выбранных face/edge; после вспомогательных построений повторно проверить solid-модель. valid=false или Check13803 останавливает цепочку: совпадения bbox недостаточно. Это правило сценария; ранний native guard реализован только в изолированном family5-кандидате, не заявлен как установленный runtime."
    ],
    "measurement_scope_ru": "target:result; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём",
    "fixture_expected": {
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
    },
    "fixture_expected_status": "planned_targets_not_observed",
    "acceptance_status": "not_approved"
  },
  "taper-outward-l6-translated": {
    "source_scene_id": "taper-outward-l6-translated",
    "source_suite": "coverage-7-family4",
    "source_file": "examples/coverage-7-family4.json",
    "purpose_ru": "Технологический уклон единственной +X-стенки наружу; вариант taper-outward-l6-translated. Вход результата: {\"angle_deg\":5,\"reverse_angle\":true}.",
    "why_steps_ru": [
      "1. source / create_block: Создать материальную прямоугольную заготовку заданных полных размеров.",
      "2. frame / create_points_lcs: Задать начало и базис ЛСК через три мировые точки.",
      "3. plane / create_lcs_plane: Получить XY-плоскость ЛСК со знаковым отступом вдоль нормали.",
      "4. neutral / tflex_list_faces: Найти реальные грани по геометрическому selector; не копировать условные индексы.",
      "5. draft / tflex_list_faces: Найти реальные грани по геометрическому selector; не копировать условные индексы.",
      "6. result / taper_face: Наклонить одну боковую грань относительно нижней опоры и нейтральной плоскости."
    ],
    "oracle_status": "derived",
    "oracle_formula_ru": "L=source.x_mm,C=source.center_mm,θ=angle_deg·π/180,k=tanθ; σ=+1 при reverse_angle=true,иначе−1 для данной пары граней. От нижней опоры z∈[0,L]: Xwidth(z)=L+σkz,A(z)=L(L+σkz); V=∫₀ᴸA(z)dz=L³+σL³k/2. Xmin=Cx−L/2,Xmax=Cx+L/2+max(0,σLk); Y/Z=C±L/2. Нижнее ребро +X неподвижно.",
    "oracle_inputs": {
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
    },
    "oracle_pending_reason_ru": null,
    "limitations_ru": [
      "Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.",
      "Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.",
      "Только +X грань,нижняя Z=min опора,+Z направление. Для других граней знак reverse нельзя переносить автоматически; верхняя ширина должна оставаться положительной.",
      "Перед изменением измерить свежие target/tool и владельцев выбранных face/edge; после вспомогательных построений повторно проверить solid-модель. valid=false или Check13803 останавливает цепочку: совпадения bbox недостаточно. Это правило сценария; ранний native guard реализован только в изолированном family5-кандидате, не заявлен как установленный runtime."
    ],
    "measurement_scope_ru": "target:result; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём",
    "fixture_expected": {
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
    },
    "fixture_expected_status": "planned_targets_not_observed",
    "acceptance_status": "not_approved"
  },
  "cube5-through-hole2": {
    "source_scene_id": "cube5-through-hole2",
    "source_suite": "coverage-scenes",
    "source_file": "examples/coverage-scenes.json",
    "purpose_ru": "Кубическая деталь с сквозным центральным отверстием; вариант cube5-through-hole2. Вход результата: {\"diameter_mm\":2,\"axis\":\"Z\",\"mode\":\"through\"}.",
    "why_steps_ru": [
      "1. cube / create_block: Создать материальную прямоугольную заготовку заданных полных размеров.",
      "2. hole / hole: Вычесть центральный осевой цилиндр; режим определяет полную или ограниченную глубину канала."
    ],
    "oracle_status": "derived",
    "oracle_formula_ru": "L=side_mm,D=diameter_mm,r=D/2. Сквозной: V=L³−πr²L. Глухой: V=L³−πr²depth_mm. При0<D<L и0<depth<L внешние min/max=∓[L/2,L/2,L/2],size=[L,L,L].",
    "oracle_inputs": {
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
    },
    "oracle_pending_reason_ru": null,
    "limitations_ru": [
      "Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.",
      "Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.",
      "Канал целиком внутри поперечного сечения. При частичном пересечении нельзя вычитать полный объём цилиндра."
    ],
    "measurement_scope_ru": "target:hole; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём",
    "fixture_expected": {
      "body_count": 1,
      "size_mm": [
        5,
        5,
        5
      ],
      "volume_mm3": 109.29203673205103,
      "tolerance_mm": 0.001,
      "tolerance_mm3": 0.002
    },
    "fixture_expected_status": "planned_targets_not_observed",
    "acceptance_status": "not_approved"
  },
  "cube5-blind-hole2": {
    "source_scene_id": "cube5-blind-hole2",
    "source_suite": "coverage-scenes",
    "source_file": "examples/coverage-scenes.json",
    "purpose_ru": "Кубическая деталь с глухим центральным отверстием; вариант cube5-blind-hole2. Вход результата: {\"diameter_mm\":2,\"axis\":\"Z\",\"mode\":\"blind\",\"depth_mm\":2}.",
    "why_steps_ru": [
      "1. cube / create_block: Создать материальную прямоугольную заготовку заданных полных размеров.",
      "2. hole / hole: Вычесть центральный осевой цилиндр; режим определяет полную или ограниченную глубину канала."
    ],
    "oracle_status": "derived",
    "oracle_formula_ru": "L=side_mm,D=diameter_mm,r=D/2. Сквозной: V=L³−πr²L. Глухой: V=L³−πr²depth_mm. При0<D<L и0<depth<L внешние min/max=∓[L/2,L/2,L/2],size=[L,L,L].",
    "oracle_inputs": {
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
    },
    "oracle_pending_reason_ru": null,
    "limitations_ru": [
      "Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.",
      "Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID.",
      "Канал целиком внутри поперечного сечения. При частичном пересечении нельзя вычитать полный объём цилиндра."
    ],
    "measurement_scope_ru": "target:hole; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём",
    "fixture_expected": {
      "body_count": 1,
      "size_mm": [
        5,
        5,
        5
      ],
      "volume_mm3": 118.7168146928204,
      "tolerance_mm": 0.001,
      "tolerance_mm3": 0.002
    },
    "fixture_expected_status": "planned_targets_not_observed",
    "acceptance_status": "not_approved"
  },
  "cylinder-d10-h6": {
    "source_scene_id": "cylinder-d10-h6",
    "source_suite": "coverage-scenes",
    "source_file": "examples/coverage-scenes.json",
    "purpose_ru": "Цилиндрическая заготовка с контролем осевой высоты; вариант cylinder-d10-h6. Вход результата: {\"diameter_mm\":10,\"height_mm\":6,\"axis\":\"Z\"}.",
    "why_steps_ru": [
      "1. cylinder / create_cylinder: Создать цилиндр по диаметру, полной высоте, центру и мировой оси."
    ],
    "oracle_status": "derived",
    "oracle_formula_ru": "D=diameter_mm,H=height_mm,C=center_mm (при отсутствии [0,0,0]); V=πD²H/4; size: axis X→[H,D,D],Y→[D,H,D],Z→[D,D,H]; min/max=C∓size/2.",
    "oracle_inputs": {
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
    },
    "oracle_pending_reason_ru": null,
    "limitations_ru": [
      "Длины в мм, площади в мм², объёмы в мм³. Формула — математический эталон, не измерение CAD.",
      "Только собственный изолированный документ. После каждой мутации обновлять revision всех ссылок из context; $step/$query — символические зависимости, а не рабочие CAD ID."
    ],
    "measurement_scope_ru": "target:cylinder; итоговое solid-тело; также модель только при отсутствии других TopLevel-solid. Листовые профили/опоры не включать в solid-объём",
    "fixture_expected": {
      "body_count": 1,
      "size_mm": [
        10,
        10,
        6
      ],
      "volume_mm3": 471.23889803846896,
      "tolerance_mm": 0.001,
      "tolerance_mm3": 0.002
    },
    "fixture_expected_status": "planned_targets_not_observed",
    "acceptance_status": "not_approved"
  }
};
