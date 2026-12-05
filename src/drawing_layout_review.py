"""Report observable sheet-layout defects without treating a draft as a CAD failure."""
import math
import re

from bound_mcp import checked

LAYOUT_TOOL = 'tflex_inspect_flange_dimension_layout'


_AXIAL_BUSHING = re.compile(
    r'\s*(?:выпусти|сделай|построй)\s+(?:(?:лист|черт[её]ж)\s+)?[аa]([34])\s+'
    r'с\s+видом\s+с\s+торца\s+и\s+(?:одним\s+)?осевым\s+разрезом\s+'
    r'открытой\s+втулки\s*[Ø⌀]\s*(\d+(?:[.,]\d+)?)\s*/\s*[Ø⌀]\s*(\d+(?:[.,]\d+)?)'
    r'\s*[xх×]\s*(\d+(?:[.,]\d+)?)\s*(?:мм)?\s*[.!]?\s*', re.I,
)


def requested_axial_bushing(prompt):
    match = _AXIAL_BUSHING.fullmatch(prompt)
    if not match:
        return None
    outer,inner,height = (float(value.replace(',','.')) for value in match.groups()[1:])
    if all(map(math.isfinite,(outer,inner,height))) and 0<inner<outer and height>0:
        return 'A'+match[1],{'outer_diameter_mm':outer,'inner_diameter_mm':inner,'height_mm':height}


def read_layout(mcp, *, rendered=True):
    return checked(mcp.call('tools/call', {'name':LAYOUT_TOOL, 'arguments':{
        'include_rendered_annotations':rendered,
    }}))


def assess_layout(layout, document, *, expected_page=None, rendered=None):
    if (not document or layout.get('document_id') != document.get('document_id') or
            type(document.get('revision')) is not int or
            layout.get('revision_read_end') != document['revision'] or
            layout.get('revision_read_start', document['revision']) != document['revision']):
        return unavailable('Лист или ревизия изменились во время проверки.')
    page = layout.get('page_name')
    if not page or (expected_page and page != expected_page):
        return unavailable('Мост вернул другой лист. Проверьте нужный лист в документе.')
    views, dimensions = layout.get('views'), layout.get('dimensions')
    if not isinstance(views,list) or not views or not isinstance(dimensions,list):
        return unavailable('Мост не вернул сведения для проверки размещения видов и размеров.')
    report = {'status':'checked', 'document_id':document['document_id'], 'revision':document['revision'],
              'page':page, 'outside_frame':[], 'title_block':[], 'unverified_placement':[]}
    for item in [*views, *dimensions]:
        object_id = str(item['object_id'])
        value = item.get('value')
        label = item.get('name') or (format(value,'.6g') if isinstance(value,(int,float)) else object_id)
        tag = {'object_id':object_id, 'label':label}
        frame = item.get('frame_placement')
        stamp = item.get('title_block_placement')
        if frame in ('outside','candidate_outside') or item.get('sheet_placement') in ('outside','candidate_outside'):
            report['outside_frame'].append(tag)
        if stamp == 'candidate_overlap':
            report['title_block'].append(tag)
        if frame not in ('inside','candidate_inside','outside','candidate_outside') or stamp not in (
                'candidate_clear','candidate_overlap'):
            report['unverified_placement'].append(tag)
    ink = (rendered if rendered is not None else layout.get('rendered_annotation_ink')) or {}
    report['ink_status'] = ink.get('status','unavailable')
    report['nonlinear_overlaps'] = [pair['object_ids'] for pair in ink.get('overlaps',[])
                                    if pair.get('kind')=='nonlinear_overlap' and pair.get('object_ids')]
    if (report['ink_status'] != 'checked' or any(report[key] for key in
            ('outside_frame','title_block','unverified_placement','nonlinear_overlaps'))):
        report['status']='draft'
    return report


def unavailable(reason):
    return {'status':'draft','reason':reason}


def describe_layout(report):
    if report['status']=='checked':
        return 'Виды и размеры укладываются в рамку, пересечений со штампом для них не выявлено. Проверка отрисовки аннотаций пройдена.'
    findings=[]
    for key,title in [('outside_frame','За пределами рамки'),('title_block','В области основной надписи'),
                      ('unverified_placement','Размещение не подтверждено')]:
        rows=report.get(key,[])
        if rows:
            names=', '.join(f'{item["label"]} [ID {item["object_id"]}]' for item in rows)
            findings.append(f'{title} — {names}.')
    if report.get('nonlinear_overlaps'):
        pairs=', '.join(' / '.join(map(str,pair)) for pair in report['nonlinear_overlaps'])
        findings.append(f'Пересечения аннотаций по ID — {pairs}.')
    if report.get('ink_status','checked')!='checked':
        findings.append('Проверка отрисовки аннотаций получена частично или недоступна.')
    if report.get('reason'):
        findings.append(report['reason'])
    if report.get('omissions'):
        findings.append('Осталось оформить — '+', '.join(report['omissions'])+'.')
    return 'Черновик. '+' '.join(findings)+' Исправьте размещение на текущем листе и запустите повторную проверку.'
