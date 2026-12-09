"""Observe a circular fastener pattern on a raster end view using section scale."""

from math import atan2, ceil, degrees, dist, floor, isfinite
from statistics import median


def end_view_hole_circle(circles, section):
    if not section or section.get('role_review',{}).get('geometry_role')!='axial_section':
        return None
    scale = section['px_per_mm_estimated']
    if not isinstance(scale,(int,float)) or not isfinite(scale) or scale<=0:
        return None
    diameters = {row['nominal_mm_candidate'] for row in section.get('paired_diameters',())}
    if len(diameters)!=1:
        return None
    diameter, = diameters
    ring_radius = scale*diameter/2
    anchors = [circle for circle in circles if len(circle['radii_px'])>=2 and
               sum(abs(radius-ring_radius)<=.025*ring_radius for radius in circle['radii_px'])==1]
    if len(anchors)!=1:
        return None
    anchor, = anchors
    center = anchor['center_px']
    largest_ring = max(anchor['radii_px'])
    holes = sorted((dist(center,circle['center_px']),circle['center_px'],circle['radii_px']) for circle in circles
                   if dist(center,circle['center_px'])>largest_ring+min(circle['radii_px'])
                   and ring_radius*.075<=min(circle['radii_px'])<=ring_radius*.3)
    clusters = []
    for radius,point,radii in holes:
        if not clusters or radius-clusters[-1][0][0]>max(3,.015*radius):
            clusters.append([])
        clusters[-1].append((radius,point,radii))
    candidates = [cluster for cluster in clusters if len(cluster)>=3]
    if len(candidates)!=1:
        return None
    cluster, = candidates
    supported = [{'center_px':point,'radii_px':radii,
                  'angle_deg_from_right':round(degrees(atan2(center[1]-point[1],point[0]-center[0]))%360,2)}
                 for _,point,radii in cluster]
    central_ring = next(radius for radius in anchor['radii_px'] if abs(radius-ring_radius)<=.025*ring_radius)
    return {'center_px':center,'section_diameter_mm':diameter,'central_ring_radius_px':central_ring,
            'pitch_diameter_mm_estimated':round(2*median(radius for radius,_,_ in cluster)/scale,2),
            'holes_observed':supported,'reviewed':False}


def symmetric_hole_search_windows(pattern, box):
    """Use reflections only to choose crops. A proposed center is never returned as a hole."""
    center_x,center_y = pattern['center_px']
    left,top,width,height = box
    right,bottom = left+width,top+height
    seen = [row['center_px'] for row in pattern['holes_observed']]
    windows = []
    for row in pattern['holes_observed']:
        x,y = row['center_px']
        margin = ceil(max(row['radii_px'])*1.65)
        for u,v in ((x,2*center_y-y),(2*center_x-x,y)):
            if any(dist((u,v),old)<=5 for old in seen):
                continue
            area = [floor(u)-margin,floor(v)-margin,2*margin+2,2*margin+2]
            a,b,w,h = area
            if a<left or a+w>right or b<top or b+h>bottom:
                continue
            windows.append(area)
            seen.append((u,v))
            if len(windows)==4:
                return windows
    return windows


def measured_end_view_id(record, draft, pattern):
    """Pick exactly the end view corroborated by both measured geometry and its labels."""
    if not pattern:
        return None
    source_hash = record.get('source',{}).get('sha256')
    section = record.get('section_evidence') or {}
    role = section.get('role_review') or {}
    pitch = pattern.get('diameter_label_evidence') or {}
    arc = pattern.get('outer_arc_label_evidence') or {}
    if (not isinstance(source_hash,str) or len(source_hash)!=64 or
            any(c not in '0123456789abcdef' for c in source_hash) or
            any(item.get('source_sha256')!=source_hash for item in (section,role,pitch,arc)) or
            role.get('geometry_role')!='axial_section' or role.get('box')!=section.get('section_box') or
            not pitch.get('ocr_candidate_id') or arc.get('reference_ocr_candidate_id')!=pitch['ocr_candidate_id']
            or not pitch.get('leader_elbow_px') or not arc.get('leader_elbow_px')
            or pitch['leader_elbow_px']==arc['leader_elbow_px']):
        return None
    views = draft['passport']['views']
    end_box, section_box = pattern['view_box'],role['box']
    matched = [view for view in views if view['kind']=='view' and view['box']==end_box]
    if (len(matched)!=1 or sum(view['box']==end_box for view in views)!=1 or
            sum(view['kind']=='section' and view['id']==role['view_id'] and view['box']==section_box
                for view in views)!=1):
        return None
    x,y,w,h = end_box
    sx,sy,sw,sh = section_box
    if min(x+w,sx+sw)>max(x,sx) and min(y+h,sy+sh)>max(y,sy):
        return None

    scale = section['px_per_mm_estimated']
    radius = pattern['central_ring_radius_px']
    cx,cy = pattern['center_px']
    if (not x<=cx-radius<cx+radius<=x+w or not y<=cy-radius<cy+radius<=y+h or
            abs(2*radius/scale-pattern['section_diameter_mm'])>.025*pattern['section_diameter_mm']):
        return None
    pitch_radius = pattern['pitch_diameter_mm_estimated']*scale/2
    if (abs(2*pitch_radius/scale-pitch['nominal_mm_candidate'])>max(.35,pitch['nominal_mm_candidate']*.012)
            or abs(arc['arc_radius_px_estimated']-pitch_radius)<=max(5,pitch_radius*.018)):
        return None
    centers = {tuple(row['center_px']) for row in pattern['holes_observed']}
    if (len(centers)<4 or len({int(degrees(atan2(cy-b,a-cx))%360//90) for a,b in centers})<3 or
            any(not x<=a<=x+w or not y<=b<=y+h or abs(dist((a,b),(cx,cy))-pitch_radius)>max(4,.02*pitch_radius)
                for a,b in centers)):
        return None
    return matched[0]['id']
