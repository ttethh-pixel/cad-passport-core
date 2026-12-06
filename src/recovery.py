"""Recovery guidance for failures reported by the provider, MCP or T-FLEX."""
import re


CHECK_ORIGINAL = (
    'Сверьте исход прежнего вызова в журнале по UUID. Сначала прочитайте '
    'tflex_operation_status, затем tflex_operation_reconcile для того же документа. '
    'Продолжайте после подтверждения результата или отката.'
)

GEOMETRY_UNAVAILABLE_CODE = 'CAD_GEOMETRY_UNAVAILABLE'


def cad_reports_missing_geometry(measurement):
    return (isinstance(measurement, dict) and measurement.get('valid') is False
            and any(isinstance(item, dict) and item.get('state') == 13803
                    for item in measurement.get('geometry_diagnostics') or ()))


UNCERTAIN_STATUSES = {'running', 'outcome_unknown', 'committed_unverified', 'verification_failed'}
RECOVERY_RULES = (
    ('partial', r'\bpartial\b|остановлено между шагами|checkpoint_not_confirmed|resume_child_not_confirmed',
     'Выполнена часть пакета.',
     'Сверьте исходы дочерних UUID и ревизию. При подтверждённом контрольном состоянии продолжите через resume_from. При изменении документа спланируйте только оставшиеся шаги.'),
    ('passport_conflict', r'passport_revision_mismatch|revision changed|ревизи[^\n]{0,50}паспорта[^\n]{0,30}изменилась',
     'Ревизия паспорта изменилась после чтения.',
     'Прочитайте последнюю ревизию паспорта перед новым сохранением.'),
    ('passport_contents', r'preserve previously recorded|passport_source_required|source_requirements_missing|ocr_candidate',
     'Паспорт требует сверки с исходными данными.',
     'Прочитайте текущую ревизию. Сохраните установленные ранее виды, элементы, размеры и ссылки на кандидаты OCR.'),
    ('permission', r'user rejected mcp tool call|research_mode|required.*approval|permission denied|access is denied|отказано в доступе|пользователь отменил',
     'Для операции сейчас нет разрешения.',
     'Проверьте разрешение для конкретной операции. Ответ на вопрос о размере подтверждает только размер.'),
    ('process_exit', r'process_exited|instance_exited|cad_process_exit|экземпляр[^\n]{0,40}завершился',
     'Исходный процесс CAD завершился.',
     'Откройте журнал исходного экземпляра и прежнего UUID. Для продолжения выберите проверенный сохранённый GRB, откройте его и получите новые ссылки.'),
    ('input', r'attachment_not_found|вложение не найдено|insufficient_(?:data|geometry)|missing_source|ambiguous_dimension|данных недостаточно',
     'Не хватает проверяемых исходных данных.',
     'Перечитайте доступные виды и размеры. Запросите одно уточнение или запишите допущение, если оно разрешено.'),
    ('connection', r'not_connected|session_busy|stale_instance|instance_pinned|mcp.*завершился|закреплённ[^\n]{0,30}закрыт',
     'Подключение к выбранному экземпляру CAD требует проверки.',
     'Проверьте окно CAD и освободите занятое подключение штатной кнопкой. При незавершённой записи сначала сверьте её UUID.'),
    ('document', r'document_mismatch|document_not_found|no_document|rev(?:ision)?_mismatch|reference_stale|stale_build_plan_input|build_plan_object_missing|build_plan_session_not_found|build_plan_step_receipt_not_confirmed|build_plan_step_result_missing|object_not_found_or_kind_mismatch|документ изменился|привязка документа',
     'Документ, ревизия или ссылка изменились.',
     'Выберите нужный документ. Перечитайте его ревизию и ссылки на геометрию, затем пересчитайте только оставшиеся шаги.'),
    ('compatibility', r'cad_api_[a-z_]+_unavailable|bridge_update_required|missingmethodexception|метод не найден|requires.*updated_bridge',
     'В установленном API или мосте отсутствует нужная возможность.',
     'Проверьте версии CAD и моста. Выберите поддерживаемый маршрут с доступными проверками или обновите мост.'),
    ('recipe', r'workflow_(?:not_verified|stale|evidence_changed|manifest_changed|cad_instance_required|cad_version_changed|bridge_changed|dependencies_changed|files_unavailable)|passport_recipe_mismatch|no_supported_geometry|not_applicable',
     'Проверенный рецепт для этого случая недоступен.',
     'Сохраните паспорт, подберите типизированные операции и проверьте обязательные признаки по отдельности.'),
    ('file', r'invalid_path|file_exists|file_not_found|filenotfoundexception|save returned false|close_requires_saved|путь содержит|ошибка открытия файла прототипа|файл прототипа',
     'T-FLEX не принял путь или не нашёл файл.',
     'Проверьте путь, доступность штатного шаблона и право на запись. Для сохранения выберите новый путь GRB.'),
    ('auth', r'\b(?:http(?: error)?\s+)?(?:401|403)\b|invalid api key|unauthorized|forbidden',
     'Провайдер отклонил доступ.',
     'В разделе «Подключение» проверьте адрес API, название модели и ключ. Затем проверьте подключение.'),
    ('provider_limit', r'лимит длины ответа',
     'Сервер остановил ответ по лимиту длины.',
     'Сократите задание или разделите его на этапы. Проверьте исход последней операции CAD перед продолжением.'),
    ('provider_filter', r'фильтр содержимого',
     'Сервер остановил ответ по фильтру содержимого.',
     'Откройте диагностику провайдера и уточните допустимый запрос. Вызовы из этого ответа не выполнены.'),
    ('provider', r'\b429\b|rate.limit|\b(?:http(?: error)?\s+)(?:502|503|504)\b|provider timeout|api.*тайм.аут|ответ api оборвался',
     'Провайдер временно недоступен или ограничил запросы.',
     'Проверьте подключение и повторите запрос после паузы. Если CAD уже начал построение, сначала перечитайте состояние документа.'),
    ('bore_clearance', r'parametric_block_resize_would_intersect_bore',
     'Новый габарит пересекает отверстие. Размер заготовки не изменён.',
     'Увеличьте габарит или сначала задайте новое положение отверстия.'),
    ('circular_bore_overlap', r'circular_bore_adjacent_holes_would_intersect',
     'Число отверстий не изменено. При таком шаге соседние отверстия пересекутся.',
     'Задайте меньшее число отверстий или измените делительную окружность.'),
    ('circular_bore_annotations', r'circular_bore_(?:other_annotations_use_moving_holes|existing_group_annotations_unconfirmed)',
     'Число отверстий не изменено. На листе есть привязки, которые требуют отдельного переноса.',
     'Проверьте размеры и выноски, привязанные к отдельным крепёжным отверстиям.'),
    ('flange_datum', r'parametric_sketch_flange_cutter_datum_bindings_missing',
     'Толщина не изменена. В этой копии резец массива ещё не связан с торцами фланца.',
     'Восстановите фланец из STEP в новой версии моста, затем повторите правку толщины.'),
    ('axial_clearance', r'parametric_sketch_axial_section_edit_would_collapse',
     'Размер не изменён. При таком значении осевые ступени поменяются местами или сольются.',
     'Задайте размер, при котором сохраняются порядок ступеней и толщина стенки.'),
    ('blind_bore_breakthrough', r'parametric_block_thickness_would_open_blind_bore',
     'Толщина не изменена. Глухое отверстие при таком размере станет сквозным.',
     'Задайте толщину больше глубины отверстия.'),
    ('bore_thickness', r'parametric_block_bore_thickness_change_requires_rebuild',
     'Толщина не изменена. Для этой детали требуется пересчитать глубину и выходы отверстий.',
     'Укажите, от какой стороны должна отсчитываться глубина глухого отверстия.'),
    ('geometry_unavailable', r'cad_geometry_unavailable',
     'T-FLEX сообщил, что геометрия тела недоступна в текущем документе.',
     'Если есть подтверждённый GRB, откройте его в отдельном сеансе T-FLEX и повторите проверку геометрии. Продолжайте по актуальной ревизии после успешного обмера.'),
    ('geometry', r'model_geometry_invalid|source_geometry_invalid|invalid_geometry|invalid_volume|build_plan_topology_(?:missing|ambiguous)|build_plan_check_failed|not_unique|mismatch|unconfirmed|collision|intersect',
     'Геометрия или привязки не прошли проверку.',
     'Перечитайте обмер, опоры и результат операции. Уточните размер или перестройте следующий шаг на подтверждённых ссылках.'),
    ('arguments', r'invalid argument|argumentexception|validation|schema|required|additional properties|expected a number|unknown_tool|неверные аргументы json|вызов без идентификатора|повторяющиеся идентификаторы',
     'Инструмент отклонил входные данные.',
     'Откройте схему инструмента и исправьте аргументы, единицы или способ выбора геометрии. Перед повтором проверьте статус записи.'),
)
_RULES = tuple((key, re.compile(pattern, re.I), summary, action) for key, pattern, summary, action in RECOVERY_RULES)


def recovery(error, *, status=None, operation_id=None, rollback=None):
    if isinstance(error, dict):
        parts = [str(error[key]) for key in ('code', 'type', 'message') if error.get(key)]
        text = ': '.join(dict.fromkeys(parts))
    else:
        text = str(error or '').strip()
    if status in UNCERTAIN_STATUSES or re.search(
            r'outcome_unknown|committed_unverified|verification_failed|исход[^\n]{0,70}неизвестен', text, re.I):
        label = {
            'running': 'CAD ещё выполняет операцию.',
            'committed_unverified': 'Изменение записано, результат ещё не подтверждён.',
            'verification_failed': 'Проверка результата не пройдена. Изменение могло примениться.',
        }.get(status, 'Исход последней операции требует сверки.')
        uuid = str(operation_id or '')
        action = CHECK_ORIGINAL.replace('по UUID', 'по UUID '+uuid, 1) if re.fullmatch(
            r'[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}', uuid, re.I) else CHECK_ORIGINAL
        return 'reconcile', label, action
    if rollback == 'verified_against_snapshot':
        return ('rollback', 'Мост подтвердил откат по снимку геометрии.',
                'Перечитайте ревизию и обмер после отката. После исправления причины отправьте новую команду с новым UUID.')
    if status == 'partial':
        return RECOVERY_RULES[0][0], RECOVERY_RULES[0][2], RECOVERY_RULES[0][3]
    for key, pattern, summary, action in _RULES:
        if pattern.search(text):
            return key, summary, action
    return 'unknown', text, 'Откройте «Подробнее» и проверьте журнал и состояние документа перед следующим изменением.'

