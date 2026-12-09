"""Recognize a candidate bracket structure from independent raster features."""

from itertools import combinations
from math import ceil, floor, hypot


def bracket_channel_window(extent, rounded, scale, step):
    if (extent.get('axis')!='X' or rounded.get('outward')!=-1
            or step.get('depth_axis_px')!='Y' or 'throat_diameter_witness' not in step
            or 'counterbore_diameter_witness' not in step):
        return None
    transverse=extent.get('transverse_extent') or {}
    heights=extent.get('section_heights') or {}
    if (transverse.get('axis')!='Y' or len(transverse.get('ear_centers_px',()))!=2
            or not all(key in heights for key in ('base_height','overall_height'))):
        return None
    centers=[rounded['center_px'],extent['rim_center_px'],*transverse['ear_centers_px']]
    circles=scale['circles']
    if len(circles)!=4:
        return None
    by_center=[]
    for center,count in zip(centers,(1,2,1,1)):
        near=[row for row in circles if hypot(*(a-b for a,b in zip(center,row['center_px'])))<=3]
        if len(near)!=1 or len(near[0]['diameters_mm_estimated'])!=count:
            return None
        by_center.append(near[0])
    if len({tuple(row['center_px']) for row in by_center})!=4:
        return None
    base=heights['base_height']['bar_px']
    overall=heights['overall_height']['bar_px']
    if abs(base[2]-overall[2])>2 or base[1]<=overall[1]+20 or base[2]-base[1]<=25:
        return None
    section_x,_,section_width,_=step['section_box_px']
    right=step['axis_in_section_px']
    left=right-(centers[1][0]-centers[0][0])
    if right-left<40 or left<section_x+10 or right>section_x+section_width-10:
        return None
    x,y=max(section_x,floor(left-14)),base[1]+5
    x1,y1=min(section_x+section_width,ceil(right+8)),base[2]-4
    return {'box':[x,y,x1-x,y1-y],'section_centers_px':[left,right],'base_bar_px':base,
            'left_bore_diameter_mm_estimated':by_center[0]['diameters_mm_estimated'][0],
            'mount_bore_diameters_mm_estimated':[row['diameters_mm_estimated'][0] for row in by_center[2:]]}


def bracket_channel_section(window, region, step, factor):
    if region.get('truncated'):
        return None
    left,right=window['section_centers_px']
    _,base_top,bottom=window['base_bar_px']
    left_bore=window['left_bore_diameter_mm_estimated']*factor/2
    right_bore=step['throat_diameter_witness']['nominal_mm_candidate']*factor/2
    long_lines=[line for line in region.get('horizontal',()) if (
        left+left_bore*.5<=line[0]<=left+left_bore+4
        and right-right_bore-4<=line[2]<=right-right_bore*.25
        and base_top+8<=line[1]<=bottom-8 and line[2]-line[0]>=(right-left)*.5)]
    found=set()
    for upper,lower in combinations(sorted(long_lines,key=lambda line:line[1]),2):
        x0,y0,x1,_=upper
        a,y1,b,_=lower
        if abs(x0-a)>3 or abs(x1-b)>3 or not 14<=y1-y0<bottom-base_top-10:
            continue
        if all(any(abs(x-end)<=4 and abs(start-y0)<=4 and abs(stop-y1)<=4
                   for x,start,_,stop in region.get('vertical',())) for end in (x0,x1)):
            found.add((x0,y0,x1,y1))
    if len(found)!=1:
        return None
    x0,y0,x1,y1=found.pop()
    return {**window,'channel_section_px':[x0,y0,x1,y1],
            'height_mm_estimated':round((y1-y0)/factor,2),
            'floor_height_mm_estimated':round((bottom-y1)/factor,2),'reviewed':False}


def retain_measured_arm_width(part, context):
    """Keep a bounded estimate when the flange label was assigned to the arm rails."""
    outline=context.get('raster_outline_extent') or {}
    rounded=context.get('raster_rounded_ends') or ()
    if not outline.get('bracket_channel_section') or len(rounded)!=1 or not isinstance(part,dict):
        return False
    features,requirements=part.get('features'),part.get('source_requirements')
    if not isinstance(features,list) or not isinstance(requirements,list):
        return False
    flange=outline['flange_width']
    end,=rounded
    scale=context['raster_circle_scale']['px_per_mm']
    estimate=round(2*end['radius_from_rails_px']/scale,2)
    for feature in features:
        if not isinstance(feature,dict) or feature.get('i')!='arm' or not isinstance(feature.get('p'),list):
            continue
        for row in feature['p']:
            if (not isinstance(row,dict) or row.get('k')!='arm_width'
                    or row.get('v') not in (None,flange['nominal_width_mm_candidate'])):
                continue
            evidence=row.get('e')
            linked=[req for req in requirements if isinstance(req,dict) and req.get('f')=='arm' and req.get('k')=='arm_width']
            boxes=[evidence.get('b') if isinstance(evidence,dict) else None,*(req.get('b') for req in linked)]
            def is_flange_mark(box):
                return (isinstance(box,list) and len(box)==4 and all(type(x) in (int,float) for x in box)
                        and all(abs(x-y)<=1 for x,y in zip(box,flange['source_box'])))
            if not any(map(is_flange_mark,boxes)):
                continue
            if any(req.get('v') is not None and req.get('b') is not None and not is_flange_mark(req['b']) for req in linked):
                continue
            row.update(s='estimated',v=estimate,e={'s':'raster_rounded_ends','u':'mm','q':'length',
                        'b':end['view_box'],'n':'Обмер между касательными основания. Отметка ширины фланца относится к другому элементу.'})
            for req in linked:
                req.update(v=estimate,b=end['view_box'],d='Ширина основания по двум параллельным касательным на виде сверху.')
            return True
    return False


def retain_read_arm_height(part, context):
    """Attach a proven base-height mark to the declared arm height."""
    outline=context.get('raster_outline_extent') or {}
    height=(outline.get('section_heights') or {}).get('base_height')
    if not isinstance(part,dict) or not outline.get('bracket_channel_section') or not height:
        return False
    features,requirements=part.get('features'),part.get('source_requirements')
    if not isinstance(features,list) or not isinstance(requirements,list):
        return False
    value,box=height['nominal_mm_candidate'],height['source_box']
    for feature in features:
        if not isinstance(feature,dict) or feature.get('i')!='arm' or not isinstance(feature.get('p'),list):
            continue
        for row in feature['p']:
            if not isinstance(row,dict) or row.get('k')!='lower_arm_height' or row.get('v') is not None:
                continue
            linked=[req for req in requirements if isinstance(req,dict)
                    and req.get('f')=='arm' and req.get('k')=='lower_arm_height']
            if any(req.get('v') not in (None,value) for req in linked):
                continue
            row.update(v=value,s='confirmed',e={'s':'raster_outline_extent.section_heights.base_height',
                       'u':'mm','q':'length','b':box,'n':'Подпись высоты привязана к наружным граням основания.'})
            for req in linked:
                req.update(v=value,b=box,d='Высота основания по обозначенной размерной линии.')
            return True
    return False
