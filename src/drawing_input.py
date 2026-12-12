"""Prepare the same drawing context for both model transports."""
import base64
import json
import re
from math import ceil
from PIL import Image
from progress import event, stage_label, tool_failure



_SAVED_PASSPORT_REQUEST = re.compile(
    r'\s*(?:построй|создай|смоделируй)\s+(?:3d[- ]?)?(?:модель|деталь)\s+по\s+паспорту\s+'
    r'([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})(?:\s+и\s+сохрани)?[.!]?'
    r'(?:\s+недостающие\s+размеры\s+прими\s+сам[аи]?[.!]?)?\s*', re.I,
)


def requested_saved_passport(text):
    match = _SAVED_PASSPORT_REQUEST.fullmatch(text)
    return match[1].lower() if match else None


def normalize_short_drawing_request(text):
    """Correct an adjacent typo only in an otherwise unambiguous attached drawing command."""
    words=list(re.finditer(r'[а-яё]+',text,re.I))
    if not 2<=len(words)<=6 or words[1][0].casefold() not in {'модель','деталь'}:
        return text

    def is_adjacent_typo(word, expected):
        return len(word)==len(expected) and any(
            word[:i]+word[i+1]+word[i]+word[i+2:]==expected for i in range(len(word)-1))

    for index,vocabulary in ((len(words)-1,('вложению','чертежу','картинке','изображению')),
                             (0,('построй','создай','сделай'))):
        word=words[index]
        alternative=next((item for item in vocabulary if is_adjacent_typo(word[0].casefold(),item)),None)
        if alternative:
            text=text[:word.start()]+alternative+text[word.end():]
    return text


def plain_drawing_model_request(text):
    return bool(re.fullmatch(
        r'\s*(?:построй|создай|смоделируй|сделай)(?:\s+(?:3d[- ]?)?(?:модель|деталь))?'
        r'(?:\s+по\s+(?:(?:(?:этому|приложенному|прикрепл[её]нному)\s+)?'
        r'(?:черт[её]жу|изображению|вложению|фото)|(?:(?:этой|приложенной|прикрепл[её]нной)\s+)?картинке'
        r'|ней|нему))?(?:\s+и\s+сохрани)?[.!]?\s*',text,re.I))


def permits_assumptions(text):
    as_assumption=r'\s+(?:(?:их|его|е[её]|это)\s+)?как\s+допущени(?:е|я)\b'
    if re.search(
        r'\b(?:не\s+(?:додумывай|предполагай|выдумывай|угадывай|придумывай)|без\s+допущений|'
        r'не\s+(?:делай|принимай|используй)\s+допущени\w*)\b',text,re.I,
    ) or re.search(r'\bне\s+(?:прими(?:те)?|принимай(?:те)?)'+as_assumption,text,re.I):
        return False
    return bool(re.search(
        r'\b(?:додумай(?:те)?|прими\s+допущения|(?:предположи|допусти)\s+(?:сам[аи]?|самостоятельно))\b',text,re.I,
    ) or re.search(r'\bприми(?:те)?'+as_assumption,text,re.I) or re.search(
        r'\b(?:недостающ\w*|нехватающ\w*|неуказанн\w*|неоднозначн\w*|неразборчив\w*|неясн\w*)'
        r'\s+(?:размер\w*|данн\w*|параметр\w*)\s+'
        r'(?:прими|выбери|додумай|предположи|оцени)(?:те)?\s+(?:сам[аи]?|самостоятельно)\b',text,re.I,
    ))


def prepare_axial_review(mcp, record, folder):
    marker=record.get('axial_checkpoint_draft')
    source=record.get('source') or {}
    if not marker or len(source.get('layout_candidates') or [])<4:
        return None
    body=record.get('body') or {}
    feature=next((row for row in body.get('features',[]) if row['id']==marker['featureId']),None)
    view=next((row for row in body.get('passport',{}).get('views',[]) if row['id']==marker['viewId']),None)
    if not feature or not view:
        return None
    box=view['box']
    if box[2]*box[3]>4000000:
        return None
    result=mcp.call('tools/call',{'name':'tflex_drawing_passport_fragments','arguments':{
        'drawing_id':record['drawing_id'],'revision':record['revision'],'box':box}})
    if result.get('isError'):
        return None
    encoded=next((block['data'] for block in result.get('content',[]) if block.get('type')=='image'),None)
    if not encoded:
        return None
    folder.mkdir(parents=True,exist_ok=True)
    image=folder/'axial-review.png'
    image.write_bytes(base64.b64decode(encoded,validate=True))
    params=feature['parameters']
    count=(len(params)-2)//3
    stations=[[params[key+'_'+str(index)]['value'] for key in ('z','outer','inner')]
              for index in range(1,count+1)]
    return image,box,stations,record['revision']


def drawing_dimension_regions(source):
    """Keep the label bands outside the stroke bounds of each view."""
    width,height=source.get('width'),source.get('height')
    if not isinstance(width,int) or not isinstance(height,int):
        return []
    regions=[]
    for box in source.get('layout_candidates') or []:
        if (not isinstance(box,list) or len(box)!=4 or any(type(value) is not int for value in box)):
            continue
        x,y,w,h=box
        if x<0 or y<0 or min(w,h)<=0 or x+w>width or y+h>height:
            continue
        pad=max(16,round(max(w,h)*.22))
        left,top=max(0,x-pad),max(0,y-pad)
        right,bottom=min(width,x+w+pad),min(height,y+h+pad)
        regions.append({'view_box':box,'label_box':[left,top,right-left,bottom-top]})
    return regions


def save_dimension_views(image_path, directory, regions, available):
    with Image.open(image_path) as image:
        directory.mkdir(parents=True,exist_ok=True)
        for index,region in enumerate(regions[:available],1):
            x,y,w,h=region['label_box']
            crop=image.crop((x,y,x+w,y+h))
            scale=min(2,1500/max(w,h))
            if scale!=1:
                crop=crop.resize((round(w*scale),round(h*scale)),Image.Resampling.LANCZOS)
            target=directory/f'labels-{index}.png'
            crop.save(target)
            yield target,region['label_box']


def passport_first_look(source, record, folder, *, prototype=False):
    layout=record.get('source') or {}
    width,height=layout.get('width'),layout.get('height')
    boxes=layout.get('layout_candidates') or []
    if (record.get('revision')!=1 or not isinstance(width,int) or not isinstance(height,int)
            or len(boxes)<(2 if prototype else 4)
            or len((record.get('ocr') or {}).get('candidates') or [])<(8 if prototype else 30)):
        return ()
    valid=[box for box in boxes if isinstance(box,list) and len(box)==4
           and all(type(value) is int for value in box)
           and box[0]>=0 and box[1]>=0 and min(box[2:])>0
           and box[0]+box[2]<=width and box[1]+box[3]<=height]
    ordered=sorted(valid,key=lambda box:box[2]*box[3],reverse=True)
    if len(ordered)<2:
        return ()
    prepared=[]
    with Image.open(source) as image:
        if image.size!=(width,height):
            return ()
        folder.mkdir(parents=True,exist_ok=True)
        for index,(x,y,w,h) in enumerate(ordered[:2],1):
            padding=round(max(w,h)*.08)
            left,top=max(0,x-padding),max(0,y-padding)
            right,bottom=min(width,x+w+padding),min(height,y+h+padding)
            crop=image.crop((left,top,right,bottom))
            crop.thumbnail((1500,1500),Image.Resampling.LANCZOS)
            target=folder/f'view-{index}.png'
            crop.save(target)
            prepared.append((target,[left,top,right-left,bottom-top]))
    return tuple(prepared)


ASSUMPTION_GUIDANCE = (
    '\nПользователь явно разрешил принять допущения для построения модели. Не задавай вопросов о размерах. '
    'Сначала сверь виды и разрезы. Однозначно вычисленные размеры записывай со status="derived" и формулой в note. '
    'Если вывести размер невозможно, выбери правдоподобное значение, сохрани status="assumed", value, unit и обоснование в note. '
    'Сохрани паспорт с тем же ID и актуальной ревизией перед CAD. Сними из gaps только пробелы, покрытые сохранёнными значениями. '
    'Сохраняй все читаемые размеры. Не выдумывай размеры по пикселям, материал или допуски. '
    'Если из исходных данных нельзя определить саму форму детали, сообщи конкретный пробел без вопроса.'
)

_COORDINATE_NUMBER = r'[-+−]?\d+(?:\.\d+)?'
_COORDINATE_START = re.compile(rf'\(\s*{_COORDINATE_NUMBER}\s*,')
_COORDINATE_END = re.compile(rf'{_COORDINATE_NUMBER}\s*\)')


def split_coordinate_labels(candidates):
    """Reconnect the two recognized pieces of a printed horizontal coordinate pair."""
    groups = []
    for left, right in zip(candidates, candidates[1:]):
        if (left.get('fragment_id') != right.get('fragment_id') or
                left.get('angle', 0) != 0 or right.get('angle', 0) != 0):
            continue
        first, second = left['text'].strip(), right['text'].strip()
        if not (_COORDINATE_START.fullmatch(first) and _COORDINATE_END.fullmatch(second)):
            continue
        a, b = left.get('box', ()), right.get('box', ())
        if len(a) != 4 or len(b) != 4:
            continue
        gap = b[0] - (a[0] + a[2])
        same_line = abs((2*a[1]+a[3])-(2*b[1]+b[3])) <= min(a[3],b[3]) / 2
        if same_line and 0 <= gap <= min(a[3],b[3]):
            groups.append({'text': first + ' ' + second, 'candidate_ids': [left['id'], right['id']]})
    return groups


def drawing_stroke_evidence(mcp, drawing_id, revision, source, *, include_circles=False):
    tools = getattr(mcp, 'tools', ())
    name = 'tflex_read_drawing_strokes'
    if not isinstance(tools, (tuple, list)) or not any(tool.get('name')==name for tool in tools):
        return []
    boxes = []
    pixels = 0
    for box in source.get('layout_candidates') or ():
        if not isinstance(box, list) or len(box)!=4 or any(type(value) is not int for value in box):
            continue
        x,y,width,height = box
        if min(x,y)<0 or min(width,height)<=0 or pixels+width*height>4000000 or box in boxes:
            continue
        boxes.append(box)
        pixels += width*height
        if len(boxes)==3:
            break
    if include_circles and len(boxes)<2:
        w,h=source.get('width'),source.get('height')
        if type(w) is int and type(h) is int and 100<=w and 100<=h and w*h<=2400000:
            left,width=0,w
            if boxes and boxes[0][0]>=w*.6:
                width=round(w*.62)
            elif boxes and boxes[0][0]+boxes[0][2]<=w*.4:
                left=round(w*.38)
                width=w-left
            split=round(h*.38)
            for tile in ([left,0,width,h-split],[left,split,width,h-split]):
                if pixels+tile[2]*tile[3]<=4000000 and tile not in boxes:
                    boxes.append(tile)
                    pixels+=tile[2]*tile[3]
    if not boxes:
        return []
    return read_drawing_stroke_boxes(mcp,drawing_id,revision,boxes,include_circles=include_circles)


def read_drawing_stroke_boxes(mcp, drawing_id, revision, boxes, *, include_circles=False, line_limit=10, stroke_metadata=False):
    try:
        response=mcp.call('tools/call',{'name':'tflex_read_drawing_strokes','arguments':{
            'drawing_id':drawing_id,'revision':revision,'boxes':boxes,
            **({'include_circles':True} if include_circles else {}),
        }})
    except (RuntimeError, OSError):
        return []
    result=response.get('structuredContent') or {}
    if (response.get('isError') or result.get('status')!='succeeded' or
            (result.get('drawing_id'),result.get('revision'))!=(drawing_id,revision)):
        return []
    compact=[]
    for region in result.get('regions') or ():
        if region.get('box') not in boxes:
            continue
        axes={'horizontal':[],'vertical':[]}
        for stroke in region.get('strokes') or ():
            axis=stroke.get('axis')
            start,end=stroke.get('start_px'),stroke.get('end_px')
            if (axis in axes and len(axes[axis])<line_limit and isinstance(start,list) and isinstance(end,list)
                    and len(start)==len(end)==2 and all(type(value) is int for value in start+end)):
                axes[axis].append(start+end)
        if include_circles and isinstance(region.get('circles'),list):
            axes['circles']=region['circles'][:24]
        diagonals = region.get('parallel_diagonal_runs')
        if (include_circles and isinstance(diagonals,list) and len(diagonals)==2
                and all(type(value) is int and 0<=value<=200 for value in diagonals)):
            axes['parallel_diagonal_runs'] = diagonals.copy()
        if any(axes.values()) or (stroke_metadata and region.get('glyph_rows')):
            metadata = ({'strokes':region.get('strokes',[]),'truncated':region.get('truncated',False),
                         **({'glyph_rows':region['glyph_rows']} if 'glyph_rows' in region else {})}
                        if stroke_metadata else {})
            compact.append({'box':region['box'],**axes,**metadata})
    return compact


def drawing_circular_scale(mcp, drawing_id, revision, source, strokes, ocr):
    from drawing_feature_evidence import drawing_circle_evidence
    from drawing_scale import circular_scale_evidence, dimension_observations

    groups = [drawing_circle_evidence([crop],None) for crop in strokes]
    if not groups:
        return None
    index, circles = max(enumerate(groups),key=lambda row:len(row[1]))
    if len(circles)<3:
        return None
    x,y,w,h = strokes[index]['box']
    width,height = source.get('width'),source.get('height')
    if type(width) is not int or type(height) is not int or min(width,height)<=0:
        return None
    margin = min(60,round(min(w,h)*.16))
    left,top=max(0,x-margin),max(0,y-margin)
    right,bottom=min(width,x+w+margin),min(height,y+h+margin)
    box=[left,top,right-left,bottom-top]
    if box[2]*box[3]>4000000:
        return None
    lines = read_drawing_stroke_boxes(mcp,drawing_id,revision,[box])
    candidates = list((ocr or {}).get('candidates') or ())
    observations = dimension_observations(circles,lines,candidates)
    scale = circular_scale_evidence(circles,observations,candidates)
    if scale and not any(row.get('conflicting_nominals_mm') for row in scale['source_spans']):
        return scale
    if len({row['axis'] for row in observations})<2:
        return None
    if not any(tool.get('name')=='tflex_read_drawing_region_ocr' for tool in getattr(mcp,'tools',())):
        return None

    # Read only labels with a projected bar. Do not rescan the sheet on a conflicting scale.
    boxes = []
    for axis in (0,1):
        reads = [row for row in observations if row['axis']==axis]
        if scale:
            px,py,pw,ph = scale['source_spans'][axis]['box']
        else:
            preferred = min(reads,key=lambda row:(abs(row['endpoints_px'][1]-row['endpoints_px'][0] -
                            (row['bar_px'][axis+2]-row['bar_px'][axis])), -len(row['center_endpoints'])))
            px,py,pw,ph = preferred['box']
        a,b = max(0,int(px)-6),max(0,int(py)-3)
        c,d = min(width,ceil(px+pw)+6),min(height,ceil(py+ph)+3)
        if c>a and d>b and max(c-a,d-b)<=96:
            boxes.append(([a,b,c-a,d-b],axis*90))
    for box,rotation in boxes:
        try:
            reply=mcp.call('tools/call',{'name':'tflex_read_drawing_region_ocr','arguments':{
                'drawing_id':drawing_id,'revision':revision,'box':box,'reading':'digits','rotation_deg':rotation,
            }})
        except (RuntimeError,OSError):
            continue
        data=reply.get('structuredContent') or {}
        if (not reply.get('isError') and data.get('status')=='succeeded'
                and (data.get('drawing_id'),data.get('revision'),data.get('box'))==(drawing_id,revision,box)
                and data.get('source_sha256')==source.get('sha256')
                and data.get('ocr',{}).get('verification_required') is True):
            candidates.extend({**row,'focused_read':True} for row in data['ocr'].get('candidates') or ())
    observations=dimension_observations(circles,lines,candidates)
    return circular_scale_evidence(circles,observations,candidates,require_focused_read=True)


def drawing_rounded_end_evidence(mcp, drawing_id, revision, source, scale, strokes):
    from itertools import islice
    from drawing_rounded_profile import rounded_end_candidates, rounded_end_rays, rounded_end_witness

    if not source.get('sha256'):
        return []
    result=[]
    candidates=rounded_end_candidates(scale,strokes)
    for candidate in islice(candidates,4):
        rays=rounded_end_rays(candidate,source)
        traces=_read_passport_radial_traces(mcp,drawing_id,revision,source,rays) if rays else []
        witness=rounded_end_witness(candidate,traces,scale['px_per_mm'])
        if witness and not any(row['center_px']==witness['center_px'] for row in result):
            result.append(witness)
    return result


def drawing_flange_extent_evidence(mcp,drawing_id,revision,source,scale,rounded,sections):
    from drawing_flange_extent import (
        flange_extent_result, flange_rim_on_rounded_axis, flange_width_reading,
        mounting_ear_probes, section_flange_mark, section_flange_window, transverse_flange_extent,
    )

    if not source.get('sha256') or len(rounded)!=1:
        return None
    end,=rounded
    factor=scale['px_per_mm']
    witnesses=[]
    for step in sections[:3]:
        box=section_flange_window(step,source)
        if not box:
            continue
        regions=read_drawing_stroke_boxes(mcp,drawing_id,revision,[box],line_limit=32,stroke_metadata=True)
        mark=section_flange_mark(step,regions[0]) if regions else None
        if not mark:
            continue
        readings=_bore_dimension_readings(mcp,drawing_id,revision,source,mark['label_box'])
        width=flange_width_reading(mark,readings,factor)
        if not width:
            continue
        rim,rays=flange_rim_on_rounded_axis(step,end,width,factor,source)
        traces=_read_passport_radial_traces(mcp,drawing_id,revision,source,rays) if rays else []
        if traces:
            result=flange_extent_result(width,rim,traces,end,factor)
            if result:
                witnesses.append((result,step))
    if len(witnesses)!=1:
        return None
    (result,step),=witnesses
    ears=mounting_ear_probes(result,scale,end['view_box'],source)
    traces=[_read_passport_radial_traces(mcp,drawing_id,revision,source,rays) for _,rays,_ in ears]
    transverse=transverse_flange_extent(ears,traces,factor)
    if transverse:
        result['transverse_extent']=transverse
    heights=_read_vertical_extents(mcp,drawing_id,revision,source,scale,step,result['flange_width'])
    if heights:
        result['section_heights']=heights
    channel=_read_bracket_channel_section(mcp,drawing_id,revision,source,scale,result,end,step)
    if channel:
        result['bracket_channel_section']=channel
        stem=_read_bracket_stem_diameter(mcp,drawing_id,revision,source,scale,result,step)
        if stem:
            result['stem_diameter_witness']=stem
    return result


def _read_bracket_stem_diameter(mcp,drawing_id,revision,source,scale,extent,step):
    from drawing_bracket_projection import bracket_stem_mark, bracket_stem_window
    from drawing_section_bores import bore_dimension_nominal, horizontal_dimension_arrows

    box=bracket_stem_window(extent,step)
    if not box:
        return None
    regions=read_drawing_stroke_boxes(mcp,drawing_id,revision,[box],line_limit=32,stroke_metadata=True)
    mark=bracket_stem_mark(extent,step,regions[0]) if regions else None
    if not mark:
        return None
    masks=read_drawing_stroke_boxes(mcp,drawing_id,revision,mark['arrows'],stroke_metadata=True)
    if not horizontal_dimension_arrows(mark['bar_px'],mark['arrows'],masks,on_wall=True):
        return None
    readings=_bore_dimension_readings(mcp,drawing_id,revision,source,mark['label_box'])
    left,_,right=mark['bar_px']
    return bore_dimension_nominal(mark,readings,(right-left)/scale['px_per_mm'])


def _read_bracket_channel_section(mcp,drawing_id,revision,source,scale,extent,rounded,step):
    from drawing_bracket_projection import bracket_channel_section, bracket_channel_window

    window=bracket_channel_window(extent,rounded,scale,step)
    if not window:
        return None
    regions=read_drawing_stroke_boxes(mcp,drawing_id,revision,[window['box']],line_limit=32,stroke_metadata=True)
    return bracket_channel_section(window,regions[0],step,scale['px_per_mm']) if regions else None


def _read_vertical_extents(mcp,drawing_id,revision,source,scale,step,flange):
    from drawing_vertical_extents import (
        vertical_arrow_boxes, vertical_extent_arrows, vertical_extent_marks,
        vertical_extent_nominal, vertical_extent_windows, vertical_label_crops,
    )

    windows=vertical_extent_windows(step,flange,source)
    if not windows:
        return {}
    unique_boxes=[list(box) for box in dict.fromkeys(tuple(box) for _,box in windows)]
    regions=read_drawing_stroke_boxes(mcp,drawing_id,revision,unique_boxes,
                                      line_limit=32,stroke_metadata=True)
    heights={}
    for kind,box in windows:
        region=next((row for row in regions if row['box']==box),None)
        if not region:
            continue
        found=[]
        for bar in vertical_extent_marks(kind,region,step,flange):
            arrows=vertical_arrow_boxes(bar,source)
            masks=read_drawing_stroke_boxes(mcp,drawing_id,revision,arrows,stroke_metadata=True) if arrows else []
            if not vertical_extent_arrows(bar,arrows,masks):
                continue
            readings=[(crop,_focused_raster_readings(mcp,drawing_id,revision,source,crop,
                        reading='digits',**({'rotation_deg':rotation} if rotation is not None else {})))
                      for crop,rotation in vertical_label_crops(bar)]
            nominal=vertical_extent_nominal(bar,readings,scale['px_per_mm'])
            if nominal:
                found.append(nominal)
        if len(found)==1:
            heights[kind]=found[0]
    return heights


def drawing_section_bore_evidence(mcp, drawing_id, revision, source, scale):
    from drawing_section_bores import (
        axial_bore_observations, bore_dimension_nominal, internal_bore_bar,
        opposed_bore_observation, opposite_step_crop,
    )

    if not scale or not any(len(row['diameters_mm_estimated'])>1 for row in scale['circles']):
        return []
    width,height=source.get('width'),source.get('height')
    if type(width) is not int or type(height) is not int or min(width,height)<100:
        return []
    centers=[row['center_px'] for row in scale['circles']]
    boxes=[]
    for box in source.get('layout_candidates') or ():
        if (not isinstance(box,list) or len(box)!=4 or any(type(value) is not int for value in box)
                or min(box[:2])<0 or min(box[2:])<80 or box[0]+box[2]>width or box[1]+box[3]>height):
            continue
        x,y,w,h=box
        if any(x<=cx<=x+w and y<=cy<=y+h for cx,cy in centers):
            continue
        boxes.append(box)
        if len(boxes)==3:
            break
    if len(boxes)<3:
        x,y=round(width*.52),round(height*.50)
        boxes.append([x,y,round(width*.46),round(height*.29)])
    boxes=list(dict.fromkeys(tuple(box) for box in boxes))
    if sum(w*h for x,y,w,h in boxes)>4000000:
        return []
    sections=read_drawing_stroke_boxes(mcp,drawing_id,revision,[list(box) for box in boxes],line_limit=32)
    steps=axial_bore_observations(scale,sections)
    if source.get('sha256'):
        seats=[]
        for step in steps[:3]:
            if step['depth_axis_px']!='Y':
                continue
            left,right,top,bottom=step['evidence_px']['seat']
            x=max(0,left-13)
            stop=min(width,right+14)
            if 35<=right-left<=240 and bottom-top>=28:
                seats.append((step,[x,top+8,stop-x,bottom-top-14]))
        boxes=list(dict.fromkeys(tuple(box) for _,box in seats))
        regions=read_drawing_stroke_boxes(mcp,drawing_id,revision,[list(box) for box in boxes],line_limit=32) if boxes else []
        for step,seat_box in seats:
            region=next((row for row in regions if row['box']==seat_box),None)
            mark=internal_bore_bar(step,region,width,height) if region else None
            if not mark:
                continue
            readings=_bore_dimension_readings(mcp,drawing_id,revision,source,mark['label_box'])
            nominal=bore_dimension_nominal(mark,readings,step['counterbore_diameter_mm_estimated'])
            if nominal:
                step['counterbore_diameter_witness']=nominal
    far_boxes=[opposite_step_crop(step,width,height) for step in steps[:3]]
    if not far_boxes:
        return steps
    closeups=read_drawing_stroke_boxes(mcp,drawing_id,revision,far_boxes,line_limit=32)
    for step,box in zip(steps,far_boxes):
        region=next((row for row in closeups if row['box']==box),None)
        if region:
            other=opposed_bore_observation(scale,step,region)
            if other:
                step['opposed_counterbore']=other
            elif source.get('sha256'):
                nominal=_read_throat_dimension(mcp,drawing_id,revision,source,step,region)
                if nominal:
                    step['throat_diameter_witness']=nominal
    return steps


def _bore_dimension_readings(mcp,drawing_id,revision,source,box):
    return _focused_raster_readings(mcp,drawing_id,revision,source,box,rotation_deg=0)


def _focused_raster_readings(mcp,drawing_id,revision,source,box,**options):
    try:
        response=mcp.call('tools/call',{'name':'tflex_read_drawing_region_ocr','arguments':{
            'drawing_id':drawing_id,'revision':revision,'box':box,**options,
        }})
    except (OSError,RuntimeError):
        return []
    result=response.get('structuredContent') or {}
    ocr=result.get('ocr') or {}
    if (response.get('isError') or result.get('status')!='succeeded'
            or (result.get('drawing_id'),result.get('revision'),result.get('box'))!=(drawing_id,revision,box)
            or result.get('source_sha256')!=source['sha256'] or ocr.get('verification_required') is not True):
        return []
    return ocr.get('candidates') or []


def _read_throat_dimension(mcp,drawing_id,revision,source,step,far_region):
    from drawing_section_bores import (
        bore_dimension_nominal, throat_dimension_arrows, throat_dimension_marks, throat_dimension_window,
    )

    window=throat_dimension_window(step,far_region,source['width'],source['height'])
    if not window:
        return None
    rows=read_drawing_stroke_boxes(mcp,drawing_id,revision,[window['box']],line_limit=32)
    mark=throat_dimension_marks(window,rows[0],source) if rows else None
    if not mark:
        return None
    masks=read_drawing_stroke_boxes(mcp,drawing_id,revision,mark['arrows'],stroke_metadata=True)
    masks+=read_drawing_stroke_boxes(mcp,drawing_id,revision,mark['extensions'],stroke_metadata=True)
    if not throat_dimension_arrows(mark,masks):
        return None
    readings=_bore_dimension_readings(mcp,drawing_id,revision,source,mark['label_box'])
    return bore_dimension_nominal(mark,readings,step['throat_diameter_mm_estimated'])


def drawing_section_dimension_evidence(mcp, drawing_id, revision, source, views, ocr):
    from drawing_scale import paired_section_diameters, section_dimension_chain

    sections = [view['box'] for view in views if view['role']=='section']
    width,height = source.get('width'),source.get('height')
    if len(sections)!=1 or any(type(n) is not int or n<=0 for n in (width,height)):
        return None
    section, = sections
    x,y,w,h = section
    # Re-read the dimension bars at higher line density, including their upper labels.
    upper = max(0,y-65)
    bottom = min(height,y+round(.40*h)+44)
    left,right = max(0,x-6),min(width,x+w+6)
    box = [left,upper,right-left,bottom-upper]
    if box[2]*box[3]>4000000:
        return None
    lines = read_drawing_stroke_boxes(mcp,drawing_id,revision,[box],line_limit=32)
    candidates = (ocr or {}).get('candidates',())
    chain = section_dimension_chain(section,lines,candidates)
    if chain:
        full = read_drawing_stroke_boxes(mcp,drawing_id,revision,[section],line_limit=32)
        diameter_pairs = paired_section_diameters(chain,full,candidates)
        if diameter_pairs:
            chain['paired_diameters'] = diameter_pairs
    return chain


def drawing_section_axial_stations(mcp, drawing_id, revision, source, chain, walls, ocr):
    from drawing_scale import lower_section_length_bars, section_axial_reference_stations

    if len(walls)!=2 or not ocr:
        return None
    x,y,width,height = chain['section_box']
    datum = max(chain['dimensions'],key=lambda row:row['nominal_mm_candidate'])
    left,_,right = datum['bar_px']
    top,bottom = walls[0]['walls_px'][0][1],walls[0]['walls_px'][1][1]
    start,end = max(x,left-8),min(x+width,right+8)
    low = max(y,(top+bottom)//2)
    last = min(source['height'],y+height)
    if end<=start or last<=low or (end-start)*(last-low)>4000000:
        return None
    regions = read_drawing_stroke_boxes(mcp,drawing_id,revision,[[start,low,end-start,last-low]],line_limit=32)
    lower = lower_section_length_bars(chain,regions,ocr.get('candidates',()))
    stations = section_axial_reference_stations(chain,lower)
    connector = read_short_axial_connector(mcp,drawing_id,revision,source,chain,stations)
    if connector:
        stations = section_axial_reference_stations(chain,[*lower,connector])
        stations['short_connector'] = connector
    from drawing_section_bores import short_axial_step_witness

    stations['lower_bars'] = lower
    neck = short_axial_step_witness(chain,stations,walls)
    if neck:
        stations['short_bore_step'] = neck
    flange = read_terminal_flange(mcp,drawing_id,revision,source,chain,stations,walls)
    if flange:
        stations['terminal_flange'] = flange
    depth = read_right_counterbore_depth(mcp,drawing_id,revision,source,chain,walls,ocr)
    if depth:
        stations['right_counterbore_depth'] = depth
    return stations


def read_web_thickness(mcp, drawing_id, revision, source, chain, web, stations, ocr):
    from math import ceil, floor
    from drawing_web_thickness import web_thickness_proof

    if not web or not stations or not ocr or not source.get('sha256'):
        return None
    _, right = web['boundary_lines_px']
    face = max(chain['dimensions'],key=lambda row:row['nominal_mm_candidate'])['bar_px'][2]
    x0, y0 = max(0, right[0]-12), max(0, right[1]-25)
    x1, y1 = min(source['width'], face+9), min(source['height'], right[3]+1)
    if not (0 < x1-x0 and 0 < y1-y0 and (x1-x0)*(y1-y0)<=200000):
        return None
    regions = read_drawing_stroke_boxes(mcp,drawing_id,revision,[[x0,y0,x1-x0,y1-y0]],
                                        line_limit=64,stroke_metadata=True)
    proof = web_thickness_proof(chain,web,stations,regions,ocr.get('candidates',()))
    if not proof or proof['source_sha256']!=source['sha256']:
        return None
    dimension = proof['right_dimension']
    x,y,w,h = dimension['source_box']
    left,top = max(0,floor(x-4)), max(0,floor(y-4))
    right,bottom = min(source['width'],ceil(x+w+4)), min(source['height'],ceil(y+h+4))
    box = [left,top,right-left,bottom-top]
    try:
        reply = mcp.call('tools/call',{'name':'tflex_read_drawing_region_ocr','arguments':{
            'drawing_id':drawing_id,'revision':revision,'box':box,'engine':'tesseract','reading':'digits'}})
    except (RuntimeError,OSError):
        return None
    data = reply.get('structuredContent') or {}
    focused = data.get('ocr') or {}
    if (reply.get('isError') or data.get('status')!='succeeded' or focused.get('engine')!='tesseract' or
            (data.get('drawing_id'),data.get('revision'),data.get('box'),data.get('source_sha256'))!=
            (drawing_id,revision,box,source['sha256'])):
        return None
    values = [row['text'].strip().replace(',','.') for row in focused.get('candidates',()) if row.get('angle')==0]
    return {**proof,'focused_ocr_box':box} if values==[format(dimension['nominal_mm_candidate'],'g')] else None


def read_terminal_flange(mcp, drawing_id, revision, source, chain, stations, walls):
    from drawing_section_bores import terminal_flange_caps, terminal_flange_crops, terminal_flange_span

    if not source.get('sha256') or chain.get('role_review',{}).get('source_sha256')!=source['sha256']:
        return None
    end = [row for row in walls if row.get('side_in_pixels')=='at_max_pixel']
    if len(end)!=1:
        return None
    right_bore, = end
    span = terminal_flange_span(chain,stations)
    crops = terminal_flange_crops(chain,source,span,right_bore)
    if len(crops)!=2:
        return None
    regions = read_drawing_stroke_boxes(mcp,drawing_id,revision,crops,line_limit=32,stroke_metadata=True)
    proof = terminal_flange_caps(span,right_bore,crops,regions)
    return {**proof,'source_sha256':source['sha256']} if proof else None




def read_right_counterbore_depth(mcp, drawing_id, revision, source, chain, walls, ocr):
    from math import ceil,floor
    from drawing_section_depth import (right_depth_crop, rounded_right_depth_candidates,
                                       shoulder_corner_boxes, verify_rounded_right_depth)

    if not source.get('sha256') or chain.get('role_review',{}).get('source_sha256')!=source['sha256']:
        return None
    end = [row for row in walls if row.get('side_in_pixels')=='at_max_pixel']
    if len(end)!=1:
        return None
    bore, = end
    box = right_depth_crop(chain,source,bore)
    if not box:
        return None
    regions = read_drawing_stroke_boxes(mcp,drawing_id,revision,[box],line_limit=32,stroke_metadata=True)
    if len(regions)!=1:
        return None
    candidates = rounded_right_depth_candidates(chain,bore,regions[0],ocr.get('candidates',()))
    proofs = []
    for candidate in candidates:
        boxes = shoulder_corner_boxes(candidate,source)
        if len(boxes)!=2:
            continue
        corners = read_drawing_stroke_boxes(mcp,drawing_id,revision,boxes,stroke_metadata=True)
        proof = verify_rounded_right_depth(candidate,source,boxes,corners)
        if not proof:
            continue
        x,y,w,h = candidate['source_box']
        left,top = max(0,floor(x-4)),max(0,floor(y-4))
        right,bottom = min(source['width'],ceil(x+w+4)),min(source['height'],ceil(y+h+4))
        crop = [left,top,right-left,bottom-top]
        if _read_focused_dimension_digits(mcp,drawing_id,revision,source,crop)==candidate['nominal_mm_candidate']:
            proofs.append({**proof,'focused_ocr_box':crop,'diameter_candidate_id':bore['reading']['candidate_id']})
    return proofs[0] if len(proofs)==1 else None


def read_short_axial_connector(mcp, drawing_id, revision, source, chain, stations):
    from drawing_scale import focused_short_reference, short_reference_bar

    if not source.get('sha256') or not stations['stations'] or not stations['relative_chains'] or not any(
            tool.get('name')=='tflex_read_drawing_region_ocr' for tool in getattr(mcp,'tools',())):
        return None
    linked = [row['x_candidates_px'][0] for row in stations['stations']]
    pending = [row['x_candidates_px'][0] for group in stations['relative_chains'] for row in group['stations']]
    scale = chain['px_per_mm_estimated']
    candidates = sorted((abs(a-b),a,b) for a in linked for b in pending if 18<=abs(a-b)<=8*scale)
    if not candidates or len(candidates)>1 and candidates[0][0]==candidates[1][0]:
        return None
    _,anchor,unlinked = candidates[0]
    left,right = sorted((anchor,unlinked))
    side = 'right' if anchor==right else 'left'
    related = [row['bar_px'][1] for row in chain['dimensions']
               if any(abs(x-y)<=4 for x in row['bar_px'][::2] for y in (left,right))]
    if not related:
        return None
    level = max(related)
    x0,x1 = max(0,left-90),min(source['width'],right+110)
    y0,y1 = max(0,level-50),min(source['height'],level+115)
    if x1<=x0 or y1<=y0:
        return None
    regions = read_drawing_stroke_boxes(mcp,drawing_id,revision,[[x0,y0,x1-x0,y1-y0]],line_limit=32)
    reading = short_reference_bar(regions,(left,right),side)
    if not reading:
        return None
    box = reading['label_box']
    try:
        reply = mcp.call('tools/call',{'name':'tflex_read_drawing_region_ocr','arguments':{
            'drawing_id':drawing_id,'revision':revision,'box':box,'reading':'digits'}})
    except (OSError,RuntimeError):
        return None
    result = reply.get('structuredContent') or {}
    if (reply.get('isError') or result.get('status')!='succeeded'
            or (result.get('drawing_id'),result.get('revision'),result.get('box'))!=(drawing_id,revision,box)
            or result.get('source_sha256')!=source.get('sha256')
            or result.get('ocr',{}).get('verification_required') is not True):
        return None
    return focused_short_reference(reading,result['ocr'].get('candidates',()),scale)


def drawing_section_end_walls(mcp, drawing_id, revision, source, chain, ocr=None):
    from drawing_section_bores import section_end_wall_crops, section_end_wall_evidence, section_neck_candidate

    width, height = source.get('width'), source.get('height')
    if any(type(n) is not int or n <= 0 for n in (width, height)):
        return []
    windows = section_end_wall_crops(chain, width, height)
    if not windows or sum(box[2]*box[3] for box in windows) > 4000000:
        return []
    regions = read_drawing_stroke_boxes(mcp, drawing_id, revision, windows, line_limit=32)
    walls = section_end_wall_evidence(chain, windows, regions)
    if ocr:
        by_box = {tuple(region['box']):region for region in regions}
        for wall in walls:
            neck = section_neck_candidate(wall,by_box[tuple(wall['box'])],chain,ocr.get('candidates',()))
            if neck:
                wall['adjacent_short_step'] = neck
    return walls


def drawing_section_wall_sides(mcp, drawing_id, revision, source, walls):
    from drawing_section_bores import radial_hatch_kind

    height = source['height']
    for wall in walls:
        upper,lower = wall['walls_px']
        start,end = max(upper[0],lower[0])+2, min(upper[2],lower[2])-2
        strip_height = 13
        positions = (upper[1]-2-strip_height,upper[1]+2,lower[1]-2-strip_height,lower[1]+2)
        if end-start < 24 or lower[1]-upper[1] <= 2*(strip_height+2):
            continue
        if positions[0] < 0 or positions[-1]+strip_height > height:
            continue
        boxes = [[start,y,end-start,strip_height] for y in positions]
        regions = [
            region for offset in (0,2)
            for region in read_drawing_stroke_boxes(mcp,drawing_id,revision,boxes[offset:offset+2],include_circles=True)
        ]
        measured = {tuple(region['box']):region.get('parallel_diagonal_runs') for region in regions}
        counts = [measured.get(tuple(box)) for box in boxes]
        kind = radial_hatch_kind(counts)
        if kind:
            wall['radial_hatch'] = {'kind':kind,'boxes':boxes,'counts':counts}


def drawing_section_inner_intervals(mcp, drawing_id, revision, source, chain, ends, web):
    from drawing_section_bores import axial_inner_intervals, section_gap_wall_candidates

    inner = axial_inner_intervals(chain, ends, web)
    if not inner or len(ends)!=2 or not web:
        return inner
    top,bottom = ends[0]['walls_px'][0][1],ends[0]['walls_px'][1][1]
    axis = (top+bottom)/2
    margin = round((bottom-top)*.11)
    ymin,ymax = max(0,top-margin),min(source['height'],bottom+margin)
    gaps = sorted(inner['unsampled_axial_intervals_px'],key=lambda pair:pair[0]-pair[1])
    measured = []
    for start,end in gaps[:2]:
        if end-start < 60 or (end-start)*(ymax-ymin) > 1000000:
            continue
        boxes = [[start,ymin,end-start,ymax-ymin]]
        regions = read_drawing_stroke_boxes(mcp,drawing_id,revision,boxes,line_limit=32)
        if not regions:
            continue
        walls = section_gap_wall_candidates(regions[0],axis)
        drawing_section_wall_sides(mcp,drawing_id,revision,source,walls)
        bores = [wall for wall in walls if wall.get('radial_hatch',{}).get('kind')=='bore_wall']
        if len(bores)==1:
            measured.extend(bores)
    return (axial_inner_intervals(chain,ends,web,measured) or inner) if measured else inner


def drawing_section_exterior(mcp, drawing_id, revision, source, chain, ends):
    from drawing_section_bores import axial_exterior_intervals, section_exterior_windows, section_gap_wall_candidates

    windows = section_exterior_windows(chain,ends)
    if not windows or sum(box[2]*box[3] for box in windows)>4000000:
        return None
    top,bottom = ends[0]['walls_px'][0][1],ends[0]['walls_px'][1][1]
    axis = (top+bottom)/2
    minimum_span = max(row['walls_px'][1][1]-row['walls_px'][0][1] for row in ends)
    candidates = [candidate for region in read_drawing_stroke_boxes(mcp,drawing_id,revision,windows,line_limit=32)
                  for candidate in section_gap_wall_candidates(region,axis,minimum_span=minimum_span+4)]
    if candidates:
        drawing_section_wall_sides(mcp,drawing_id,revision,source,candidates)
    return axial_exterior_intervals(chain,candidates)




def drawing_end_hole_circle(mcp, drawing_id, revision, source, chain, views, ocr=None):
    from math import dist
    from drawing_end_hole_circle import end_view_hole_circle, symmetric_hole_search_windows
    from drawing_feature_evidence import drawing_circle_evidence

    if (not chain or not source.get('sha256') or chain.get('source_sha256')!=source['sha256']
            or chain.get('role_review',{}).get('source_sha256')!=source.get('sha256')):
        return None
    boxes = [view['box'] for view in views if view.get('role') in ('front','top','side')]
    if not boxes or sum(w*h for _,_,w,h in boxes)>4000000:
        return None
    regions = read_drawing_stroke_boxes(mcp,drawing_id,revision,boxes,include_circles=True)
    possible = [(region,end_view_hole_circle(drawing_circle_evidence([region],None),chain))
                for region in regions]
    measured = [(region,pattern) for region,pattern in possible if pattern]
    if len(measured)!=1:
        return None
    (region,pattern), = measured
    windows = symmetric_hole_search_windows(pattern,region['box'])
    if windows:
        extra = read_drawing_stroke_boxes(mcp,drawing_id,revision,windows,include_circles=True)
        for crop in extra:
            x,y,w,h = crop['box']
            center = (x+w/2,y+h/2)
            crop['circles'] = [circle for circle in crop.get('circles',())
                               if dist(circle['center_px'],center)<=5]
        refined = end_view_hole_circle(drawing_circle_evidence([region,*extra],None),chain)
        if refined and len(refined['holes_observed'])>len(pattern['holes_observed']):
            pattern = refined
    observed = {**pattern,'view_box':region['box']}
    label = find_pitch_arrow_evidence(mcp,drawing_id,revision,source,observed,
                                      chain['px_per_mm_estimated'],ocr)
    if label:
        observed['diameter_label_evidence'] = label
        outline = find_outline_arc_dimension(mcp,drawing_id,revision,source,observed,
                                              chain['px_per_mm_estimated'],label)
        if outline:
            observed['outer_arc_label_evidence'] = outline
            flat = find_end_view_flat_offset(mcp,drawing_id,revision,source,observed,chain['px_per_mm_estimated'],ocr)
            if flat:
                observed['flat_offset_evidence'] = flat
                from drawing_end_hole_circle import end_view_flat_join_observation, end_view_flat_join_rays
                joins = end_view_flat_join_rays(observed,source,chain['px_per_mm_estimated'])
                if joins:
                    traces = _read_passport_radial_traces(mcp,drawing_id,revision,source,joins['rays'])
                    proof = end_view_flat_join_observation(joins,traces)
                    if proof:
                        flat['joins'] = proof
            ears = find_end_view_ear_arcs(mcp,drawing_id,revision,source,observed,chain['px_per_mm_estimated'])
            if ears:
                observed['ear_arc_observations'] = ears
                transitions = find_end_view_transitions(mcp,drawing_id,revision,source,observed,chain['px_per_mm_estimated'])
                if transitions:
                    observed['ear_transition_observations'] = transitions
                caps = find_end_view_caps(mcp,drawing_id,revision,source,observed,chain['px_per_mm_estimated'])
                if caps:
                    observed['ear_cap_observations'] = caps
                    from drawing_flange_profile import measured_flange_profile
                    profile = measured_flange_profile(observed)
                    if profile:
                        observed['flange_profile_candidate'] = profile
        mounting = find_flange_mounting_diameter(mcp,drawing_id,revision,source,observed,chain,ocr)
        if mounting:
            observed['mounting_diameter_evidence'] = mounting
    return observed

def find_pitch_arrow_evidence(mcp, drawing_id, revision, source, pattern, scale, ocr):
    from drawing_radial_arrow import outward_arrow_band, pitch_arrow_request, pitch_label_windows

    name = 'tflex_read_drawing_radial_traces'
    if not ocr or not any(row.get('name')==name for row in getattr(mcp,'tools',())):
        return None
    marks = pitch_label_windows(pattern,ocr,source)
    if not marks:
        return None
    radius = pattern['pitch_diameter_mm_estimated']*scale/2
    boxes = [mark['box'] for mark in marks]
    regions = [region for start in range(0,len(boxes),3)
               for region in read_drawing_stroke_boxes(mcp,drawing_id,revision,boxes[start:start+3],
                                                       line_limit=32,stroke_metadata=True)]
    regions_by_box = {tuple(region['box']):region for region in regions}
    rays = [(mark,pitch_arrow_request(regions_by_box.get(tuple(mark['box']),{}),mark,
                                     pattern['center_px'],radius)) for mark in marks]
    rays = [(mark,ray) for mark,ray in rays if ray]
    if not rays:
        return None
    traces = _read_passport_radial_traces(mcp,drawing_id,revision,source,[ray for _,ray in rays])
    witnesses = []
    for (mark,ray),trace in zip(rays,traces):
        band = outward_arrow_band(trace.get('samples'))
        if not band or not band['tip_band_px'][0]-2<=radius<=band['tip_band_px'][1]+2:
            continue
        witnesses.append({'nominal_mm_candidate':mark['nominal_mm_candidate'],
            'ocr_candidate_id':mark['ocr_candidate_id'],'label_box':mark['label_box'],
            'leader_elbow_px':ray['toward_px'],'tip_band_px':band['tip_band_px'],
            'source_sha256':source['sha256'],'reviewed':False})
    return witnesses[0] if len(witnesses)==1 else None



def _read_passport_radial_traces(mcp, drawing_id, revision, source, rays):
    name = 'tflex_read_drawing_radial_traces'
    try:
        reply = mcp.call('tools/call',{'name':name,'arguments':{'drawing_id':drawing_id,
            'revision':revision,'traces':rays}})
    except (RuntimeError,OSError):
        return []
    result = reply.get('structuredContent') or {}
    traces = result.get('traces')
    if (reply.get('isError') or result.get('status')!='succeeded' or
            (result.get('drawing_id'),result.get('revision'),result.get('source_sha256'))!=
            (drawing_id,revision,source['sha256']) or not isinstance(traces,list) or
            len(traces)!=len(rays) or any(not isinstance(trace,dict) or
                any(trace.get(key)!=value for key,value in ray.items()) for ray,trace in zip(rays,traces))):
        return []
    return traces


def _read_focused_dimension_digits(mcp, drawing_id, revision, source, box):
    import re
    names = []
    for engine,reading in (('windows','text'),('tesseract','digits')):
        try:
            reply = mcp.call('tools/call',{'name':'tflex_read_drawing_region_ocr','arguments':{
                'drawing_id':drawing_id,'revision':revision,'box':box,'engine':engine,'reading':reading}})
        except (RuntimeError,OSError):
            return None
        result = reply.get('structuredContent') or {}
        data = result.get('ocr') or {}
        if (reply.get('isError') or result.get('status')!='succeeded' or
                (result.get('drawing_id'),result.get('revision'),result.get('box'))!=(drawing_id,revision,box) or
                data.get('engine')!=engine or
                (reading=='digits' and result.get('source_sha256')!=source['sha256'])):
            return None
        values = [row.get('text','').strip().replace(',','.') for row in data.get('candidates',())
                  if row.get('angle')==0]
        if len(values)!=1 or not re.fullmatch(r'\d{1,5}(?:\.\d{1,3})?',values[0]):
            return None
        names.append(float(values[0]))
    return names[0] if names[0]==names[1] else None


def find_outline_arc_dimension(mcp, drawing_id, revision, source, pattern, scale, reference):
    from drawing_radial_arrow import (peripheral_shelf_rays, peripheral_shelf_windows,
        radial_contour_witness, relative_glyph_similarity, shelf_label_boxes)

    if not any(row.get('name')=='tflex_read_drawing_region_ocr' for row in getattr(mcp,'tools',())):
        return None
    radius = pattern['pitch_diameter_mm_estimated']*scale/2
    windows = peripheral_shelf_windows(pattern,source,radius)
    if not windows:
        return None
    regions = read_drawing_stroke_boxes(mcp,drawing_id,revision,windows,line_limit=32,stroke_metadata=True)
    shelves = peripheral_shelf_rays(regions,pattern,radius)
    references = [shelf for shelf,ray in shelves if ray['toward_px']==reference['leader_elbow_px']]
    if len(references)!=1:
        return None
    template = shelf_label_boxes(references[0],source)
    if not template:
        return None
    candidates = []
    for index in range(0,len(shelves),4):
        batch = shelves[index:index+4]
        rays = [ray for _,ray in batch]
        traces = _read_passport_radial_traces(mcp,drawing_id,revision,source,rays)
        if not traces:
            return None
        for (shelf,ray),trace in zip(batch,traces):
            if ray['toward_px']==reference['leader_elbow_px']:
                continue
            contour = radial_contour_witness(trace,radius)
            boxes = shelf_label_boxes(shelf,source)
            if contour and boxes:
                candidates.append((ray,contour,boxes))
    if len(candidates)!=1:
        return None
    (ray,contour,(glyph,digits)), = candidates
    strokes = read_drawing_stroke_boxes(mcp,drawing_id,revision,[template[0],glyph],
                                        line_limit=32,stroke_metadata=True)
    masks = {tuple(row['box']):row.get('glyph_rows',[]) for row in strokes}
    similarity = relative_glyph_similarity(masks.get(tuple(template[0]),[]),masks.get(tuple(glyph),[]))
    if similarity<.75:
        return None
    label = _read_focused_dimension_digits(mcp,drawing_id,revision,source,digits)
    diameter = 2*contour['arc_radius_px_estimated']/scale
    if label is None or abs(label-diameter)>max(.5,diameter*.012):
        return None
    return {**contour,'outer_arc_diameter_mm_estimated':round(diameter,2),
            'nominal_mm_candidate':label,'leader_elbow_px':ray['toward_px'],
            'label_digits_box':digits,'diameter_glyph_box':glyph,
            'reference_ocr_candidate_id':reference['ocr_candidate_id'],
            'glyph_similarity':similarity,'source_sha256':source['sha256'],'reviewed':False}



def find_end_view_ear_arcs(mcp, drawing_id, revision, source, pattern, scale):
    from math import dist
    from drawing_end_hole_circle import end_view_ear_arc, end_view_ear_rays

    def sample(hole, offsets=(-30,0,30)):
        rays = end_view_ear_rays(pattern,hole,source,offsets=offsets)
        return _read_passport_radial_traces(mcp,drawing_id,revision,source,rays) if rays else []

    ears = []
    for hole in pattern['holes_observed']:
        traces = sample(hole)
        ear = end_view_ear_arc(traces,scale)
        if not ear:
            ear = end_view_ear_arc(traces+sample(hole,(-50,-15,15,50)),scale)
        if not ear:
            x,y = (round(number) for number in hole['center_px'])
            margin=round(max(hole['radii_px'])*2.3)
            a,b=max(0,x-margin),max(0,y-margin)
            r,s=min(source['width'],x+margin+1),min(source['height'],y+margin+1)
            regions = read_drawing_stroke_boxes(mcp,drawing_id,revision,[[a,b,r-a,s-b]],include_circles=True)
            centers = {tuple(circle['center_px']) for region in regions for circle in region.get('circles',())
                       if circle['exact_samples']>=32 and dist(circle['center_px'],hole['center_px'])<=3
                       and any(abs(radius-circle['radius_px'])<=2 for radius in hole['radii_px'])}
            if len(centers)==1 and (x,y) not in centers:
                ear = end_view_ear_arc(sample({**hole,'center_px':list(next(iter(centers)))}),scale)
        if ear:
            ears.append(ear)
    return ears


def find_end_view_transitions(mcp, drawing_id, revision, source, pattern, scale):
    from drawing_end_hole_circle import end_view_transition_observation, end_view_transition_rays

    proposals = end_view_transition_rays(pattern,source,scale)
    observations = []
    for index in range(0,len(proposals),4):
        batch = proposals[index:index+4]
        traces = _read_passport_radial_traces(mcp,drawing_id,revision,source,[item['trace'] for item in batch])
        for proposal,trace in zip(batch,traces):
            observation = end_view_transition_observation(proposal,trace,scale)
            if observation:
                observations.append(observation)
    return observations


def find_end_view_caps(mcp, drawing_id, revision, source, pattern, scale):
    from drawing_end_hole_circle import end_view_cap_observation, end_view_cap_rays

    caps=[]
    for candidate in end_view_cap_rays(pattern,source):
        traces=_read_passport_radial_traces(mcp,drawing_id,revision,source,candidate['rays'])
        proof=end_view_cap_observation(candidate,traces,scale)
        if proof:
            caps.append(proof)
    return caps


def find_end_view_flat_offset(mcp, drawing_id, revision, source, pattern, scale, ocr):
    from drawing_end_hole_circle import end_view_flat_bars, end_view_flat_nominal, end_view_flat_offset

    x,y,w,h = pattern['view_box']
    cx,cy = pattern['center_px']
    radius = pattern['central_ring_radius_px']
    margin=round(radius*1.13)
    upper,lower=round(cy)-margin,round(cy)+margin
    bands = [[x,y,w,upper-y],[x,lower,w,y+h-lower]]
    regions = read_drawing_stroke_boxes(mcp,drawing_id,revision,
        [box for box in bands if box[3]>=24],line_limit=64,stroke_metadata=True)
    bars = [bar for region in regions for bar in end_view_flat_bars(pattern,region)]
    if len(bars)!=1:
        return None
    center,level,edge = bars[0]
    start,end=sorted((round(cy),level))
    pad=round(radius*.55)
    top,bottom=max(y,start-pad),min(y+h,end+pad)
    left,right=max(x,edge-12),min(x+w,edge+13)
    roots = read_drawing_stroke_boxes(mcp,drawing_id,revision,[[left,top,right-left,bottom-top]],
                                      line_limit=32,stroke_metadata=True)
    if len(roots)!=1:
        return None
    result = end_view_flat_offset(pattern,bars[0],roots[0],scale)
    if not result:
        return None
    result.update(source_sha256=source['sha256'],view_box=pattern['view_box'],reviewed=False)
    a,b=sorted((center,edge))
    candidates=[row for row in (ocr or {}).get('candidates',()) if row.get('angle')==0
                and re.fullmatch(r'\d{1,5}(?:[.,]\d{1,3})?',row['text'].strip())
                and a+8<=row['box'][0] and row['box'][0]+row['box'][2]<=b-8
                and y<=row['box'][1]<=level-5 and row['box'][1]+row['box'][3]>=level-33]
    if not candidates:
        return result
    bounds=[row['box'] for row in candidates]
    bx=max(a+2,int(min(v[0] for v in bounds))-20)
    ex=min(b-2,int(max(v[0]+v[2] for v in bounds))+22)
    by=max(y,int(min(v[1] for v in bounds))-10)
    crop=[bx,by,ex-bx,min(y+h,level+3)-by]
    label = _read_focused_dimension_digits(mcp,drawing_id,revision,source,crop)
    result.update(end_view_flat_nominal(label,result),label_box=crop,
                  candidate_ids=[row['id'] for row in candidates])
    return result


def find_flange_mounting_diameter(mcp, drawing_id, revision, source, pattern, chain, ocr):
    from drawing_flange_mounting import decimal_mounting_marks, match_focused_mounting_diameter, mounting_diameter_bar

    paired = chain.get('paired_diameters',())
    if len(paired)!=1 or not ocr:
        return None
    _,top,bottom = paired[0]['bars_px'][0]
    marks = decimal_mounting_marks(pattern,chain,(top+bottom)/2,ocr.get('candidates',()))
    if not marks:
        return None
    regions = read_drawing_stroke_boxes(mcp,drawing_id,revision,[mark['box'] for mark in marks],
                                        line_limit=32,stroke_metadata=True)
    regions_by_box = {tuple(region['box']):region for region in regions}
    proofs = []
    for mark in marks:
        bar = mounting_diameter_bar(mark,regions_by_box.get(tuple(mark['box']),{}),chain['px_per_mm_estimated'])
        if not bar:
            continue
        name = 'tflex_read_drawing_region_ocr'
        try:
            reply = mcp.call('tools/call',{'name':name,'arguments':{'drawing_id':drawing_id,
                'revision':revision,'box':mark['box'],'engine':'windows','reading':'text'}})
        except (RuntimeError,OSError):
            return None
        result = reply.get('structuredContent') or {}
        data = result.get('ocr') or {}
        if (reply.get('isError') or result.get('status')!='succeeded' or
                (result.get('drawing_id'),result.get('revision'),result.get('box'))!=
                (drawing_id,revision,mark['box']) or data.get('engine')!='windows'):
            continue
        recognized = match_focused_mounting_diameter(mark,data.get('candidates',()))
        if recognized:
            face = max(chain['dimensions'],key=lambda row:row['nominal_mm_candidate'])['bar_px'][2]
            column,start,end = bar['bar_px']
            lead = round((end-start)*.70)
            root_box = [face-lead,start-8,column-face+lead+10,end-start+16]
            root = read_drawing_stroke_boxes(mcp,drawing_id,revision,[root_box],line_limit=32,stroke_metadata=True)
            if (len(root)!=1 or root[0].get('truncated') or not all(
                    any(abs(line[1]-level)<=2 and face-lead+2<=line[0]<=face+2 and line[2]>=column-3
                        for line in root[0].get('horizontal',())) for level in (start,end))):
                continue
        if recognized:
            proofs.append({**bar,'nominal_mm_candidate':mark['nominal_mm'],
                           'hole_count_observed':mark['hole_count_observed'],'centers_px':mark['centers_px'],
                           'misread_candidate_id':mark['candidate']['id'],'focused_box':recognized['box'],
                           'focused_text':recognized['text'],'source_sha256':source['sha256'],'reviewed':False})
    return proofs[0] if len(proofs)==1 else None


def attach_exterior_diameter_witnesses(mcp, drawing_id, revision, source, chain, intervals, ocr):
    from drawing_scale import exterior_section_dimension_mark, focused_exterior_section_diameter

    name = 'tflex_read_drawing_region_ocr'
    if not intervals or not ocr or not source.get('sha256') or not any(
            row.get('name')==name for row in getattr(mcp,'tools',())):
        return
    x,y,w,h = chain['section_box']
    left,_,right = max(chain['dimensions'],key=lambda row:row['nominal_mm_candidate'])['bar_px']
    for side,edge in (('left',left),('right',right)):
        index = side=='right'
        choices = [item for item in intervals['observations'] if abs(item['axial_interval_px'][index]-edge)<=4]
        if len(choices)!=1:
            continue
        item, = choices
        top,bottom = (row[1] for row in item['walls_px'])
        exterior = min(600,round(1.5*(bottom-top)))
        a,b = (edge-exterior,edge+49) if side=='left' else (edge-49,edge+exterior)
        a,b = max(x,a),min(x+w,b)
        c,d = max(y,top-22),min(y+h,bottom+22)
        if b<=a or d<=c:
            continue
        regions = read_drawing_stroke_boxes(mcp,drawing_id,revision,[[a,c,b-a,d-c]],line_limit=32)
        mark = exterior_section_dimension_mark(chain,item,regions,ocr.get('candidates',()),source,side)
        if not mark:
            continue
        box = mark['label_box']
        readings = {}
        for rotation in mark['rotations']:
            try:
                response = mcp.call('tools/call',{'name':name,'arguments':{'drawing_id':drawing_id,'revision':revision,
                    'box':box,'reading':'digits','rotation_deg':rotation}})
            except (RuntimeError,OSError):
                break
            result = response.get('structuredContent') or {}
            if (response.get('isError') or result.get('status')!='succeeded'
                    or (result.get('drawing_id'),result.get('revision'),result.get('box'))!=(drawing_id,revision,box)
                    or result.get('source_sha256')!=source['sha256']
                    or result.get('ocr',{}).get('verification_required') is not True):
                break
            proof = focused_exterior_section_diameter({**mark,'rotation_deg':rotation},
                                                       result['ocr'].get('candidates',()))
            if proof:
                readings.setdefault(proof['nominal_mm_candidate'],proof)
        else:
            if len(readings)==1:
                item.setdefault('diameter_witnesses',{})[side] = next(iter(readings.values()))

def drawing_section_web(mcp, drawing_id, revision, chain, ends):
    from drawing_section_bores import (section_web_boundaries, section_web_boundary_windows,
                                       section_web_comparison_windows, section_web_evidence)

    windows = section_web_boundary_windows(chain, ends)
    if not windows:
        return None
    regions = read_drawing_stroke_boxes(mcp, drawing_id, revision, windows, line_limit=32)
    boundaries = section_web_boundaries(windows, regions)
    comparisons = section_web_comparison_windows(boundaries)
    if not comparisons:
        return None
    hatch = read_drawing_stroke_boxes(mcp, drawing_id, revision, comparisons, include_circles=True)
    evidence = section_web_evidence(chain, boundaries, comparisons, hatch)
    if evidence:
        evidence['boundary_windows'] = windows
    return evidence


def compact_passport_ocr(ocr):
    """Shorten the model input while the original passport retains exact OCR records."""
    from math import floor, isfinite

    if not isinstance(ocr, dict) or not isinstance(ocr.get('candidates'), list) or len(ocr['candidates']) < 48:
        return None

    def outer_pixels(box):
        if (not isinstance(box,list) or len(box)!=4
                or not all(type(n) in (int,float) and isfinite(n) for n in box)
                or min(box[:2])<0 or min(box[2:])<=0):
            raise ValueError('Invalid OCR rectangle')
        x,y,w,h = box
        left,top = floor(x),floor(y)
        return [left,top,ceil(x+w)-left,ceil(y+h)-top]

    try:
        candidates = [
            [row['id'],row['text'],row['angle'],*outer_pixels(row['box'])]
            for row in ocr['candidates']
        ]
        packed = {**ocr,'candidates':candidates}
        if 'annotations' in ocr:
            packed['annotations'] = [
                [row['text'],row['candidate_ids'],*outer_pixels(row['box'])]
                for row in ocr['annotations']
            ]
    except (KeyError,TypeError,ValueError):
        return None
    return packed


def drawing_numeric_candidates(mcp, drawing_id, revision, source):
    name = 'tflex_read_drawing_dimension_candidates'
    tools = getattr(mcp,'tools',())
    if not isinstance(tools,(tuple,list)) or not any(tool.get('name')==name for tool in tools):
        return []
    width,height = source.get('width'),source.get('height')
    if type(width) is not int or type(height) is not int or min(width,height)<=0 or width*height>4000000:
        return []
    try:
        response=mcp.call('tools/call',{'name':name,'arguments':{'drawing_id':drawing_id,'revision':revision}})
    except (RuntimeError,OSError):
        return []
    data=response.get('structuredContent') or {}
    if (response.get('isError') or data.get('status')!='succeeded' or data.get('verification_required') is not True
            or (data.get('drawing_id'),data.get('revision'))!=(drawing_id,revision)):
        return []
    groups = []
    for candidate in data.get('candidates') or ():
        x,y,w,h = candidate['box']
        for group in groups:
            a,b,c,d = group['box']
            overlap = max(0,min(x+w,a+c)-max(x,a))*max(0,min(y+h,b+d)-max(y,b))
            if overlap >= .65*min(w*h,c*d):
                readings = group['readings']
                if len(readings)<4 and candidate['text'] not in {row['text'] for row in readings}:
                    readings.append(candidate)
                break
        else:
            # Keep scanning even when the display limit is reached. A later, weaker
            # reading at an already included location can still signal a conflict.
            if len(groups)<16:
                groups.append({'box':candidate['box'],'readings':[candidate]})
    return [{**group,'ambiguous':len(group['readings'])>1} for group in groups]


_OCR_DIMENSION = re.compile(r'([RØ]?)(\d{1,5}(?:[.,]\d{1,3})?)')


def _ocr_dimension(text):
    match=_OCR_DIMENSION.fullmatch(text.strip().upper().replace('⌀','Ø').replace(' ',''))
    return (match[1],float(match[2].replace(',','.'))) if match else None


def reread_ambiguous_dimensions(mcp, drawing_id, revision, source, groups, cancelled):
    """Recheck a small number of ambiguous labels. Keep disagreement unresolved."""
    reviewed=[]
    remaining=2
    for group in groups:
        reviewed.append(group)
        if not (remaining and group.get('ambiguous')) or cancelled.is_set():
            continue
        x,y,w,h=group['box']
        left,top=max(0,int(x)-3),max(0,int(y)-3)
        box=[left,top,min(source['width'],ceil(x+w)+3)-left,
                       min(source['height'],ceil(y+h)+3)-top]
        if min(box[2:])<=0 or max(box[2:])>96:
            continue
        angle=group['readings'][0].get('angle',0)
        rotation={90:-90,270:90,180:180}.get(angle)
        engine='tesseract' if rotation is not None else 'windows'
        args={'drawing_id':drawing_id,'revision':revision,'box':box,'engine':engine,'reading':'text'}
        if rotation is not None:
            args['rotation_deg']=rotation
        remaining-=1
        try:
            response=mcp.call('tools/call',{'name':'tflex_read_drawing_region_ocr','arguments':args})
        except (RuntimeError,OSError):
            continue
        result=response.get('structuredContent') or {}
        ocr=result.get('ocr') or {}
        if (response.get('isError') or result.get('status')!='succeeded'
                or (result.get('drawing_id'),result.get('revision'),result.get('box'))!=(drawing_id,revision,box)
                or ocr.get('engine')!=engine):
            continue
        candidates=ocr.get('candidates') or []
        reread=_ocr_dimension(candidates[0].get('text','')) if len(candidates)==1 else None
        if not reread:
            continue
        prefix,value=reread
        matches=[row for row in group['readings'] if (old:=_ocr_dimension(row['text']))
                 and old[1]==value and (not prefix or not old[0] or prefix==old[0])]
        if len(matches)==1:
            reading={**matches[0],'text':candidates[0]['text'] if prefix else matches[0]['text']}
            reviewed[-1]={**group,'ambiguous':False,'readings':[reading],
                          'ocr_reread':{'box':box,'engine':engine}}
    return reviewed


def prepare_drawing_input(mcp, prompt, images, directory, cancelled, *, text_only=False,
                          review='Авто', on_passport=None, on_event=None, compact_contours=False):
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
        # Vision-capable transports read the image themselves, including fast mode.
        # Text-only providers explicitly opt into the standalone recognizers.
        args['ocr_engine'] = 'auto' if text_only else 'model'
        if text_only:
            if review=='Быстро':
                args['tesseract_first'] = True
            else:
                args['detailed'] = True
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
        dimension_regions=drawing_dimension_regions(data['source'])
        if (not text_only and dimension_regions and len(data['candidates'])<12
                and review in ('Быстро','Авто') and len(fragments)<3 and image.is_file()):
            try:
                for path,box in save_dimension_views(image,directory/f'dimension-views-{index}',
                                                     dimension_regions,3-len(fragments)):
                    fragments.append(path)
                    regions.append({'image_index':len(originals)+len(fragments),'box':box})
            except OSError as error:
                if on_event:on_event(event('drawing_preview_unavailable',error=str(error)))
        for region in (() if regions else data['fragments']):
            # The full-resolution original is already attached at image_index=index.
            # Do not spend a crop slot on a second, downscaled whole-sheet image.
            if region.get('kind')=='sheet':
                continue
            number = region.get('image_number')
            if number is None or len(fragments) == 3:
                continue
            file = directory / f'fragment-{len(fragments)+1}.png'
            file.write_bytes(base64.b64decode(pictures[number-1], validate=True))
            fragments.append(file)
            regions.append({'image_index': len(originals)+len(fragments), 'box': region['box']})
        sheet = {'image_index': None if text_only else index, 'source': data['source'],
                 'drawing_id': data['drawing_id'], 'revision': data['revision'],
                 'ocr': data['candidates'], 'ocr_engine': data.get('engine'),
                 'ocr_warning': data.get('ocr_warning'), 'fragments': regions}
        if not text_only and data.get('model_task'):
            sheet['model_task']=data['model_task']
        if data.get('reading_mode'):
            sheet['reading_mode']=data['reading_mode']
        if dimension_regions:
            sheet['dimension_regions']=dimension_regions
        if text_only and review!='Быстро' and not cancelled.is_set():
            strokes = drawing_stroke_evidence(mcp,data['drawing_id'],data['revision'],data['source'])
            if strokes:
                sheet['raster_strokes_px'] = strokes
        if compact_contours and not cancelled.is_set():
            from drawing_feature_evidence import drawing_circle_evidence
            strokes=drawing_stroke_evidence(mcp,data['drawing_id'],data['revision'],data['source'],
                                            include_circles=True)
            contours=[]
            detected=drawing_circle_evidence(strokes,{'candidates':data['candidates']})
            for region in strokes:
                lines={axis:sorted(region[axis],key=lambda line:abs(line[0]-line[2])+abs(line[1]-line[3]),
                                   reverse=True)[:3] for axis in ('horizontal','vertical')}
                contours.append({'box':region['box'],**lines})
            # Overlapping raster crops can include the same hole. Keep it in the tightest owning region.
            tightest_first=sorted(contours,key=lambda contour:contour['box'][2]*contour['box'][3])
            for circle in detected:
                cx,cy=circle['center_px']
                for contour in tightest_first:
                    x,y,w,h=contour['box']
                    if x<=cx<x+w and y<=cy<y+h:
                        contour.setdefault('circles',[]).append(circle)
                        break
            if contours:
                sheet['raster_contours_px']=contours
        annotations = data.get('annotations') or []
        if annotations:
            sheet['ocr_annotations'] = annotations[:32]
        coordinate_labels = split_coordinate_labels(data['candidates'])
        if coordinate_labels:
            sheet['ocr_coordinate_labels'] = coordinate_labels
        sheets.append(sheet)
    if cancelled.is_set():
        raise RuntimeError('Подготовка паспорта остановлена.')
    if not sheets:
        return prompt, originals
    prompt += ('\nПаспорта приложенных листов уже подготовлены локально. Координаты OCR и фрагментов относятся '
               'к оригиналу [x,y,ширина,высота]. Индексы изображений начинаются с 1. '
               'Для записи передай drawing_id и копируй revision из записи ниже в expected_revision. '
               'Новую редакцию присвоит мост и сохранит исходные ID OCR. '
               'В параметрах ссылайся только на точные ID относящихся к ним кандидатов. '
               'Координаты OCR в пикселях показывают расположение надписей на листе. '
               'Не переводи их в размеры детали. Не создавай дубликат паспорта.\n'
               + json.dumps(sheets, ensure_ascii=False, separators=(',', ':')))
    prompt += ('\nСначала сопоставь виды и разрезы, общие оси, симметрию, базы и размерные цепочки. '
               'Для каждого отсутствующего размера попробуй вывести единственное значение из уже прочитанных. '
               'Запиши его со status="derived" и расчётом в note. Перечитывай только спорные участки. '
               'Материал, штамп и требования оформления при построении 3D уточнения не требуют.')
    if any(sheet['source'].get('layout_candidates') for sheet in sheets):
        prompt += ('\nsource.layout_candidates содержит рамки связанных штрихов листа в пикселях. '
                   'Это возможные области видов: несколько отдельных рамок могут относиться к одному виду, '
                   'например отверстия внутри внешнего контура. Сопоставь рамки по вложенности, подписям '
                   'и доступному изображению или описанию. По одной рамке вид и размеры не подтверждай.')
    if compact_contours:
        prompt += ('\nДля каждой надписи запиши её вид и признак, на который указывает размерная линия. '
                   'У соосных окружностей различай наружный размер и внутренние проходы по разрезу. '
                   'Повторяющиеся отверстия запиши группой с количеством, диаметром, центрами, сквозностью или глубиной. '
                   'Для паза различай профиль, ось, глубину и выход каждого конца по видам. '
                   'Если на листе видно основание со скруглёнными углами, запиши base.shape=rounded_rectangle '
                   'и L/W/толщину/радиус в length, width, thickness, radius. Для симметричной схемы допустимо '
                   'указать centered_xy_bottom_z с объяснением выбора начала. '
                   'Четыре сквозных отверстия в центрах угловых скруглений — отдельный признак mounts '
                   'с pattern=four_rounded_corner_centers_through_z, diameter, center_x, center_y. '
                   'При подтверждённой соосности их координаты от центра равны length/2−radius и width/2−radius. '
                   'Применяй эти обозначения, только если геометрия подтверждается видами.')
    if any('raster_contours_px' in sheet for sheet in sheets):
        prompt += ('\nraster_contours_px — краткие линии и группы окружностей в рамках листа, всё в пикселях. '
                   'nearby_ocr_ids означает близость на листе. Назначение надписи подтверждай по выноске, '
                   'виду и разрезу. Пиксели не задают номиналы, а совпадение центров не определяет вид элемента.')
    if any('raster_strokes_px' in sheet for sheet in sheets):
        prompt += ('\nraster_strokes_px содержит прямые [x1,y1,x2,y2] в пикселях оригинала. '
                   'Используй их вместе с надписями для различения областей и простых контуров. '
                   'Линии могут принадлежать размерам, рамке или штриховке. Контур, привязку размера и '
                   'его номинал подтверждай независимыми признаками.')
    if any('ocr_annotations' in sheet for sheet in sheets):
        prompt += ('\nocr_annotations содержит строки OCR вокруг чисел, включая обозначения размеров и осей. '
                   'Сверь число и его назначение с текстом строки. Исходные candidate_ids остаются прежними.')
    if any('ocr_coordinate_labels' in sheet for sheet in sheets):
        prompt += ('\nocr_coordinate_labels соединяет части распознанных координатных подписей. '
                   'Используй оба исходных candidate_ids при ссылке на пару. '
                   'Пара остаётся кандидатом и сама по себе не задаёт габарит или тип элемента.')
    if not text_only:
        prompt += ('\nVision-first: прочитай исходный лист и фрагменты самостоятельно, составь полный паспорт. '
                   'Отдельный OCR по умолчанию не запускается. Для мелких надписей, стрелок и опор '
                   'используй tflex_ocr_with_model; сохрани чтения через tflex_ocr_commit с box, kind и role. '
                   'Полный текст обозначения и source_box сохраняй в пикселях оригинала. '
                   'Перечисли независимые passport.source_requirements, свяжи requirement_ids с параметрами. '
                   'Не путай size, location, equidistant, reference, count и note. '
                   'Перед CAD сохрани тот же паспорт и проверь требования, размерные цепи и полноту. '
                   'Нечитаемое оставь ambiguous/gaps. Отдельный OCR — только при необходимости как второе мнение.')
    else:
        prompt += ('\nПроверь размерные цепочки по всем видам и разрезам: над, под, слева и справа от контура. '
               'В dimension_regions поле view_box ограничивает штрихи вида, а label_box включает внешние надписи. '
               'Для обзора вида используй label_box. Для сомнительной надписи вырежи только саму надпись, '
               'выпрями её, прямые числа перечитай с reading=digits. Обозначения Ø, R, резьбы и допуски '
               'читай целиком в текстовом режиме. Проверяй габариты в каждом направлении по той размерной линии, '
               'которая относится к нужному элементу. Пустой OCR означает, что движок не распознал надпись. '
               'Сверь видимое значение по изображению, если оно передано, либо перечитай область. '
               'Не превращай отдельный обрезанный разряд или значение другой оси в габарит.')
    if text_only:
        prompt += ('\nВ этом сеансе изображения не передаются. OCR даёт кандидатов. '
                   'Для критичных размеров сначала сверь связи между видами. Если осталась неопределённость и допущения не разрешены, запроси подтверждение критичных размеров. '
                   'Сначала сохрани черновую редакцию с установленными видами и номиналами. '
                   'Перечитывай только надписи, от которых зависит построение. Передай нужные области в одном ответе с вызовами OCR. '
                   'Для одного спорного числа можно перечитать небольшой горизонтальный фрагмент с reading=digits. '
                   'Передай область из координат OCR и выбери другой движок, если первый результат неоднозначен. '
                   'При расхождении сохрани неопределённость. Не вызывай инструменты с изображениями.')
    if review=='Подробно' and not text_only:
        prompt += ('\nСверь паспорт с полным листом и локальными фрагментами. Проверь каждый вид, '
                   'допуски и пропущенные элементы через tflex_drawing_passport_fragments, '
                   'запиши спорные пункты и следуй правилам допущений задачи.')
    return prompt, [] if text_only else originals + fragments
