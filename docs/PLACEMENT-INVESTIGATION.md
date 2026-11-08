# Перенос и габариты физического тела T-FLEX CAD 17

Проверено 2026-11-08 отдельным `TFlexAPI`-сеансом установленного T-FLEX CAD 17.1.33.0. Пробы создают только собственные невидимые документы через `Application.NewDocument(true, false)`, закрывают их в `finally` и завершают свой сеанс. К пользовательскому GUI и его документам не подключаются.

## Источники API

- Локальный `TFlexAPI.chm`, страница `html/M_TFlex_Model_Model3D_Geometry_BaseBody_FindBoundBox.htm`: `BaseBody.FindBoundBox()` возвращает границы тела.
- `html/M_TFlex_Model_Model3D_Geometry_BaseBody_EvalMassProperty.htm`: `BaseBody.EvalMassProperty(ICollection<BaseBody>, LCS)` рассчитывает массовые характеристики тел.
- `html/M_TFlex_Model_Model3D_TransformationGroup_AddMoveTransf.htm`: перенос задаётся через `TransformationGroup.AddMoveTransf`.
- `raw/TFlexAPI3D.xml`, тип `TFlex.Model.Model3D.BooleanOperation`: документированный пример задаёт первые и вторые операнды и функцию, затем пересчитывает операцию.
- `BooleanOperation.UsePatterning` документирован как «копирование по образцу». Это не переключатель единиц и не требуется для обычной булевой операции.

## Воспроизводимое наблюдение

Для двух блоков 5 × 5 × 5 мм, один из которых перенесён на +2 мм по X:

| Переданный Parameter | Физический bbox второго тела, мм | Его GC.X, мм | Объём Unite, мм³ |
|---|---|---:|---:|
| `0.002` | −2.498 … 2.502 | 0.002 | 125 без UsePatterning; 125.05 с UsePatterning |
| `2.0` | −0.5 … 4.5 | 2 | 175 с обоими значениями UsePatterning |

`Operation.Geometry.AABoundBox` для второго блока при Parameter(2.0) сообщает 1997.5 … 2002.5 мм, что противоречит bbox тела, центру масс и результату булевой операции. Поэтому этот операционный bbox нельзя использовать как проверку физического размещения в данной версии.

Подтверждённый маршрут для физической геометрии:

```csharp
group.AddMoveTransf(TransformationCoordinate.X, new Parameter(xMm));
foreach (BaseBody body in operation.Geometry.Solid) {
    var box = body.FindBoundBox();
    // box.Minimum/Maximum are converted from model metres to mm by *1000.
}
```

Общий bbox многотельной операции вычисляется объединением bbox всех её `Solid`-тел. Нельзя брать только первое тело. Объём — сумма/расчёт по тому же набору физических тел через `EvalMassProperty`, перевод м³ → мм³ умножением на 1e9.

## Проверка комбинации перенос + поворот + вычитание

Блок 5 мм в центре [10,20,30] мм, цилиндр-инструмент Ø2 мм полной длиной 7 мм в том же центре. Группа переноса добавлена перед группой поворота. Проверены оси X, Y и Z.

- Для всех трёх осей bbox блока: [7.5,17.5,27.5] … [12.5,22.5,32.5] мм.
- Для всех трёх осей центр масс блока и инструмента: [10,20,30] мм.
- После вычитания для всех трёх осей: одно тело, объём **109.292036732051 мм³**, прежние габариты блока.
- Все `EndChanges()` вернули `OK`.

Исходники измерительных проб находятся в рабочем каталоге задачи: `work/BooleanMatrixProbe.cs`, `work/BooleanBodyBoxProbe.cs`, `work/PlacementBodyProbe.cs`. Пробы не являются частью производственного API. Проверки глухого отверстия и повторного открытия должны оставаться отдельными приёмочными сценариями новой реализации.
