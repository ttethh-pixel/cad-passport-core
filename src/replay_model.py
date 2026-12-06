"""Load recorded images and confine a construction replay to its new CAD document."""
import json
from pathlib import Path
from shutil import copyfile
from uuid import uuid4

from cad_modes import CAD_MODES
from task_journal import INPUT_EXTENSIONS, file_digest


def load_model_replay(manifest):
    manifest=Path(manifest).resolve(strict=True)
    data=json.loads(manifest.read_text(encoding='utf8'))
    if not isinstance(data,dict) or data.get('version')!=1 or data.get('target')!='new' or data.get('selection'):
        raise ValueError('Нужен пакет построения новой детали по изображению.')
    if data.get('mode') not in CAD_MODES or data.get('provider') not in ('API','Codex'):
        raise ValueError('В пакете не указан режим или провайдер исходного задания.')
    prompt=data.get('prompt')
    if not isinstance(prompt,str) or not prompt.strip():
        raise ValueError('В пакете отсутствует исходная команда.')
    answers=data.get('clarifications',[])
    if not isinstance(answers,list) or any(not isinstance(answer,str) for answer in answers):
        raise ValueError('Уточнения в пакете повреждены.')
    entries=data.get('files')
    if not isinstance(entries,list) or not entries or any(not isinstance(entry,dict) for entry in entries):
        raise ValueError('В пакете отсутствуют изображения.')
    root=manifest.parent
    output=root/'output'
    if data.get('output')!='output' or output.resolve(strict=True)!=output or not output.is_dir():
        raise ValueError('Папка output должна находиться внутри пакета.')
    sources=[]
    for entry in entries:
        source=(root/str(entry.get('path') or '')).resolve(strict=True)
        if (not source.is_relative_to(root/'images') or source.suffix.lower() not in INPUT_EXTENSIONS.values()
                or not source.is_file() or file_digest(source)!=entry.get('sha256')):
            raise ValueError('Изображение отсутствует или не совпадает его контрольная сумма.')
        sources.append((source,entry['sha256']))
    return data,sources,output


class ModelReplayScopeError(ValueError):
    """The operation was rejected before it could reach CAD."""


class ModelReplayScope:
    def __init__(self,output,images,answers):
        self.directory=output/uuid4().hex
        self.directory.mkdir()
        if self.directory.resolve(strict=True)!=self.directory:
            raise ModelReplayScopeError('Папка попытки вышла за пределы пакета.')
        self.output=self.directory/'model.grb'
        self.document_id=None
        self.passports=set()
        self.operations=set()
        self.saved=False
        self.saving=False
        self.answers=tuple(answers)
        self.images=[]
        for index,(image,digest) in enumerate(images,1):
            target=self.directory/f'image-{index}{image.suffix}'
            copyfile(image,target)
            if file_digest(target)!=digest:
                raise ModelReplayScopeError('Изображение изменилось во время копирования.')
            self.images.append(target)

    def check(self,name,args,current,*,new_task_document=False):
        operation=args.get('id') if name=='tflex_run' else None
        if operation=='create_document':
            if not new_task_document or self.document_id:
                raise ModelReplayScopeError('Повтор использует одну новую деталь.')
            self.operations.add(args.get('operation_id'))
            return
        if name in ('tflex_operation_cancel','tflex_operation_reconcile','tflex_operation_status'):
            if args.get('operation_id') not in self.operations:
                raise ModelReplayScopeError('UUID относится к другому заданию.')
        if name in ('tflex_read_selection','tflex_open_drawing_view','tflex_preview_drawing',
                    'tflex_export_drawing_pdf','tflex_export_drawing_png','tflex_save_candidate',
                    'tflex_save_workflow_candidate','tflex_codemode_drawing','tflex_run_auto_sequence'):
            raise ModelReplayScopeError(f'Команда {name} недоступна при повторе построения модели.')
        if operation in ('open_document','close_test_document','activate_test_document','import_step'):
            raise ModelReplayScopeError('В повторе запрещена смена документа.')
        if operation and operation.startswith('save_') and operation!='save_document':
            raise ModelReplayScopeError('Приложение сохранит проверенную модель в папку повтора.')
        if operation=='save_document' and (
                not self.saving or args.get('args')!={'path':str(self.output)}):
            raise ModelReplayScopeError('Приложение сохранит проверенную модель в папку повтора.')
        if operation or name in ('tflex_codemode_execute','tflex_measure','tflex_get_context',
                                 'tflex_list_edges','tflex_list_faces','tflex_verify_model_features',
                                 'tflex_preview_model'):
            if not self.document_id or (current or {}).get('document_id')!=self.document_id:
                raise ModelReplayScopeError('Сначала требуется новая деталь повтора.')
        self.check_links(args)
        if (operation or name=='tflex_codemode_execute') and args.get('operation_id'):
            self.operations.add(args['operation_id'])

    def visible_documents(self,documents):
        return [document for document in documents
                if self.document_id and document.get('document_id')==self.document_id]

    def check_links(self, value):
        if isinstance(value,list):
            for child in value:self.check_links(child)
        elif isinstance(value,dict):
            for key,item in value.items():
                if key=='document_id' and (not self.document_id or item!=self.document_id):
                    raise ModelReplayScopeError('Ссылка относится к другому документу.')
                if key=='drawing_id' and (not isinstance(item,str) or item not in self.passports):
                    raise ModelReplayScopeError('Паспорт относится к другому заданию.')
                if key=='resume_from' and (not isinstance(item,str) or item not in self.operations):
                    raise ModelReplayScopeError('UUID относится к другому заданию.')
                if isinstance(item,str) and (key=='path' or key.endswith('_path')):
                    path=Path(item).resolve()
                    if not path.is_relative_to(self.directory):
                        raise ModelReplayScopeError('Файловый путь выходит за пределы папки повтора.')
                self.check_links(item)
