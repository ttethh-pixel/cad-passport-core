"""Text route for a plate with explicit counterbored, countersunk and threaded holes."""

from dataclasses import dataclass
import math
import re

from native_thread import apply_native_blind_thread
from plate_build import block_from_bounds, execute_solid


_NUMBER = r'[+-]?\d+(?:[.,]\d+)?'


def _center():
    return rf'\(\s*({_NUMBER})\s*,\s*({_NUMBER})\s*\)'


_REQUEST = re.compile(
    rf'\s*На\s+плите\s+({_NUMBER})\s*[×xх]\s*({_NUMBER})\s*[×xх]\s*({_NUMBER})'
    rf'\s*(?:мм\s*)?с\s+низом\s+Z\s*=\s*({_NUMBER})\s+сделай\s+сверху\s*:\s*'
    rf'{_center()}\s+сквозное\s*[Ø⌀]({_NUMBER})\s+с\s+цековкой\s*[Ø⌀]({_NUMBER})'
    rf'\s*[×xх]\s*({_NUMBER})\s*[,;]\s*'
    rf'{_center()}\s+сквозное\s*[Ø⌀]({_NUMBER})\s+с\s+зенковкой\s*[Ø⌀]({_NUMBER})'
    rf'\s*[×xх]\s*({_NUMBER})\s*°\s*[,;]\s*'
    rf'{_center()}\s+глухое\s+резьбовое\s+[mм]({_NUMBER})\s*[×xх]\s*({_NUMBER})'
    rf'\s+длиной\s+({_NUMBER})\s*(?:мм\s*)?с\s+подготовительным\s+отверстием\s*'
    rf'[Ø⌀]({_NUMBER})\s+глубиной\s+({_NUMBER})\s*(?:мм)?[.!]\s*'
    r'Резьбу\s+задай\s+нативным\s+обозначением[.!]?\s*', re.I,
)


@dataclass(frozen=True)
class MachinedPlate:
    size: tuple
    bottom: float
    counterbore: tuple
    countersink: tuple
    thread: tuple

    @property
    def top(self):
        return self.bottom + self.size[2]

    @property
    def sink_slope(self):
        return math.tan(math.radians(self.countersink[4]/2))

    @property
    def sink_bottom(self):
        _,_,bore,mouth,_ = self.countersink
        return self.top - (mouth-bore)/(2*self.sink_slope)


def parse_machined_plate(prompt):
    match = _REQUEST.fullmatch(prompt.replace('−','-'))
    if not match:
        return
    numbers = tuple(float(value.replace(',', '.')) for value in match.groups())
    if not all(map(math.isfinite,numbers)):
        return
    width,length,thickness,bottom = numbers[:4]
    cb,cs,thread = numbers[4:9],numbers[9:14],numbers[14:]
    nominal,pitch,thread_length,drill,depth = thread[2:]
    if (min(width,length,thickness)<=0 or not math.isfinite(bottom+thickness)
            or not 0<cb[2]<cb[3] or not 0<cb[4]<thickness
            or not 0<cs[2]<cs[3] or not 0<cs[4]<180
            or not 0<drill<nominal or pitch<=0 or not 0<thread_length<depth<thickness):
        return
    spec = MachinedPlate((width,length,thickness),bottom,cb,cs,thread)
    if not bottom < spec.sink_bottom < spec.top:
        return
    openings = ((cb[0],cb[1],cb[3]/2),(cs[0],cs[1],cs[3]/2),(thread[0],thread[1],nominal/2))
    for i,(x,y,radius) in enumerate(openings):
        if (not (radius<x<width-radius and radius<y<length-radius)
                or any(math.hypot(x-ox,y-oy)<=radius+other for ox,oy,other in openings[:i])):
            return
    return spec

def machined_plate_checks(spec, *, threaded):
    width,length,_ = spec.size
    bottom,top = spec.bottom,spec.top
    bx,by,bore,outer,depth = spec.counterbore
    sx,sy,drilled,mouth,angle = spec.countersink
    tx,ty,nominal,pitch,thread_length,wall_diameter,drill_depth = spec.thread

    def bore_check(x,y,diameter,low,high,through=True):
        return {'kind':'bore_z','expected':{'center_xy_mm':[x,y],'diameter_mm':diameter,
                'z_span_mm':[low,high],'void_below':through,'void_above':True}}

    floor = top-depth
    half = outer/2
    checks = [
        {'feature_id':'stock','checks':[{'kind':'bounds','expected':{
             'min_mm':[0,0,bottom],'max_mm':[width,length,top]}}]},
        {'feature_id':'counterbore','checks':[
            bore_check(bx,by,bore,bottom,floor),bore_check(bx,by,outer,floor,top),
            {'kind':'face','expected':{'surface_type':'PlaneSurface',
             'min_mm':[bx-half,by-half,floor],'max_mm':[bx+half,by+half,floor]}},
        ]},
        {'feature_id':'countersink','checks':[
            bore_check(sx,sy,drilled,bottom,spec.sink_bottom),
            {'kind':'countersink_z','expected':{'center_xy_mm':[sx,sy],
              'z_span_mm':[spec.sink_bottom,top],'diameters_mm':[drilled,mouth],'angle_deg':angle}},
        ]},
        {'feature_id':'blind_thread','checks':[
            bore_check(tx,ty,wall_diameter,top-drill_depth,top,False),
        ]},
    ]
    if threaded:
        checks[-1]['checks'].append({'kind':'thread_z','expected':{
            'center_xy_mm':[tx,ty],'z_span_mm':[top-thread_length,top],'diameter_mm':nominal,
            'pitch_mm':pitch,'wall_diameter_mm':wall_diameter,'side':'Inner',
        }})
    return checks


def execute_machined_plate(spec, document, invoke):
    if (document() or {}).get('active') is not True:
        raise RuntimeError('Откройте активную пустую тестовую деталь для построения плиты с резьбой.')
    width,length,_ = spec.size
    bottom,top = spec.bottom,spec.top
    bx,by,bore,outer,depth = spec.counterbore
    sx,sy,drilled,mouth,_ = spec.countersink
    tx,ty,nominal,pitch,thread_length,wall_diameter,drill_depth = spec.thread
    sources = {'required_features':[
        {'feature_id':key,'source':label}
        for key,label in (
            ('stock','Габариты заготовки'),('counterbore','Сквозное отверстие с цековкой'),
            ('countersink','Сквозное отверстие с зенковкой'),('blind_thread','Глухое отверстие под нативную резьбу'),
        )
    ]}

    def construct(mutate,combine):
        stock = mutate('create_block',block_from_bounds([0,0,bottom],[width,length,top]))
        def drill(body,x,y,diameter,start):
            cutter = mutate('create_cylinder',{'axis':'Z','diameter_mm':diameter,
                'height_mm':top+1-start,'center_mm':[x,y,(top+1+start)/2]})
            return combine('Subtract',body,cutter)

        stock = drill(stock,bx,by,bore,bottom-1)
        stock = drill(stock,bx,by,outer,top-depth)
        stock = drill(stock,sx,sy,drilled,bottom-1)
        # The native cone narrows in +Z. Turn it over and extend it above the top face.
        large,small = mouth+2*spec.sink_slope,drilled-min(1,drilled/2)
        cone = mutate('create_cone',{'diameter1_mm':small,'diameter2_mm':large,
                'height_mm':(large-small)/(2*spec.sink_slope),'base_mm':[0,0,0]})
        context = document()
        cone_ref = {'document_id':context['document_id'],'revision':context['revision'],
                    'id':cone,'kind':'operation'}
        cone = mutate('transform_operation',{'target_ref':cone_ref,
                'rotation_deg':[180,0,0],'translation_mm':[sx,sy,top+1]})
        stock = combine('Subtract',stock,cone)
        drill(stock,tx,ty,wall_diameter,top-drill_depth)

    execute_solid(document,invoke,construct,machined_plate_checks(spec,threaded=False),sources)
    apply_native_blind_thread((nominal,pitch,thread_length,wall_diameter,(tx,ty)),document(),invoke)
    final = document()
    proof = invoke('tflex_verify_model_features',{'document_id':final['document_id'],
        'expected_revision':final['revision'],'features':machined_plate_checks(spec,threaded=True),**sources})
    if (proof.get('document_id')!=final['document_id'] or proof.get('revision')!=final['revision']
            or proof.get('all_checks_passed') is not True):
        raise RuntimeError('Мост не подтвердил все отверстия после нанесения резьбы.')
    return proof
