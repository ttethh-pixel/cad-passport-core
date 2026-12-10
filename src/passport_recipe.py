"""Pick and run a reviewed workflow for a new model from an existing passport."""
import re
from itertools import groupby
from math import dist, isclose
from queue import Empty
from time import monotonic
from uuid import uuid4
from bound_mcp import checked, payload, recover_native_write, CODEMODE_EXECUTE
from plate_build import PlateSpec, block_from_bounds, execute_plate, execute_solid
from pocket_review import repair_passport_pocket
from progress import stage_label
from axial_edge_finish import apply_axial_finishes, read_axial_finishes

DIRECTED_BORE_PASSPORT_FIELDS = ('shape', 'diameter', 'start_x', 'start_y', 'start_z', 'end_x', 'end_y', 'end_z')
DIRECTED_BORE_PASSPORT_GUIDANCE = (
    'Для каждого наклонного канала со своей осью опиши отдельный признак. '
    'Для его required и parameters используй ровно поля '+', '.join(DIRECTED_BORE_PASSPORT_FIELDS)+'. '
    'Укажи shape="directed_bore" как подтверждённую форму со ссылкой на линию или указание на листе. '
    'Диаметр и обе точки оси укажи в мм в одной мировой системе координат, сохрани знаки. '
    'Точки задают концы режущего цилиндра. Для сквозного канала они могут лежать вне заготовки. '
    'Если отрезок пересекает заготовку, сам по себе выход конца за её границу не требует уточнения. '
    'Координаты из надписей привяжи к ним. Для вычисленных координат укажи вывод, '
    'для принятых добавь допущение с обоснованием при разрешении пользователя. '
    'Если ось определить нельзя, оставь признак открытым. '
    'Для прямоугольной заготовки с такой осью используй отдельный признак base, shape="rectangle", '
    'coordinate_basis="world_xyz", length, width, thickness по X, Y, Z и x_min, y_min, z_min. '
    'Если явно задан центр блока, минимальные координаты выведи как центр минус половина размера. '
)
DRAWING_PASSPORT_METHOD = (
    'Прочитай лист целиком один раз. Определи, где план, разрезы и вид, задающий габариты. '
    'Укажи начало координат, направления осей, опорную плоскость и единицы. '
    'Раздели основное тело, добавляемые элементы и вырезы. Для каждого свяжи форму, положение '
    'и размер с видом, где это различимо. Не принимай рамку, штриховку или межосевой размер за контур. '
    'Для confirmed сохраняй именно надпись или место на виде, которое подтверждает значение. '
    'У derived кратко запиши формулу и исходные номиналы, например Z дна = высота детали − глубина. '
    'У assumed запиши основание допущения, если пользователь его разрешил. '
    'Оценка по растру без читаемого размера не становится confirmed. '
    'У соосных окружностей сверь штриховку разреза: различи наружную стенку, проход и расточку. '
    'У отверстия отделяй диаметр от глубины и указывай выходы. У паза отделяй радиус от высоты '
    'над базой, начало от конца. При выходе на один торец не делай паз сквозным по всей ширине. '
    'Для подтверждённого кругового массива сквозных отверстий запиши отдельный признак '
    'shape=circular_hole_array, mode=through. Укажи мировую axis и признак равномерной полной '
    'окружности distribution=uniform_full_circle, только если это следует из листа. '
    'Поля: count, pitch_circle_diameter_mm (делительный диаметр), hole_diameter_mm, '
    'center_u_mm, center_v_mm, start_angle_deg. Поперечные координаты для оси X — Y,Z, '
    'для Y — X,Z, для Z — X,Y. Угол от положительной первой оси ко второй. '
    'Диаметр болта сохраняй отдельно как bolt_diameter_mm. Шаг и координаты вычислит мост. '
    'Для ступенчатого отверстия shape=stepped_bore запиши axis, mode, alignment=coaxial, '
    'entry_end=min или max, hole_diameter_mm, recess_diameter_mm, recess_depth_mm и для глухого '
    'исполнения blind_depth_mm. Глубины отсчитывай от указанного входа. '
    'Для кольцевой проточки shape=axial_groove запиши axis, location=internal или external, '
    'axial_start_mm, axial_end_mm, stock_diameter_mm и groove_diameter_mm. '
    'Если вместо одной границы задана ширина, запиши groove_width_mm отдельно. '
    'В steps перечисли зависимости от заготовки и короткие проверки. '
    'Для ближайшей операции запиши только необходимые ей размеры, вопросы по другим элементам оставь отдельно.'
)

PASSPORT_GUIDANCE = "\n"+DRAWING_PASSPORT_METHOD+"""
Сначала заверши паспорт и верни краткий ответ без CAD-команд. Чат сам подберёт проверенный рецепт.
Промежуточные записи и исправления формата оставляй в вызовах инструментов. Для пользователя выведи
краткий результат или один конкретный вопрос с меткой [УТОЧНЕНИЕ], если без ответа нельзя продолжить.
Для сложного листа после чтения основных видов сразу сохрани промежуточную редакцию. Зафиксируй
достоверную основу, перечень отдельных признаков и текущие пробелы. Если первым разобран осевой
разрез и паспорт ещё пуст, сохрани короткий черновик через tflex_save_drawing_passport с drawing_id,
expected_revision и axial_checkpoint={box,stations_mm}. Станция задаёт [Z, наружный Ø, внутренний Ø].
После записи сохрани прежний признак axial_body и обнови оценки по источникам. Затем дополняй тот же
паспорт по выносным элементам. Проверь готовность перед завершением хода, чтобы черновик не запустил CAD.
Проверь каждый геометрический вид. Независимо перечисли элементы на листе в source_requirements
и свяжи их с параметрами через requirement_ids. Сохрани ревизию того же паспорта и укажи все элементы, включая
те, которые не входят в типовой рецепт. Не подгоняй паспорт под рецепт. Если обязательный размер нельзя вывести из видов, учти разрешение пользователя на допущения. Для простой прямоугольной плиты используй элемент base с length, width,
thickness и shape="rectangle". Для соосной фланцевой втулки используй flange с diameter, thickness
и hub с diameter, exposed_height, у обоих shape="circle". Нумеруй отверстия hole_1, hole_2 и т. д.,
центральное отверстие втулки — center_bore.
Для простой цилиндрической втулки без фланца и дополнительных элементов используй base с shape="circle",
наружным diameter и осевой толщиной thickness, а для сквозного канала — center_bore.
Для ступенчатого осесимметричного тела опиши один элемент с shape="axial_section" и axis="Z".
У каждой станции запиши отдельные обязательные параметры z_N, outer_N и inner_N в мм, начиная с N=1.
Читай ступени, расточки и конусы из осевого разреза. Повтори Z у резкой ступени, для сплошного участка
укажи внутренний диаметр 0 с обоснованием. Фланец, поперечные отверстия и прочие отличающиеся элементы опиши отдельно.
Для фланца с круговыми ушками на последнем цилиндрическом пояске по Z можно задать shape="lobed_flange", axis="Z",
outer_diameter, axial_start, axial_end, pitch_diameter, ear_radius, clip_x и center_bore в мм.
Для каждого из 2–5 ушек запиши ear_angle_N в deg и hole_diameter_N в мм, начиная с N=1. Угол от +X к +Y.
Такой фланец задаёт круговую основу, выступы, срез и отверстия. Сопряжения и резьбу запиши отдельными признаками.
Для противоположных поперечных отверстий на прямом цилиндрическом участке укажи shape="opposed_radial_bores",
axes="X", "Y" или "XY", отдельное подтверждённое число count, diameter и axial_position (Z от базы осевых станций) в мм.
Если ориентация осей не определена и допущения разрешены, запиши axes как допущение с пояснением.
""" + DIRECTED_BORE_PASSPORT_GUIDANCE.strip() + """
Для этого признака tflex_verify_model_features сам берёт ось и диаметр из паспорта. Не передавай ручные проверки для такого ID. Если важны выходы канала, проверь их отдельно.
Для фаски 45° у входа в осевое отверстие опиши отдельный признак shape="coaxial_bore_entry_chamfer",
axis="Z", side="min" или "max" по базе осевых станций, bore_diameter и width в мм, angle в градусах.
Привяжи фаску к осевому разрезу, где видно, какой торец и какой диаметр она оформляет.
Если подписаны оба торца, запиши два признака с разными side и своими размерами, даже при одинаковом Ø отверстия.
Для наружного торцевого скоса 45° задай отдельный признак shape="axial_outer_end_chamfer",
side="min" или "max", diameter (наружный диаметр до скоса), width в мм и angle в градусах.
Наружный и внутренний скосы на одном торце относятся к разным окружностям.
Фаску 45° на отдельном крепёжном отверстии запиши как shape="mounting_entry_chamfer" с hole_id (ID
существующего mounting_bore), side="low" или "high", diameter (диаметр цилиндрического отверстия
до фаски), width в мм и angle в градусах. Для общей надписи на группе дай по одному признаку на
каждый центр. seat_diameter, seat_depth и seat_side задают цилиндрическую цековку, только при её
явном указании. Не используй их для конической фаски.
Для вогнутого скругления цилиндрического уступа задай shape="axial_shoulder_fillet",
z по базе осевых станций, diameter меньшего цилиндра и radius в мм. Привяжи форму, торец и номинал
к исходному разрезу. Для позиции, полученной из цепочки, запиши расчёт в note со статусом derived.
Шероховатость и допуски веди в паспорте оформления, а фаску или скругление — отдельным геометрическим признаком.
Для сквозного отверстия с двумя расточками укажи shape="double_counterbore", axis="Z", x, y,
lower_z, upper_z, diameter, low_diameter, high_diameter, low_depth и high_depth в мм.
Торцы и глубины отсчитываются от базы модели. Подтверди каждый диаметр и каждую глубину отдельно.
Если нижняя расточка скрыта за более узким входом, добавь low_entry_diameter и low_entry_depth в мм.
low_depth — общая глубина от подошвы до дальнего уступа полости; low_entry_depth — глубина только узкого входа.
Оценка по совпадению с наружным диаметром стойки остаётся допущением, пока нет отдельного номинала.
Для прямоугольной выборки, открытой снизу и в оба крайних торца заготовки, используй
shape="open_underside_relief", axis="X" или "Y", start и end по оси прохода, side_min и side_max
по поперечной оси, bottom_z и depth в мм. Границы start/end совпадают с крайними координатами
заготовки в мировых осях. Сверь открытые торцы по видам, глубину от подошвы и её отличие от глубины
цековок. Построй выборку до отверстий, выходящих в неё.
Для группы сквозных крепёжных отверстий опиши отдельный элемент на каждый центр. Используй
shape="mounting_bore", axis="Z", x, y, lower_z, upper_z и diameter в мм. Если есть цековка, добавь
seat_side="low" или "high", seat_diameter и seat_depth в мм. Нижняя и верхняя отметки относятся
к поверхности в конкретном центре. Групповая надпись не превращает две отдельные окружности в цековку.
Для зеркального фасонного основания с прямой левой гранью, парой круглых ушек и правой дугой можно
задать shape="tangent_lobed_base" и basis="centered_boss_bottom_z", если это подтверждается видом сверху.
Нужны left_reach, left_width, corner_radius, ear_offset, ear_radius, right_radius, left_transition_radius,
right_transition_radius и thickness в мм. Радиус сопряжения без отдельной выноски запиши как допущение.
На таком основании опиши цилиндрическую бобышку по Z отдельным признаком shape="cylindrical_top_boss"
с center_x, center_y, z_min, z_max и diameter в мм. Если по двум видам виден прямой симметричный паз,
открытый наружу с обеих сторон бобышки, задай shape="open_boss_slot", axis="X" или "Y", width и depth
в мм. Проверь, что ширина и глубина относятся к пазу, а ось совпадает с направлением его открытых торцов.
У отверстия запиши axis, mode, x, y, diameter. Для этих двух типовых деталей X/Y отсчитываются от центра
заготовки, ось отверстий Z, значение сквозного режима through. Числовые значения с unit="mm".
Сохрани источник параметра с status="confirmed" и областью или ссылкой на OCR. Вычисленные значения
запиши со status="derived" и пояснением note. Передай дополнительные признаки отдельными элементами.
"""


_NUMBER=r'[+-]?\d+(?:[.,]\d+)?'
_PLATE_CLARIFICATION=re.compile(
    rf'прямоугольная\s+плита\s+(?P<length>{_NUMBER})\s*[×xх]\s*(?P<width>{_NUMBER})\s*мм,\s*'
    rf'толщина\s+(?P<thickness>{_NUMBER})\s*мм[.!]\s*'
    r'(?:в\s+центре\s+плиты|центр\s+плиты\s*:?)[ \t]+x\s*=\s*0\s*,\s*y\s*=\s*0[.!]\s*'
    r'сквозные\s+отверстия\s+(?:идут\s+)?по\s+z[.!:]\s*'
    rf'[Ø⌀∅]\s*(?P<d1>{_NUMBER})\s*мм\s*x\s*=\s*(?P<x1>{_NUMBER})\s*,\s*y\s*=\s*(?P<y1>{_NUMBER})\s*[,;]\s*'
    rf'[Ø⌀∅]\s*(?P<d2>{_NUMBER})\s*мм\s*x\s*=\s*(?P<x2>{_NUMBER})\s*,\s*y\s*=\s*(?P<y2>{_NUMBER})[.!]\s*'
    r'других\s+элементов\s+нет[.!]?',re.I,
)


def plate_dimensions_supported(dimensions, holes):
    length,width,thickness=dimensions
    if not (25<=length<=100 and 20<=width<=80 and 4<=thickness<=24):
        return False
    if any(not 2<=d<=24 or abs(x)+d/2+1>=length/2 or abs(y)+d/2+1>=width/2 for x,y,d in holes):
        return False
    return dist(holes[0][:2],holes[1][:2])>=(holes[0][2]+holes[1][2])/2+1


def confirmed_plate_update(record, answer):
    """Recognize an explicit and complete description tied to one sheet view."""
    body=record['body']
    passport=body['passport']
    if record['revision']!=1 or body['features'] or any(passport.get(key) for key in
            ('views','steps','gaps','source_requirements')):
        return None
    normalized=re.sub(r'(?<!\w)[ХхУу](?=\s*=)',lambda m:'x' if m[0].lower()=='х' else 'y',answer.strip())
    match=_PLATE_CLARIFICATION.fullmatch(normalized.replace('−','-'))
    if not match:
        return None
    values={key:float(value.replace(',','.')) for key,value in match.groupdict().items()}
    length,width,thickness=(values[key] for key in ('length','width','thickness'))
    holes=[tuple(values[key+str(i)] for key in ('x','y','d')) for i in (1,2)]
    if not plate_dimensions_supported((length,width,thickness),holes):
        return None

    boxes=record.get('source',{}).get('layout_candidates') or []
    if not boxes:
        return None
    guide=max(boxes,key=lambda box:box[2]*box[3])
    x,y,w,h=guide
    if not(w>0 and h>0) or abs(w/h*width/length-1)>.06:
        return None
    if any(not(x<=a and y<=b and a+c<=x+w and b+d<=y+h) for a,b,c,d in boxes):
        return None

    return plate_passport_update(record,(length,width,thickness),holes,guide,
                                 'Геометрия и состав детали явно подтверждены пользователем в уточнении.')


def plate_passport_update(record, dimensions, holes, guide, source, annotations=None):
    length,width,thickness=dimensions
    features=[]
    requirements=[]
    for fid,label,parameters in [
        ('base','Прямоугольная плита',{'shape':'rectangle','length':length,'width':width,'thickness':thickness}),
        *[(f'hole_{i}',f'Сквозное отверстие {i}',{'axis':'Z','mode':'through','x':cx,'y':cy,'diameter':d})
          for i,(cx,cy,d) in enumerate(holes,1)],
    ]:
        entries={}
        for key,value in parameters.items():
            requirement=f'{fid}.{key}'
            requirements.append({'id':requirement,'feature_id':fid,'expected_value':value,
                                 'description':f'{label}, {key}. {source}'})
            annotation=(annotations or {}).get(fid)
            entry={'value':value,'status':'confirmed','source_box':annotation['box'] if annotation else guide,
                   'requirement_ids':[requirement],'note':source}
            if annotation:
                entry['candidate_ids']=annotation['candidate_ids']
            if isinstance(value,float):
                entry['unit']='mm'
            entries[key]=entry
        features.append({'id':fid,'label':label,'required':list(parameters),'parameters':entries,'view_ids':['plate-view']})
    return {'drawing_id':record['drawing_id'],'expected_revision':record['revision'],
            'candidate_ids':record['body']['candidate_ids'],'features':features,'passport':{
                'views':[{'id':'plate-view','kind':'view','label':'Вид прямоугольной плиты',
                          'box':guide,'reviewed':True}],
                'source_requirements':requirements,'gaps':[],
                'steps':[{'id':'plate-build','operation':'Построить плиту и два отверстия',
                          'feature_ids':[f['id'] for f in features],'check':'Габариты и два сквозных отверстия'}],
            }}


def save_confirmed_plate_clarification(mcp, record, answer, cancelled):
    return save_checked_passport_update(mcp,confirmed_plate_update(record,answer),cancelled)


def save_checked_passport_update(mcp, update, cancelled, *, confirmed_fields=()):
    if update is None or cancelled.is_set():
        return None
    result=mcp.call('tools/call',{'name':'tflex_check_drawing_passport_update','arguments':update})
    proof=payload(result)
    reports=[proof.get(key) for key in ('uncertain','missing','issues')]
    accepted=proof.get('ready_for_construction') is True
    if confirmed_fields and all(isinstance(rows,list) for rows in reports):
        blocked={(row.get('feature_id'),row.get('parameter')) for rows in reports for row in rows}
        accepted=accepted or not blocked.intersection(confirmed_fields)
    if (result.get('isError') or proof.get('status')!='succeeded' or not accepted
            or proof.get('drawing_id')!=update['drawing_id'] or proof.get('revision')!=update['expected_revision']
            or cancelled.is_set()):
        return None
    result=mcp.call('tools/call',{'name':'tflex_save_drawing_passport','arguments':update})
    saved=payload(result)
    if (result.get('isError') or saved.get('drawing_id')!=update['drawing_id']
            or saved.get('revision')!=update['expected_revision']+1):
        if result.get('isError'):
            checked(result)
        raise RuntimeError('MCP не подтвердил запись уточнённого паспорта. Проверьте текущую редакцию.')
    return saved

def save_confirmed_gap_dimension(mcp, record, question, answer, cancelled):
    from passport_source_update import confirmed_gap_dimension

    if record.get('revision',0)<2 or cancelled.is_set():
        return None
    confirmation=confirmed_gap_dimension(record,question,answer)
    if confirmation is None:
        return None
    draft,fields=confirmation
    body=record['body']
    update={**body,**draft,'drawing_id':record['drawing_id'],'expected_revision':record['revision']}
    return save_checked_passport_update(mcp,update,cancelled,confirmed_fields=fields)


def passport_rule_questions(record):
    audit=record.get('audit') or {}
    return list(dict.fromkeys(question['question'] for rule in audit.get('c2cad_rules',())
                              for question in rule.get('questions',())))


def construction_passport_blockers(record):
    audit=record.get('audit') or {}
    requirements=(record.get('body',{}).get('passport') or {}).get('source_requirements') or []
    covered={row['feature_id'] for row in requirements}
    unlinked=[row['id'] for row in audit.get('features',[]) if row['id'] not in covered]
    revision=record.get('revision')
    if (type(revision) is int and revision>=2 and audit.get('complete_for_listed_features') is True
            and not audit.get('issues') and not record.get('axial_checkpoint_review') and requirements and not unlinked):
        return None
    failures={key:audit[key] for key in ('missing','uncertain','issues') if audit.get(key)}
    blockers={key:rows[:3] for key,rows in failures.items()}
    questions=passport_rule_questions(record)
    if questions:
        blockers['feature_questions']=questions[:3]
    more={key:len(rows) for key,rows in failures.items() if len(rows)>3}
    if more:
        blockers['total_by_kind']=more
    if not requirements:
        blockers['source_requirements']='Перечислите элементы по видам листа.'
    elif unlinked:
        blockers['unlinked_features']=unlinked[:3]
    if record.get('axial_checkpoint_review'):
        blockers['axial_checkpoint_review']='Осевой профиль проверен отдельно. Сверьте остальные признаки и запишите полный паспорт.'
    return blockers


def build_passport_stepwise(mcp, route, drawing_id, revision, cancelled, publish, metrics, *,
                            repair_invoke=None, approve=None, rectangular_stock=None):
    if route.get('drawing_id')!=drawing_id or route.get('revision')!=revision:
        raise RuntimeError('Ревизия паспорта изменилась перед построением. Запустите задачу по проверенному паспорту.')
    def invoke(name,args):
        if cancelled.is_set():raise RuntimeError('Построение остановлено перед следующей операцией.')
        if name=='tflex_run' and approve is not None and not approve(name,args):
            raise RuntimeError('Операция построения по паспорту отклонена.')
        operation_id=args.get('operation_id') or str(uuid4())
        technical={'tool':name,'arguments':args}
        label=stage_label(name,args)
        publish('stage_started',operation_id=operation_id,text=label,technical=technical)
        status='outcome_unknown' if name=='tflex_run' else 'failed'
        try:
            try:
                response=mcp.call('tools/call', {'name':name,'arguments':args})
            except (Empty,TimeoutError,ConnectionResetError,BrokenPipeError) as error:
                if name!='tflex_run':
                    raise
                response={'isError':True,'structuredContent':{
                    'status':'outcome_unknown','error':{'message':str(error)},
                }}
            data=payload(response)
            status=data.get('status','failed')
            if name=='tflex_run' and status in ('running','outcome_unknown'):
                def reconcile(tool,arguments):
                    return checked(mcp.call('tools/call',{'name':tool,'arguments':arguments}))
                recorded=recover_native_write(reconcile,args,cancelled,match_request=True)
                if not recorded:
                    raise RuntimeError(f'Не удалось подтвердить исход операции {operation_id} по журналу. '
                                       'Проверьте актуальную модель перед продолжением.')
                response={'structuredContent':recorded}
                status='succeeded'
                technical['recovered_from_journal']=True
                metrics['passport_steps_recovered']=metrics.get('passport_steps_recovered',0)+1
                mcp.check_current_passport_revisions({drawing_id:revision},
                    action='Пошаговое построение остановлено после сверки журнала')
            result=checked(response)
        except Exception as error:
            publish('stage_completed',operation_id=operation_id,text=label,success=False,
                    technical={**technical,'status':status,'error':str(error)})
            raise
        publish('stage_completed',operation_id=operation_id,text=label,success=True,
                technical={**technical,'status':status})
        return result

    metrics['execution_route']='passport_stepwise'
    document=lambda:mcp.document
    passport={'drawing_id':drawing_id,'passport_revision':revision}
    if route['kind']=='rectangular_plate_two_through_holes':
        dimension=route['args']
        length,width,thickness=(dimension[key] for key in ('l','w','t'))
        geometry={'stock_min_mm':[-length/2,-width/2,0], 'stock_max_mm':[length/2,width/2,thickness]}
        for hole,prefix in (('first','a'),('second','b')):
            geometry[hole+'_hole_center_xy_mm']=[dimension[prefix+'_x'],dimension[prefix+'_y']]
            geometry[hole+'_hole_diameter_mm']=dimension[prefix+'_d']
        execute_plate(PlateSpec(geometry,(),None),document,invoke,passport=passport)
        return (f'Плита {length:g} × {width:g} × {thickness:g} мм построена через MCP. '
                'Габариты, положения и диаметры двух сквозных отверстий проверены по паспорту.')
    if route['kind']=='directed_bore_block':
        def check_revision():
            mcp.check_current_passport_revisions({drawing_id:revision},action='Построение блока остановлено')

        for scope,feature_id in [('directed_bore_stock',route['stock_id']),
                                 *[('directed_bore',key) for key in route['bore_ids']]]:
            _execute_axial_stage(document,invoke,check_revision,
                {**passport,'scope':scope,'feature_id':feature_id},plan_tool='tflex_prepare_passport_build_plan')
        current=document()
        proof=invoke('tflex_verify_model_features',{**passport,'document_id':current['document_id'],
            'expected_revision':current['revision'],'features':[]})
        if proof.get('all_checks_passed') is not True:
            raise RuntimeError('T-FLEX не подтвердил габариты блока или каналы по паспорту.')
        return 'Блок и каналы построены. T-FLEX подтвердил габариты, оси, диаметры и материал по паспорту.'
    if route['kind'] in ('rectangular_plate_with_pockets','rectangular_plate_through_bores'):
        existing=None
        if rectangular_stock:
            current=document()
            lo,hi=route['min_mm'],route['max_mm']
            size=[b-a for a,b in zip(lo,hi)]
            center=[a+(b-a)/2 for a,b in zip(lo,hi)]
            if (rectangular_stock['document_revision']!=current['revision'] or
                    any(abs(a-b)>1e-6 for a,b in zip(size,rectangular_stock['size_mm'])) or
                    any(abs(a-b)>1e-6 for a,b in zip(center,rectangular_stock['center_mm']))):
                raise RuntimeError('Уже построенная заготовка расходится с готовым паспортом.')
            context=invoke('tflex_get_context',{})
            solids=[item['ref'] for item in context['operations'] if item.get('top_level') is True]
            if context.get('document')!=current or len(solids)!=1 or solids[0].get('kind')!='operation':
                raise RuntimeError('MCP не подтвердил ранее построенную заготовку.')
            existing=solids[0]
        repair=None
        if repair_invoke is not None and len(route['pockets'])==1:
            def repair_call(name,args):
                if name=='tflex_run':
                    mcp.check_current_passport_revisions({drawing_id:revision},action='Правка кармана остановлена')
                return repair_invoke(name,args)

            def repair(request,initial):
                return repair_passport_pocket(route['pockets'][0],request,initial,document,repair_call,publish)

        execute_rectangular_pockets(route,document,invoke,passport,repair=repair,existing=existing)
        if not route['pockets']:
            return ('Плита построена через MCP. Подтверждены габариты, положения, диаметры '
                    'и сквозность отверстий по паспорту.')
        return ('Плита построена через MCP. Подтверждены габариты, четыре стенки и дно каждого кармана '
                'или паза и все предусмотренные паспортом отверстия.')
    if route['kind']=='tangent_lobed_base':
        _execute_axial_stage(document,invoke,
            lambda:mcp.check_current_passport_revisions({drawing_id:revision},action='Построение контура остановлено'),
            {**passport,'scope':'tangent_lobed_base','feature_id':route['feature_id']},
            plan_tool='tflex_prepare_passport_build_plan')
        current=document()
        result=invoke('tflex_verify_model_features',{**passport,'document_id':current['document_id'],
            'expected_revision':current['revision'],'features':[]})
        if (result.get('geometry_valid') is not True or
                not any(row.get('feature_id')==route['feature_id'] and row.get('status')=='checks_passed'
                        for row in result.get('features',[]))):
            raise RuntimeError('T-FLEX не подтвердил контур фасонного основания.')
        metrics['passport_lobed_base']=route['feature_id']
        if route.get('ordered_stages'):
            for stage in route['ordered_stages']:
                _execute_axial_stage(document,invoke,
                    lambda:mcp.check_current_passport_revisions({drawing_id:revision},action='Построение фасонной детали остановлено'),
                    {**passport,**stage},plan_tool='tflex_prepare_passport_build_plan')
            current=document()
            proof=invoke('tflex_verify_model_features',{**passport,'document_id':current['document_id'],
                'expected_revision':current['revision'],'features':[]})
            confirmed={row['feature_id'] for row in proof.get('features',[]) if row.get('status')=='checks_passed'}
            built=route['built_features']
            if (proof.get('geometry_valid') is not True or proof.get('body_count')!=1
                    or not set(built)<=confirmed or (not route.get('partial') and proof.get('all_checks_passed') is not True)):
                raise RuntimeError('T-FLEX не подтвердил все построенные признаки фасонной детали.')
            metrics['passport_lobed_completed']=built
            metrics.pop('passport_scoped_stages',None)
            publish('passport_axial_base',text='Фасонное основание, бобышка, паз и остальные проверяемые признаки построены.')
            return None if route.get('partial') else 'Фасонная деталь построена и проверена по паспорту.'
        publish('passport_axial_base',text='Фасонное основание построено. Все дуги подтверждены.')
        return None if route.get('partial') else 'Фасонное основание построено и проверено по паспорту.'
    if route['kind']=='reviewed_axial_base':
        return _execute_axial_stage(document,invoke,
            lambda:mcp.check_current_passport_revisions({drawing_id:revision},action='Построение основы остановлено'),
            {**passport,'scope':'axial_base'},plan_tool='tflex_prepare_passport_build_plan')
    if route['kind']=='reviewed_axial_complete':
        return _verify_axial_passport(document,invoke,passport)
    if route['kind']=='reviewed_base_features':
        if route.get('flange'):
            _add_passport_flange(mcp,route['flange'],document,invoke,passport,metrics)
        if route.get('radial'):
            _add_passport_radial_bores(mcp,route['radial'],document,invoke,passport,metrics)
        mounting=route.get('mounting')
        if mounting:
            _add_passport_mounting_bores(mcp,mounting,document,invoke,passport,metrics)
        for chamfer in route.get('chamfers',[]):
            _add_passport_entry_chamfer(mcp,chamfer,document,invoke,passport,metrics)
        if route.get('outer_finishes'):
            finishes=apply_axial_finishes(route['outer_finishes'],document,invoke,
                lambda:mcp.check_current_passport_revisions({drawing_id:revision},
                    action='Обработка осевых кромок остановлена'))
            metrics['passport_axial_edge_checks']={key:check for key,check in finishes.items() if check}
            metrics['passport_mounting_entry_chamfers']=[key for key,check in finishes.items() if not check]
        publish('passport_axial_base',text='Подтверждённые признаки добавлены к существующей осевой основе.')
        return
    if route['kind']=='axial_section':
        _execute_axial_stage(document,invoke,
            lambda: mcp.check_current_passport_revisions({drawing_id:revision},action='Построение остановлено'),
            {'axial_stations_mm':route['stations_mm']})
        if route.get('partial'):
            metrics['passport_axial_base']=route['feature_id']
            flange=route.get('flange')
            if flange:
                _add_passport_flange(mcp,flange,document,invoke,passport,metrics)
            if route.get('radial'):
                _add_passport_radial_bores(mcp,route['radial'],document,invoke,passport,metrics)
            for chamfer in route.get('chamfers',[]):
                _add_passport_entry_chamfer(mcp,chamfer,document,invoke,passport,metrics)
            publish('passport_axial_base',text=(
                'Основа и фланец построены. Продолжаю по остальным признакам паспорта.' if flange else
                'Основа построена. Продолжаю по остальным признакам паспорта.'))
            return None
        return _verify_axial_passport(document,invoke,passport)
    if route['kind']=='axial_bushing_through_bore':
        execute_axial_bushing(route,document,invoke,passport)
        return ('Втулка построена через MCP. Подтверждены наружный диаметр, высота '
                'и оба выхода центрального сквозного отверстия.')
    execute_flanged_bushing(route,document,invoke,passport)
    return ('Фланцевая втулка построена через MCP. Подтверждены диаметры и высоты фланца и ступицы, '
            'центральный канал и четыре сквозных крепёжных отверстия.')


def _verify_axial_passport(document,invoke,passport):
    final=document()
    proof=invoke('tflex_verify_model_features',{**passport,'document_id':final['document_id'],
        'expected_revision':final['revision'],'features':[]})
    if proof.get('all_checks_passed') is not True:
        raise RuntimeError('T-FLEX не подтвердил осевой профиль по паспорту.')
    return 'Осевой профиль построен и проверен по текущей редакции паспорта.'


def _add_passport_flange(mcp,flange,document,invoke,passport,metrics):
    snapshot=invoke('tflex_get_context',{})
    targets=[row['ref'] for row in snapshot.get('operations',[]) if row.get('top_level') and row.get('ref')]
    if len(targets)!=1:
        raise RuntimeError('Перед построением фланца MCP должен подтвердить одно целевое тело.')
    _execute_axial_stage(document,invoke,
        lambda:mcp.check_current_passport_revisions({passport['drawing_id']:passport['passport_revision']},
                                                   action='Построение фланца остановлено'),
        {'lobed_flange':{**flange['dimensions'],'target_ref':targets[0]}})
    metrics['passport_lobed_flange']=flange['feature_id']


def _add_passport_radial_bores(mcp,radial,document,invoke,passport,metrics):
    _execute_axial_stage(document,invoke,
        lambda:mcp.check_current_passport_revisions({passport['drawing_id']:passport['passport_revision']},
                                                   action='Построение поперечных отверстий остановлено'),
        {**passport,'scope':'radial_bores'},plan_tool='tflex_prepare_passport_build_plan')
    current=document()
    proof=invoke('tflex_verify_model_features',{**passport,'document_id':current['document_id'],
        'expected_revision':current['revision'],'features':[]})
    if (proof.get('geometry_valid') is not True or proof.get('body_count')!=1 or
            not any(row.get('feature_id')==radial['feature_id'] and row.get('status')=='checks_passed'
                    for row in proof.get('features',[]))):
        raise RuntimeError('T-FLEX не подтвердил стенки и выходы поперечных отверстий.')
    metrics['passport_radial_bores']=radial['feature_id']


def _add_passport_entry_chamfer(mcp,chamfer,document,invoke,passport,metrics):
    feature_id=chamfer['feature_id']

    def verified():
        current=dict(document())
        proof=invoke('tflex_verify_model_features',{**passport,'document_id':current['document_id'],
            'expected_revision':current['revision'],'features':[]})
        if (proof.get('document_id')!=current['document_id'] or proof.get('revision')!=current['revision']
                or proof.get('drawing_id')!=passport['drawing_id']
                or proof.get('passport_revision')!=passport['passport_revision']
                or document()!=current):
            raise RuntimeError('Проверка входной фаски относится к другой детали или редакции паспорта.')
        rows=[row for row in proof.get('features',[]) if row.get('feature_id')==feature_id]
        if (proof.get('geometry_valid') is not True or proof.get('body_count')!=1
                or len(rows)!=1 or rows[0].get('status') not in ('checks_passed','mismatch')):
            raise RuntimeError('Мост не подтвердил состояние входной фаски в текущей детали.')
        return rows[0]['status']=='checks_passed'

    if not verified():
        _execute_axial_stage(document,invoke,
            lambda:mcp.check_current_passport_revisions({passport['drawing_id']:passport['passport_revision']},
                                                       action='Построение входной фаски остановлено'),
            {**passport,'scope':'bore_entry_chamfer','feature_id':feature_id},plan_tool='tflex_prepare_passport_build_plan')
        if not verified():
            raise RuntimeError('T-FLEX не подтвердил коническую поверхность входной фаски.')
    metrics.setdefault('passport_bore_entry_chamfers',[]).append(feature_id)


def _add_passport_mounting_bores(mcp,stage,document,invoke,passport,metrics):
    result=mcp.call('tools/call',{'name':'tflex_get_drawing_passport',
        'arguments':{'drawing_id':passport['drawing_id']}})
    if result.get('isError'):
        checked(result)
    record=payload(result)
    if (record.get('drawing_id')!=passport['drawing_id']
            or record.get('revision')!=passport['passport_revision']):
        raise RuntimeError('Редакция паспорта крепёжных отверстий изменилась.')
    ids={feature['id'] for feature in record['body']['features']
         if feature['parameters'].get('shape',{}).get('value')=='mounting_bore'}
    if not ids:
        raise RuntimeError('Паспорт не подтвердил состав группы крепёжных отверстий.')

    def present():
        current=dict(document())
        proof=invoke('tflex_verify_model_features',{**passport,'document_id':current['document_id'],
            'expected_revision':current['revision'],'features':[]})
        if (proof.get('document_id')!=current['document_id'] or proof.get('revision')!=current['revision']
                or proof.get('drawing_id')!=passport['drawing_id']
                or proof.get('passport_revision')!=passport['passport_revision'] or document()!=current
                or proof.get('geometry_valid') is not True or proof.get('body_count')!=1):
            raise RuntimeError('Обмер крепёжных отверстий не подтвердил закреплённую деталь и редакцию.')
        rows=[row for row in proof.get('features',[]) if row.get('feature_id') in ids]
        statuses={row['feature_id']:row.get('status') for row in rows}
        if (len(rows)!=len(ids) or set(statuses)!=ids
                or set(statuses.values())-{'checks_passed','mismatch'}):
            raise RuntimeError('Мост не подтвердил состояние каждого крепёжного отверстия.')
        return {key for key,value in statuses.items() if value=='checks_passed'}

    built=present()
    if built and built!=ids:
        # The full-group plan sweeps every centre. It cannot consume partially built groups.
        metrics['passport_mounting_bores']=sorted(built)
        return
    if not built:
        _execute_axial_stage(document,invoke,
            lambda:mcp.check_current_passport_revisions({passport['drawing_id']:passport['passport_revision']},
                                                       action='Построение крепёжных отверстий остановлено'),
            {**passport,'scope':'mounting_bores','feature_id':stage['feature_id']},
            plan_tool='tflex_prepare_passport_build_plan',expected_feature_ids=ids)
        if present()!=ids:
            raise RuntimeError('T-FLEX не подтвердил все крепёжные отверстия после построения.')
    metrics['passport_mounting_bores']=sorted(ids)


def continue_reviewed_axial_base(mcp,base,revision,cancelled,publish,metrics,*,approve=None,passport_record=None):
    if cancelled.is_set() or not base.get('verified') or not base.get('stations_mm'):
        return
    context=checked(mcp.call('tools/call',{'name':'tflex_get_context','arguments':{}}))
    document=context.get('document') or {}
    if (document.get('document_id')!=base['document_id'] or document.get('revision')!=base['document_revision']
            or document!=mcp.document):
        return
    drawing_id=base['drawing_id']
    match=checked(mcp.call('tools/call',{'name':'tflex_match_passport_recipe','arguments':{
        'drawing_id':drawing_id,'stepwise_only':True}}))
    route=match.get('stepwise') or {}
    if (route.get('kind')!='axial_section' or route.get('drawing_id')!=drawing_id or route.get('revision')!=revision
            or route.get('stations_mm')!=base['stations_mm'] or document!=mcp.document):
        return
    if not route.get('partial'):
        return build_passport_stepwise(mcp,{**route,'kind':'reviewed_axial_complete'},
                                       drawing_id,revision,cancelled,publish,metrics,approve=approve)
    flange=route.get('flange') if not base.get('flange_started') else None
    radial=route.get('radial') if not base.get('radial_started') else None
    chamfers=route.get('chamfers',[])
    groups=[stage for stage in match.get('scoped_stages',[])
            if stage.get('scope')=='mounting_bores' and stage.get('feature_id')=='mounting_bores'
            and stage.get('drawing_id')==drawing_id and stage.get('revision')==revision]
    mounting=groups[0] if len(groups)==1 else None
    outer_finishes=[]
    if passport_record:
        if (passport_record.get('drawing_id')!=drawing_id or passport_record.get('revision')!=revision
                or construction_passport_blockers(passport_record) is not None):
            raise RuntimeError('Не подтверждена текущая редакция паспорта для осевых кромок.')
        outer_finishes=read_axial_finishes(passport_record['body'],route['stations_mm'])
    if flange or radial or chamfers or mounting or outer_finishes:
        if flange:
            base['flange_started']=True
        if radial:
            base['radial_started']=True
        build_passport_stepwise(mcp,{**route,'kind':'reviewed_base_features','flange':flange,'radial':radial,
                                    'chamfers':chamfers,'mounting':mounting,'outer_finishes':outer_finishes},
                               drawing_id,revision,cancelled,publish,metrics,approve=approve)
        if flange:
            base['flange_feature']=flange['feature_id']


def _execute_axial_stage(document,invoke,check_revision,definition,*,plan_tool='tflex_check_build_plan',
                         expected_feature_ids=None):
    check_revision()
    pin=document()
    plan=invoke(plan_tool,{'document_id':pin['document_id'],
        'expected_revision':pin['revision'],**definition})
    if definition.get('scope')=='axial_base' and (plan.get('scope')!='axial_base'
            or plan.get('ready_for_full_model') is not False):
        raise RuntimeError('MCP не подтвердил отдельный план осевой основы.')
    if (definition.get('scope') in ('radial_bores','bore_entry_chamfer','tangent_lobed_base',
                                    'lobed_top_boss','double_counterbore','lobed_top_slot',
                                    'underside_relief','mounting_bores','directed_bore','directed_bore_stock') and
            (plan.get('scope')!=definition['scope'] or
             'feature_id' in definition and plan.get('feature_id')!=definition['feature_id'])):
        raise RuntimeError('MCP не подтвердил нужный этап по паспорту.')
    if expected_feature_ids is not None and set(plan.get('feature_ids') or ())!=expected_feature_ids:
        raise RuntimeError('План относится к другой группе крепёжных отверстий.')
    if (not plan.get('plan_id') or not 1<=len(plan.get('steps',[]))<=32
            or not isinstance(plan.get('first_call'),dict)):
        raise RuntimeError('MCP не подтвердил этап для закреплённой детали.')
    command=plan['first_call']
    for index in range(len(plan['steps'])):
        check_revision()
        current=document()
        if (command.get('document_id')!=pin['document_id'] or current['document_id']!=pin['document_id']
                or command.get('expected_revision')!=current['revision']):
            raise RuntimeError('План относится к другой детали или редакции.')
        operation_id=str(uuid4())
        invoke('tflex_run',{**command,'operation_id':operation_id})
        state=invoke('tflex_next_build_step',{'plan_id':plan['plan_id'],'operation_id':operation_id})
        if state.get('execution_finished') is True and index==len(plan['steps'])-1:
            if state.get('verification_pending') is not False:
                raise RuntimeError('MCP не подтвердил геометрию этапа.')
            return plan
        command=state.get('next_call')
        if not isinstance(command,dict):
            raise RuntimeError('MCP не подтвердил следующий шаг плана.')
    raise RuntimeError('MCP не подтвердил завершение плана.')


def execute_rectangular_pockets(route,document,invoke,passport,*,repair=None,existing=None):
    lo,hi=route['min_mm'],route['max_mm']
    bores=route['bores']
    pockets=route['pockets']

    def construct(mutate,combine):
        stock=existing['id'] if existing is not None else mutate('create_block',block_from_bounds(lo,hi))
        for _,group in groupby(bores,key=lambda bore:bore['feature_id']):
            cutters=[mutate('create_cylinder',{
                'axis':'Z','diameter_mm':bore['d'],'height_mm':hi[2]-lo[2]+2,
                'center_mm':[bore['x'],bore['y'],(lo[2]+hi[2])/2],
            }) for bore in group]
            stock=combine('Subtract',stock,*cutters)
        for pocket in pockets:
            cutter=mutate('create_block',block_from_bounds([*pocket['min_xy_mm'],pocket['floor_z_mm']],
                                                           [*pocket['max_xy_mm'],pocket['top_z_mm']+1]))
            stock=combine('Subtract',stock,cutter)

    checks=[{'feature_id':'base','checks':[{'kind':'bounds','expected':{'min_mm':lo,'max_mm':hi}}]}]
    checks.extend(bore_passport_checks([{**bore,'top':hi[2],'bottom':lo[2]} for bore in bores]))
    checks.extend({'feature_id':pocket['feature_id'],'checks':pocket['checks']} for pocket in pockets)
    return execute_solid(document,invoke,construct,checks,passport,repair=repair,existing=existing)


def execute_axial_bushing(route,document,invoke,passport):
    outer,height,inner=(route[key] for key in ('outer_diameter_mm','height_mm','inner_diameter_mm'))
    radius=outer/2
    bounds={'min_mm':[-radius,-radius,0],'max_mm':[radius,radius,height]}

    def construct(mutate,combine):
        stock=mutate('create_cylinder',{'axis':'Z','diameter_mm':outer,'height_mm':height,
                                        'center_mm':[0,0,height/2]})
        cutter=mutate('create_cylinder',{'axis':'Z','diameter_mm':inner,'height_mm':height+2,
                                         'center_mm':[0,0,height/2]})
        # Persist the cutter in its own CAD transaction before the Boolean.
        combine('Subtract',stock,cutter)

    checks=[{'feature_id':'base','checks':[{'kind':'bounds','expected':bounds},
        {'kind':'face','expected':{'surface_type':'CylinderSurface','cylinder_axis':'Z',**bounds}}]}]
    checks.extend(bore_passport_checks([{'feature_id':'center_bore','x':0,'y':0,'d':inner,'top':height}]))
    return execute_solid(document,invoke,construct,checks,passport)


def execute_flanged_bushing(route, document, invoke, passport):
    dimensions=route['args']
    flange_diameter,thickness,hub_diameter=(dimensions[key] for key in ('d','t','hd'))
    height=thickness+dimensions['hub_h']-1
    bores=route['bores']

    def cylinder(mutate,d,lo,hi,x=0,y=0):
        return mutate('create_cylinder',{'axis':'Z','diameter_mm':d,'height_mm':hi-lo,
                                        'center_mm':[x,y,(lo+hi)/2]})

    def construct(mutate,combine):
        flange=cylinder(mutate,flange_diameter,0,thickness)
        hub=cylinder(mutate,hub_diameter,thickness-1,height)
        solid=combine('Unite',flange,hub)
        for bore in bores:
            tool=cylinder(mutate,bore['d'],-1,bore['top']+1,bore['x'],bore['y'])
            solid=combine('Subtract',solid,tool)

    return execute_solid(document,invoke,construct,flange_passport_checks(dimensions,bores),passport)


def flange_passport_checks(dimensions,bores):
    flange_diameter,thickness,hub_diameter=(dimensions[key] for key in ('d','t','hd'))
    height=thickness+dimensions['hub_h']-1
    def cylinder_face(feature_id,diameter,lo,hi):
        radius=diameter/2
        return {'feature_id':feature_id,'checks':[{'kind':'face','expected':{
            'surface_type':'CylinderSurface','min_mm':[-radius,-radius,lo],'max_mm':[radius,radius,hi],
        }}]}

    checks=[cylinder_face('flange',flange_diameter,0,thickness),
            cylinder_face('hub',hub_diameter,thickness,height)]
    return checks + bore_passport_checks(bores)


def bore_passport_checks(bores):
    grouped={}
    for bore in bores:
        grouped.setdefault(bore['feature_id'],[]).append({'kind':'bore_z','expected':{
            'center_xy_mm':[bore['x'],bore['y']],'diameter_mm':bore['d'],'z_span_mm':[bore.get('bottom',0),bore['top']],
            'void_below':True,'void_above':True,
        }})
    return [{'feature_id':feature_id,'checks':checks} for feature_id,checks in grouped.items()]


def recipe_passport_checks(recipe):
    if recipe['id']=='recipe:passport_flange_four_holes':
        return flange_passport_checks(recipe['args'],recipe['bores'])
    length,width,thickness=recipe['size']
    base={'feature_id':'base','checks':[{'kind':'bounds','expected':{
        'min_mm':[-length/2,-width/2,0],'max_mm':[length/2,width/2,thickness],
    }}]}
    return [base]+bore_passport_checks(recipe['bores'])


def recover_recipe_timeout(mcp, args, source_hash, cancelled):
    """Resume only after the bridge proves that the timed-out prefix committed."""
    if cancelled.is_set():
        return None,None
    parent_id=args['operation_id']
    expected={key:value for key,value in args.items() if key!='operation_id'}
    envelope=mcp.call('tools/call',{'name':'tflex_operation_reconcile',
                                  'arguments':{'operation_id':parent_id,'expected_request':expected}})
    record=payload(envelope)
    children=record.get('child_statuses')
    expected_ids=record.get('children')
    if (cancelled.is_set() or record.get('operation_id')!=parent_id
            or record.get('request_matches') is not True or record.get('checkpoint_confirmed') is not True
            or record.get('source_sha256')!=source_hash or record.get('status') not in ('partial','succeeded')
            or not isinstance(children,list) or not children
            or [child.get('operation_id') for child in children]!=expected_ids
            or any(child.get('status')!='succeeded' for child in children)):
        return None,None
    live=(record.get('context') or {}).get('document') or {}
    last=children[-1].get('document_after') or (children[-1].get('context') or {}).get('document') or {}
    if (live.get('document_id')!=args['document_id'] or type(live.get('revision')) is not int
            or live.get('revision')<=args['expected_revision']
            or last.get('document_id')!=live['document_id'] or last.get('revision')!=live['revision']
            or mcp.document!=live):
        return None,None
    count=record.get('step_count')
    if type(count) is not int:
        return None,None
    if record['status']=='succeeded' and not envelope.get('isError') and len(children)==count:
        return envelope,None
    if record['status']!='partial' or record.get('auto_resume') is not True or len(children)>=count:
        return None,None
    continuation={**args,'operation_id':str(uuid4()),'resume_from':parent_id,'expected_revision':live['revision']}
    return None,continuation


def _send_recipe(mcp, args):
    try:
        return mcp.call('tools/call', {'name':CODEMODE_EXECUTE, 'arguments':args})
    except (Empty, TimeoutError, ConnectionResetError, BrokenPipeError):
        return {'isError':True, 'structuredContent':{'status':'outcome_unknown','error':{
            'message':'Ответ MCP потерян. Проверьте журнал пакета перед продолжением.',
        }}}


_STEPWISE_FALLBACK_ERRORS = {
    'WORKFLOW_NOT_VERIFIED','WORKFLOW_DEPENDENCIES_CHANGED','WORKFLOW_BRIDGE_CHANGED',
    'WORKFLOW_CAD_VERSION_CHANGED','WORKFLOW_FILES_UNAVAILABLE','WORKFLOW_EVIDENCE_CHANGED',
    'WORKFLOW_MANIFEST_CHANGED','CAD_API_MASS_PROPERTIES_UNAVAILABLE',
}
_STEPWISE_PASSPORT_KINDS = {
    'rectangular_plate_two_through_holes','flanged_bushing_four_through_holes','rectangular_plate_with_pockets',
    'rectangular_plate_through_bores',
    'axial_bushing_through_bore','axial_section','tangent_lobed_base','directed_bore_block',
}


def run_passport_recipe(mcp, drawing_id, document_id, cancelled, publish, metrics,
                        *, expected_passport_revision=None, stepwise_only=False, repair_invoke=None, approve=None,
                        rectangular_stock=None):
    def call(name, args):
        return checked(mcp.call('tools/call', {'name':name, 'arguments':args}))

    document=dict(mcp.document or {})
    if not document or document['document_id']!=document_id:
        raise RuntimeError('Целевой документ изменился перед запуском рецепта.')
    start=monotonic()
    query={'drawing_id':drawing_id}
    if stepwise_only:query['stepwise_only']=True
    match=call('tflex_match_passport_recipe',query)
    if mcp.document!=document:
        raise RuntimeError('Целевой документ или его ревизия изменились при подборе рецепта.')
    metrics['recipe_lookup_s']=monotonic()-start
    scoped=match.get('scoped_stages')
    if isinstance(scoped,list):
        metrics['passport_scoped_stages']=[
            {'drawing_id':drawing_id,'passport_revision':stage['revision'],
             'scope':stage['scope'],'feature_id':stage['feature_id']}
            for stage in scoped if isinstance(stage,dict) and stage.get('drawing_id')==drawing_id and
            type(stage.get('revision')) is int and
            (expected_passport_revision is None or stage['revision']==expected_passport_revision)
        ]
    recipe=None if stepwise_only else match.get('match')

    def remember_typed_passport(candidate):
        if (candidate.get('kind') in ('two_ear_bracket','rounded_hex_support') and candidate.get('drawing_id')==drawing_id
                and type(candidate.get('revision')) is int):
            if expected_passport_revision is not None and candidate['revision']!=expected_passport_revision:
                raise RuntimeError('Ревизия паспорта изменилась при подготовке операций.')
            metrics['typed_passport_revision']=candidate['revision']
            metrics['typed_passport_kind']=candidate['kind']

    if not recipe:
        remember_typed_passport(match.get('candidate') or {})
        metrics['recipe_fallback']=match.get('reason')
        publish('recipe_selection', reason=match.get('reason'))
        route=match.get('stepwise') or {}
        if rectangular_stock and route.get('kind') not in ('rectangular_plate_through_bores',
                                                          'rectangular_plate_with_pockets'):
            return None
        if route.get('kind') in _STEPWISE_PASSPORT_KINDS and not cancelled.is_set():
            outcome=build_passport_stepwise(mcp,route,drawing_id,expected_passport_revision,cancelled,publish,metrics,
                                            repair_invoke=repair_invoke,approve=approve,rectangular_stock=rectangular_stock)
            if outcome:return outcome
        if not stepwise_only and not cancelled.is_set():
            metrics['codemode_fallback']=match.get('reason') or 'no_matching_recipe'
        return None
    if cancelled.is_set():
        return None
    if expected_passport_revision is not None and recipe['revision']!=expected_passport_revision:
        raise RuntimeError('Ревизия паспорта изменилась перед запуском рецепта.')
    faceted=recipe.get('kind')=='faceted_lobed_stock'
    if faceted:
        built=recipe.get('verify_features')
        deferred=recipe.get('deferred_features')
        if (recipe.get('drawing_id')!=drawing_id or not isinstance(built,list) or not built
                or not isinstance(deferred,list)
                or not all(isinstance(key,str) and key.strip() for key in built+deferred)
                or len(set(built+deferred))!=len(built+deferred)):
            raise RuntimeError('Мост не подтвердил состав фасонного пакета для текущего паспорта.')
    operation_id=str(uuid4())
    args={'id':recipe['id'],'args':recipe['args'],'operation_id':operation_id,
          'document_id':document_id,'expected_revision':document['revision'],
          'passport_source':{'drawing_id':drawing_id,'revision':recipe['revision']}}
    if approve is not None and not approve(CODEMODE_EXECUTE,args):
        raise RuntimeError('Пакет операций построения по паспорту отклонён.')
    technical={'tool':CODEMODE_EXECUTE,'arguments':args}
    label='Построение по рецепту «'+recipe['title']+'»'
    publish('stage_started',operation_id=operation_id,text=label,technical=technical)
    start=monotonic()
    fallback_error=None
    try:
        envelope=_send_recipe(mcp,args)
        result=payload(envelope)
        error_code=(result.get('error') or {}).get('code')
        if (result.get('status')=='failed' and result.get('mutation_started') is False
                and error_code in _STEPWISE_FALLBACK_ERRORS
                and mcp.document==document):
            fallback_error=result['error']
        else:
            if result.get('status') in ('running','outcome_unknown'):
                recovered,continuation=recover_recipe_timeout(mcp,args,recipe['source_sha256'],cancelled)
                if recovered is not None:
                    envelope=recovered
                    metrics['recipe_timeout_reconciled']=True
                elif continuation is not None and not cancelled.is_set():
                    technical={**technical,'resumed_operation_id':continuation['operation_id']}
                    metrics['recipe_timeout_reconciled']=True
                    if approve is not None and not approve(CODEMODE_EXECUTE,continuation):
                        raise RuntimeError('Продолжение пакета операций отклонено.')
                    envelope=_send_recipe(mcp,continuation)
                    if payload(envelope).get('status') in ('running','outcome_unknown'):
                        finished,_=recover_recipe_timeout(mcp,continuation,recipe['source_sha256'],cancelled)
                        if finished is not None:
                            envelope=finished
            result=checked(envelope)
            if result.get('source_sha256')!=recipe['source_sha256']:
                raise RuntimeError('Не совпал хеш исполненного рецепта.')
    except Exception as error:
        failed_id=technical.get('resumed_operation_id',operation_id)
        publish('stage_completed',operation_id=operation_id,text=label,success=False,
                technical={**technical,'error':str(error)})
        raise RuntimeError(f'Рецепт остановлен. Проверьте исход операции {failed_id}. {error}') from error
    if fallback_error:
        reason=error_code.lower()
        metrics['recipe_fallback']=reason
        publish('stage_completed',operation_id=operation_id,text=label,success=False,
                technical={**technical,'status':'deferred','error':fallback_error})
        publish('recipe_selection',reason=reason)
        if cancelled.is_set():
            return None
        fresh=call('tflex_match_passport_recipe',{'drawing_id':drawing_id,'stepwise_only':True})
        if mcp.document!=document:
            raise RuntimeError('Целевой документ или его ревизия изменились при повторном подборе.')
        remember_typed_passport(fresh.get('candidate') or {})
        if metrics.get('typed_passport_revision',recipe['revision'])!=recipe['revision']:
            raise RuntimeError('Ревизия паспорта изменилась при повторном подборе.')
        route=fresh.get('stepwise') or {}
        if route.get('kind') in _STEPWISE_PASSPORT_KINDS and not cancelled.is_set():
            return build_passport_stepwise(mcp,route,drawing_id,recipe['revision'],cancelled,publish,metrics,
                                           repair_invoke=repair_invoke,approve=approve)
        if not cancelled.is_set():
            metrics['codemode_fallback']=reason
        return None
    metrics['recipe_cad_s']=monotonic()-start
    metrics['selected_recipe']=recipe['id']
    publish('stage_completed',operation_id=operation_id,text=label,success=True,technical=technical)

    verify_id=operation_id+'-verify'
    verify={'tool':'tflex_verify_model_features'}
    verify_label='Проверяю построенные признаки' if faceted else 'Проверяю геометрию'
    publish('stage_started',operation_id=verify_id,text=verify_label,technical=verify)
    start=monotonic()
    try:
        typed_recipe=faceted or recipe.get('kind') in ('two_ear_bracket','rounded_hex_support')
        bounds=recipe['size']
        if not typed_recipe:
            m=call('tflex_measure',{})['measurement']
            measured=m['size_mm']
            if (not m.get('valid') or m.get('body_count')!=1 or len(measured)!=3 or
                not all(isclose(a,b,rel_tol=0,abs_tol=.01) for a,b in zip(measured,bounds)) or
                not isclose(m['volume_mm3'],recipe['volume'],rel_tol=0,abs_tol=.02)):
                raise RuntimeError('Габариты, объём или количество тел расходятся с паспортом.')
            bounds=measured
        current=dict(mcp.document or {})
        if current.get('document_id')!=document_id or type(current.get('revision')) is not int:
            raise RuntimeError('Целевой документ изменился перед проверкой.')
        checks=[] if typed_recipe else recipe_passport_checks(recipe)
        expected_features=set(recipe['verify_features'] if typed_recipe else (row['feature_id'] for row in checks))
        verified=call('tflex_verify_model_features',{
            'document_id':document_id,'expected_revision':current['revision'],'drawing_id':drawing_id,
            'passport_revision':recipe['revision'],'features':checks,
        })
        rows=verified.get('features',[])
        all_checked=not faceted or not deferred
        if (verified.get('document_id')!=document_id or verified.get('revision')!=current['revision']
                or verified.get('drawing_id')!=drawing_id or verified.get('passport_revision')!=recipe['revision']
                or verified.get('body_count')!=1 or verified.get('geometry_valid') is not True
                or verified.get('all_checks_passed') is not all_checked
                or not isinstance(rows,list)
                or any(not isinstance(row,dict) or not isinstance(row.get('feature_id'),str)
                       or 'status' not in row for row in rows)
                or {row['feature_id'] for row in rows if row['status']=='checks_passed'}!=expected_features
                or (faceted and (len(rows)!=len(built)+len(deferred) or mcp.document!=current
                    or {row['feature_id'] for row in rows if row['status']=='unverified'}!=set(deferred)))):
            raise RuntimeError('Мост не подтвердил все признаки актуальной редакции паспорта.')
    except Exception as error:
        publish('stage_completed',operation_id=verify_id,success=False,technical={**verify,'error':str(error)})
        raise
    metrics['recipe_verify_s']=monotonic()-start
    publish('stage_completed',operation_id=verify_id,success=True,technical=verify)
    if faceted:
        summary=(f'Модель построена по рецепту «{recipe["title"]}». '
                 f'T-FLEX подтвердил одно тело. Проверено признаков паспорта — {len(built)}.')
        if deferred:
            metrics['passport_lobed_completed']=built
            metrics.pop('passport_scoped_stages',None)
            publish('message_completed',item_id='passport-recipe-partial',
                    text=summary+' Требуют проверки признаки '+', '.join(deferred)+'.')
            return None
        return summary
    summary='Построена модель по рецепту «'+recipe['title']+'». Проверены одно тело и габариты '+(
        ' × '.join(f'{v:g}' for v in bounds))+' мм.'
    if typed_recipe:
        return summary+f' Мост сверил {len(expected_features)} элементов паспорта.'
    return summary+f' Объём {m["volume_mm3"]:.2f} мм³ и сквозные отверстия подтверждены.'
