"""Presentation events contain no credentials or image payloads."""
import json
import re
import time
import uuid
from dataclasses import dataclass, field

from recovery import GEOMETRY_UNAVAILABLE_CODE, cad_reports_missing_geometry, recovery
from drawing_layout_review import model_drawing_request, requested_axial_bushing, requested_drawing_projection_check

LABELS = {
 'tflex_save_drawing_passport':'Сохраняю паспорт чертежа',
 'tflex_check_drawing_passport_update':'Проверяю черновик паспорта',
 'tflex_prepare_drawing_passport':'Считываю исходный чертёж',
 'tflex_connect':'Подключаю T-FLEX','tflex_get_context':'Проверяю состояние документа',
 'tflex_find_operations':'Подбираю операции','tflex_describe_operation':'Уточняю параметры операции',
 'tflex_find_recipes':'Подбираю рецепты','tflex_describe_recipe':'Читаю рецепт',
 'tflex_describe_operations':'Читаю схемы операций',
 'tflex_measure':'Проверяю геометрию','tflex_operation_status':'Проверяю исход изменения',
 'tflex_codemode_execute':'Выполняю проверенный workflow',
 'tflex_operation_reconcile':'Сверяю модель и журнал',
 'create_document':'Создаю документ','open_document':'Открываю документ','save_document':'Сохраняю файл',
 'create_block':'Создаю блок','create_cylinder':'Создаю цилиндр','create_rectangle_profile':'Создаю прямоугольный профиль',
 'create_circle_profile':'Создаю круговой профиль','extrude':'Выполняю выдавливание','boolean':'Обрабатываю тела','hole':'Создаю отверстие',
}

PASSPORT_SAVE = 'tflex_save_drawing_passport'
PASSPORT_ASSUMPTIONS = 'passport-assumptions'
PHASES = {'analysis':'Разбор задания','geometry':'Первичное чтение листа',
          'passport':'Составление паспорта','model_passport':'Паспорт модели','build':'Построение модели',
          'verify':'Проверка геометрии','save':'Сохранение','result':'Подготовка результата'}
MODEL_PASSPORT_REQUEST=re.compile(
    r'\s*(?:покажи|открой|прочитай)\s+паспорт\s+(?:(?:открытой|текущей)\s+)?(?:модели|детали)[.!?]?\s*',re.I)
MODEL_GEOMETRY_REQUEST = re.compile(
    r'\s*(?:проверь(?:те)?|сверь(?:те)?)\s+(?:геометрию(?:\s+(?:(?:открытой|текущей)\s+)?(?:детали|модели))?'
    r'|(?:(?:открытую|текущую)\s+)?(?:деталь|модель))[.!?]?\s*',re.I)
CLARIFICATION_TAG = '[УТОЧНЕНИЕ]'
DOCUMENT_CHOICE_TAG = '[ВЫБОР_ДОКУМЕНТА]'

CAD_IMPERATIVES = (
    r'(?:построй|создай|смоделируй|сделай|выпусти|оформи|перестрой|доработай|добавь|нанеси|'
    r'поставь|вырежи|отрежь|разрежь|просверли|измени|углуби|смести|перенеси|скругли|сними|обнови|'
    r'передвинь|перемести|подвинь|сдвинь|переставь|уменьши|увеличь|исправь|поменяй|поправь|расточи|удали|убери|'
    r'(?:задай|установи)(?=\s+смещение\s+(?:линии\s+)?(?:этого|выделенного|выбранного)\s+(?:линейного\s+)?размера\b)'
    r'|build|create)'
)
CAD_REQUEST = re.compile(
    r'(?:^|(?<=\.)\s+|[!?;\n]+)\s*(?:пожалуйста\s*,?\s*)?'
    r'(?:(?:в|на)\s+(?:(?:открыт|текущ|закрепл[её]нн|эт)\w*\s+)?'
    r'(?:детали|модели|чертеже|листе|документе)\s+'
    r'|по\s+(?:(?:открыт|текущ|эт|готов)\w*\s+)?(?:паспорту|модели|чертежу)\s+)?'
    + CAD_IMPERATIVES + r'\b(?!\s+(?:план|инструкцию|описание|список)\b)', re.I,
)


_GENERIC_REPLY_QUESTION = re.compile(
    r'\b(?:(?:готовы\s+(?:ли\s+)?(?:вы\s+)?|(?:нужно|надо|хотите)\s+ли\s+(?:вы\s+)?)'
    r'(?:начать|продолжить)(?=\s*(?:работу|построение|задачу)?\s*\?)|'
    r'(?:есть|имеются)\s+ли\s+(?:у\s+вас\s+)?(?:ещ[её]\s+)?(?:вопросы|замечания)(?=\s*[?])|'
    r'(?:есть|имеются)\s+ли\s+[^?]{0,90}(?:изменения\s+(?:этого|моего)\s+ответа|'
    r'отклонения\s+в\s+требованиях\s+или\s+операциях)|'
    r'чем\s+(?:ещ[её]\s+)?могу\s+(?:я\s+)?помочь)\b',re.I,
)


READY_REPLY_LINE = re.compile(r'^[ \t]*Готовый ответ:[ \t]*(?P<reply>\S[^\r\n]*)[ \t]*\Z',re.I|re.M)
READY_REPLY_GUIDANCE = ('Если в уточнении есть один конкретный вариант для подтверждения, закончи отдельной строкой '
                        '«Готовый ответ:» с полным ответом от имени пользователя. '
                        'Не предлагай таким способом подтверждение вызова MCP или выбор документа.')


def clarification_reply(text):
    match=READY_REPLY_LINE.search(text.rstrip())
    if not match or not clarification(text[:match.start()]):
        return text,''
    reply=match['reply'].strip()
    if reply.startswith('«') and reply.endswith('»'):
        reply=reply[1:-1].strip()
    if not reply or len(reply)>240:
        return text,''
    return text[:match.start()].rstrip(),reply


def clarification(text):
    text = re.sub(r'(?ms)^[ \t]*```[^\n]*\n.*?^[ \t]*```[^\n]*','',text).strip()
    if re.search(r'(?m)^[ \t]*(?:\*{1,2})?\[УТОЧНЕНИЕ\][ \t]+\S',text):
        return True
    proposal=READY_REPLY_LINE.search(text)
    if proposal:text=text[:proposal.start()].rstrip()
    text=text.rstrip('*_»"').rstrip()
    if not text.endswith('?'):
        return False
    last_question=re.split(r'\n+|(?<=[.!?])\s+',text)[-1]
    return not _GENERIC_REPLY_QUESTION.search(last_question)


def asks_for_document(text):
    if DOCUMENT_CHOICE_TAG in text:return True
    tail=text.strip().lower().splitlines()[-4:]
    request=' '.join(tail)
    return bool(re.search(r'\b(?:выбрать|выберите|закрепите|закрепить|укажите|указать)\b',request)
                and re.search(r'\b(?:целев\w*|закрепл\w*)\s+документ\w*'
                              r'|\b(?:выберите|закрепите|укажите)\s+(?:открыт\w*\s+)?документ\w*'
                              r'|\bпривязк\w+\s+документ\w*',request))


def tool_failure(result):
    structured = result.get('structuredContent') or {}
    error = structured.get('error')
    if (structured.get('status') == 'failed' and structured.get('error_code') == 'MODEL_GEOMETRY_INVALID'
            and cad_reports_missing_geometry(structured.get('before'))):
        return {**(error if isinstance(error, dict) else {'message': error}),
                'code':GEOMETRY_UNAVAILABLE_CODE}
    return error or '\n'.join(block.get('text','') for block in result.get('content',[])
                              if block.get('type')=='text')


def stage_label(name, args=None):
    name = (args or {}).get('id',name) if name == 'tflex_run' else name
    return LABELS.get(name,'Выполняю операцию T-FLEX')

def safe(value):
    if isinstance(value,dict):
        return {k:('[скрыто]' if any(s in k.lower() for s in
            ('token','secret','api_key','authorization','protected_key')) or k in ('data','image_url')
            else safe(v)) for k,v in value.items()}
    if isinstance(value,list):return [safe(x) for x in value]
    if isinstance(value,str):
        if 'data:image/' in value:return '[изображение]'
        return value[:8000]
    return value

def event(kind, **data):
    return {'type':kind,'time':time.monotonic(),**data}

@dataclass
class Task:
    prompt: str
    id: str = field(default_factory=lambda:uuid.uuid4().hex)
    started: float = field(default_factory=time.monotonic)
    drawing: bool = False
    finished: float | None = None
    state: str = 'Выполняется'
    current: str = ''
    messages: dict = field(default_factory=dict)
    reply_option_messages: set = field(default_factory=set)
    phases: dict = field(default_factory=dict)
    attachments: dict = field(default_factory=dict)
    selection: dict | None = None
    selection_error: str | None = None
    model_passport: dict | None = None
    passport_assumptions: list = field(default_factory=list)
    construction_checkpoint: dict | None = None
    resume_from: str | None = None
    details: list = field(default_factory=list)
    metrics: dict = field(default_factory=lambda:{'first_text_s':None,'first_mcp_s':None,
        'tool_calls':0,'token_usage':None,'turn_count':1,'waiting_s':0.0})
    warning: str = ''
    drawing_review: str = ''
    model_review: str = ''
    model_verification_warning: str = ''
    native_geometry_summary: str = ''
    native_geometry_document: str | None = None
    native_geometry_revision: int | None = None
    native_geometry_superseded_by: int | None = None
    native_feature_verified: bool = False
    linked_drawing_summary: str = ''
    failure: bool = False
    cad_write_started: bool = False
    build_observed: bool = False
    model_saved: bool = False
    save_offer: dict | None = None
    source_kind_override: str | None = None
    save_notice: str = ''
    replay: bool = False
    replay_report: str | None = None
    failed_phase: str | None = None
    waiting_since: float | None = None
    question_id: str | None = None
    layout_choices: list = field(default_factory=list)
    needs_document: bool = False
    selecting_document: bool = False
    document_error: str = ''
    operations: dict = field(default_factory=dict)
    provider_pending: dict = field(default_factory=dict)
    passport_validating: bool = False
    errors: dict = field(default_factory=dict)
    completed: set = field(default_factory=set)
    pending_passports: set = field(default_factory=set)
    phase_seconds: dict = field(default_factory=dict)
    plan: set = field(init=False)
    active_phase: str | None = 'analysis'
    phase_started: float = field(init=False)

    def __post_init__(self):
        self.plan = self.plan_for(self.prompt,self.drawing)
        self.phase_started = self.started

    def edits_drawing(self):
        request=re.sub(r'\bне\s+\w+', '', self.prompt.lower())
        if re.search(r'\b(?:построй|создай|сделай)\s+(?:(?:новый|рабочий|технический|2d)\s+)*'
                     r'(?:черт[её]ж|лист)\b',request):
            return False
        drawing_edit=bool(re.search(
            r'\b(?:нанеси|расставь|поставь|добавь)\s+(?:\w+\s+){0,2}(?:размер\w*|выноск\w*|'
            r'обозначени\w*|шероховатость|штриховк\w*|вид(?:ы|а)?|разрез\w*|сечени\w*)\b'
            r'|\b(?:сдвинь|подвинь|передвинь|перемести|переставь|удали|убери)\s+(?:\w+\s+){0,2}'
            r'(?:вид(?:ы|а)?|разрез\w*|сечени\w*|размер(?:ы)?|выноск\w*|обозначени\w*)\b'
            r'|\b(?:доработай|исправь|измени)\s+(?:\w+\s+)?черт[её]ж\b'
            r'|\b(?:измени|исправь|удали|перенеси|перемести)\b[^.!?\n]*\bна\s+черт[её]ж[её]\b',request))
        return drawing_edit or self._drawing_update_request(request) and not self._model_edit_request(request)

    @staticmethod
    def _drawing_update_request(request):
        return bool(re.search(r'\b(?:обнови|перестрой|пересчитай|регенерируй)\s+(?:\w+\s+){0,3}'
                              r'(?:черт[её]ж|лист)\b',request,re.I))

    def updates_existing_drawing(self):
        return self._drawing_update_request(re.sub(r'\bне\s+\w+', '', self.prompt.lower()))

    def edits_model(self):
        return not self.requests_drawing() and self._model_edit_request(re.sub(r'\bне\s+\w+', '', self.prompt.lower()))

    @staticmethod
    def _model_edit_request(request):
        return bool(re.search(
            r'\b(?:переделай|перестрой|доработай|исправь|измени)\s+(?:\w+\s+){0,2}(?:модел[ьи]|детал[ьи])\b'
            r'|\b(?:углуби|перенеси|сдвинь|перемести|расточи|расширь|измени|исправь|поменяй|добавь|уменьши|увеличь|удали|убери)\s+'
            r'(?:\w+\s+){0,3}(?:отверсти\w*|карман\w*|паз\w*|расточк\w*|ребр\w*|бобышк\w*|'
            r'скруглени\w*|фаск\w*|ступен\w*|эскиз\w*|массив\w*|выталкивани\w*|выдавливани\w*|блок\w*)\b'
            r'|\b(?:отрежь|разрежь)\s+(?:\w+\s+){0,3}(?:детал\w*|тел[оа])\b'
            r'|\b(?:увеличь|уменьши|измени|поменяй)\s+(?:общую\s+)?'
            r'(?:длину|ширину|высоту|толщину|габарит\w*)\b'
            r'|\bблок\s+убери\b',request))

    def requests_drawing(self):
        if requested_axial_bushing(self.prompt) or model_drawing_request(self.prompt)[0] is not None:
            return True
        if self.updates_existing_drawing():
            return self.edits_drawing()
        if self.edits_drawing():return True
        request=re.sub(r'\bне\s+\w+', '', self.prompt.lower())
        return bool(re.search(
            r'\b(?:построй(?:те)?|построить|создай(?:те)?|создать|сделай(?:те)?|сделать|'
            r'оформи(?:те)?|оформить|выпусти(?:те)?|выпустить|доработай|перестрой)\s+'
            r'(?:по\s+(?:(?:этой|открытой|текущей|закрепл[её]нной)\s+)?(?:ней|нему|модели|детали)\s+)?'
            r'(?:(?:новый|новое|рабочий|технический|ассоциативный|2d)\s+)*(?:черт[её]ж(?:и)?|лист(?:ы)?)\b',request))

    @staticmethod
    def requests_pdf(text):
        request=text.lower()
        if re.search(r'\b(?:без\s+pdf|pdf\s+не\s+\w+|не\s+(?:нужно|надо|экспорт\w*|сохран\w*|выгруж\w*|делай)\s+(?:в\s+)?pdf)\b',request):
            return False
        return bool(re.search(r'\b(?:экспорт\w*|сохран\w*|выгруз\w*)\b[^!?\n]{0,100}\bpdf\b'
            r'|\b(?:сделай|создай|дай)\s+pdf\b|\b(?:сделай|создай)\b[^.!?\n]{0,70}\bв\s+pdf\b',request))

    def references_selection(self):
        explicit=re.search(
            r'\b(?:выделенн\w*|выдленн\w*|отмеченн\w*|выбранное|выбранн\w*\s+'
            r'(?:гран\w*|р[её]бр\w*|элемент\w*|вид\w*|размер\w*)|'
            r'эт(?:от|а|у|о|и|ом|ой|их|им|ими)\s+'
            r'(?:р[её]бр\w*|гран\w*|кромк\w*|вид(?:а|ы|е|ов|ом)?|размер\w*|'
            r'элемент\w*|отверсти\w*|паз\w*|выноск\w*|разрез\w*|эскиз\w*|контур\w*|лини\w*|дуг\w*|поверхност\w*))\b',self.prompt,re.I)
        if explicit:
            return True
        if (self.requests_drawing() and not self.edits_drawing()
                or re.search(r'\b(?:построй|создай|сделай|смоделируй)\s+(?:(?:здесь|тут)\s+)?'
                             r'(?:(?:нов\w*|3d)\s+)?(?:модел\w*|детал\w*|черт[её]ж\w*|лист)\b',
                             self.prompt,re.I)):
            return False
        return bool(re.search(r'\b(?:сделай|добавь|скругли|сними|измени|исправь|удали|убери|измерь|обмерь|проверь|'
                              r'перемести|подвинь|сдвинь|передвинь|переставь|смести|увеличь|уменьши|углуби|расточи|'
                              r'просверли|нарежь|поменяй|поправь|замерь)\b'
                              r'[^.!?;\n]*\b(?:это|здесь|тут)\b',self.prompt,re.I))

    def prefers_selection(self):
        if self.references_selection() or self.edits_model() or self.edits_drawing():
            return True
        if self.requests_drawing() or self.references_open_document():
            return False
        return bool(re.match(
            r'^\s*(?:пожалуйста[,\s]+)?(?:(?:сними\s+фаску|скругли|просверли|(?:сделай|поставь)\s+(?:фаску|скругление))\b'
            r'|(?:измени|исправь|поменяй|поправь|удали|убери|перенеси|перемести|подвинь|передвинь|сдвинь|переставь|смести|'
            r'увеличь|уменьши|углуби|расточи|расширь)\b(?=\s*(?:[.!?]?$|[+\-]?\d|'
            r'(?:на|до|вправо|влево|вверх|вниз)\b)))',self.prompt,re.I))

    def references_open_document(self):
        return bool(re.search(
            r'\bпо\s+(?:ней|нему|(?:открытому|текущему|этому|закрепл[её]нному)\s+черт[её]жу|'
            r'(?:открытой|текущей|этой|закрепл[её]нной)\s+модели)\b'
            r'|\b(?:открыт|текущ|закрепл[её]нн)\w*\s+(?:модел|детал|черт[её]ж|документ)\w*\b',
            self.prompt,re.I))

    def explicit_open_source(self):
        return bool(re.search(r'\b(?:открыт|текущ|закрепл[её]нн|активн)\w*\s+'
                              r'(?:модел|детал|черт[её]ж|документ|сборк)\w*|'
                              r'\b(?:в текущ|в закрепл|в открыт|in the current)',self.prompt,re.I))

    def starts_model_from_text(self):
        if (self.drawing or self.replay or self.resume_from or not CAD_REQUEST.match(self.prompt)
                or self.requests_drawing() or self.references_selection()
                or self.explicit_open_source() or self.references_open_document()
                or re.search(r'\b(?:по|из)\s+(?:\w+\s+){0,2}'
                             r'(?:черт[её]жу|изображению|картинке|фото|step|stp|dwg|dxf|grb)\b',self.prompt,re.I)):
            return False
        return bool(re.match(
            r'^\s*(?:пожалуйста[,\s]+)?(?:построй|создай|смоделируй|сделай|build|create)\s+'
            r'(?:(?:мне|нам|прост\w*|нов\w*|пуст\w*|прямоугольн\w*|кругл\w*|'
            r'пол\w*|ступенчат\w*|параметрическ\w*|a|new|empty)\s+){0,3}(?:3[дd][-‐‑– ]?)?'
            r'(?:модел\w*|детал\w*|куб\w*|блок\w*|плит\w*|пластин\w*|цилиндр\w*|'
            r'флан\w*|втул\w*|вал\w*|шкив\w*|опор\w*|кронштейн\w*|корпус\w*|'
            r'шар\w*|сфер\w*|конус\w*|призм\w*|параллелепипед\w*|кольц\w*|шайб\w*|'
            r'part|model|cube|block|plate|cylinder|housing|bracket|shaft|flange|bushing)\b',
            self.prompt,re.I,
        ))

    def builds_from_attachment(self):
        if (not self.drawing or self.requests_drawing() or self.references_selection()
                or not self.expects_cad_execution()):
            return False
        if self.explicit_open_source():
            return False
        return bool(re.match(
            r'^\s*(?:пожалуйста[,\s]+)?(?:(?:построй|создай|смоделируй|build|create)\b'
            r'(?=\s*(?:$|[.!?,]|по\s+(?:ней|нему|картин\w*|черт[её]ж\w*|вложен\w*)\b|'
            r'[^.!?\n]*\b(?:модел\w*|детал\w*|3d|model|part)\b))|'
            r'сделай\s+(?:нов\w*\s+)?(?:3d[- ]?)?(?:модел\w*|детал\w*)\b)',self.prompt,re.I))

    def open_source_kind(self):
        if self.source_kind_override:return self.source_kind_override
        if MODEL_PASSPORT_REQUEST.fullmatch(self.prompt) or MODEL_GEOMETRY_REQUEST.fullmatch(self.prompt):return 'model'
        if requested_drawing_projection_check(self.prompt):return 'drawing'
        request=self.prompt.lower()
        if re.search(r'\bпо\s+(?:(?:открытому|текущему|этому|закрепл[её]нному)\s+)?черт[её]жу\b',request):
            return 'drawing'
        if re.search(r'\bпо\s+(?:(?:открытой|текущей|этой|закрепл[её]нной)\s+)?(?:модели|детали)\b',request):
            return 'model'
        if self.edits_drawing():return 'drawing'
        if self.requests_drawing() or self.edits_model():return 'model'
        if re.search(r'\b(?:по\s+нему|открыт\w*\s+черт[её]ж\w*)\b',request):return 'drawing'
        if re.search(r'\b(?:по\s+ней|открыт\w*\s+модел\w*)\b',request):return 'model'
        return None

    @staticmethod
    def plan_for(prompt,drawing):
        if not drawing and MODEL_PASSPORT_REQUEST.fullmatch(prompt):return {'analysis','model_passport'}
        if not drawing and (MODEL_GEOMETRY_REQUEST.fullmatch(prompt) or requested_drawing_projection_check(prompt)):
            return {'analysis','verify'}
        plan = {'analysis'}
        if drawing:
            plan.update(('geometry','passport'))
        cad_verbs=r'(?:постро\w*|созда\w*|смодел\w*|добав\w*|'+CAD_IMPERATIVES+r')'
        build_request=re.sub(r'\b(?:не\s+(?:(?:нужно|надо)\s+)?'+cad_verbs+
                             r'|'+cad_verbs+r'\s+не\s+(?:нужно|надо|требуется))\b','',prompt,flags=re.I)
        clauses=re.split(r'(?<=\.)\s+|[!?;\n]+',build_request)
        def concerns_cad(clause):
            if not re.search(r'\bпаспорт\w*\b',clause,re.I) or re.search(r'\bпо\s+паспорт\w*\b',clause,re.I):
                return True
            subjects=re.sub(r'\b(?:паспорт\w*\s+(?:черт[её]жа|модели|детали)|файл\w*\s+паспорт\w*)\b',
                            '',clause,flags=re.I)
            return bool(re.search(r'\.(?:grb|pdf|step|stp)\b|\b(?:модел|детал|черт[её]ж|эскиз|разрез|'
                                  r'отверсти|паз|файл|3d|cad)\w*\b',subjects,re.I))
        cad_clauses=[clause for clause in clauses if concerns_cad(clause)]
        if any(re.search(r'\b'+cad_verbs+r'\b',clause,re.I) or Task._model_edit_request(clause.lower())
               or Task._drawing_update_request(clause) for clause in cad_clauses) or requested_axial_bushing(prompt):
            plan.update(('build','verify'))
        if any(re.search(r'провер|измер|\bmeasure\b|\bverify\b',clause,re.I) for clause in cad_clauses):
            plan.add('verify')
        output_request=re.sub(r'\bдля\s+(?:последующ\w*\s+)?сохранени\w*\b','',
                              ' '.join(cad_clauses),flags=re.I)
        output_request=re.sub(
            r'\bсохран(?:и(?:те|ть)?|ени\w*)\s+'
            r'(?:(?:[а-яё-]+(?:ый|ий|ой|ого|ому|ым|ом))\s+){0,2}(?:файл\s+)?паспорт\w*\b'
            r'(?!\s+(?:и|а\s+также)\s+(?:модел|черт[её]ж|детал|файл)\w*)',
            '',output_request,flags=re.I)
        output_request=re.sub(r'\bсохрани(?:те|ть)?\s+(?:в|по)\s+паспорт\w*\b','',
                              output_request,flags=re.I)
        if (re.search(r'сохран|экспорт|\.grb\b|\bsave\b|\bexport\b',output_request,re.I)
                and not re.search(r'\bне\s+(?:сохраняй|сохранять|экспортируй)\b',output_request,re.I)):
            plan.add('save')
        return plan

    def expects_cad_execution(self):
        return 'build' in self.plan and (self.edits_model() or bool(CAD_REQUEST.search(self.prompt)))

    def elapsed(self,now):
        end = self.finished if self.finished is not None else self.waiting_since
        return max(0,(now if end is None else end)-self.started-self.metrics['waiting_s']-self.metrics.get('suspended_s',0))

    def move(self,phase,now):
        if phase==self.active_phase:return
        if self.active_phase:
            previous=self.active_phase
            self.phase_seconds[previous]=self.phase_seconds.get(previous,0)+max(0,now-self.phase_started)
        self.active_phase=phase
        self.phase_started=now
        if phase:self.plan.add(phase)

    def resume(self,text,now):
        if self.waiting_since is None:return False
        delay=max(0,now-self.waiting_since)
        self.metrics['waiting_s']+=delay
        self.metrics['turn_count']+=1
        self.phase_started+=delay
        self.waiting_since=None
        self.question_id=None
        self.needs_document=False
        self.layout_choices=[]
        self.selecting_document=False
        self.document_error=''
        key='user-'+str(self.metrics['turn_count'])
        self.messages[key]=text
        self.phases[key]='user'
        self.state='Выполняется'
        self.details.append(safe(event('clarification_answer',time=now,text=text)))
        return True

    @staticmethod
    def tool_phase(technical):
        tool=technical.get('tool')
        args=technical.get('arguments')
        operation=(args.get('id') or '') if isinstance(args,dict) else ''
        if tool==PASSPORT_SAVE:return 'passport'
        if tool in ('tflex_codemode_drawing','tflex_run_auto_sequence'):return 'build'
        if tool in ('tflex_measure','tflex_verify_model_features','tflex_inspect_flange_dimension_layout',
                    'tflex_verify_drawing_projection','tflex_inspect_bound_vector_document'):return 'verify'
        if tool in ('tflex_run','tflex_codemode_execute'):
            if not isinstance(operation,str):return None
            if operation in ('create_document','open_document','activate_test_document','close_test_document'):
                return None
            return 'save' if operation.startswith(('save_','export_')) else 'build'
        return None

    def accept(self,e):
        kind=e['type']
        now=e.get('time',time.monotonic())
        if kind not in ('message_delta','message_completed'):
            self.details.append(safe(e))
        if kind=='model_passport_ready':
            self.model_passport=e['passport']
            self.plan.add('model_passport')
            self.completed.add('model_passport')
            self.phase_seconds['model_passport']=e['seconds']
        elif kind=='drawing_read_started':
            self.completed.add('analysis')
            self.move('geometry',now)
        elif kind=='drawing_read_completed':
            self.completed.add('geometry')
            self.move('passport',now)
        elif kind=='demode_progress':
            self.current=e['text']
            self.move('build',now)
        elif kind=='construction_preparing':
            self.completed.add('passport')
            self.current='Паспорт проверен. Подбираю операции для построения.'
            self.move('build',now)
        elif kind in ('raster_stock_parallel_started','raster_stock_parallel_base_ready',
                      'raster_stock_parallel_review_finished'):
            self.current=e['text']
            if kind=='raster_stock_parallel_started':
                self.move('build',now)
            elif kind=='raster_stock_parallel_base_ready':
                self.move('passport',now)
            else:
                self.completed.add('passport')
                self.move('result',now)
        elif kind in ('passport_build_continuation','passport_axial_base','passport_first_look_completed',
                      'passport_axial_review_completed'):
            self.current=e['text']
        elif kind=='passport_review':
            self.current=e['text']
            self.move('passport',now)
        elif kind=='prototype_read_unavailable' and e.get('text'):
            self.current=e['text']
        elif kind=='stage_started':
            self.metrics['tool_calls']+=1
            if self.metrics['first_mcp_s'] is None:self.metrics['first_mcp_s']=self.elapsed(now)
            tech=e.get('technical') or {}
            if tech.get('deferred'):return
            self.cad_write_started |= tech.get('tool') in ('tflex_run','tflex_codemode_execute','tflex_codemode_drawing','tflex_run_auto_sequence')
            phase=self.tool_phase(tech)
            if phase=='verify' and 'build' in self.plan:
                if self.build_observed:self.completed.add('build')
                else:phase=None
            if phase=='build':
                self.current=''
                self.build_observed=False
                self.completed.discard('build')
                self.completed.discard('verify')
                self.native_feature_verified=False
                self.errors.pop(('verify',None),None)
            self.operations[e.get('operation_id')]=(phase,tech)
            if phase:
                self.completed.add('analysis')
                self.move(phase,now)
        elif kind=='stage_completed':
            tracked=e.get('operation_id') in self.operations
            phase,tech=self.operations.pop(e.get('operation_id'),(None,{}))
            tech={**tech,**(e.get('technical') or {})}
            if tech.get('status')=='deferred':
                return
            if not tracked:phase=self.tool_phase(tech)
            if phase:
                self.plan.add(phase)
                args=tech.get('arguments')
                if not isinstance(args,dict):args={}
                key=(phase,args.get('drawing_id') or self.metrics.get('drawing_id')) if phase=='passport' else (phase,None)
                if e.get('success'):
                    self.errors.pop(key,None)
                    if phase=='build':
                        self.build_observed=True
                        verification_ms=tech.get('verification_ms')
                        if tech.get('tool')=='tflex_codemode_drawing' and type(verification_ms) is int and verification_ms>=0:
                            self.completed.add('verify')
                            self.move('verify',max(self.phase_started,now-verification_ms/1000))
                            self.move('result',now)
                    if phase=='save' and args.get('id')=='save_document':
                        self.model_saved=True
                    elif phase=='build':
                        self.model_saved=False
                    if phase=='verify':self.native_feature_verified=False
                    if phase=='passport':
                        self.pending_passports.discard(key[1])
                    awaiting_construction=(phase=='passport' and 'build' in self.plan
                                           and 'passport' not in self.completed)
                    if phase!='build' and not awaiting_construction and (
                            phase!='passport' or not self.pending_passports):
                        self.completed.add(phase)
                    if phase==self.active_phase and phase in self.completed and phase in ('passport','verify','save'):
                        self.move('result',now)
                else:
                    if phase=='build':
                        self.build_observed=False
                        if self.native_feature_verified:self.completed.discard('verify')
                        self.native_feature_verified=False
                    self.errors[key]=recovery(tech.get('error') or 'MCP отклонил вызов.',
                        status=tech.get('status'), operation_id=args.get('operation_id') or e.get('operation_id'),
                        rollback=tech.get('rollback'))
                    self.completed.discard(phase)
        elif kind=='message_superseded':
            self.messages.pop(e.get('item_id'),None)
            self.phases.pop(e.get('item_id'),None)
        elif kind in ('message_delta','message_completed'):
            key=e.get('item_id','answer')
            self.phases[key]=e.get('phase',self.phases.get(key))
            if kind=='message_delta':
                self.messages[key]=self.messages.get(key,'')+e['text']
            else:
                self.messages[key]=e['text']
                if self.phases[key]=='preview' and e.get('phase') is None:
                    self.phases[key]=None
            if key==PASSPORT_ASSUMPTIONS:self.passport_assumptions=e.get('assumptions',[])
            if self.phases[key] not in ('preview','commentary') and self.metrics['first_text_s'] is None:
                self.metrics['first_text_s']=self.elapsed(now)
        elif kind=='usage':
            self.metrics['token_usage']=e.get('usage')
            if e.get('provider')=='API' and isinstance(e.get('usage'),dict):
                for key in ('prompt_tokens','completion_tokens'):
                    value=e['usage'].get(key)
                    if type(value) is int and value>=0:
                        self.metrics[key]=self.metrics.get(key,0)+value
        elif kind=='passport_validation_started':
            self.passport_validating=True
        elif kind=='passport_validation_completed':
            self.passport_validating=False
            self.metrics['passport_validation_wall_s']=self.metrics.get('passport_validation_wall_s',0)+e.get('duration_s',0)
        elif kind=='passport_stage_verified':
            self.move('passport',now)
        elif kind=='provider_request':
            self.provider_pending[e.get('item_id')]=e.get('model') or 'ИИ'
            self.metrics['provider_requests']=self.metrics.get('provider_requests',0)+1
        elif kind=='provider_response':
            self.provider_pending.pop(e.get('item_id'),None)
            seconds=e.get('duration_s')
            if type(seconds) in (int,float) and seconds>=0:
                self.metrics['provider_wall_s']=self.metrics.get('provider_wall_s',0)+seconds
        elif kind=='passport_prepared':
            self.metrics.setdefault('drawing_id',e['drawing_id'])
            self.pending_passports.add(e['drawing_id'])
        elif kind=='construction_context_restored' and e.get('execution_finished'):
            self.build_observed=True
            self.completed.add('build')
        elif kind=='native_geometry_outcome':
            self.native_geometry_summary=e['text']
            self.native_geometry_document=e['document_id']
            self.native_geometry_revision=e['revision']
            self.native_geometry_superseded_by=None
            if e.get('feature_verified') is True and 'verify' in self.plan:
                for phase,technical in self.operations.values():
                    args=technical.get('arguments')
                    if (phase=='build' and isinstance(args,dict) and
                            args.get('operation_id')==e.get('operation_id') and
                            args.get('document_id')==e['document_id'] and args.get('id')==e.get('operation')):
                        self.native_feature_verified=True
                        self.completed.add('verify')
                        break
        elif kind=='native_document_revision':
            if (self.native_geometry_document and e['document_id']==self.native_geometry_document
                    and e['revision']>self.native_geometry_revision):
                self.native_geometry_superseded_by=e['revision']
                if self.native_feature_verified:
                    self.completed.discard('verify')
                    self.native_feature_verified=False
        elif kind=='linked_drawing_sheets':
            self.linked_drawing_summary=e['text']
        elif kind=='model_review':
            self.current=e['text']
            if e.get('outcome')=='draft':self.model_review=e['text']
        elif kind=='model_verification_warning':
            self.model_verification_warning=e['text']
            self.build_observed=True
            self.completed.add('build')
            self.completed.discard('verify')
        elif kind=='drawing_layout_review':
            self.drawing_review=e['text'] if e.get('review',{}).get('status')=='draft' else ''
            if not self.drawing_review:
                self.completed.add('verify')
                if self.active_phase=='verify':self.move('result',now)
        elif kind=='warning':
            self.warning=e['text']
        elif kind=='clarification_requested':
            self.waiting_since=now
            self.question_id=e.get('item_id')
            explanation=self.messages.get(self.question_id,'')
            question=re.search(r'(?m)^[ 	]*(?:\*{1,2})?\[УТОЧНЕНИЕ\][ 	]+\S',explanation)
            if question:
                self.messages[self.question_id]=explanation[question.start():].lstrip(' *	')
            self.needs_document=e.get('document',False)
            self.layout_choices=e.get('layout_choices') or []
            if self.proposed_reply():
                self.reply_option_messages.add(self.question_id)
            self.state='Жду выбора документа' if self.needs_document else 'Жду ответа'
        elif kind=='document_selection_finished':
            self.selecting_document=False
            self.document_error=e.get('error','')
        elif kind=='document_selected':
            self.resume(e['text'],now)
        elif kind in ('task_completed','task_failed'):
            self.finish(e,now)

    def finish(self,e,now):
        if self.waiting_since is not None:
            delay=max(0,now-self.waiting_since)
            self.metrics['waiting_s']+=delay
            self.phase_started+=delay
            self.waiting_since=None
            self.question_id=None
            self.needs_document=False
            self.selecting_document=False
        self.replay_report=e.get('replay_report',self.replay_report)
        interrupted=e.get('interrupted',False)
        if e['type']=='task_completed' and not interrupted and self.build_observed:
            self.completed.add('build')
        running=any(event['type']=='task_started' for event in self.details)
        missing=next((phase for phase in PHASES if phase not in ('analysis','result') and phase in self.plan
                      and phase not in self.completed and (phase!='verify' or not self.drawing_review)),None) if running else None
        draft=self.model_review or self.drawing_review
        warning=self.model_verification_warning if e['type']=='task_completed' else ''
        errors={key:value for key,value in self.errors.items() if not warning or key[0] not in ('build','verify')}
        self.failure=not interrupted and (e['type']=='task_failed' or bool(errors)
                                         or (missing is not None and not self.model_review
                                             and not (warning and missing in ('build','verify'))))
        self.state=('Остановлено' if interrupted else 'Ошибка' if self.failure else
                    'Построение выполнено' if warning else 'Черновик' if draft else 'Завершено')
        if (not interrupted and not self.failure and (self.build_observed or self.model_review) and not self.model_saved
                and not re.search(r'\bне\s+(?:сохраняй|сохранять)\b', self.prompt, re.I)):
            self.save_offer=e.get('save_candidate')
        self.current=e.get('text','') or (warning if warning and not self.failure and not interrupted else
                                        draft if self.state=='Черновик' else '')
        if self.failure and errors:
            phase,key=next((key for key,value in reversed(errors.items()) if value[0]=='reconcile'),
                           next((key for key in errors if key[0]=='passport'),next(reversed(errors))))
            _,error,next_step=errors[(phase,key)]
            if phase=='passport':
                self.current=f'Не удалось сохранить паспорт чертежа. {error}\n{next_step}'
            else:
                self.current=f'Сбой на этапе «{PHASES[phase]}». {error}\n{next_step}'
            self.failed_phase=phase
        elif self.failure:
            self.failed_phase=self.active_phase if e['type']=='task_failed' else missing
            if not self.current and missing:
                self.current=f'Завершение этапа «{PHASES[missing]}» не подтверждено. Проверьте ответ модели и журнал в «Подробнее».'
            elif e['type']=='task_failed' and self.current:
                kind, _, action=recovery(self.current)
                if kind!='unknown':self.current+='\n'+action
        elif interrupted:
            if not self.current:
                self.current='Остановка запрошена. Проверьте исход последней CAD-операции и ревизию документа перед продолжением.'
        else:
            self.completed.add('analysis')
            if 'result' in self.plan:
                self.completed.add('result')
        self.move(None,now)
        self.finished=now
        self.metrics['total_s']=self.elapsed(now)
        self.metrics.update(e.get('metrics',{}))

    def can_resume_build(self):
        checkpoint=self.construction_checkpoint
        prototype=bool(checkpoint and checkpoint.get('prototype_pending_review'))
        return bool(not self.replay and self.finished is not None and
                    checkpoint and (prototype or checkpoint.get('progressive_raster') or
                                    self.failure or self.state=='Остановлено')
                    and checkpoint.get('instance_id') and checkpoint.get('document_id') and checkpoint.get('passports')
                    and (prototype or checkpoint.get('passport_plan') or checkpoint.get('operation')))

    def resume_build(self,now):
        if not self.can_resume_build():return False
        self.metrics['suspended_s']=self.metrics.get('suspended_s',0)+max(0,now-self.finished)
        self.metrics['turn_count']+=1
        key='user-'+str(self.metrics['turn_count'])
        self.messages[key]=('Досверить по чертежу' if self.construction_checkpoint.get('prototype_pending_review')
                            else 'Продолжить в документе')
        self.model_review=''
        self.model_verification_warning=''
        self.phases[key]='user'
        self.finished=None
        self.resume_from=self.id
        self.failure=False
        self.failed_phase=None
        self.errors.clear()
        self.operations.clear()
        self.state='Выполняется'
        self.current='Сверяю исход операции и ревизию документа.'
        self.move('build' if 'build' not in self.completed else 'verify',now)
        self.plan.add('verify')
        return True

    def proposed_reply(self):
        if self.waiting_since is None or self.needs_document or self.layout_choices:
            return ''
        return clarification_reply(self.messages.get(self.question_id,''))[1]

    def dialogue_messages(self):
        result=[]
        for key,text in self.messages.items():
            phase=self.phases.get(key)
            if phase in ('commentary','preview'):continue
            if phase=='user':
                result.append((key,'user',text))
                continue
            if key in self.reply_option_messages:
                text=clarification_reply(text)[0]
            text=text.replace(CLARIFICATION_TAG,'').replace(DOCUMENT_CHOICE_TAG,'').lstrip()
            result.append((key,'assistant',text))
        return result

    def stage_rows(self,now=None):
        if now is None:
            now=self.finished or self.waiting_since or time.monotonic()
        for phase,label in PHASES.items():
            if phase not in self.plan:continue
            elapsed=self.phase_seconds.get(phase,0)
            if phase==self.active_phase:
                state='active'
                elapsed+=max(0,now-self.phase_started)
            elif phase==self.failed_phase:state='failed'
            elif phase=='verify' and self.state=='Построение выполнено':state='warning'
            elif phase in self.completed:state='done'
            else:state='waiting'
            yield phase,label,state,f'{elapsed:.1f} с' if elapsed or state!='waiting' else '—'

    def active_work(self):
        if self.finished is not None or self.waiting_since is not None:
            return ''
        if self.operations:
            if any(technical.get('tool')==PASSPORT_SAVE for _,technical in self.operations.values()):
                return 'Локально: запись паспорта'
            if any(phase in ('build','verify','save') or tech.get('tool')=='tflex_run'
                   for phase,tech in self.operations.values()):
                return 'T-FLEX: операции CAD'
            return 'Локально: инструменты MCP'
        if self.provider_pending:
            return 'Жду ответа модели '+next(reversed(self.provider_pending.values()))
        if self.passport_validating:
            return 'Локально: проверка паспорта'
        if self.active_phase=='geometry':
            return 'Локально: OCR и контуры'
        return ''

    def progress(self):
        return 'determinate',len(self.plan),len(self.plan & self.completed - {self.active_phase}),''

    def render(self,include_plan=True,include_reply=True,include_prompt=True):
        elapsed=int(self.elapsed(time.monotonic()))
        lines=[f'Вы: {self.prompt}'] if include_prompt else []
        lines.append(f'{self.state} · {elapsed//60:02}:{elapsed%60:02}')
        if self.current:lines.append(self.current)
        if self.native_geometry_summary:
            summary=self.native_geometry_summary
            if self.native_geometry_superseded_by is not None:
                summary+=f' (предыдущее состояние, текущая ревизия {self.native_geometry_superseded_by})'
            lines.append(summary)
        if self.linked_drawing_summary:lines.append(self.linked_drawing_summary)
        if include_plan:lines.extend(f'{label} · {duration}' for _,label,_,duration in self.stage_rows())
        if self.warning:lines.append(self.warning)
        if include_reply:
            lines.extend(('Вы: ' if role=='user' else 'Ассистент: ')+text
                         for _,role,text in self.dialogue_messages())
        return '\n'.join(lines)+'\n'

    def detail_text(self):
        metrics=dict(self.metrics)
        if metrics.get('token_usage') is None:metrics['token_usage']='Недоступно: провайдер не передал показатели'
        return json.dumps({'metrics':metrics,'events':self.details,
            'commentary':[t for k,t in self.messages.items() if self.phases.get(k)=='commentary']},
            ensure_ascii=False,indent=2)
