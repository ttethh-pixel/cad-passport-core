"""Prepare the same drawing context for both model transports."""
import base64
import json
from progress import event, stage_label, tool_failure


def prepare_drawing_input(mcp, prompt, images, directory, cancelled, *, text_only=False,
                          review='Авто', on_passport=None, on_event=None):
    originals = list(images)
    fragments = []
    sheets = []
    for index, image in enumerate(originals, 1):
        if cancelled.is_set():
            raise RuntimeError('Подготовка паспорта остановлена.')
        name = 'tflex_prepare_drawing_passport'
        args = {
            'image_path': str(image.resolve()), 'include_fragments': not text_only and review!='Быстро' and len(fragments) < 3,
        }
        operation_id = f'prepare-drawing-{index}'
        label = stage_label(name)
        technical = {'tool':name,'arguments':args}
        if on_event:on_event(event('stage_started',operation_id=operation_id,text=label,technical=technical))
        result = mcp.call('tools/call', {'name':name,'arguments':args})
        data = result.get('structuredContent') or {}
        ok = not result.get('isError') and data.get('status')=='succeeded'
        if on_event:
            on_event(event('stage_completed',operation_id=operation_id,text=label,success=ok,
                           technical={**technical,'status':data.get('status'),
                                      'error':None if ok else tool_failure(result)}))
        if not ok:
            error = data.get('error') or {}
            raise RuntimeError('Не удалось подготовить паспорт чертежа. ' + error.get('message', 'Проверьте локальный MCP.'))
        if on_passport:on_passport(data['drawing_id'])
        pictures = [block['data'] for block in result.get('content', []) if block.get('type') == 'image']
        regions = []
        for region in data['fragments']:
            number = region.get('image_number')
            if number is None or len(fragments) == 3:
                continue
            file = directory / f'fragment-{len(fragments)+1}.png'
            file.write_bytes(base64.b64decode(pictures[number-1], validate=True))
            fragments.append(file)
            regions.append({'image_index': len(originals)+len(fragments), 'box': region['box']})
        sheets.append({'image_index': None if text_only else index, 'source': data['source'],
                       'drawing_id': data['drawing_id'], 'revision': data['revision'],
                       'ocr': data['candidates'], 'ocr_warning': data.get('ocr_warning'),
                       'fragments': regions})
    if cancelled.is_set():
        raise RuntimeError('Подготовка паспорта остановлена.')
    if not sheets:
        return prompt, originals
    prompt += ('\nПаспорта приложенных листов уже подготовлены локально. Координаты OCR и фрагментов относятся '
               'к оригиналу [x,y,ширина,высота]. Индексы изображений начинаются с 1. '
               'Для продолжения сохрани следующую ревизию с drawing_id и expected_revision. '
               'Сохрани все ID кандидатов OCR в candidate_ids. Не создавай дубликат паспорта.\n'
               + json.dumps(sheets, ensure_ascii=False, separators=(',', ':')))
    if text_only:
        prompt += ('\nВ этом сеансе изображения не передаются. OCR даёт кандидатов. '
                   'Запроси у пользователя подтверждение критичных размеров, привязок и вида детали перед построением. '
                   'Не запрашивай инструменты, которые возвращают изображения.')
    if review=='Подробно':
        prompt += ('\nСверь паспорт с полным листом и локальными фрагментами. Проверь каждый вид, '
                   'допуски и пропущенные элементы через tflex_drawing_passport_fragments, '
                   'запиши спорные пункты и запроси недостающие сведения до мутации.')
    return prompt, [] if text_only else originals + fragments
