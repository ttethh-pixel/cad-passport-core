# Каталог операций T-FLEX MCP

Этот файл сформирован из [mcp/catalog.mjs](../mcp/catalog.mjs) командой `node scripts/render-operation-catalog.mjs`.

В каталоге **89 операций** для `tflex_run`, включая управление документами, аннотации и экспериментальные действия. У каждой операции свои условия доступа. Ограничения, допустимые аргументы и диагностические отказы приведены в [подробном справочнике](OPERATIONS.md).

Статус разработки указан в таблице. Испытанные режимы с именной приёмкой на текущей сборке возвращаются в `acceptance.verified_modes`. Для `experimental_unverified` требуется явно включённый исследовательский режим.

| ID | Назначение | Тип результата | Состояние реализации |
|---|---|---|---|
| regenerate_document | Восстановить геометрию созданной заготовки | document | implemented_unverified |
| test_regenerate_plate_for_bore_move | Подготовить открытую плиту к переносу отверстия | document | experimental_unverified |
| create_node | Создать координатный 3D-узел | node | experimental_unverified |
| create_standard_plane | Создать стандартную рабочую плоскость | plane | experimental_unverified |
| create_points_lcs | Создать ЛСК по трём точкам | lcs | experimental_unverified |
| create_cone | Создать конус или усечённый конус | solid | implemented_partially_verified |
| close_test_document | Закрыть собственный сохранённый тестовый документ | document | experimental_unverified |
| create_sphere | Создать сферу | solid | experimental_unverified |
| create_torus | Создать тор | solid | experimental_unverified |
| revolve_profile | Вращение профиля | solid | experimental_unverified |
| sweep_profile | По траектории | solid | experimental_unverified |
| loft_profiles | По сечениям | solid | experimental_unverified |
| activate_test_document | Активировать собственный тестовый документ | document | experimental_unverified |
| create_polyline_path | Создать 3D-полилинию | curve | experimental_unverified |
| create_lcs_plane | Рабочая плоскость по ЛСК | plane | experimental_unverified |
| extrude_curve_surface | Вытолкнуть открытую кривую в поверхность | surface | experimental_unverified |
| create_helical_sweep | Винтовое тело по замкнутому профилю | solid | experimental_unverified |
| shell_body | Создать оболочку | solid | experimental_unverified |
| cut_by_plane | Отсечь тело рабочей плоскостью | solid | experimental_unverified |
| taper_face | Создать уклон грани | solid | experimental_unverified |
| create_document | Создать 3D-деталь | document | implemented_unverified |
| import_step | Импортировать одно тело STEP | solid | implemented_unverified |
| close_step_analysis | Закрыть рабочую копию STEP | document | implemented_unverified |
| open_document | Открыть документ | document | implemented_unverified |
| save_document | Сохранить документ | document | implemented_unverified |
| save_test_document_copy | Сохранить копию учебного документа | document | experimental_unverified |
| create_flange_drawing | Создать лист фланца с разрезом | document | implemented_unverified |
| regenerate_flange_drawing | Перестроить виды фланца | document | implemented_unverified |
| regenerate_linked_drawing | Перестроить виды по внешней модели | document | implemented_unverified |
| test_resize_cylinder | Изменить учебный цилиндр | solid | experimental_unverified |
| linear_array | Создать линейный массив тел | solid | experimental_unverified |
| drill_side_blind_bore | Вырезать глухое отверстие от выбранной грани | solid | experimental_unverified |
| test_edit_linear_bore_array | Изменить шаг и количество отверстий массива | solid | experimental_unverified |
| test_move_pattern_cutter | Переместить резец учебного массива | solid | experimental_unverified |
| test_resize_through_bore | Изменить отверстие учебной детали | solid | experimental_unverified |
| test_move_plate_bore | Переместить сквозное отверстие в плите | solid | experimental_unverified |
| test_resize_tower_slot | Изменить глубину паза на цилиндрической стойке | solid | experimental_unverified |
| test_resize_pocket_depth | Изменить глубину глухого кармана | solid | experimental_unverified |
| test_resize_fillet | Изменить учебное скругление | solid | experimental_unverified |
| create_parametric_block | Восстановить параметрическую прямоугольную заготовку | solid | implemented_unverified |
| resize_parametric_block | Изменить именованный размер заготовки | solid | implemented_unverified |
| resize_orthogonal_profile | Изменить параметр ступенчатого профиля | profile | implemented_unverified |
| resize_capsule_stock | Изменить параметр профиля с полукруглыми торцами | solid | implemented_unverified |
| circular_array | Размножить цилиндр по окружности | solid | implemented_partially_verified |
| resize_circular_bore_array | Изменить число отверстий на делительной окружности | solid | implemented_partially_verified |
| resize_axial_section | Изменить параметр осевого профиля | solid | implemented_partially_verified |
| create_block | Создать блок или куб | solid | implemented_unverified |
| create_cylinder | Создать цилиндр | solid | implemented_partially_verified |
| fillet_edges | Скруглить выбранные рёбра | solid | implemented_unverified |
| chamfer_edges | Снять фаску на выбранных рёбрах | solid | implemented_unverified |
| create_spiral | Построить винтовое тело по профилю | solid | experimental_unverified |
| transform_operation | Повернуть и переместить тело | preserve_selected | implemented_partially_verified |
| create_capsule_profile | Создать параметрический профиль с двумя полукруглыми торцами | profile | implemented_unverified |
| create_arc_line_profile | Создать замкнутый профиль из дуг и прямых | profile | implemented_unverified |
| create_polygon_profile | Создать замкнутый многоугольный профиль | profile | implemented_unverified |
| create_sheet_metal_stock | Создать листовую заготовку | solid | experimental_unverified |
| bend_sheet_metal | Согнуть лист по двум точкам | solid | experimental_unverified |
| create_sheet_neutral_surface | Построить нейтральную поверхность листа | surface | implemented_partially_verified |
| create_sheet_development_profile | Развернуть профиль листа | profile | implemented_partially_verified |
| create_sheet_flat_body | Создать плоское тело развёртки | solid | implemented_partially_verified |
| create_parametric_plate_profile | Создать параметрический профиль плиты | profile | experimental_unverified |
| test_edit_parametric_plate_width | Изменить ширину эскиза плиты | solid | experimental_unverified |
| create_rectangle_profile | Создать прямоугольный профиль | profile | implemented_unverified |
| create_circle_profile | Создать круговой профиль | profile | implemented_unverified |
| extrude | Выполнить выдавливание | solid | implemented_unverified |
| boolean | Объединить, вычесть или пересечь | solid | implemented_unverified |
| hole | Сделать цилиндрическое отверстие | solid | implemented_unverified |
| test_add_native_metric_thread | Задать нативную резьбу на учебной грани | document | experimental_unverified |
| test_edit_threaded_bore_depth | Изменить глубину отверстия под резьбой M6 | solid | experimental_unverified |
| add_subsequent_drawing_sheet | Добавить учебный последующий лист | document | experimental_unverified |
| create_parametric_rectangle_sheet | Создать параметрический лист прямоугольника | document | implemented_partially_verified |
| add_roughness_absolute | Поставить учебный знак шероховатости | document | experimental_unverified |
| create_shaft_drawing | Создать учебный чертёж вала | document | experimental_unverified |
| regenerate_shaft_drawing | Перестроить учебный чертёж вала | document | experimental_unverified |
| add_section_linear_dimension | Добавить линейный размер разреза | document | implemented_partially_verified |
| adjust_drawing_linear_offset | Сместить линейный размер | document | implemented_partially_verified |
| move_drawing_view | Сместить существующий базовый вид | document | implemented_partially_verified |
| scale_drawing_view | Изменить масштаб торцевого вида и связанного разреза | document | experimental_unverified |
| test_add_perpendicular_drawing_section | Добавить второй осевой разрез втулки | document | experimental_unverified |
| adjust_drawing_outer_diameter | Перенести существующий Ø40 | document | experimental_unverified |
| reflow_scaled_drawing | Оформить лист после смены масштаба | document | experimental_unverified |
| add_end_linear_dimension | Добавить линейный размер торцевого вида | document | implemented_partially_verified |
| add_section_between_dimension | Добавить размер между линиями разреза | document | implemented_partially_verified |
| add_end_diameter_dimension | Добавить диаметральный размер | document | implemented_partially_verified |
| add_pitch_circle_dimension | Размер делительной окружности отверстий | document | implemented_partially_verified |
| add_pitch_step_dimension | Угловой шаг отверстий | document | implemented_partially_verified |
| add_end_leader | Добавить выноску торцевого вида | document | implemented_partially_verified |
| add_end_radial_dimension | Добавить радиальный размер дуги | document | implemented_partially_verified |
| add_section_angular_dimension | Добавить угловой размер разреза | document | experimental_unverified |

## Как применять

Найдите операцию через `tflex_find_operations`, затем получите полную схему через `tflex_describe_operation`. После изменения используйте свежие ссылки из контекста закреплённого документа. Проверяйте объём и число тел для solid, длину кривой для curve, площадь и число листовых тел для surface. Плоскости и ЛСК проверяйте по расположению и направлениям. Для документа с чертежом проверяйте виды и их геометрию, связи размеров и итоговый PDF.

`tflex_list_acceptance_batches` показывает результаты сверки исходников, DLL, доказательств двух проходов и именной проверки. При неизвестном исходе мутации сверьте её UUID через status/reconcile. Для недоступного процесса сохранённый журнал допускает чтение через `tflex_inspect_instance_journal`. Для повторного действия нужен известный исход и подтверждение фактического состояния модели.

Сводку учёта документации и приёмки инженерных возможностей возвращает `tflex_get_coverage`.
