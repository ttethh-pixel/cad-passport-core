"""Measure the 45° chamfer annotation in a vector PDF from the angle probe.

Supply the PDF exported immediately before adding the dimension when available.
Without it, the script recognizes the stroke font emitted by the two historical
PDF exports for this fixture. All coordinates are physical sheet millimeters.
"""

import argparse
from collections import Counter
import json
import math
import sys

import pdfplumber


MM_PER_POINT = 25.4 / 72
POSITION_TOLERANCE_MM = 0.015
ANGLE_TOLERANCE_DEG = 0.15
FIXTURE_TEXT_PATH_LENGTHS = [2, 3, 4, 9, 14, 14]


def polar(point, center):
    return math.degrees(math.atan2(point[1] - center[1], point[0] - center[0])) % 360


def signed_angle(start, end):
    return (end - start + 180) % 360 - 180


def paths_in_section(filename, center):
    with pdfplumber.open(filename) as pdf:
        if len(pdf.pages) != 1 or pdf.pages[0].rotation or pdf.pages[0].images:
            raise ValueError('Expected one unrotated vector page')
        page = pdf.pages[0]

        def sheet(point):
            return (round((point[0] - page.bbox[0]) * MM_PER_POINT, 5),
                    round((page.bbox[3] - point[1]) * MM_PER_POINT, 5))

        def region(points):
            return points and all(math.dist(point, center) < 60 for point in points)

        paths = []
        for line in page.lines:
            points = tuple(map(sheet, line['pts']))
            if region(points):
                paths.append((line['linewidth'], False, points))
        for curve in page.curves:
            commands = curve['path']
            if not commands or commands[0][0] != 'm' or any(c[0] not in ('l', 'h') for c in commands[1:]):
                continue
            points = tuple(sheet(point) for command in commands for point in command[1:])
            if region(points):
                paths.append((curve['linewidth'], curve['fill'], points))
        return (page.width, page.height), paths


def segments(paths):
    return [(start, end) for _, _, points in paths for start, end in zip(points, points[1:])]


def cross(first, second):
    return first[0] * second[1] - first[1] * second[0]


def delta(start, end):
    return end[0] - start[0], end[1] - start[1]


def intersection(first, second):
    a, b = first
    c, d = second
    ab, cd = delta(a, b), delta(c, d)
    denom = cross(ab, cd)
    if abs(denom) < 1e-9:
        return None
    t = cross(delta(a, c), cd) / denom
    u = cross(delta(a, c), ab) / denom
    if -1e-5 <= t <= 1 + 1e-5 and -1e-5 <= u <= 1 + 1e-5:
        return round(a[0] + t * ab[0], 3), round(a[1] + t * ab[1], 3)
    return None


def segment_crossings(first, second):
    return sorted({point for a in first for b in second if (point := intersection(a, b)) is not None})


def arc_record(path, center):
    points = path[2]
    angles = [polar(point, center) for point in points]
    sweep = sum(signed_angle(a, b) for a, b in zip(angles, angles[1:]))
    return {'start_deg': angles[0], 'end_deg': angles[-1], 'sweep_deg': sweep}


def arrow_tip(path):
    points = set(path[2])
    centroid = tuple(sum(values) / len(points) for values in zip(*points))
    return max(points, key=lambda point: math.dist(point, centroid))


def text_paths(paths, arcs, arrows, center, compared):
    if compared:
        return [entry for entry in paths if entry not in arcs and entry not in arrows and
                not (len(entry[2]) == 2 and min(math.dist(center, p) for p in entry[2]) <= POSITION_TOLERANCE_MM)]

    for index, entry in enumerate(paths):
        if entry not in arcs or index < 5:
            continue
        glyphs = paths[index - 5:index]
        if sorted(len(glyph[2]) for glyph in glyphs) != FIXTURE_TEXT_PATH_LENGTHS[1:]:
            continue
        anchor = glyphs[0][2][0]
        crossbar = [line for line in paths if len(line[2]) == 2 and
                    all(math.dist(point, anchor) < 2 for point in line[2])]
        if len(crossbar) == 1:
            return [*glyphs, *crossbar]
    return []


def measure(filename, baseline, center, radius, ray_pair):
    size, paths = paths_in_section(filename, center)
    backgrounds = paths
    if baseline:
        baseline_size, backgrounds = paths_in_section(baseline, center)
        missing = Counter(backgrounds) - Counter(paths)
        if size != baseline_size or missing:
            raise ValueError('Baseline sheet geometry changed in the section region')
        paths = list((Counter(paths) - Counter(backgrounds)).elements())

    def on_circle(point):
        return abs(math.dist(point, center) - radius) <= POSITION_TOLERANCE_MM

    arcs = [entry for entry in paths if not entry[1] and len(entry[2]) >= 5 and all(map(on_circle, entry[2]))]
    arrows = [entry for entry in paths if entry[1] and 3 <= len(entry[2]) <= 5 and
              any(on_circle(point) for point in entry[2])]
    tips = [arrow_tip(path) for path in arrows]
    if not arcs or len(tips) != 2 or not all(map(on_circle, tips)):
        raise ValueError('Could not isolate the concentric arcs and two arrow tips')

    start, end = ray_pair
    sweep = (end - start) % 360
    ordered_tips = sorted(tips, key=lambda point: abs(signed_angle(start, polar(point, center))))
    tip_angles = [polar(point, center) for point in ordered_tips]
    observed_sweep = (tip_angles[1] - tip_angles[0]) % 360
    if any(abs(signed_angle(ray, tip)) > ANGLE_TOLERANCE_DEG for ray, tip in zip(ray_pair, tip_angles)):
        raise ValueError('Arrow tips do not match the specified bevel and datum rays')

    def within_sector(point):
        offset = signed_angle(start, polar(point, center))
        return -ANGLE_TOLERANCE_DEG <= offset <= sweep + ANGLE_TOLERANCE_DEG

    continuations = [arc for arc in arcs if not all(map(within_sector, arc[2]))]
    continuation_endpoints = [polar(point, center) for arc in continuations for point in (arc[2][0], arc[2][-1])
                              if not within_sector(point)]
    glyphs = text_paths(paths, arcs, arrows, center, baseline is not None)
    if sorted(len(entry[2]) for entry in glyphs) != FIXTURE_TEXT_PATH_LENGTHS:
        raise ValueError('Could not identify the 45° stroke paths in this export')
    text_points = [point for _, _, points in glyphs for point in points]
    text_bounds = [min(p[0] for p in text_points), min(p[1] for p in text_points),
                   max(p[0] for p in text_points), max(p[1] for p in text_points)]
    text_midpoint = ((text_bounds[0] + text_bounds[2]) / 2, (text_bounds[1] + text_bounds[3]) / 2)

    outline = [entry for entry in backgrounds if entry[0] * MM_PER_POINT > 0.4 and len(entry[2]) == 2]
    if len(outline) != 5:
        raise ValueError('Expected the five thick straight outline paths of the chamfer section')
    arc_crossings = segment_crossings(segments(arcs), segments(outline))
    text_crossings = segment_crossings(segments(glyphs), segments(outline))
    text_in_sector = all(map(within_sector, text_points))
    clear = not continuations and not arc_crossings and not text_crossings and text_in_sector
    return {'pdf': str(filename), 'baseline_pdf': baseline, 'vertex_mm': center, 'radius_mm': radius,
            'arrow_tips_mm': ordered_tips, 'arrow_angles_deg': tip_angles, 'angle_deg': observed_sweep,
            'arcs': [arc_record(arc, center) for arc in arcs],
            'continuation_endpoints_deg': continuation_endpoints, 'text_bounds_mm': text_bounds,
            'text_midpoint_deg': polar(text_midpoint, center), 'text_inside_sector': text_in_sector,
            'arc_outline_crossings_mm': arc_crossings, 'text_outline_crossings_mm': text_crossings,
            'sector_and_outline_check_passed': clear}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('pdf', help='Built or reopened vector PDF with the 45° annotation')
    parser.add_argument('--baseline', help='Baseline vector PDF exported before adding the angular dimension')
    parser.add_argument('--vertex-mm', type=float, nargs=2, default=(104, 158))
    parser.add_argument('--radius-mm', type=float, default=34)
    parser.add_argument('--rays-deg', type=float, nargs=2, default=(90, 135))
    parser.add_argument('--require-clear', action='store_true', help='Fail if arc or text is outside the sector or crosses the outline')
    args = parser.parse_args()
    if not all(map(math.isfinite, (*args.vertex_mm, args.radius_mm, *args.rays_deg))) or not 0 < args.radius_mm < 55:
        parser.error('Expected finite fixture geometry and a radius below 55 mm')
    if abs((args.rays_deg[1] - args.rays_deg[0]) % 360 - 45) > ANGLE_TOLERANCE_DEG:
        parser.error('Expected two rays defining the 45° sector counterclockwise')
    result = measure(args.pdf, args.baseline, args.vertex_mm, args.radius_mm, args.rays_deg)
    print(json.dumps(result, indent=2))
    return int(args.require_clear and not result['sector_and_outline_check_passed'])


if __name__ == '__main__':
    try:
        sys.exit(main())
    except Exception as error:
        sys.exit(f'Angular annotation measurement failed: {error}')
