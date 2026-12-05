"""Re-identify a selected object on an unchanged copy before repeating a native edit."""
import json
import math
from pathlib import Path

from drawing_layout_review import LAYOUT_TOOL, assess_layout, describe_layout
from drawing_view_edit import (TOOLS as DRAWING_TOOLS, adjust_selected_dimension, move_selected_view,
                               selected_dimension_offset, selected_view_delta)
from edge_finish import TOOLS as EDGE_TOOLS, finish_edge, selected_edge_finish
from replay_drawing import load_existing_grb, run_grb_replay
from side_blind_bore import SELECTED_BORE_TOOLS, drill_selected_center_bore, selected_center_bore


def selected_edit(prompt,selection):
    items=(selection or {}).get('items') or []
    if (selection or {}).get('total')!=1 or not isinstance(items,list) or len(items)!=1 or not isinstance(items[0],dict):
        return None
    item=items[0]
    kind=item.get('kind')
    if kind=='edge':
        value=selected_edge_finish(prompt,selection)
    elif kind=='face':
        value=selected_center_bore(prompt,selection)
    elif kind=='drawing_view':
        value=selected_view_delta(prompt)
    elif kind=='drawing_dimension' and item.get('type')=='LinearDimension':
        value=selected_dimension_offset(prompt)
    else:
        return None
    return (kind,value) if value is not None else None


def _vector(values,length):
    return (isinstance(values,list) and len(values)==length
            and all(type(value) in (float,int) and math.isfinite(value) for value in values))


def _signature(kind,row,page=None):
    if kind in ('edge','face'):
        low,high=row.get('min_mm'),row.get('max_mm')
        if not (_vector(low,3) and _vector(high,3)):
            return None
        if kind=='face' and row.get('surface_type')!='PlaneSurface':
            return None
        return {'bounds':low+high,'kind':kind}
    bounds=(row.get('sheet_bounds_candidate') or {}).get('bounds_mm')
    if not _vector(bounds,4):
        return None
    signature={'kind':kind,'page':page,'native_type':row.get('native_type'),'bounds':bounds}
    if kind=='drawing_view':
        scale=row.get('scale')
        if type(scale) not in (int,float) or not math.isfinite(scale) or scale<=0:
            return None
        signature.update(scale=scale,role=row.get('role'))
    else:
        value,supports=row.get('value'),row.get('linked_outline_ids')
        if row.get('native_type')!='LinearDimension' or not supports or not _vector([value],1):
            return None
        signature.update(value=value,outline_count=len(supports))
    return signature


def _same_signature(a,b):
    return (isinstance(a,dict) and isinstance(b,dict)
            and {k:v for k,v in a.items() if k!='bounds'}=={k:v for k,v in b.items() if k!='bounds'}
            and _vector(a.get('bounds'),len(b['bounds']))
            and all(abs(x-y)<=.001 for x,y in zip(a['bounds'],b['bounds'])))


def _same_document(a,b):
    return bool(isinstance(a,dict) and isinstance(b,dict) and a.get('document_id')
                and a.get('document_id')==b.get('document_id')
                and type(a.get('revision')) is int and a['revision']==b.get('revision'))


def _candidates(kind,document,invoke):
    if kind in ('edge','face'):
        context=invoke('tflex_get_context',{})
        operations=context.get('operations') or []
        if (not _same_document(context.get('document'),document) or len(operations)!=1
                or operations[0].get('type')!='Block' or operations[0].get('top_level') is not True):
            raise RuntimeError('Для повтора нужен исходный прямоугольный блок с подтверждённой геометрией.')
        tool,key=('tflex_list_edges','edges') if kind=='edge' else ('tflex_list_faces','faces')
        measured=invoke(tool,{'target_ref':operations[0]['ref']})
        for row in measured[key]:
            if _same_document(row.get('ref'),document):
                signature=_signature(kind,row)
                if signature:
                    yield signature,{'kind':kind,'ref':row['ref']}
        return
    layout=invoke(LAYOUT_TOOL,{'include_contours':True})
    if (layout.get('document_id')!=document['document_id']
            or layout.get('revision_read_start')!=document['revision']
            or layout.get('revision_read_end')!=document['revision']):
        raise RuntimeError('Мост не подтвердил актуальную ревизию листа.')
    collection='views' if kind=='drawing_view' else 'dimensions'
    for row in layout[collection]:
        page=layout['page_name'] if kind=='drawing_view' else row.get('page')
        signature=_signature(kind,row,page)
        if signature:
            yield signature,{'kind':kind,'page_name':page,'type':row.get('native_type'),
                             'object_id':row['object_id'],'drawing_view_object_id':row.get('drawing_view_object_id')}


def capture_selected_target(prompt,selection,document,invoke):
    """Capture geometry while the original revision and selection are still current."""
    if not _same_document((selection or {}).get('document'),document):
        return None
    edit=selected_edit(prompt,selection)
    if not edit:
        return None
    kind,_=edit
    item=selection['items'][0]
    available=list(_candidates(kind,document,invoke))
    if kind in ('edge','face'):
        matches=[sig for sig,row in available if row['ref']==item.get('ref')]
    else:
        identifier=item.get('object_id')
        matches=[sig for sig,row in available if identifier and
                 identifier in (row['object_id'],row.get('drawing_view_object_id'))
                 and row['page_name']==item.get('page_name')]
    if len(matches)!=1 or sum(_same_signature(matches[0],sig) for sig,_ in available)!=1:
        raise RuntimeError('Геометрия выделенного элемента не различима однозначно.')
    return matches[0]


def run_selected_replay(manifest,mcp,cancelled,journal,publish):
    manifest=Path(manifest).resolve(strict=True)
    data=json.loads(manifest.read_text(encoding='utf8'))
    if not isinstance(data,dict) or data.get('version')!=1 or data.get('target')!='existing':
        raise ValueError('Нужен пакет правки сохранённой модели или чертежа.')
    if data.get('clarifications'):
        raise ValueError('Повтор выделения пока поддерживает команды с параметрами в исходном запросе.')
    source,output,digest,mode=load_existing_grb(manifest,data)
    prompt=data.get('prompt')
    recorded=data.get('selection')
    target=data.get('selection_target')
    if (not isinstance(prompt,str) or not isinstance(recorded,dict) or not isinstance(target,dict)
            or not _same_document(recorded.get('document'),{
                'document_id':data.get('source_document_id'),'revision':data.get('source_revision')})):
        raise ValueError('Пакет не содержит подтверждённой геометрии выделения. Выделите элемент на копии и повторите команду.')
    edit=selected_edit(prompt,recorded)
    if not edit or edit[0]!=target.get('kind'):
        raise ValueError('Эта правка выделения не поддерживает автоматический повтор.')
    kind=edit[0]
    drawing=kind in ('drawing_view','drawing_dimension')
    required=DRAWING_TOOLS if drawing else EDGE_TOOLS if kind=='edge' else SELECTED_BORE_TOOLS

    def apply(document,raw,invoke,report):
        before=document()
        matches=[item for signature,item in _candidates(kind,before,invoke)
                 if _same_signature(target,signature)]
        if len(matches)!=1 or not _same_document(before,document()):
            raise RuntimeError('На копии не найден один объект с подтверждённой геометрией исходного выделения.')
        selection={'document':before,'items':matches,'total':1}
        current=selected_edit(prompt,selection)
        if not current:
            raise RuntimeError('Мост не подтвердил тип выделенного объекта на копии.')
        value=current[1]

        def reviewed(review):
            report['review']=review
            publish('drawing_layout_review',review=review,text=describe_layout(review))

        report.update(selection_kind=kind,execution_route='native_operation',selected_target=target)
        publish('selection_captured',text='Элемент найден в рабочей копии по геометрии',selection=selection)
        if kind=='edge':
            spec,reference=value
            summary=finish_edge(spec,before,invoke,selected_ref=reference)
        elif kind=='face':
            summary=drill_selected_center_bore(value,before,invoke)
        elif kind=='drawing_view':
            summary=move_selected_view(value,selection,document,invoke)
            reviewed(assess_layout(invoke(LAYOUT_TOOL,{'include_rendered_annotations':True}),document()))
        else:
            summary=adjust_selected_dimension(value,selection,document,invoke,on_review=reviewed)
        if not summary:
            raise RuntimeError('Мост не подтвердил выполнение и проверку правки.')
        report['summary']=summary
        publish('message_completed',item_id='replayed-selection-summary',text=summary)

    return run_grb_replay(source,output,digest,mode,mcp,cancelled,journal,publish,apply,
                          result_name='drawing.grb' if drawing else 'model.grb',required_tools=required)
