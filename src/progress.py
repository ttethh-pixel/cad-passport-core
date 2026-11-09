"""Presentation events contain no credentials or image payloads."""
import json
import time
import uuid
from dataclasses import dataclass, field

LABELS = {
 'tflex_connect':'Подключаю T-FLEX','tflex_get_context':'Проверяю состояние документа',
 'tflex_find_operations':'Подбираю операции','tflex_describe_operation':'Уточняю параметры операции',
 'tflex_find_recipes':'Подбираю рецепты','tflex_describe_recipe':'Читаю рецепт',
 'tflex_describe_operations':'Читаю схемы операций',
 'tflex_measure':'Проверяю геометрию','tflex_operation_status':'Проверяю исход изменения',
 'tflex_operation_reconcile':'Сверяю модель и журнал',
 'create_document':'Создаю документ','open_document':'Открываю документ','save_document':'Сохраняю файл',
 'create_block':'Создаю блок','create_cylinder':'Создаю цилиндр','create_rectangle_profile':'Создаю прямоугольный профиль',
 'create_circle_profile':'Создаю круговой профиль','extrude':'Выполняю выдавливание','boolean':'Обрабатываю тела','hole':'Создаю отверстие',
}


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
    finished: float | None = None
    state: str = 'Выполняется'
    current: str = 'Подготавливаю задание'
    completed: list = field(default_factory=list)
    messages: dict = field(default_factory=dict)
    phases: dict = field(default_factory=dict)
    details: list = field(default_factory=list)
    metrics: dict = field(default_factory=lambda:{'first_text_s':None,'first_mcp_s':None,
        'tool_calls':0,'token_usage':None})
    warning: str = ''

    def accept(self,e):
        kind=e['type']; now=e.get('time',time.monotonic())
        if kind not in ('message_delta','message_completed'):
            self.details.append(safe(e))
        if kind=='stage_started':
            self.current=e['text'];self.metrics['tool_calls']+=1
            if self.metrics['first_mcp_s'] is None:self.metrics['first_mcp_s']=now-self.started
        elif kind=='stage_completed':
            if e.get('success') and e['text'] not in self.completed:self.completed.append(e['text'])
            if not e.get('success'):
                self.warning='Операция не завершена успешно. Проверьте сообщение и подробности.'
            self.current='Продолжаю обработку'
        elif kind in ('message_delta','message_completed'):
            key=e.get('item_id','answer');self.phases[key]=e.get('phase',self.phases.get(key))
            if kind=='message_delta':self.messages[key]=self.messages.get(key,'')+e['text']
            else:self.messages[key]=e['text']
            if self.metrics['first_text_s'] is None:self.metrics['first_text_s']=now-self.started
        elif kind=='usage':self.metrics['token_usage']=e.get('usage')
        elif kind=='warning':self.warning=e['text']
        elif kind=='approval_required':self.current='Ожидаю подтверждения'
        elif kind in ('task_completed','task_failed'):
            self.finished=now
            self.state=('Остановлено' if e.get('interrupted') else 'Завершено') if kind=='task_completed' else 'Ошибка'
            self.current=e.get('text','')
            self.metrics['total_s']=now-self.started
            self.metrics.update(e.get('metrics',{}))

    def render(self):
        elapsed=int((self.finished or time.monotonic())-self.started)
        lines=[f'Вы: {self.prompt}',f'{self.state} · {elapsed//60:02}:{elapsed%60:02}']
        if self.current:lines.append('Сейчас: '+self.current)
        if self.completed:lines.append('Завершённые вызовы: '+', '.join(self.completed[-5:]))
        if self.warning:lines.append(self.warning)
        replies=[text for k,text in self.messages.items() if self.phases.get(k)!='commentary']
        if replies:lines.extend(['Ассистент:','\n'.join(replies)])
        return '\n'.join(lines)+'\n'

    def detail_text(self):
        metrics=dict(self.metrics)
        if metrics.get('token_usage') is None:metrics['token_usage']='Недоступно: провайдер не передал показатели'
        return json.dumps({'metrics':metrics,'events':self.details,
            'commentary':[t for k,t in self.messages.items() if self.phases.get(k)=='commentary']},
            ensure_ascii=False,indent=2)
