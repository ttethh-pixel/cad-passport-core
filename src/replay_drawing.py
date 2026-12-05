"""Run a journalled native drawing request on a verified GRB copy."""
import json
from pathlib import Path
from shutil import copyfile
from uuid import uuid4

from cad_modes import CAD_MODES, CODEMODE_MODES
from bound_mcp import CODEMODE_DRAWING, checked, payload
from progress import stage_label
from drawing_layout_review import LAYOUT_TOOL, MODEL_SHEET_TOOLS, assess_layout, describe_layout, issue_model_sheet, model_drawing_request
from task_journal import TaskJournal, document_file, file_digest


class DrawingReplayError(RuntimeError):
    def __init__(self,detail,attempt):
        super().__init__(f'{detail} Отчёт попытки в папке {attempt}.')
        self.attempt=attempt


def load_drawing_replay(manifest):
    manifest=Path(manifest).resolve(strict=True)
    data=json.loads(manifest.read_text(encoding='utf8'))
    if not isinstance(data,dict) or data.get('version')!=1 or data.get('target')!='existing':
        raise ValueError('Для повтора чертежа требуется пакет исходной 3D-модели.')
    if data.get('selection'):
        raise ValueError('Для этого повтора требуется заново выбрать элементы на копии модели.')
    options,preview=model_drawing_request(str(data.get('prompt') or ''))
    if options is None:
        raise ValueError('Команда из журнала не распознана как построение чертежа по модели.')
    answers=data.get('clarifications') or []
    if preview:
        choices={'A3 · 1:1':('A3',1),'A3 · 1:2':('A3',.5),'A3 · 2:1':('A3',2),
                 'A4 · 1:1':('A4',1),'A4 · 1:2':('A4',.5),'A4 · 2:1':('A4',2)}
        if not isinstance(answers,list) or len(answers)!=1 or str(answers[0]) not in choices:
            raise ValueError('В журнале нет подтверждённого формата и масштаба листа.')
        sheet,scale=choices[answers[0]]
        if (options.get('sheet_format',sheet),options.get('view_scale',scale))!=(sheet,scale):
            raise ValueError('Выбранная компоновка расходится с исходной командой.')
        options={'sheet_format':sheet,'view_scale':scale}
    elif answers:
        raise ValueError('Для повтора этой команды требуется заново ответить на уточнения.')
    return (*load_existing_grb(manifest,data),options)


def load_existing_grb(manifest,data):
    files=data.get('files')
    if not isinstance(files,list) or len(files)!=1 or not isinstance(files[0],dict):
        raise ValueError('Для этого сценария нужен один исходный GRB.')
    entry=files[0]
    root=manifest.parent
    source=(root/str(entry.get('path') or '')).resolve(strict=True)
    if not source.is_relative_to(root/'models') or source.suffix.lower()!='.grb' or not source.is_file():
        raise ValueError('Исходный GRB должен находиться в папке models пакета.')
    if file_digest(source)!=entry.get('sha256'):
        raise ValueError('Контрольная сумма исходного GRB не совпала.')
    result_dir=root/'output'
    if data.get('output')!='output' or result_dir.resolve(strict=True)!=result_dir or not result_dir.is_dir():
        raise ValueError('Папка output должна находиться внутри пакета.')
    mode=data.get('mode')
    if mode not in CAD_MODES:
        raise ValueError('В пакете не указан исходный режим MCP или Codemode.')
    return source,result_dir,entry['sha256'],mode


def run_drawing_replay(manifest,mcp,cancelled,journal,publish):
    source,output,digest,mode,options=load_drawing_replay(manifest)

    def issue(document, raw, invoke, report):
        current=document()
        drawing=None
        if mode in CODEMODE_MODES:
            response=payload(raw(CODEMODE_DRAWING,{**options,'document_id':current['document_id'],
                'expected_revision':current['revision'],'operation_id':str(uuid4())}))
            if response.get('status')=='succeeded':
                drawing=response['drawing']
            else:
                raise RuntimeError('Codemode не подтвердил выпуск чертежа. Проверьте журнал попытки.')
        else:
            summary=issue_model_sheet(options,document,invoke,lambda review,text:report.update(review=review,summary=text))
            if summary is None:
                raise RuntimeError('Мост не подобрал оформление для модели.')

        if drawing is not None:
            layout=invoke(LAYOUT_TOOL,{'page_name':drawing['page_name'],'include_rendered_annotations':True})
            report['review']=assess_layout(layout,document(),expected_page=drawing['page_name'],rendered=drawing.get('rendered_annotation_ink'))
            if report['review'].get('reason'):
                raise RuntimeError(report['review']['reason'])
            if drawing.get('omissions'):
                report['review'].update(status='draft',omissions=list(drawing['omissions']))
        if report.get('review'):
            publish('drawing_layout_review',review=report['review'],text=report.get('summary') or describe_layout(report['review']))

    return run_grb_replay(source,output,digest,mode,mcp,cancelled,journal,publish,issue,
                          result_name='drawing.grb',required_tools=MODEL_SHEET_TOOLS)


def run_grb_replay(source,output,digest,mode,mcp,cancelled,journal,publish,execute, *,
                   result_name,required_tools):
    run=output/uuid4().hex
    run.mkdir()
    if run.resolve(strict=True)!=run:
        raise ValueError('Папка попытки переместилась за пределы пакета.')
    working=run/'working.grb'
    result=run/result_name
    report={'status':'failed','mode':mode,'source_sha256':digest,'working_copy':working.name}
    try:
        copyfile(source,working)
        if file_digest(working)!=digest:
            raise OSError('Контрольная сумма рабочей копии не совпала.')
        with mcp.lock:
            previous=mcp.document
            previous_codemode=bool(mcp.mode_instructions)
            previous_auto=getattr(mcp,'automatic_cad',False) is True
            try:
                mcp.set_cad_mode(mode)
                if not required_tools <= {tool['name'] for tool in mcp.tools}:
                    raise RuntimeError('Установленный мост не поддерживает операции из пакета.')
                if cancelled.is_set():raise RuntimeError('Повтор отменён.')
                request={'id':'open_document','args':{'path':str(working)},'operation_id':str(uuid4())}
                opened=checked(mcp.audit_transport('tflex_run',request))
                opened_doc=(opened.get('context') or {}).get('document') or {}
                opened_path=document_file(opened_doc)
                if not opened_path or Path(opened_path).resolve()!=working:
                    raise RuntimeError('Мост не подтвердил открытие рабочей копии.')
                identifier=opened_doc['document_id']
                if previous and identifier==previous.get('document_id'):
                    raise RuntimeError('Мост вернул исходный документ вместо рабочей копии.')
                mcp.bind_document(identifier)

                def document():
                    current=mcp.document
                    if not current or current.get('document_id')!=identifier:
                        raise RuntimeError('Рабочая копия перестала быть целевым документом.')
                    return current

                def raw(name,args):
                    if cancelled.is_set():raise RuntimeError('Повтор отменён.')
                    current=document()
                    if name in ('tflex_run',CODEMODE_DRAWING) and (
                            args.get('document_id')!=identifier or args.get('expected_revision')!=current['revision']):
                        raise RuntimeError('Операция не привязана к актуальной ревизии рабочей копии.')
                    tracked=name in ('tflex_run',CODEMODE_DRAWING,LAYOUT_TOOL,
                                     'tflex_measure','tflex_verify_model_features')
                    if tracked:
                        step={'operation_id':args.get('operation_id') or str(uuid4()),
                              'text':stage_label(name,args),'technical':{'tool':name,'arguments':args}}
                        publish('stage_started',**step)
                    reply=mcp.call('tools/call',{'name':name,'arguments':args},journal=journal)
                    if tracked:
                        data=payload(reply)
                        status=data.get('status')
                        if status!='succeeded':
                            step['technical'].update(status=status,error=data.get('error'))
                        publish('stage_completed',success=status=='succeeded',**step)
                    return reply

                def invoke(name,args):
                    return checked(raw(name,args))

                execute(document,raw,invoke,report)
                save={'operation_id':str(uuid4()),'text':'Сохранение результата повтора',
                      'technical':{'tool':'tflex_run','arguments':{'id':'save_document'}}}
                publish('stage_started',**save)
                mcp.save_checked_grb(result,document(),cancelled,journal=journal,operation_id=save['operation_id'])
                publish('stage_completed',success=True,**save)
                report.update(status='succeeded',result=result.name,result_sha256=file_digest(result))
            finally:
                mcp.set_codemode(previous_codemode,automatic=previous_auto)
                if previous and any(doc['document_id']==previous['document_id'] for doc in mcp.list_documents()):
                    mcp.bind_document(previous['document_id'])
    except Exception as error:
        report.update(status='failed',error=str(error))
        raise DrawingReplayError(error,run) from error
    finally:
        try:
            TaskJournal.write_atomic(run/'result.json',json.dumps(report,ensure_ascii=False,indent=2)+'\n')
        except OSError as error:
            raise DrawingReplayError('Не удалось записать отчёт. '+str(error),run) from error
    return result
