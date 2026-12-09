"""Independently checked lower stock from a calibrated rounded-end drawing."""
from math import isfinite

from plate_build import block_from_bounds, execute_solid


def rounded_arm_stock(context):
    """Use the pitch for placement and calibration only, never for a bounding span."""
    scale = context.get('raster_circle_scale') or {}
    extent = context.get('raster_outline_extent') or {}
    ends = context.get('raster_rounded_ends') or ()
    if len(ends) != 1 or not extent.get('bracket_channel_section'):
        return None
    end, = ends
    heights = extent['section_heights']
    base = heights['base_height']
    stem = extent.get('stem_diameter_witness')
    spans = [row for row in scale.get('source_spans', ()) if row.get('axis') == 'X'
             and row.get('kind') == 'center_spacing']
    if (not stem or len(spans) != 1 or end.get('axis') != 'X' or end.get('outward') != -1
            or extent.get('axis') != 'X'):
        return None
    factor = scale['px_per_mm']
    pitch = spans[0]['nominal_mm']
    radius = end['radius_mm_estimated']
    diameter = stem['nominal_mm_candidate']
    height = base['nominal_mm_candidate']
    left, center = end['center_px'], extent['rim_center_px']
    if (not all(isfinite(value) and value > 0 for value in (factor, pitch, radius, diameter, height))
            or abs(left[1]-center[1]) > 3 or abs(center[0]-left[0]-pitch*factor) > 3
            or abs(stem['bar_px'][2]-stem['bar_px'][0]-diameter*factor) > 3
            or pitch <= radius + diameter/2):
        return None
    width = round(2*end['radius_from_rails_px']/factor, 2)
    # The measured rail separation must fit both adjacent circular ends.
    if not width <= 2*min(radius, diameter/2):
        return None
    spec = {'pitch':pitch,'radius':radius,'diameter':diameter,'width':width,'height':height,
            'source':{'pitch':spans[0]['box'],'rounded_end':end['view_box'],
                      'base_height':base['source_box'],'stem_diameter':stem['source_box']}}
    top, flange = (heights.get(key) for key in ('overall_height','flange_thickness'))
    if top:
        spec['overall_height'] = top['nominal_mm_candidate']
        spec['source']['overall_height'] = top['source_box']
    if top and flange:
        exposed = top['nominal_mm_candidate'] - flange['nominal_mm_candidate']
        if height < exposed < top['nominal_mm_candidate']:
            spec['stem_height'] = exposed
            spec['source'].update(overall_height=top['source_box'],flange_thickness=flange['source_box'])
    for step in context.get('raster_bore_steps', ()):
        mark = step.get('throat_diameter_witness') or {}
        if (step.get('depth_axis_px') == 'Y' and step.get('center_in_round_view_px') == center
                and abs(mark.get('exit_y_px', -100)-base['bar_px'][2]) <= 2):
            bore = mark['nominal_mm_candidate']
            if 0 < bore < diameter:
                spec['bore'] = bore
                spec['source']['bore'] = mark['source_box']
    return spec


def rounded_arm_draft(spec, view_box):
    definitions = [
        ('arm','Нижняя перемычка', [('pitch','Межосевое расстояние'),('radius','Радиус закругления'),
                                  ('width','Ширина между касательными'),('height','Высота основания')]),
        ('stem','Стойка', [('diameter','Наружный диаметр стойки')]),
    ]
    if 'stem_height' in spec:
        definitions[1][2].append(('stem_height','Высота до нижней грани фланца'))
    if 'bore' in spec:
        definitions.append(('stem_bore','Осевой проход',[('bore','Диаметр прохода')]))
    source_keys = {'radius':'rounded_end','width':'rounded_end','height':'base_height',
                   'diameter':'stem_diameter','stem_height':'flange_thickness'}
    features, requirements = [], []
    for identifier, label, dimensions in definitions:
        params = {}
        for key, title in dimensions:
            req = f'{identifier}_{key}'
            user_thickness = spec.get('flange_thickness_confirmed_by_user') if key=='stem_height' else None
            box = spec['source']['overall_height' if user_thickness else source_keys.get(key,key)]
            requirements.append({'id':req,'feature_id':identifier,'description':title,'box':box})
            params[key] = {'status':'estimated','value':spec[key],'unit':'mm','source_box':box,
                           'note':(f'Общая высота по листу за вычетом толщины {user_thickness:g} мм, подтверждённой пользователем.'
                                   if user_thickness else 'Первичный обмер контура и размерных надписей листа.'),
                           'requirement_ids':[req]}
        features.append({'id':identifier,'label':label,'view_ids':['top'],
                         'required':list(params),'parameters':params})
    return {'features':features,'passport':{
        'views':[{'id':'top','kind':'view','label':'Вид сверху','box':view_box,'reviewed':False}],
        'source_requirements':requirements,
        'steps':[{'id':'rounded_arm','operation':'Основание и проход','feature_ids':[f['id'] for f in features],
                  'check':'Сверить размеры и нативные операции в текущей детали.'}],
        'gaps':[{'question':'Досверить фланец, глухое отверстие, расточку и канал.','box':view_box}],
    }}


def stock_parameter_conflicts(record, spec):
    """Compare already applied geometry with new, independently linked passport dimensions."""
    preliminary = record.get('preliminary_draft') or {}
    features = record['body'].get('features') or (preliminary.get('draft') or {}).get('features', ())
    parameters = {item['id']:item.get('parameters',{}) for item in features}
    dimensions = (
        ('arm','axis_distance','pitch','межосевое основания',.1),
        ('arm','left_outer_radius','radius','радиус основания',.35),
        ('arm','arm_width','width','ширина основания',.5),
        ('arm','lower_arm_height','height','высота основания',.1),
        ('stem','diameter','diameter','диаметр стойки',.1),
        ('stem_bore','diameter','bore','диаметр прохода',.1),
    )
    conflicts = []
    for feature, key, applied, description, tolerance in dimensions:
        param = parameters.get(feature,{}).get(key,{})
        value = param.get('value')
        if (applied in spec and param.get('status') in ('confirmed','derived')
                and type(value) in (int,float) and isfinite(value)
                and abs(value-spec[applied])>tolerance):
            conflicts.append(f'{description} {spec[applied]:g} → {value:g} мм')
    return conflicts


def build_rounded_arm_stock(spec, document, invoke, *, existing=None, stage='base'):
    pitch, radius, diameter, width, height = (spec[key] for key in
                                                ('pitch','radius','diameter','width','height'))
    half = max(radius, diameter/2)
    top = spec['stem_height'] if stage == 'stem' else height
    low, high = [-radius,-half,0], [pitch+diameter/2,half,top]
    checks = [{'feature_id':'rounded_arm_stock','checks':[
        {'kind':'bounds','expected':{'min_mm':low,'max_mm':high}}]}]
    sources = [{'feature_id':'rounded_arm_stock','source':'Границы основания, привязанные к видам и разрезу.'}]

    def cylinder(mutate, x, size, length, z):
        return mutate('create_cylinder', {'diameter_mm':size,'height_mm':length,
                                           'center_mm':[x,0,z],'axis':'Z'})

    def build_base(mutate, combine):
        left = cylinder(mutate,0,2*radius,height,height/2)
        arm = mutate('create_block',block_from_bounds([0,-width/2,0],[pitch,width/2,height]))
        joined = combine('Unite',left,arm)
        right = cylinder(mutate,pitch,diameter,height,height/2)
        combine('Unite',joined,right)

    def existing_body():
        snapshot = invoke('tflex_get_context',{})
        stock, = (row['ref']['id'] for row in snapshot['operations'] if row.get('top_level') is True)
        return stock

    bore = spec.get('bore')
    if stage == 'passage' or (stage == 'stem' and bore):
        checks.append({'feature_id':'rounded_arm_stem_passage','checks':[{'kind':'bore_z','expected':{
            'center_xy_mm':[pitch,0],'diameter_mm':bore,'z_span_mm':[0,top],
            'void_below':True,'void_above':True}}]})
        sources.append({'feature_id':'rounded_arm_stem_passage','source':'Привязанная надпись диаметра и выход на разрезе.'})

    def cut_passage(mutate, combine, stock):
        tool = cylinder(mutate,pitch,bore,top+2,top/2)
        combine('Subtract',stock,tool)

    def build_passage(mutate, combine):
        cut_passage(mutate,combine,existing_body())

    def build_stem(mutate, combine):
        stock = existing_body()
        stem = cylinder(mutate,pitch,diameter,top-height+1,(height+top-1)/2)
        joined = combine('Unite',stock,stem)
        if bore:
            cut_passage(mutate,combine,joined)

    build = {'base':build_base,'passage':build_passage,'stem':build_stem}[stage]
    return execute_solid(document,invoke,build,checks,{'required_features':sources},existing=existing)
