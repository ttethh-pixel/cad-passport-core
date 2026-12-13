"""Автономная проверка паспорта пресса по контрольным точкам CAD 17.

Сравнение с исходным положением в сборке, не решение системы сопряжений.
Порог 0,001 мм учитывает округление STEP, он не задаёт допуски изготовления.
"""

import json
import math
from collections import Counter
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1] / "passports"
X, Y, Z = (1, 0, 0), (0, 1, 0), (0, 0, 1)
PIVOT = (250.067319777, 0, 338.046334414)
PIN = (PIVOT[0], 28, PIVOT[2])
PIN_DIRECTION = (0.838670568, 0, -0.544639035)


def require(ok, message):
    if not ok:
        raise ValueError(message)


def dot(a, b):
    return sum(x * y for x, y in zip(a, b))


def cross(a, b):
    x, y, z = a
    u, v, w = b
    return y * w - z * v, z * u - x * w, x * v - y * u


def check(passport, catalog):
    product, = [entry for entry in catalog if entry["product"] == "Ручной пресс"]
    require(passport["product"] == product["product"] and passport["units"] == "mm",
            "Ожидался паспорт ручного пресса в миллиметрах")
    expected = {item["code"]: item["qty"] for item in product["items"]}
    require(len(expected) == len(product["items"]), "Повтор кода в каталоге")
    rows = passport["occurrences"]
    require(Counter(row["code"] for row in rows) == expected, "Расхождение со спецификацией")
    matrices = {}
    for row in rows:
        key, m = row["id"], row["local_to_world"]
        require(key not in matrices and key.startswith(row["code"] + "-"), key)
        require(len(m) == 4 and all(len(r) == 4 and all(map(math.isfinite, r)) for r in m)
                and m[3] == [0, 0, 0, 1], f"{key}: неверная однородная матрица")
        rot = [r[:3] for r in m[:3]]
        require(all(abs(dot(a, b) - int(i == j)) < 1e-7
                    for i, a in enumerate(rot) for j, b in enumerate(rot))
                and dot(cross(rot[0], rot[1]), rot[2]) > 0,
                f"{key}: поворот содержит масштаб, сдвиг осей или отражение")
        matrices[key] = m
    require(passport["base"] == "D118-1", "База должна быть корпусом")
    errors = {}

    def feature(name, local, axis, target, direction):
        m = matrices[name.split()[0] + "-1"]
        point = tuple(dot(r, (*local, 1)) for r in m[:3])
        vector = tuple(dot(r, (*axis, 0)) for r in m[:3])
        require(math.hypot(*cross(vector, direction)) < 1e-7, f"{name}: направление оси")
        errors[name] = math.dist(point, target)
        require(errors[name] < 0.001, f"{name}: смещение {errors[name]:.6f} мм")
        return point, vector

    # Локальные точки из цилиндрических граней деталей, цели из геометрии сборки.
    # Середина между проушинами, середина рукоятки и сечение оси в плоскости Y=0.
    feature("D118 Ø20", (PIVOT[0], -17.5, PIVOT[2]), Y, PIVOT, Y)
    feature("D121 Ø20", (-380, 0, 63), Y, PIVOT, Y)
    feature("D110 Ø20", (0, 0, 38), Z, PIVOT, Y)
    hole, _ = feature("D110 Ø6.4", (0, 0, 66), Y, PIN, PIN_DIRECTION)
    # Шплинт, STEP #25247–25251. Опорная точка на оси цилиндра Ø6,3.
    pin, vector = feature("S104 Ø6.3", (18.410965886, 12.46, 18.881668643), Z,
                          (267.199960038, 28, 326.920267737), PIN_DIRECTION)
    offset = math.hypot(*cross([a - b for a, b in zip(hole, pin)], vector))
    require(offset < 0.001, "Ось шплинта проходит мимо центра отверстия")
    # Общая вертикаль матрицы, стержня и пуансона при разных высотах.
    feature("D118 Ø45", (181, -17.5, -20), Z, (181, 0, -20), Z)
    feature("D118 Ø22", (181, -17.5, 156), Z, (181, 0, 156), Z)
    feature("D127 Ø45", (0, 0, 0), Z, (181, 0, -10), Z)
    feature("D127 Ø12", (0, 0, 0.25), Z, (181, 0, -9.75), Z)
    feature("D104 Ø22", (0, 0, 11), X, (181, 0, 94), Z)
    feature("D107 Ø12", (0, 0, 9), Z, (181, 0, 85), Z)
    return {"codes": len(expected), "matrices": len(matrices),
            "axis_checks": len(errors), "max_point_error_mm": max(errors.values()),
            "cotter_offset_mm": offset}


if __name__ == "__main__":
    data = json.loads((ROOT / "press/passport.json").read_text(encoding="utf-8-sig"))
    items = json.loads((ROOT / "catalog.json").read_text(encoding="utf-8-sig"))
    print(json.dumps(check(data, items), indent=2))
