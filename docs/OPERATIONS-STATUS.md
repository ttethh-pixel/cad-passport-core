# Каталог реализованных операций

Этот файл сформирован из mcp/catalog.mjs командой node scripts/render-operation-catalog.mjs.

В каталоге **33 операций**. Это число исполняемых маршрутов, включая управление документами и исследовательские инструменты; оно не означает такое же число полностью проверенных семейств API.

Проверенное применение ограничивается точными режимами, возвращаемыми acceptance.verified_modes. Исторические доказательства и успешная компиляция не заменяют актуальную приёмку. experimental_unverified доступны только в отдельно включённом режиме испытаний.

| ID | Назначение | Тип результата | Состояние реализации |
|---|---|---|---|
| create_node | Создать координатный 3D-узел | node | experimental_unverified |
| create_standard_plane | Создать стандартную рабочую плоскость | plane | experimental_unverified |
| create_points_lcs | Создать ЛСК по трём точкам | lcs | experimental_unverified |
| create_cone | Создать конус или усечённый конус | solid | experimental_unverified |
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
| open_document | Открыть документ | document | implemented_unverified |
| save_document | Сохранить документ | document | implemented_unverified |
| create_block | Создать блок или куб | solid | implemented_unverified |
| create_cylinder | Создать цилиндр | solid | implemented_partially_verified |
| fillet_edges | Скруглить выбранные рёбра | solid | implemented_unverified |
| chamfer_edges | Снять фаску на выбранных рёбрах | solid | implemented_unverified |
| create_spiral | Построить винтовое тело по профилю | solid | experimental_unverified |
| transform_operation | Повернуть и переместить тело | preserve_selected | implemented_partially_verified |
| create_polygon_profile | Создать замкнутый многоугольный профиль | profile | implemented_unverified |
| create_rectangle_profile | Создать прямоугольный профиль | profile | implemented_unverified |
| create_circle_profile | Создать круговой профиль | profile | implemented_unverified |
| extrude | Выполнить выдавливание | solid | implemented_unverified |
| boolean | Объединить, вычесть или пересечь | solid | implemented_unverified |
| hole | Сделать центральное отверстие | solid | implemented_unverified |

## Как применять

Сначала найти операцию через tflex_find_operations, затем получить полную схему и примеры через tflex_describe_operation. После изменения использовать context и новые ссылки из ответа, сохраняя закреплённый документ. Для solid проверять объём и число тел, для curve — длину, для surface — площадь и число листовых тел; плоскости и ЛСК проверять по расположению и направлениям.

Каталог помечает acceptance.recommended только при совпадении текущих исходников, DLL, доказательств двух проходов и именованной проверки пакета. tflex_list_acceptance_batches показывает причины непринятия или устаревания. Неизвестный исход мутации проверять через status/reconcile; если процесс недоступен — tflex_inspect_instance_journal. Чтение сохранённого журнала не является сверкой текущей модели и не разрешает повтор.

Полнота учёта документации и число реально подтверждённых возможностей выводятся раздельно через tflex_get_coverage.
