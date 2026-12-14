r"""Поиск кандидатов по силуэту. Python 3.10+, Pillow, NumPy.

python tools/visual.py <путь-к-фото> [--projects C:\PDM\Проекты]

Прототип для светлого однородного фона и четырёхвидовых листов стенда.
Читает только указанную картинку и листы общих видов. Не читает
спецификации, ключи ответов и историю испытаний. Оценка не является
вероятностью. Проверка исполнения и состава остаётся отдельным этапом.
"""

import argparse
import json
import math
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageOps


# Начало первого вида в растре, в пикселях. У всех четырёх видов
# исходное разрешение сохраняется при переносе на штатный бланк.
VIEW_ORIGIN = {
    (3300, 2334): (135, 315),
    # Сняты 51 пиксель слева и 224 сверху, добавлено поле 187 слева.
    (3573, 2055): (271, 91),
}


def silhouette(image):
    """Отделяем фон, до которого можно дойти от края без пересечения контура."""
    image = image.convert("RGBA")
    bg = Image.new("RGB", image.size, "white")
    bg.paste(image, mask=image.getchannel("A"))
    bg.thumbnail((320, 320))
    a = np.asarray(bg, dtype=np.int16)
    corners = a[[0, 0, -1, -1], [0, -1, 0, -1]]
    contrast = np.max(abs(a - np.median(corners, axis=0)), axis=2)
    edge = np.asarray(bg.convert("L").filter(ImageFilter.FIND_EDGES))
    mask = contrast > 32
    mask[1:-1, 1:-1] |= edge[1:-1, 1:-1] > 38
    boundary = ImageOps.expand(Image.fromarray(mask).convert("L"), 4)
    boundary = boundary.filter(ImageFilter.MaxFilter(3))
    ImageDraw.floodfill(boundary, (0, 0), 128)
    filled = Image.fromarray(np.asarray(boundary) != 128).convert("L")
    filled = filled.filter(ImageFilter.MinFilter(3))
    if not filled.getbbox():
        raise ValueError("На изображении нет различимого контура")
    return filled.crop(filled.getbbox())


def descriptor(mask):
    mask = mask.crop(mask.getbbox())
    grid = np.asarray(mask.resize((48, 48), Image.Resampling.BOX)) / 255.0
    return grid, math.log(mask.width / mask.height)


def similarity(left, right):
    a, ratio_a = left
    b, ratio_b = right
    overlap = np.minimum(a, b).sum() / np.maximum(a, b).sum()
    return float(overlap * math.exp(-0.5 * abs(ratio_a - ratio_b)))


def open_sheet(path):
    if path.suffix.lower() == '.pdf':
        from pypdf import PdfReader
        # Встречаются вспомогательные изображения из форматки.
        for item in PdfReader(path).pages[0].images:
            if item.image is not None and item.image.size in VIEW_ORIGIN:
                return item.image
        raise ValueError(f"Не найден растр общего вида в PDF: {path}")
    return Image.open(path)


def search(image_path, projects, paths=None):
    with Image.open(image_path) as image:
        query = silhouette(ImageOps.exif_transpose(image))
    variants = [(angle, descriptor(query.rotate(angle, expand=True)))
                for angle in (0, 90, 180, 270)]
    matches = []
    if paths is None:
        paths = Path(projects).glob("*/*/Чертежи/* СБ*.png")
    for path in sorted(paths):
        if not path.resolve().is_relative_to(Path(projects).resolve()):
            continue
        views = []
        with open_sheet(path) as page:
            if page.size not in VIEW_ORIGIN:
                raise ValueError(f"Неизвестный шаблон листа: {path}")
            x0, y0 = VIEW_ORIGIN[page.size]
            for i, name in enumerate(("спереди", "справа", "сверху", "аксонометрия")):
                x, y = x0 + 1580 * (i % 2), y0 + 940 * (i // 2)
                crop = page.crop((x, y, x + 1440, y + 755))
                ref = descriptor(silhouette(crop))
                for angle, variant in variants:
                    views.append((similarity(variant, ref), name, angle))
        score, view, rotation = max(views)
        matches.append(dict(product=path.parents[1].name,
                            sheet=path.relative_to(projects).as_posix(),
                            score=round(score, 4), view=view, rotation_deg=rotation))
    return sorted(matches, key=lambda item: -item["score"])


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("image", type=Path)
    parser.add_argument("--projects", type=Path, default=Path(r"C:\PDM\Проекты"))
    args = parser.parse_args()
    print(json.dumps({"requires_confirmation": True,
                      "candidates": search(args.image, args.projects)},
                     ensure_ascii=False, indent=2))
