// Offline engineering proposal only. No projection enum or CAD operation is inferred from a direction.
const axes = {X:[1,0,0], Y:[0,1,0], Z:[0,0,1]};
const perpendicular = {X:'Y', Y:'Z', Z:'Y'};
const classes = new Set(['cylinder','shaft','bushing','plate_with_hole','stepped_part']);

/** Plan nominal views for a stated, simple part. Directions point from observer toward the model. */
export function planDrawingViews(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
      Object.keys(input).some(k => !['part_class','axis','features'].includes(k)) || !classes.has(input.part_class) ||
      !Object.hasOwn(axes,input.axis) || (input.features !== undefined &&
      (!Array.isArray(input.features) || input.features.some(f => !['non_axisymmetric','internal_profile','additional_faces','required_end_view','internal_features_in_two_planes'].includes(f))))) {
    throw Error('Specify part_class, principal axis X/Y/Z and supported feature flags.');
  }
  const {part_class:kind, axis} = input;
  const features = new Set(input.features ?? []);
  const negative = name => axes[name].map(n => n === 0 ? 0 : -n);
  const plate = kind === 'plate_with_hole';
  const mainAxis = plate ? axis : perpendicular[axis];
  const views = [{id:'main', role:'main', kind:'ordinary', direction:negative(mainAxis),
    purpose:plate ? 'Показать форму плиты, отверстие и расположение элементов на большой поверхности.' :
      'Показать продольный контур, длину и наружные ступени детали.'}];
  if (!plate && (features.has('non_axisymmetric') || features.has('required_end_view') || kind === 'stepped_part')) {
    views.push({id:'end', role:'end', kind:'ordinary', direction:negative(axis), parent_id:'main',
      projection_relation:'orthogonal', purpose:'Показать торцевой контур и расположение неосесимметричных элементов.'});
  }
  if (plate || features.has('additional_faces')) {
    const sideAxis = plate ? perpendicular[axis] : Object.keys(axes).find(name => name !== axis && name !== mainAxis);
    views.push({id:'projected', role:'projected', kind:'ordinary', direction:negative(sideAxis), parent_id:'main',
      projection_relation:'orthogonal', purpose:plate ? 'Показать толщину и наружный профиль плиты.' : 'Уточнить элементы на дополнительной поверхности.'});
  }
  if (kind === 'bushing' || features.has('internal_profile')) {
    views.push({id:'section', role:'section', kind:'simple_axial_section', direction:negative(plate ? perpendicular[axis] : mainAxis), parent_id:'main',
      purpose:'Показать внутренний профиль; секущую плоскость, обозначение и штриховку подтвердить по модели.'});
  }
  if(features.has('internal_features_in_two_planes')){
    const transverse=plate?perpendicular[axis]:mainAxis;
    const longitudinal=Object.keys(axes).find(name=>name!==axis&&name!==transverse);
    if(!views.some(view=>view.id==='section'))
      views.push({id:'section',role:'section',kind:'simple_axial_section',direction:negative(transverse),parent_id:'main',
        purpose:'Показать внутреннюю форму в первой секущей плоскости.'});
    views.push({id:'section_secondary',role:'section',kind:'simple_axial_section',direction:negative(longitudinal),parent_id:'main',
      purpose:'Показать признак, который не читается в первой секущей плоскости, например паз или профиль ребра.'});
  }
  return {status:'proposal', part_class:kind, axis, direction_convention:'Вектор направлен от наблюдателя к модели в мировой системе координат.', views,
    sufficiency:'Предварительный минимальный набор для указанной простой формы и перечисленных признаков. Удаление или добавление вида требует проверки всей геометрии и требований; размеры и условные обозначения могут изменить состав.',
    checks:['Сверить ось и признаки с закреплённой моделью и паспортом требований.',
      'На асимметричном ориентире проверить направление, зеркальность, содержимое и проекционную связь.',
      'Подтвердить размещение относительно фактической рамки и требуемые размеры.',
      'Проверить связь с моделью после изменения, сохранения и повторного открытия.'],
    ...(features.has('internal_features_in_two_planes')&&{execution_hint:axis==='Z'
      ? 'Для листа А3 с видом сверху и двумя центральными прямыми разрезами используйте create_flange_drawing с additional_section. Угол задайте в плоскости исходного вида. Запросите include_contours и привяжите каждый размер к конкретному view.'
      : 'Для этой ориентации план описывает нужные виды. Маршрут create_flange_drawing поддерживает исходный вид вдоль Z. Проверьте доступные операции до построения.'}),
    limitations:['План не создаёт виды и не подтверждает полноту, нормативное соответствие или физическую ориентацию в T-FLEX.',
      'Направления не являются проверенным соответствием значениям ProjectionType; связь parent_id описывает намерение, а не установленную CAD-зависимость.',
      'Для внутренней формы выбран кандидат разреза; его осуществимость и штриховка не проверены.']};
}
