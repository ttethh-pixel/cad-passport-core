"""Render three dimensioned synthetic drawings and a separate acceptance manifest."""
from hashlib import sha256
import json
from math import cos, pi, sin
from pathlib import Path
import sys

from PIL import Image, ImageDraw, ImageFont


PAPER = (1680, 1160)
BLACK = "#17212b"
GRAY = "#52606e"
FAINT = "#8a9baa"


class Sheet:
    def __init__(self, font_path, identifier):
        self.image = Image.new("RGB", PAPER, "white")
        self.draw = ImageDraw.Draw(self.image)
        self.fonts = {size: ImageFont.truetype(font_path, size) for size in (22, 28, 34)}
        self.draw.rectangle((45, 45, 1635, 1115), outline=GRAY, width=2)
        self.line((45, 1040), (1635, 1040), color=GRAY, width=2)
        self.line((1250, 1040), (1250, 1115), color=GRAY, width=2)
        self.text((100, 1077), "ALL DIMENSIONS ARE IN MILLIMETERS", anchor="lm")
        self.text((1434, 1077), identifier)

    def text(self, point, value, anchor="mm", size=28):
        self.draw.text(point, value, font=self.fonts[size], fill=BLACK, anchor=anchor)

    def line(self, *points, color=BLACK, width=3):
        self.draw.line(points, fill=color, width=width)

    def chain(self, a, b):
        dx, dy = b[0] - a[0], b[1] - a[1]
        length = (dx * dx + dy * dy) ** 0.5
        for start in range(0, round(length), 35):
            for lo, hi in ((0, 23), (28, 30)):
                p = min((start + lo) / length, 1)
                q = min((start + hi) / length, 1)
                self.line((a[0] + p * dx, a[1] + p * dy), (a[0] + q * dx, a[1] + q * dy),
                          color=FAINT, width=2)

    def circle(self, x, y, radius, color=BLACK, width=3):
        self.draw.ellipse((x-radius, y-radius, x+radius, y+radius), outline=color, width=width)

    def arrow(self, point, back):
        dx, dy = back[0] - point[0], back[1] - point[1]
        length = (dx * dx + dy * dy) ** 0.5
        u, v = dx / length, dy / length
        x, y = point
        self.draw.polygon([point, (x + 13*u - 4*v, y + 13*v + 4*u),
                           (x + 13*u + 4*v, y + 13*v - 4*u)], fill=GRAY)

    def horizontal(self, x1, x2, y, dimension_y, value):
        extension = 8 if dimension_y > y else -8
        for x in (x1, x2):
            self.line((x, y), (x, dimension_y + extension), color=GRAY, width=2)
        self.line((x1, dimension_y), (x2, dimension_y), color=GRAY, width=2)
        self.arrow((x1, dimension_y), (x2, dimension_y))
        self.arrow((x2, dimension_y), (x1, dimension_y))
        self.text(((x1 + x2) / 2, dimension_y - 18), value)

    def vertical(self, y1, y2, x, dimension_x, value):
        extension = 8 if dimension_x > x else -8
        for y in (y1, y2):
            self.line((x, y), (dimension_x + extension, y), color=GRAY, width=2)
        self.line((dimension_x, y1), (dimension_x, y2), color=GRAY, width=2)
        self.arrow((dimension_x, y1), (dimension_x, y2))
        self.arrow((dimension_x, y2), (dimension_x, y1))
        self.text((dimension_x + 16, (y1 + y2) / 2), value, anchor="lm")

    def leader(self, tip, corner, finish, value):
        self.line(tip, corner, finish, color=GRAY, width=2)
        self.arrow(tip, corner)
        self.text((corner[0] + 6, corner[1] - 22), value, anchor="lm")

    def hatched(self, outline):
        mask=Image.new('L',PAPER,0)
        ImageDraw.Draw(mask).polygon(outline,fill=255)
        lines=Image.new('RGB',PAPER,'white')
        hatch=ImageDraw.Draw(lines)
        for x in range(0,sum(PAPER),13):
            hatch.line(((x,0),(x-PAPER[1],PAPER[1])),fill=FAINT,width=1)
        self.image.paste(lines,(0,0),mask)
        self.line(*outline,outline[0])

    def title(self, x, y, value):
        self.text((x, y), value, size=22)


def plate(font):
    s=Sheet(font,"PLATE")
    x1,x2,y1,y2=270,942,270,702
    xh,yh=406,590
    s.draw.rectangle((x1,y1,x2,y2),outline=BLACK,width=3)
    s.circle(xh,yh,52)
    s.chain((x1,yh),(xh+73,yh))
    s.chain((xh,yh-73),(xh,y2))
    s.horizontal(x1,x2,y1,210,"84")
    s.vertical(y1,y2,x2,1012,"54")
    s.horizontal(x1,xh,y2,758,"17")
    s.vertical(yh,y2,x1,185,"14")
    s.leader((441,551),(545,495),(711,495),"Ø13 THRU")
    s.title(606,804,"TOP VIEW")
    bottom=968
    s.draw.rectangle((x1,bottom-88,x2,bottom),outline=BLACK,width=3)
    for x in [xh-52,xh+52]:
        for y in range(bottom-88,bottom,15):
            s.line((x,y),(x,min(y+8,bottom)),color=GRAY,width=2)
    s.chain((xh,bottom-99),(xh,bottom+12))
    s.vertical(bottom-88,bottom,x2,1012,"11")
    s.title(606,1000,"FRONT VIEW")
    return s


def flange(font):
    s=Sheet(font,"FLANGE")
    x,y,k=620,482,7
    s.circle(x,y,38*k)
    s.circle(x,y,12*k)
    for deg in range(0,360,9):
        s.draw.arc((x-26*k,y-26*k,x+26*k,y+26*k),deg,deg+5,fill=FAINT,width=2)
    s.chain((x-290,y),(x+290,y))
    s.chain((x,y-290),(x,y+290))
    for n in range(4):
        theta=pi*n/2
        hx,hy=x+round(26*k*cos(theta)),y+round(26*k*sin(theta))
        s.circle(hx,hy,28)
        s.chain((hx-35,hy),(hx+35,hy))
        s.chain((hx,hy-35),(hx,hy+35))
    s.leader((x+178,y-198),(1000,232),(1180,232),"Ø76")
    s.leader((x+65,y-54),(1000,305),(1180,305),"Ø24 THRU")
    s.leader((x+201,y-21),(1030,427),(1460,427),"4 × Ø8 THRU ON Ø52 PCD")
    s.text((1036,450),"EQUALLY SPACED",anchor="lm",size=22)
    s.title(620,788,"TOP VIEW")
    s.draw.rectangle((x-266,867,x+266,951),outline=BLACK,width=3)
    for fx in (x-210,x-154,x-84,x-28,x+28,x+84,x+154,x+210):
        for y0 in range(867,951,14):
            s.line((fx,y0),(fx,min(y0+7,951)),color=GRAY,width=2)
    s.chain((x,852),(x,966))
    s.vertical(867,951,x+266,970,"12")
    s.title(620,991,"FRONT VIEW")
    return s


def sleeve(font):
    s=Sheet(font,"SLEEVE")
    x,top,shoulder,bottom=830,520,681,744
    # End view at the left, axial section at the right.
    for radius in (168,119,77):
        s.circle(360,630,radius)
    s.chain((172,630),(548,630))
    s.chain((360,442),(360,818))
    s.title(360,854,"END VIEW")
    for direction in (-1,1):
        inner=x+direction*77
        upper=x+direction*119
        lower=x+direction*168
        s.hatched([(inner,top),(upper,top),(upper,shoulder),
                   (lower,shoulder),(lower,bottom),(inner,bottom)])
    s.chain((x,488),(x,772))
    s.horizontal(x-119,x+119,top,466,"Ø34")
    s.horizontal(x-168,x+168,bottom,817,"Ø48")
    s.horizontal(x-77,x+77,bottom,868,"Ø22 THRU")
    s.vertical(top,bottom,x+168,1125,"32")
    s.vertical(shoulder,bottom,x+168,1050,"9")
    s.title(830,916,"AXIAL SECTION")
    return s


def main():
    output, font = sys.argv[1:]
    root=Path(output)
    inputs=root/"inputs"
    oracle=root/"review-only"
    inputs.mkdir(parents=True)
    oracle.mkdir()
    drawings=[
        ("plate",plate(font),{"size_mm":[84,54,11],"feature":{"through_diameter_mm":13,
          "center_xy_mm":[-25,-13]},"edit":{"parameter":"plate_thickness","from_mm":11,
          "to_mm":13,"expected_size_mm":[84,54,13],"preserve":["hole_diameter","hole_center"]},
          "volume_mm3":(84*54-pi*6.5**2)*11}),
        ("flange",flange(font),{"size_mm":[76,76,12],"feature":{"central_bore_mm":24,
          "through_diameter_mm":8,"quantity":4,"pcd_mm":52,"centers_xy_mm":[[26,0],[0,26],[-26,0],[0,-26]]},
          "edit":{"parameter":"flange_thickness","from_mm":12,"to_mm":14,"expected_size_mm":[76,76,14],
          "preserve":["bore_diameters","hole_centers"]},"volume_mm3":pi*(38**2-12**2-4*4**2)*12}),
        ("sleeve",sleeve(font),{"size_mm":[48,48,32],"feature":{"bore_diameter_mm":22,
          "lower_outer_diameter_mm":48,"upper_outer_diameter_mm":34,"shoulder_z_above_bottom_mm":9},
          "edit":{"parameter":"upper_outer_diameter","from_mm":34,"to_mm":36,"expected_size_mm":[48,48,32],
          "preserve":["bore_diameter","lower_outer_diameter","shoulder_z"]},
          "volume_mm3":pi*((24**2-11**2)*9+(17**2-11**2)*23)}),
    ]
    reference=[]
    for name,drawing,expected in drawings:
        image=inputs/(name+".png")
        drawing.image.save(image)
        reference.append({"file":image.name,"sha256":sha256(image.read_bytes()).hexdigest(),
                          "units":"mm","expected":expected})
    (oracle/"manifest.json").write_text(json.dumps(reference,indent=2)+"\n",encoding="utf8")
    print(json.dumps([{"file":r["file"],"sha256":r["sha256"]} for r in reference],indent=2))


if __name__=="__main__":
    main()
