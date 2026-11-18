"""Check MCP bounds against the known 10,5 dimension in a captured vector PDF.

Usage: python scripts/check-linear-decimal-pdf-bounds.py reopened-separate-process.pdf
Requires pypdf. The reviewed content stream fixes which paths belong to this
dimension. Other exports need their own path identification and verification.
"""

import argparse
import hashlib
import json
import math
from pathlib import Path
import sys

FIXTURE_CONTENT_SHA256 = "3db4a32fdcb1daae3f84d4decf2bb80bf502b972b62e6c09b20cb15cb5e20818"
# The run journal records local bounds [-12.8, 3.95, 12.8, 19.25] and a mapped
# basis with unit axes at (300, 180). The result below is in sheet coordinates.
RECORDED_MCP_BOUNDS_MM = (287.2, 183.95, 312.8, 199.25)
MM_PER_POINT = 25.4 / 72
PDF_ROUNDING_TOLERANCE_MM = 0.000001

# Zero-based path numbers count strokes and fills and exclude clip paths.
DIMENSION_PATHS = {
    "value_10_5": range(14, 23),
    "dimension_line": (23, 25, 27),
    "arrowheads": (24, 26),
    "extension_lines": (28, 29),
}


def union(bounds):
    left, bottom, right, top = zip(*bounds)
    return min(left), min(bottom), max(right), max(top)


def read_fixture_paths(path):
    from pypdf import PdfReader

    reader = PdfReader(path)
    if len(reader.pages) != 1:
        raise ValueError("Expected the original one-page PDF export")
    page = reader.pages[0]
    sheet = (0, 0, 1190.551181, 841.889764)
    if (page.rotation or page.user_unit != 1
            or tuple(map(float, page.mediabox)) != sheet
            or tuple(map(float, page.cropbox)) != sheet):
        raise ValueError("Expected the original unrotated A3 sheet coordinates")
    content = page.get_contents()
    if content is None or hashlib.sha256(content.get_data()).hexdigest() != FIXTURE_CONTENT_SHA256:
        raise ValueError("PDF content differs from the reviewed 10,5 export")

    bounds = []
    points = []
    stroke_width = 1
    saved_widths = []
    for operands, operator in content.operations:
        if operator == b"q":
            saved_widths.append(stroke_width)
        elif operator == b"Q":
            stroke_width = saved_widths.pop()
        elif operator == b"w":
            stroke_width = operands[0]
        elif operator in (b"m", b"l"):
            points.append(operands)
        elif operator in (b"S", b"f*"):
            # The reviewed strokes use round caps and joins. Their extents
            # include half the line width on either side of each extreme.
            radius = stroke_width / 2 if operator == b"S" else 0
            x, y = zip(*points)
            bounds.append(tuple(value * MM_PER_POINT for value in (
                min(x) - radius, min(y) - radius, max(x) + radius, max(y) + radius,
            )))
            points.clear()
        elif operator == b"n":
            points.clear()
    return bounds


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("pdf", type=Path)
    parser.add_argument("--mcp-bounds", nargs=4, type=float, default=RECORDED_MCP_BOUNDS_MM,
                        metavar=("LEFT", "BOTTOM", "RIGHT", "TOP"))
    args = parser.parse_args()
    try:
        paths = read_fixture_paths(args.pdf)
        groups = {name: union(paths[index] for index in indexes)
                  for name, indexes in DIMENSION_PATHS.items()}
        visible = union(groups.values())
        left, bottom, right, top = args.mcp_bounds
        if not all(map(math.isfinite, args.mcp_bounds)) or left > right or bottom > top:
            raise ValueError("Expected finite, ordered MCP bounds")
        clearance = (visible[0] - left, visible[1] - bottom, right - visible[2], top - visible[3])
        covered = min(clearance) >= -PDF_ROUNDING_TOLERANCE_MM
        print(json.dumps({
            "primitives_mm": groups,
            "visible_bounds_mm": visible,
            "mcp_bounds_mm": args.mcp_bounds,
            "clearance_mm": clearance,
            "tolerance_mm": PDF_ROUNDING_TOLERANCE_MM,
            "covered": covered,
        }, indent=2))
        return 0 if covered else 1
    except Exception as error:
        print(json.dumps({"error": str(error)}), file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())
