"""Measure the radial arrow added between two T-FLEX vector PDF exports.

Use two exports of the same sheet from one dedicated test document, one before
and one after adding its sole radial dimension. Run once per bridge build. The
center and radius are in sheet millimeters from the bottom left. Compute the
center from the end view's mapped_basis and arc_in_projection_page_mm, and
apply the drawing view transform to the radius as well.

The existing probe-radial-arc.mjs creates a block with one filleted vertical
edge. At scale 2 and end view position (300, 180), its R0.5 arc has a sheet
center of (309, 173) and a sheet radius of 1 mm for an untranslated local
basis. Confirm both values in the drawing evidence. Choose angle_deg=295 and
offset_mm=10. Both predicted directions (342.25496 and 295 degrees) lie on
the same quarter arc, which avoids relying on CAD's behavior outside the arc.
"""

import argparse
from collections import Counter
import json
import math
import sys

import pdfplumber


POINTS_PER_MM = 72 / 25.4
TIP_TOLERANCE_MM = 0.025
ANGLE_TOLERANCE_DEG = 0.15


def read_sheet(source):
    with pdfplumber.open(source) as pdf:
        if len(pdf.pages) != 1:
            raise ValueError("Expected a one-page PDF export")
        page = pdf.pages[0]
        if page.rotation or page.images:
            raise ValueError("Expected an unrotated vector PDF")

        def to_sheet(point):
            x, top = point
            return ((x - page.bbox[0]) / POINTS_PER_MM,
                    (page.bbox[3] - top) / POINTS_PER_MM)

        segments = [(line['pts'][0], line['pts'][1]) for line in page.lines]
        for curve in page.curves:
            last_point = None
            for command, *points in curve['path']:
                if command == 'l' and last_point is not None:
                    segments.append((last_point, points[0]))
                last_point = points[-1] if points else None

        keys = [tuple(sorted(tuple(round(value, 5) for value in to_sheet(point))
                             for point in segment)) for segment in segments]
        return (page.width, page.height), Counter(keys)


def angular_distance(first, second):
    return abs((first - second + 180) % 360 - 180)


def measure_radial_angle(baseline_pdf, dimensioned_pdf, center, radius):
    baseline_size, baseline = read_sheet(baseline_pdf)
    dimensioned_size, dimensioned = read_sheet(dimensioned_pdf)
    if baseline_size != dimensioned_size:
        raise ValueError("The baseline PDF and the dimensioned PDF use different sheets")

    candidates = []
    for segment in dimensioned - baseline:
        inner, outer = sorted(segment, key=lambda point: math.dist(point, center))
        inner_distance = math.dist(center, inner)
        outer_distance = math.dist(center, outer)
        # CAD can split the shaft at the arrow, leaving a gap on its outer side.
        if inner_distance <= TIP_TOLERANCE_MM and abs(outer_distance - radius) <= TIP_TOLERANCE_MM:
            tip = outer
        elif abs(inner_distance - radius) <= TIP_TOLERANCE_MM and outer_distance - radius >= 2:
            tip = inner
        else:
            continue
        dx, dy = outer[0] - inner[0], outer[1] - inner[1]
        length = math.hypot(dx, dy)
        if length == 0:
            continue
        line_distance = abs(dx * (center[1] - inner[1]) - dy * (center[0] - inner[0])) / length
        if line_distance <= TIP_TOLERANCE_MM:
            angle = math.degrees(math.atan2(dy, dx)) % 360
            candidates.append((length, angle, tip, (inner, outer)))

    if not candidates:
        raise ValueError("No new radial shaft meets the arc")
    _, angle, tip, shaft = max(candidates)
    if any(angular_distance(other, angle) > ANGLE_TOLERANCE_DEG for _, other, _, _ in candidates):
        raise ValueError("Multiple new radial directions meet the arc")
    return {'measured_deg': angle, 'tip_mm': tip, 'shaft_segment_mm': shaft}


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('baseline_pdf', help='Export before adding the radius dimension')
    parser.add_argument('dimensioned_pdf', help='Export after adding the radius dimension')
    parser.add_argument('--center-mm', nargs=2, type=float, required=True, metavar=('X', 'Y'))
    parser.add_argument('--radius-mm', type=float, required=True, help='Arc radius at printed sheet scale')
    parser.add_argument('--angle-deg', type=float, default=295, help='Requested angle_deg, default 295')
    parser.add_argument('--mode', choices=('unconverted', 'converted'), required=True)
    args = parser.parse_args()

    if not all(map(math.isfinite, (*args.center_mm, args.radius_mm, args.angle_deg))) or args.radius_mm <= 0:
        parser.error('Provide a finite center and angle and a positive, finite radius')

    converted_angle = args.angle_deg % 360
    unconverted_angle = math.degrees(args.angle_deg) % 360
    if not math.isfinite(unconverted_angle) or angular_distance(converted_angle, unconverted_angle) <= 2 * ANGLE_TOLERANCE_DEG:
        parser.error('Choose an angle that gives distinguishable predictions')
    expected = converted_angle if args.mode == 'converted' else unconverted_angle
    result = measure_radial_angle(args.baseline_pdf, args.dimensioned_pdf, args.center_mm, args.radius_mm)
    error = angular_distance(result['measured_deg'], expected)
    print(json.dumps({**result, 'mode': args.mode, 'requested_deg': args.angle_deg,
                      'expected_deg': expected, 'error_deg': error,
                      'passed': error <= ANGLE_TOLERANCE_DEG}, indent=2))
    return 0 if error <= ANGLE_TOLERANCE_DEG else 1


if __name__ == '__main__':
    try:
        sys.exit(main())
    except Exception as error:
        sys.exit(f'Radial arrow measurement failed: {error}')
