"""Bind an axial bushing drawing requirement to a measured selected end face."""
import math
import re

from drawing_layout_review import issue_axial_bushing_sheet


_REQUEST=re.compile(
    r'\s*(?:выпусти|сделай|построй)\s+черт[её]ж\s+по\s+модели(?:\s+на\s+листе\s+[аa]([34]))?\s*[,;.]?\s+'
    r'(?:возьми|используй|прими)\s+выделенный\s+торец\s+(?:как|за)\s+базу[.!]?\s*',re.I)


def axial_basis_request(prompt):
    match=_REQUEST.fullmatch(prompt)
    return 'A'+(match[1] or '3') if match else None


def _same_revision(a,b):
    return bool(a and b and a.get('document_id')==b.get('document_id') and a.get('revision')==b.get('revision'))


def _near(a,b):
    return len(a)==len(b) and all(math.isclose(x,y,rel_tol=0,abs_tol=.001) for x,y in zip(a,b))


def _read_model(document,invoke):
    current=document()
    context=invoke('tflex_get_context',{})
    if not _same_revision(current,context.get('document')):
        raise RuntimeError('Модель сменилась при проверке опорного торца.')
    roots=[row['ref'] for row in context.get('operations',[]) if row.get('top_level') is True]
    if len(roots)!=1 or not _same_revision(roots[0],current):
        raise RuntimeError('Выберите втулку с одним итоговым телом.')
    measurement=invoke('tflex_measure',{'target_ref':roots[0]})['measurement']
    faces=invoke('tflex_list_faces',{'target_ref':roots[0],'include_bore_evidence':True})['faces']
    if (not _same_revision(document(),current) or measurement.get('valid') is not True
            or measurement.get('body_count')!=1 or len(faces)!=4):
        raise RuntimeError('Мост не подтвердил геометрию простой втулки на исходной ревизии.')
    return current,measurement,faces


def _end(face,measurement):
    lower,upper=face['min_mm'],face['max_mm']
    if face.get('surface_type')!='PlaneSurface' or not _near([lower[2]],[upper[2]]):
        return None
    if not (_near(lower[:2],measurement['min_mm'][:2]) and _near(upper[:2],measurement['max_mm'][:2])):
        return None
    for index,bound in enumerate((measurement['min_mm'],measurement['max_mm'])):
        if _near([lower[2]],[bound[2]]):
            return ('bottom' if index==0 else 'top'),bound[2]
    return None


def issue_drawing_with_axial_basis(sheet,selection,document,invoke,publish):
    items=(selection or {}).get('items') or []
    if ((selection or {}).get('total')!=1 or len(items)!=1 or items[0].get('kind')!='face'
            or not _same_revision((selection or {}).get('document'),document())):
        raise RuntimeError('Выделите один плоский торец втулки в целевой 3D-модели и повторите запрос.')
    current,measurement,faces=_read_model(document,invoke)
    selected=[row for row in faces if row.get('ref')==items[0].get('ref')]
    basis=_end(selected[0],measurement) if len(selected)==1 else None
    if basis is None:
        raise RuntimeError('Выделение не соответствует плоскому торцу простой втулки. Выберите торец заново.')
    outer,second,height=measurement['size_mm']
    bores=[row for row in faces if row.get('surface_type')=='CylinderSurface'
           and row.get('bore_axial_axis')=='Z' and row.get('bore_axis_void_below') is True
           and row.get('bore_axis_void_above') is True]
    if not _near([outer],[second]) or len(bores)!=1:
        raise RuntimeError('Мост не подтвердил один соосный сквозной канал втулки.')
    spec=(sheet,{'outer_diameter_mm':outer,'inner_diameter_mm':bores[0]['cylinder_diameter_mm'],'height_mm':height})
    source={
        'document_id':current['document_id'],'revision':current['revision'],'face_ref':selected[0]['ref'],
        'side':basis[0],'z_mm':basis[1],'role':'axial_length_datum',
    }
    publish('drawing_basis_captured',basis=source,
            text=f'Выделенный торец Z={basis[1]:g} мм принят как база осевой длины.')

    def check_basis():
        state,measure,observed=_read_model(document,invoke)
        matches=[row for row in observed if _end(row,measure)==basis]
        if (state['document_id']!=source['document_id'] or len(matches)!=1
                or not _near(measure['size_mm'],measurement['size_mm'])):
            raise RuntimeError('После перестроения база не сопоставлена однозначно. Выделите торец заново.')
        return matches[0]['ref']

    finished=issue_axial_bushing_sheet(spec,document,invoke,basis_check=check_basis,publish_repair=publish)
    source["confirmed_face_ref"]=check_basis()
    return finished,source
