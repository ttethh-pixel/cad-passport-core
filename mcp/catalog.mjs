import {readFileSync} from 'node:fs';
import {family2Definitions,profilePlacementProperties} from './family2-definitions.mjs';
import {family3Definitions,expectedMetricProperties} from './family3-definitions.mjs';
import {stockFirstSheetName} from './drawing-frame-template.mjs';
import {helicalDefinitions,validateHelicalArgs} from './helical-definitions.mjs';
import {family4Definitions} from './family4-definitions.mjs';
import {enrichParameterGuidance} from './parameter-guidance.mjs';
import {core3dDefinitions} from './core3d-definitions.mjs';
import {commonGuidance, operationGuidance} from './operation-guidance.mjs';
import {documentDrawingOperationGuidance} from './document-drawing-operation-guidance.mjs';
import {modelOperationGuidance} from './model-operation-guidance.mjs';
import {shaftDrawingPositions} from './shaft-drawing-layout.mjs';
import {operationOutputSchema,parametricBlockEvidenceSchema} from './operation-output.mjs';
/** One source for operation schemas, discovery, UI labels and execution validation. */
const positive = (description) => ({type:'number',exclusiveMinimum:0,description});
const text = (description) => ({type:'string',minLength:1,description});
const dwgPath = text('Полный путь к файлу .dwg на диске Windows.');
export const dwgSourceTools = {
  inspect:{
    name:'tflex_inspect_dwg_source',
    description:'Прочитать линии, размеры и точные окружности одного листа DWG. Подтверждает прямоугольник, точно совмещённые прямоугольные виды пластины и непересекающиеся внутренние окружности. Видимые окружности не определяют глубину и тип отверстия.',
    properties:{path:dwgPath},
    required:['path'],
    readOnly:true,
  },
  inspectBound:{
    name:'tflex_inspect_bound_vector_document',
    description:'Прочитать один векторный лист явно закреплённого 2D-документа, в том числе после импорта DWG в T-FLEX. Возвращает доказательства текущей ревизии геометрии.',
    properties:{document_id:text('Идентификатор закреплённого документа.'),expected_revision:{type:'integer',minimum:0}},
    required:['document_id','expected_revision'],
    readOnly:true,
  },
  testExport:{
    name:'tflex_test_export_dwg_fixture',
    description:'Создать тестовый DWG с четырьмя сторонами прямоугольника 40 × 25. Требует исследовательский режим и новый абсолютный путь.',
    properties:{path:dwgPath,include_circles:{type:'boolean',description:'Добавить две внутренние окружности разных диаметров.'},
      profile:{type:'string',enum:['aligned','shifted','axial_section','axial_mismatch','axial_vertical','axial_tapered','axial_tapered_vertical','axial_detailed','axial_hatch_mismatch','axial_nested_block','axial_nested_rotated','axial_scaled','axial_scaled_conflict','axial_scaled_diameter','plate_scaled','plate_scaled_vertical','plate_scaled_conflict','plate_hidden','plate_hidden_partial','plate_hidden_blind','plate_hidden_blind_reverse','dimension_match','dimension_override','capsule','capsule_vertical','capsule_open','capsule_touching','bracket_angle','bracket_notch','bracket_crossing','bracket_side_x','bracket_side_y','bracket_scaled_x','bracket_scaled_y'],description:'Тип второго вида прямоугольной пластины или осевой разрез с торцевым видом.'}},
    required:['path'],
    readOnly:false,
  },
};
export function validateDwgSourceArgs(args) {
  if(Object.keys(args).length!==1||typeof args.path!=='string'||
    !/^[A-Za-z]:[\\/].+\.dwg$/i.test(args.path)||args.path.includes('\u0000'))
    throw Error('DWG_ABSOLUTE_PATH_REQUIRED');
  return {path:args.path};
}
const vector = {type:'array',items:{type:'number'},minItems:3,maxItems:3,description:'Координаты [X,Y,Z] в мм в глобальной системе координат.'};
const reference = {type:'object',additionalProperties:false,required:['document_id','revision','kind','id'],properties:{
  document_id:text('Идентификатор закреплённого документа.'),revision:{type:'integer',minimum:0},
  kind:{type:'string',enum:['operation','profile','face','edge','body','node','plane','path','sketch','lcs']},id:{type:'integer',minimum:0},
  body_index:{type:'integer',minimum:0},face_index:{type:'integer',minimum:0},edge_index:{type:'integer',minimum:0}
}};
const operationReference = {...reference,properties:{
  document_id:reference.properties.document_id,revision:reference.properties.revision,
  kind:{type:'string',enum:['operation']},id:reference.properties.id
}};
const typedObjectReference = (kind, description) => ({
  ...operationReference,description,
  required:[...operationReference.required,...(kind==='face'?['body_index','face_index']:[])],
  properties:{...operationReference.properties,kind:{type:'string',enum:[kind]},
    ...(kind==='face'?{body_index:reference.properties.body_index,face_index:reference.properties.face_index}:{})}
});
const sheetExample = (kind,id,extra={}) => ({document_id:'fixture',revision:11,kind,id,...extra});
const sheetFactor = {type:'number',minimum:0,maximum:1,description:'Коэффициент нейтрального слоя K в диапазоне 0…1, без размерности.'};
const expected = {type:'object',additionalProperties:false,properties:{volume_mm3:{type:'number',minimum:0},volume_delta_mm3:{type:'number',description:'Ожидаемое подписанное изменение объёма: после минус до, мм³. Вырезание даёт отрицательное значение.'},size_mm:{...vector,description:'Ожидаемые полные габариты [X,Y,Z], мм.'},body_count:{type:'integer',minimum:0},tolerance_mm3:positive('Абсолютный допуск объёма, мм³; по умолчанию 0.001.'),tolerance_mm:positive('Абсолютный допуск габарита, мм; по умолчанию 0.001.')}};
const name = text('Название создаваемой операции; если не указано, генерируется уникальное имя.');
const axis = {type:'string',enum:['X','Y','Z'],description:'Ось в глобальной системе координат; по умолчанию Z.'};
// FindSectionLine, FindEndArc and AddEndDiameter compare page geometry to selector * view.Scale.
const projectionLength = description => ({type:'number',description:description+' В локальных мм проекции, приведённых к 1:1. Для измерения на странице разделите значение на масштаб вида.'});
const lineMidpoint = {
  mid_x_mm:projectionLength('Координата X середины прямого контура.'),
  mid_y_mm:projectionLength('Координата Y середины прямого контура.'),
  direction:{type:'string',enum:['horizontal','vertical'],description:'Направление прямой на странице проекции. Укажите при общем центре и длине, например для осевых линий отверстий.'},
};
const circleCenter = {
  center_x_mm:projectionLength('Координата X центра окружности или дуги от начала торцевой проекции.'),
  center_y_mm:projectionLength('Координата Y центра окружности или дуги от начала торцевой проекции.'),
};
const sectionSupport = description => ({
  type:'object',additionalProperties:false,description,required:['mid_x_mm','mid_y_mm','length_mm','end'],
  properties:{...lineMidpoint,
    length_mm:positive('Полная длина выбранного прямого контура разреза в локальных мм при 1:1.'),
    end:{type:'boolean',description:'Точка привязки на направленном отрезке. false выбирает начало (X1,Y1), true выбирает конец (X2,Y2). Порядок концов берите из геометрии конкретного контура.'},
  },
});
const sources = (members) => members.map(member => ({kind:'vendor_api',document:'TFlexAPI.chm / raw XML, T-FLEX CAD 17',member}));
function operation(id,title,group,purpose,properties,required,examples,members,limitations=[]) {
  return {id,title,group,purpose,reachable_via:'run',mutates:true,status:'implemented_unverified',units:{length:'mm',volume:'mm3',angle:'degree'},
    inputSchema:{type:'object',additionalProperties:false,properties:{...properties,expected},required},
    result:{status:'succeeded | failed | verification_failed | committed_unverified | outcome_unknown',created_ref:'При создании объекта — ссылка на объект с актуальной ревизией.',context:'Обновлённый контекст закреплённого документа.',measurement:'Число итоговых тел, габариты и объём.'},
    examples,sources:sources(members),limitations};
}
export const operations = [
  {...operation('regenerate_document','Восстановить геометрию созданной заготовки','document',
    'Полностью перестроить собственную нативную заготовку при подтверждённой ошибке 13803, без обновления проекций и внешних связей.',
    {mode:{type:'string',enum:['full'],description:'Полное перестроение геометрии. Другой режим не поддерживается.'},target_ref:{...operationReference,description:'Свежая ссылка на единственный нативный блок или выдавливание в собственном документе.'},recovery_family:{type:'string',enum:['capsule'],description:'Укажите capsule только для выдавливания параметрического профиля с полукруглыми торцами, мост 58 или новее. Для блока опустите поле.'}},['mode','target_ref'],
    [{args:{mode:'full',target_ref:{document_id:'fixture',revision:5,kind:'operation',id:7}}}],
    ['TFlex.Model.Document.Regenerate(TFlex.Model.RegenerateOptions)'],
    ['Только заготовка из одного параметрического блока или одного выдавливания параметрического профиля с полукруглыми торцами. Документ создан текущим сеансом и ещё не содержит чертежа.']),
    result_kind:'document'},
  {...operation('test_regenerate_plate_for_bore_move','Подготовить открытую плиту к переносу отверстия','test',
    'Полностью перестроить текущую 3D-плиту после подтверждённого углубления кармана. Проверяет геометрию и нативные связи резцов до и после. Не сохраняет и не открывает файл.',
    {target_ref:{...operationReference,description:'Свежая ссылка на итоговое вычитание текущей плиты.'}},['target_ref'],
    [{args:{target_ref:{document_id:'fixture',revision:5,kind:'operation',id:7}}}],
    ['TFlex.Model.Document.Regenerate(TFlex.Model.RegenerateOptions)'],
    ['Исследовательский режим. Собственная открытая плита без видов, резьб и локальных систем координат. Нужна та же ревизия, на которой мост подтвердил правку кармана.']),
    status:'experimental_unverified',result_kind:'document'},
  ...core3dDefinitions,
  ...family2Definitions,
  ...family3Definitions,
  ...helicalDefinitions,
  ...family4Definitions,
  operation('create_document','Создать 3D-деталь','document','Создать новый документ по 3D-прототипу и закрепить его за текущим сеансом. Только по явной просьбе пользователя.',{
    prototype:{type:'string',enum:['stock_3d_part','empty_2d'],description:'Штатная 3D-деталь по умолчанию. Укажите empty_2d для пустого документа 2D.'},
  },[],[{args:{}},{description:'Создать пустой документ 2D.',args:{prototype:'empty_2d'}}],
  ['TFlex.Application.NewDocument(Boolean,Boolean)','TFlex.Application.NewDocument(System.String,System.Boolean)'],['Создаёт новый документ; для продолжения работы в открытой детали используйте bind_document.']),
  operation('import_step','Импортировать одно тело STEP','document',
    'Импортировать STEP как нативную операцию внешней модели в новый пустой закреплённый документ.',
    {path:text('Абсолютный локальный путь к существующему файлу .stp или .step.')},['path'],
    [{args:{path:'C:/Models/stock.step'}}],
    ['TFlex.Model.Document.ImportFromSTEP','TFlex.Model.ImportFromSTEP.ImportFormat','TFlex.Model.ImportFromSTEP.Import(String)'],
    ['Только новый собственный документ, одно твёрдое тело. Сборки и многотельные STEP требуют отдельной проверки.']),
  operation('close_step_analysis','Закрыть рабочую копию STEP','document',
    'Закрыть сохранённую копию с единственной операцией импорта STEP, созданную текущим сеансом.',
    {source_document:{type:'object',description:'Сохранённая рабочая копия для закрытия с сохранением текущего закреплённого результата. Требуется версия аннотаций 59.',additionalProperties:false,
      required:['document_id','revision'],properties:{document_id:text('ID рабочей копии STEP.'),revision:{type:'integer',minimum:0,description:'Ревизия рабочей копии после сохранения в GRB.'}}}},[],
    [{args:{}}],['TFlex.Model.Document.Close'],['Требуется проверенный неизменившийся GRB текущего сеанса.']),
  operation('open_document','Открыть документ','document','Открыть существующий GRB и явно переключить закрепление на него.',{path:text('Полный путь к существующему GRB.'),keep_file_links:{type:'boolean',description:'Сохранить прочитанное состояние внешних ссылок без обновления при открытии. Для проверки устаревшего листа.'}},['path'],[{args:{path:'D:\\Models\\part.grb'}}],['TFlex.Application.OpenDocument(String)']),
  operation('save_document','Сохранить документ','document','Сохранить закреплённый документ. С путём выполняет SaveAs, с copy_only=true записывает новый GRB, сохраняя привязку рабочего документа.',{path:text('Полный путь GRB; без пути документ должен быть ранее сохранён.'),copy_only:{type:'boolean',description:'Записать копию в новый файл GRB по аргументу path. Исходный рабочий документ остаётся привязанным к прежнему файлу.'},expected_current_path:text('Полный путь текущего GRB для сверки перед сохранением без смены файла.')},[],[{args:{path:'D:\\Models\\part.grb'}}],['TFlex.Model.Document.Save','TFlex.Model.Document.SaveAs(String)']),
  operation('save_test_document_copy','Сохранить копию учебного документа','test','Сохранить копию закреплённого учебного документа в новый GRB, не меняя закрепление.',{path:text('Полный путь к новому файлу GRB. Требуется мост версии 27 или новее.')},['path'],[{args:{path:'D:\\Models\\test-copy.grb'}}],['TFlex.Model.Document.SaveCopy(String)'],['Только исследовательский режим и собственный учебный документ текущего сеанса.']),
  operation('create_flange_drawing','Создать лист фланца с разрезом','document','Создать лист А3 с нативным торцевым видом и разрезом А–А для закреплённой детали с осью Z.',{
    sheet_format:{type:'string',enum:['A3','A4'],description:'Физический формат листа. А4 вертикальный, с поддержкой нового моста и явно заданным размещением видов.'},
    section_kind:{type:'string',enum:['simple','aligned'],description:'simple — диаметральный разрез, aligned — ломаный А–А фланца по лучам 90° и 225° (по умолчанию).'},
    show_section_captions:{type:'boolean',description:'Версия аннотаций 30. Разместить над каждым разрезом подпись из его букв секущей линии, например А–А и Б–Б.'},
    section_caption_gap_mm:{type:'number',minimum:3,maximum:24,description:'Зазор от границы первого разреза до подписи на листе, по умолчанию 4 мм. Увеличьте, если над видом идут размерные линии.'},
    additional_section:{type:'object',additionalProperties:false,required:['name','label','angle_deg','position_mm'],properties:{
      name:{type:'string',pattern:'^[A-Za-z][A-Za-z0-9_-]{0,31}$',description:'Уникальное имя разреза для параметра view. Имена base-view и section-primary зарезервированы.'},
      label:{type:'string',pattern:'^[Б-ЯB-Z]$',description:'Одна буква на стрелках секущей линии. Для второго разреза обычно Б.'},
      angle_deg:{type:'number',minimum:0,exclusiveMaximum:360,description:'Направление секущей линии от +X против часовой стрелки. Первый разрез проходит под 90°. Для перпендикулярного второго разреза укажите 0°.'},
      through_model_point_mm:{type:'array',items:{type:'number'},minItems:3,maxItems:3,description:'Точка в координатах модели, через проекцию которой проходит смещённая секущая.'},
      caption_gap_mm:{type:'number',minimum:3,maximum:24,description:'Зазор от границы второго разреза до подписи на листе, по умолчанию 4 мм.'},
      position_mm:{type:'array',items:{type:'number'},minItems:2,maxItems:2,description:'Точка привязки второго разреза на листе.'}
    },description:'Дополнительный прямой разрез через центр исходного вида. Требует section_kind=simple; направление должно отличаться от первого.'},
    side_views:{type:'array',maxItems:4,description:'Виды вдоль X и Y для подтверждённых боковых отверстий. Мост 61, два разреза и проверенное место на листе.',items:{
      type:'object',additionalProperties:false,required:['axis','side','position_mm'],properties:{
        axis:{type:'string',enum:['X','Y'],description:'Ось отверстия, вдоль которой смотрит боковой вид.'},
        side:{type:'string',enum:['positive','negative'],description:'Положительная или отрицательная сторона входа отверстия.'},
        position_mm:{type:'array',items:{type:'number'},minItems:2,maxItems:2,description:'Положение центра бокового вида на листе.'}
      }}},
    junction_section:{type:'object',additionalProperties:false,required:['through_model_point_mm','position_mm','min_mm','max_mm'],properties:{
      through_model_point_mm:{...vector,description:'Точка модели для горизонтальной секущей В–В через узел каналов.'},
      min_mm:{...vector,description:'Нижние координаты XYZ открытой области пересечения в модели.'},
      max_mm:{...vector,description:'Верхние координаты XYZ открытой области пересечения в модели.'},
      position_mm:{type:'array',items:{type:'number'},minItems:2,maxItems:2,description:'Точка привязки разреза В–В на листе, мм.'},
    },description:'Мост 43. Дополнительный разрез В–В параллельно Б–Б. Требует второго горизонтального разреза и свободного места на листе.'},
    end_view:{type:'string',enum:['bottom','top'],default:'bottom',description:'Сторона торцевого вида. По умолчанию bottom (снизу). Кандидат top (сверху) требует явного section_kind=simple и поддержки загруженным мостом. Выберите сторону по торцу, с которого видна расточка.'},
    section_label:{type:'object',additionalProperties:false,required:['text','x_mm','y_mm'],properties:{
      text:{type:'string',minLength:1,maxLength:20,description:'Видимый текст подписи разреза, согласованный с буквами секущей линии.'},
      x_mm:{type:'number',description:'Горизонтальная координата подписи на локальной странице разреза, мм.'},
      y_mm:{type:'number',description:'Вертикальная координата подписи на локальной странице разреза, мм.'}
    },description:'Исследовательская подпись на странице проекции разреза. Координаты задаются в локальных мм страницы. Текст сверять с секущей линией.'},
    frame_template_path:{type:'string',minLength:1,description:'По умолчанию без этого параметра используется штатная форматка из подключённой установки T-FLEX. Если поиск не удался, укажите абсолютный путь к существующему файлу «Конструкторский чертеж. Первый лист. ГОСТ 2.104-2006.grb». Другие имена отклоняются текущим маршрутом.'},
    frame_fields:{type:'object',additionalProperties:false,properties:{
      designation:{type:'string',maxLength:120,description:'Обозначение чертежа из задания для соответствующей графы основной надписи.'},
      title:{type:'string',maxLength:120,description:'Наименование детали для основной надписи, как в утверждённом источнике.'},
      material:{type:'string',maxLength:120,description:'Запись о материале из задания или спецификации для графы основной надписи.'},
      scale:{type:'string',maxLength:20,description:'Запись масштаба в штампе. При view_scale 0.5, 1 и 2 передавайте соответственно 1:2, 1:1 и 2:1.'},
      format:{type:'string',maxLength:20,description:'Обозначение реального формата. Должно совпадать с физическим форматом листа.'},
      sheet_number:{type:'integer',minimum:1,maximum:10000,description:'Явный номер листа чертежа в основной надписи. При заданном количестве листов не должен его превышать. Требуется мост версии 14 или новее.'},
      sheet_count:{type:'integer',minimum:1,maximum:10000,description:'Явное количество листов чертежа в основной надписи. Требуется мост версии 14 или новее.'},
      suppress_auto_mass:{type:'boolean',description:'Экспериментально скрыть неподтверждённую автоматическую массу штатной форматки. Служебный 0 — признак отображения, не масса. Требуется мост версии 16 или новее.'}
    },description:'Поля штатной форматки ГОСТ 2.104-2006. Можно использовать с автоматически выбранной форматкой.'},
    view_scale:{type:'number',enum:[0.5,1,2],description:'Исследовательский масштаб обоих видов. 0.5 соответствует 1:2, 1 — 1:1, 2 — 2:1.'},
    end_position_mm:{type:'array',items:{type:'number'},minItems:2,maxItems:2,description:'Точка привязки торцевого вида [X,Y] на листе A3 в мм. По умолчанию [280,155].'},
    section_position_mm:{type:'array',items:{type:'number'},minItems:2,maxItems:2,description:'Точка привязки разреза [X,Y] на листе A3 в мм. По умолчанию [117,155].'},
    primary_section_point_mm:{...vector,description:'Мост 42. Точка модели, через проекцию которой проходит основной разрез.'},
    end_leader:{type:'object',additionalProperties:false,required:['diameter_mm','center_x_mm','center_y_mm','text','angle_deg','offset_x_mm','offset_y_mm'],properties:{
      diameter_mm:positive('Диаметр для выбора единственной окружности в мм при 1:1.'),...circleCenter,
      text:{type:'string',minLength:1,maxLength:120,description:'Буквальный текст на полке выноски. При изменении номинала текст нужно сверить заново.'},
      angle_deg:{type:'number',description:'Угол точки привязки стрелки на окружности в градусах от +X торцевой проекции в сторону +Y.'},
      offset_x_mm:{type:'number',description:'Смещение полки относительно стрелки по локальной оси X, мм. Передаётся в SetLeaderFirstPoint со своим знаком.'},
      offset_y_mm:{type:'number',description:'Смещение полки относительно стрелки по локальной оси Y, мм. Передаётся в SetLeaderFirstPoint со своим знаком.'},
      arrow_style:{type:'string',enum:['filled'],description:'Залитый наконечник на окружности. Для обычной операции add_end_leader с версией 30. Не совмещать с исследовательскими настройками стрелки.'},
      arrow_own_size:positive('Экспериментальное положительное значение LeaderNote.ArrowOwnSize. Сохранение значения 3 проверено при типе 0. Печатный размер видимого наконечника и единицы свойства не установлены. Требуется версия аннотаций моста 22 или новее.'),
      arrow_type:{type:'integer',enum:[-1,0,3],description:'LeaderNote.ArrowType, версия аннотаций моста 23 или новее. Только в исследовательском режиме. Документ должен принадлежать текущему сеансу, быть активным и единственным открытым в экземпляре T-FLEX. В учебном PDF при 1:1 и размере из статуса документа: -1 даёт полку и текст без наклонной линии, 0 даёт линию без наконечника, 3 даёт залитый наконечник с выемкой и вершиной на окружности. Другие масштабы, привязки, собственный размер с видимым наконечником и соответствие ЕСКД требуют отдельной проверки.'}
    },description:'Исследовательская выноска с привязкой к окружности торцевого вида.'},
    section_linear:{type:'object',additionalProperties:false,required:['mid_x_mm','mid_y_mm','length_mm'],properties:{
      ...lineMidpoint,length_mm:positive('Полная длина прямого контура в локальных мм проекции при 1:1.'),
      offset_mm:{type:'number',description:'Смещение размерной линии от контура в мм.'}
    },description:'Экспериментальный линейный размер на единственном отрезке разреза.'},
    section_between:{type:'object',additionalProperties:false,required:['first','second','expected_mm'],properties:{
      first:sectionSupport('Первая прямая опора на разрезе. Середина и длина должны выделять единственный контур.'),
      second:sectionSupport('Вторая прямая опора на том же разрезе. Выберите другой однозначно измеренный контур.'),
      expected_mm:positive('Контрольное расстояние, рассчитанное независимо.'),offset_mm:{type:'number',description:'Смещение размерной линии в мм.'},
      prefix:{type:'string',enum:['diameter'],description:'Знак Ø на линейном размере между образующими одного цилиндра, подтверждённого геометрией 3D. Требуется мост версии 31.'}
    },description:'Исследовательский размер между двумя отрезками разреза.'},
    end_diameter:{type:'object',additionalProperties:false,required:['diameter_mm','center_x_mm','center_y_mm','angle_deg','offset_mm'],properties:{
      diameter_mm:positive('Номинальный диаметр окружности в мм при 1:1. Значение ассоциативного размера вычисляет CAD.'),...circleCenter,
      angle_deg:{type:'number',description:'Угол стрелки от горизонтали в градусах. Корректный перевод поддерживается мостом версии 17 или новее.'},
      offset_mm:positive('Расстояние между окружностью и размерным числом на листе.')
    },description:'Экспериментальная привязка одного диаметра к контуру проекции, для учебных копий.'}
  },[],[{args:{section_kind:'simple'}},{description:'Вид со стороны верхней расточки. До нанесения размера проверьте видимость окружности и направление секущей линии.',args:{section_kind:'simple',end_view:'top'}}],['TFlex.Model.Model3D.SimpleDrawingProjection','TFlex.Model.Model3D.Projection.SetViewType(TFlex.Model.Model3D.ProjectionType)','TFlex.Model.Model3D.ProjectionType.TopProjection','TFlex.Model.Model3D.SimpleDrawingProjection.AddBody','TFlex.Model.Model3D.Section2DSection.Section2D','TFlex.Model.Model3D.ProjectionWithSection.ViewSection','TFlex.Model.Model2D.CircularDimension.SetDiametral'],['Автоматический выбор и сохранение встроенной рамки A3 с полями основной надписи и 1/1 подтверждены на учебном цилиндре после открытия GRB в другом процессе. Повторное создание того же листа отклоняется до изменения документа. Проверяйте фактическую рамку, компоновку листа и применимую редакцию стандарта отдельно.','Для втулки и квадратной плиты в паспортах от 21.11.2026 проверен диаметр сквозного отверстия до и после изменения Ø20 → Ø24 и открытия GRB. Для другого вида, окружности и топологии проверьте связь заново.']),
  operation('regenerate_flange_drawing','Перестроить виды фланца','document','Перестроить обе нативные проекции листа фланца и проверить наличие контуров.',{},[],[],['TFlex.Model.Model3D.Projection.Regenerate']),
  operation('regenerate_linked_drawing','Перестроить виды по внешней модели','drawing',
    'Обновить существующие проекции закреплённого листа по сохранённым 3D-моделям из открытых GRB. Проверить, что каждый вид и его размерные опоры сохранены.',
    {},[],[{description:'Откройте сохранённую исходную деталь и закрепите её отдельный чертёж. После перестроения сверяйте габарит через tflex_verify_drawing_projection.',args:{}}],
    ['TFlex.Model.Model3D.Projection.Regenerate(System.Boolean)','TFlex.Model.Model3D.Projection.FileLink'],
    ['Исходные модели должны быть открыты в том же T-FLEX и сохранены. Файлы не сохраняются этой операцией.']),
  operation('test_resize_cylinder','Изменить учебный цилиндр','test','Изменить диаметр и длину цилиндра в собственном учебном документе для проверки ассоциативности.',{target_ref:{...reference,description:'Свежая ссылка на цилиндр в собственном учебном документе, полученная из текущей ревизии.'},diameter_mm:positive('Новый диаметр цилиндра в мм.'),height_mm:positive('Новая полная длина симметричного цилиндра в мм.')},['target_ref','diameter_mm'],[],['TFlex.Model.Model3D.Cylinder.Diameter','TFlex.Model.Model3D.Cylinder.Height'],['Только исследовательский режим и документ текущего сеанса.']),
  operation('linear_array','Создать линейный массив тел','feature',
    'Создать нативный одномерный массив раздельных экземпляров одного тела по мировой оси.',
    {target_ref:{...operationReference,description:'Свежая ссылка на отдельное итоговое тело источника.'},
      name,axis:{type:'string',enum:['X','Y','Z'],description:'Мировая ось массива, положительное направление.'},
      count:{type:'integer',minimum:2,maximum:128,description:'Параметр количества позиций первого направления CAD.'},
      step_mm:positive('Шаг между позициями в мм.'),include_source:{type:'boolean',description:'Сохранить экземпляр в начальной позиции.'},
      separated:{type:'boolean',description:'По умолчанию отдельные дочерние операции. false оставляет экземпляры в одном операнде массива.'}},
    ['target_ref','axis','count','step_mm','include_source'],[{args:{
      target_ref:{document_id:'fixture',revision:1,kind:'operation',id:1},
      axis:'X',count:4,step_mm:12,include_source:true}}],
    ['TFlex.Model.Model3D.LinearArrayOperation.Direction1Number','TFlex.Model.Model3D.LinearArrayOperation.Direction1Step',
      'TFlex.Model.Model3D.ArrayOperation.Operations','TFlex.Model.Model3D.ArrayOperation.IncludeBase','TFlex.Model.Model3D.ArrayOperation.Separated'],
    ['Исследовательский режим. После построения отдельно проверьте число тел и положения экземпляров.']),
  operation('drill_side_blind_bore','Вырезать глухое отверстие от выбранной грани','test',
    'Вырезать цилиндрическое глухое отверстие в существующем прямоугольном блоке по свежей ссылке на грань и мировому центру входа.',
    {target_ref:{...operationReference,description:'Свежая ссылка на единственный итоговый Block.'},
      face_ref:typedObjectReference('face','Свежая ссылка на плоскую наружную грань этого Block из tflex_list_faces.'),
      entry_center_mm:{...vector,description:'Мировые координаты [X,Y,Z] центра входа на выбранной грани, мм.'},
      diameter_mm:{type:'number',minimum:0.02,description:'Диаметр отверстия в мм, минимум 0.02 мм.'},
      depth_mm:{type:'number',minimum:0.01,description:'Глубина от выбранной грани внутрь материала в мм, минимум 0.01 мм.'}},
    ['target_ref','face_ref','entry_center_mm','diameter_mm','depth_mm'],[{args:{
      target_ref:{document_id:'fixture',revision:12,kind:'operation',id:1},
      face_ref:{document_id:'fixture',revision:12,kind:'face',id:1,body_index:0,face_index:0},
      entry_center_mm:[20,0,6],diameter_mm:5,depth_mm:8}}],
    ['TFlex.Model.Model3D.Cylinder.Diameter','TFlex.Model.Model3D.Cylinder.Height',
      'TFlex.Model.Model3D.BooleanOperation.Function','TFlex.Model.Model3D.BooleanOperation.FirstOperands',
      'TFlex.Model.Model3D.BooleanOperation.SecondOperands','TFlex.Model.Model3D.Geometry.ModelFace.Surface',
      'TFlex.Model.Model3D.Geometry.BaseCylinderSurface.Axis','TFlex.Model.Model3D.Geometry.BasePlaneSurface.Plane',
      'TFlex.Model.Model3D.Geometry.BaseBody.ContainsPoint'],
    ['Исследовательская операция для единственного собственного активного документа с прямоугольным блоком вдоль глобальных осей.',
      'Оставьте более 0.01 мм до края входной грани и противоположной стенки. Центр привязывается к отметке плоскости с допуском 0.001 мм.',
      'Типичная ошибка — передать координаты проекции или противоположную грань. Для блока 60×40×10 от начала координат пример использует грань Y=0 и сверлит на 8 мм внутрь +Y. Вход, стенка и дно проверяются после вычитания.']),
  operation('test_edit_linear_bore_array','Изменить шаг и количество отверстий массива','test',
    'Изменить постоянные параметры исходного нераздельного линейного массива резцов. Нативное вычитание и исходный цилиндр сохраняются.',
    {target_ref:{...operationReference,description:'Свежая ссылка на единственное итоговое вычитание массива из плиты.'},
      tool_ref:{...operationReference,description:'Свежая ссылка на исходный нераздельный LinearArrayOperation.'},
      expected_count:{type:'integer',minimum:2,maximum:32,description:'Текущее измеренное число отверстий, включая исходное.'},
      expected_step_mm:positive('Текущий шаг массива вдоль X в мм.'),
      count:{type:'integer',minimum:2,maximum:32,description:'Новое число отверстий, включая исходное.'},
      step_mm:positive('Новый шаг между центрами вдоль мировой X в мм.')},
    ['target_ref','tool_ref','expected_count','expected_step_mm','count','step_mm'],[{args:{
      target_ref:{document_id:'fixture',revision:12,kind:'operation',id:4},
      tool_ref:{document_id:'fixture',revision:12,kind:'operation',id:3},
      expected_count:4,expected_step_mm:12,count:5,step_mm:10}}],
    ['TFlex.Model.Model3D.LinearArrayOperation.Direction1Number','TFlex.Model.Model3D.LinearArrayOperation.Direction1Step',
      'TFlex.Model.Model3D.ArrayOperation.Operations','TFlex.Model.Model3D.BooleanOperation.SecondOperands'],
    ['Исследовательская операция для собственной плиты с единственным вычитанием нераздельного массива сквозных цилиндров по мировой X.',
      'Пересекающиеся отверстия, выход за пределы заготовки, параметры от переменных и привязки чертежа требуют отдельной проверки.']),
  operation('test_move_pattern_cutter','Переместить резец учебного массива','test','Переместить существующий цилиндрический резец для проверки пересчёта проекций и размеров.',
    {target_ref:{...reference,description:'Свежая ссылка на единственный верхнеуровневый Subtract учебной плиты.'},
      tool_ref:{...reference,description:'Свежая ссылка на один из четырёх подчинённых цилиндрических резцов Subtract.'},
      translation_mm:{...vector,description:'Вектор перемещения в миллиметрах в плоскости XY. Длина не более 5 мм, Z равен нулю.'}},
    ['target_ref','tool_ref','translation_mm'],[{args:{target_ref:{document_id:'fixture',revision:9,kind:'operation',id:6},
      tool_ref:{document_id:'fixture',revision:9,kind:'operation',id:2},translation_mm:[2,0,0]}}],
    ['TFlex.Model.Model3D.Object3D.Transformations','TFlex.Model.Model3D.TransformationGroupContainer.AddBaseTransfGroup','TFlex.Model.Model3D.BooleanOperation.SecondOperands'],
    ['Только отдельный собственный учебный документ и исследовательский режим. Мост 41. После перемещения проверьте положение резца, объём и размеры чертежа через MCP.']),
  operation('test_resize_through_bore','Изменить отверстие учебной детали','test','Изменить сквозное отверстие в собственной учебной втулке Ø40 × 20 или плите 40 × 40 × 20 для проверки ассоциативности чертежа.',{
    target_ref:{...operationReference,description:'Свежая ссылка на итоговое вычитание, созданное операцией hole.'},
    tool_ref:{...operationReference,description:'Свежая ссылка на зависимый цилиндр, который вычитает это отверстие.'},
    diameter_mm:{...positive('Новый диаметр отверстия в мм. Разница с текущим диаметром должна превышать 0.001 мм.'),exclusiveMaximum:40},
    stock_shape:{type:'string',enum:['bushing','plate'],description:'Форма исходной заготовки: bushing по умолчанию, plate — плита 40 × 40 × 20.'}
  },['target_ref','tool_ref','diameter_mm'],[],['TFlex.Model.Model3D.BooleanOperation.FirstOperands','TFlex.Model.Model3D.BooleanOperation.SecondOperands','TFlex.Model.Model3D.BooleanOperation.OperandsArray.Operand.Operation','TFlex.Model.Model3D.Cylinder.Diameter','TFlex.Model.Document.ApplyChanges(Boolean)'],['Только исследовательский режим и тестовый документ текущего сеанса.','Требуется втулка Ø40 × 20 или явно выбранная плита 40 × 40 × 20 с осью Z, центром (0,0,0) и единственным вычитанием цилиндра. Изменение Ø20 → Ø24 у обеих заготовок проверено на T-FLEX 17.1.33.0 в паспортах от 21.11.2026. Возвращает ссылку на существующее вычитание.']),
  operation('test_move_plate_bore','Переместить сквозное отверстие в плите','test',
    'Изменить центр существующего цилиндрического резца по XY, сохранив его нативное вычитание, диаметр, глубину и соседние элементы.',
    {target_ref:{...operationReference,description:'Свежая ссылка на единственный итоговый Subtract.'},
      tool_ref:{...operationReference,description:'Свежая ссылка на подчинённый цилиндр выбранного сквозного отверстия.'},
      require_stock_datums:{type:'boolean',description:'Требовать сохранённых привязок цилиндра к трём граням исходной плиты.'},
      expected_center_xy_mm:{type:'array',minItems:2,maxItems:2,items:{type:'number'},description:'Измеренный текущий центр отверстия [X,Y] в мировой системе, мм.'},
      center_xy_mm:{type:'array',minItems:2,maxItems:2,items:{type:'number'},description:'Новый центр [X,Y] в той же мировой системе, мм.'}},
    ['target_ref','tool_ref','expected_center_xy_mm','center_xy_mm'],[{args:{
      target_ref:{document_id:'fixture',revision:33,kind:'operation',id:7},
      tool_ref:{document_id:'fixture',revision:33,kind:'operation',id:4},expected_center_xy_mm:[48,10],center_xy_mm:[53,14]}}],
    ['TFlex.Model.Model3D.BooleanOperation.SecondOperands','TFlex.Model.Model3D.Object3D.Transformations',
      'TFlex.Model.Model3D.TransformationGroupBase.AddMoveTransf','TFlex.Model.Model3D.Geometry.BaseBody.ContainsPoint'],
    ['Собственная тестовая деталь и исследовательский режим. Заготовка — прямоугольная плита с одним глухим карманом и раздельными сквозными отверстиями по мировой Z.',
      'Новый контур должен целиком помещаться в плите с зазором от соседних вырезов. Пример ошибки: передать координаты на виде вместо измеренного центра модели.',
      'Для правки повторно открытого собственного GRB с поглощённым резцом передайте require_stock_datums:true. В контексте проверьте datum_binding. При пустой геометрии резца проверяются его нативные параметры, три исходные опоры и фактическое итоговое тело. В проверенном маршруте сквозные отверстия имеют разные диаметры.',
      'Размерные привязки к параметрическому эскизу, локальной системе, резьбе или чертежу требуют отдельной проверки.']),
  operation('test_resize_tower_slot','Изменить глубину паза на цилиндрической стойке','test',
    'Поднять или опустить дно поперечного паза вокруг соосной расточки, изменив исходный блочный резец в последнем вычитании.',
    {target_ref:{...operationReference,description:'Свежая ссылка на последнее вычитание паза в закреплённой детали.'},
      tool_ref:{...operationReference,description:'Свежая ссылка на прямоугольный блочный резец этого вычитания.'},
      expected_floor_z_mm:{type:'number',description:'Измеренная текущая мировая координата Z дна, мм.'},
      depth_mm:positive('Новая глубина паза от верхнего торца вдоль мировой Z, мм.'),
      input_grb_sha256:{type:'string',minLength:64,pattern:'^[a-fA-F0-9]{64}$',description:'Хеш сохранённого GRB из tower_slot_research_editing, обязателен для документа из другого сеанса.'},
      update_existing_drawing:{type:'boolean',description:'Явно перестроить существующий лист с проверкой сохранности нативных привязок.'}},
    ['target_ref','tool_ref','expected_floor_z_mm','depth_mm'],[{args:{
      target_ref:{document_id:'fixture',revision:9,kind:'operation',id:4},
      tool_ref:{document_id:'fixture',revision:9,kind:'operation',id:3},expected_floor_z_mm:70,depth_mm:25}}],
    ['TFlex.Model.Model3D.Block.ZSize','TFlex.Model.Model3D.BooleanOperation.SecondOperands','TFlex.Model.Document.ApplyChanges(Boolean)'],
    ['Исследовательский режим. Паз по центру X пересекает обе стороны кольцевого участка вдоль Y. Дно остаётся выше ступени расточки. Для существующего листа явно передайте update_existing_drawing. Документ, открытый в новом сеансе, должен быть закреплён, активен и сохранён. Передайте input_grb_sha256 из свежего контекста.']),
  operation('test_resize_pocket_depth','Изменить глубину глухого кармана','test',
    'Отредактировать глубину существующего прямоугольного кармана в плите с мировой осью Z, сохранив вычитание и соседние отверстия.',
    {target_ref:{...operationReference,description:'Свежая ссылка на единственный итоговый Subtract.'},
      tool_ref:{...operationReference,description:'Свежая ссылка на подчинённый блок, вычитающий карман.'},
      expected_floor_z_mm:{type:'number',description:'Измеренная текущая координата дна по мировой оси Z, мм.'},
      depth_mm:positive('Новая глубина от верхней плоскости плиты, мм. Дно должно остаться внутри плиты.')},
    ['target_ref','tool_ref','expected_floor_z_mm','depth_mm'],[{args:{
      target_ref:{document_id:'fixture',revision:7,kind:'operation',id:7},
      tool_ref:{document_id:'fixture',revision:7,kind:'operation',id:6},expected_floor_z_mm:7,depth_mm:5}}],
    ['TFlex.Model.Model3D.Block.ZSize','TFlex.Model.Model3D.Primitive.Symmetry',
      'TFlex.Model.Model3D.Object3D.Transformations','TFlex.Model.Model3D.TransformationGroupBase.AddMoveTransf'],
    ['Только собственный тестовый документ в исследовательском режиме.',
      'Поддерживается цепочка вычитаний, состоящая из прямоугольной заготовки, одного глухого кармана и непересекающихся сквозных отверстий по Z.',
      'Передайте текущую координату дна и новую глубину. Например, при верхе Z=10 глубина 5 даёт дно Z=5.',
      'Чертежи, резьбы, параметрические размеры резца и пересекающиеся вырезы требуют отдельного маршрута.']),
  operation('test_resize_fillet','Изменить учебное скругление','test','Изменить постоянный радиус верхнеуровневого скругления в собственном учебном документе.',{target_ref:{...reference,description:'Свежая ссылка на верхнеуровневое скругление собственного учебного документа.'},radius_mm:positive('Новый радиус учебного скругления в миллиметрах.')},['target_ref','radius_mm'],[],['TFlex.Model.Model3D.EdgeBlending.CommonAttrib'],['Вызов MCP временно заблокирован до подтверждения безопасного нативного способа и результата BRep.']),
  operation('create_parametric_block','Восстановить параметрическую прямоугольную заготовку','primitive',
    'Создать нативный параллелепипед с именованными переменными размеров по обмеру прямоугольной заготовки.',
    {name,x_mm:positive('Полный размер по X для StockWidth, мм.'),y_mm:positive('Полный размер по Y для StockLength, мм.'),
      z_mm:positive('Полный размер по Z для StockThickness, мм.'),center_mm:vector},
    ['x_mm','y_mm','z_mm'],[{args:{x_mm:50,y_mm:30,z_mm:10,center_mm:[25,15,5]}}],
    ['TFlex.Model.Model3D.Block','TFlex.Model.Model3D.Block.XSize','TFlex.Model.Model3D.Block.YSize','TFlex.Model.Model3D.Block.ZSize',
      'TFlex.Model.Model3D.Primitive.Symmetry','TFlex.Model.Variable','TFlex.Model.Parameter'],
    ['Начинайте с пустой 3D-детали. Для реконструкции STEP сначала обмерьте подтверждённую прямоугольную геометрию в отдельном документе.']),
  operation('resize_parametric_block','Изменить именованный размер заготовки','feature',
    'Изменить одну переменную размеров существующего параметрического блока. Перестроить модель и её виды в том же документе.',
    {target_ref:typedObjectReference('operation','Свежая ссылка на итоговую операцию параметрического блока или его последнее вычитание, в том числе после открытия GRB.'),
      axis:{...axis,description:'Ось изменяемого полного размера в мировой системе координат.'},
      expected_mm:positive('Текущий полный размер по выбранной оси, мм.'),
      value_mm:positive('Новый полный размер по выбранной оси, мм. Центр блока сохраняется.')},
    ['target_ref','axis','expected_mm','value_mm'],[{args:{target_ref:sheetExample('operation',10),axis:'X',expected_mm:50,value_mm:60}}],
    ['TFlex.Model.Variable.RealValue','TFlex.Model.Document.ApplyChanges(Boolean)','TFlex.Model.Model3D.Projection.Regenerate(Boolean)'],
    ['Поддерживается один нативный прямоугольный блок или последовательность его вычитаний непересекающихся цилиндров по Z. X и Y доступны для простых отверстий. Z требует нативной связи резцов с StockThickness. При уменьшении толщины глухое отверстие должно оставаться глухим. Виды должны ссылаться на модель того же документа.']),
  operation('resize_orthogonal_profile','Изменить параметр ступенчатого профиля','feature',
    'Изменить габарит, координату уступа, ширину или глубину одной выемки либо толщину родного выдавливания. Перестроить текущий связанный чертёж.',
    {target_ref:typedObjectReference('operation','Свежая ссылка на одно выдавливание ортогонального профиля с ContourX и ContourY.'),
      parameter:{type:'string',enum:['extent_x','extent_y','ledge_x','ledge_y','notch_width','notch_depth','thickness'],
        description:'Габарит по X/Y, координата единственного уступа по X/Y, ширина или глубина одной выемки, толщина выдавливания.'},
      value_mm:positive('Новое абсолютное значение, мм.')},
    ['target_ref','parameter','value_mm'],[{args:{target_ref:sheetExample('operation',10),parameter:'notch_width',value_mm:28}}],
    ['TFlex.Model.Variable.RealValue','TFlex.Model.Model3D.ThickenExtrusion.ForwardLength','TFlex.Model.Model3D.Projection.Regenerate(Boolean)'],
    ['Один исходный профиль, одно выдавливание, виды того же документа. Выемка остаётся на своём месте по центру. Порядок координат нельзя нарушать.']),
  operation('resize_capsule_stock','Изменить параметр профиля с полукруглыми торцами','feature',
    'Изменить радиус обоих полукругов, расстояние между их центрами или толщину собственного выдавливания. Перестроить связанный лист.',
    {target_ref:typedObjectReference('operation','Актуальная ссылка на единственное выдавливание профиля с полукруглыми торцами.'),
      parameter:{type:'string',enum:['radius','straight_length','thickness'],description:'Радиус обоих торцов, расстояние между центрами дуг или толщина детали.'},
      expected_mm:positive('Текущее значение выбранного параметра, мм.'),value_mm:positive('Новое значение выбранного параметра, мм.')},
    ['target_ref','parameter','expected_mm','value_mm'],[{args:{target_ref:sheetExample('operation',10),parameter:'radius',expected_mm:11,value_mm:13}}],
    ['TFlex.Model.Variable.RealValue','TFlex.Model.Model3D.ThickenExtrusion.ForwardLength','TFlex.Model.Model3D.Projection.Regenerate(Boolean)'],
    ['Один исходный профиль и одно выдавливание, допускается цепочка цилиндрических вычитаний. Для толщины с отверстиями нужен CapsuleThickness и родные связи резцов. На связанном листе проверяются габариты, диаметры и глубины.']),
  operation('circular_array','Размножить цилиндр по окружности','feature',
    'Создать нативный круговой массив вертикальных цилиндров с исходным экземпляром и шагом 360°/число.',
    {target_ref:typedObjectReference('operation','Свежая ссылка на вертикальный цилиндр-резец.'),
      axis_origin_mm:{...vector,description:'Мировая точка на вертикальной оси массива, мм.'},
      count:{type:'integer',minimum:3,maximum:16,description:'Полное количество тел с учётом исходного цилиндра.'}},
    ['target_ref','axis_origin_mm','count'],
    [{args:{target_ref:sheetExample('operation',10),axis_origin_mm:[0,0,0],count:4}}],
    ['TFlex.Model.Model3D.CircularArrayOperation','TFlex.Model.Model3D.CircularArrayOperation.RotateStep',
      'TFlex.Model.Model3D.CircularArrayOperation.RotateAngle','TFlex.Model.Variable'],
    ['Только непересекающиеся вертикальные цилиндры. Результат — один родной массив для булевой операции. Сверьте количество, координаты и диаметры экземпляров.']),
  operation('resize_circular_bore_array','Изменить число отверстий на делительной окружности','feature',
    'Изменить именованное число отверстий родного кругового массива на осевом фланце. Перестроить текущие размеры и выноску группы.',
    {target_ref:typedObjectReference('operation','Свежая ссылка на итоговое вычитание.'),
      expected_count:{type:'integer',minimum:3,maximum:16,description:'Подтверждённое текущее число отверстий.'},
      count:{type:'integer',minimum:3,maximum:16,description:'Новое число равномерно расположенных отверстий.'},
      first_center_xyz_mm:{...vector,description:'Мировой центр исходного отверстия, от которого измеряется начальная фаза.'},
      span_mm:{type:'array',minItems:2,maxItems:2,items:{type:'number'},description:'Границы цилиндрической стенки по Z в миллиметрах.'},
      diameter_mm:positive('Подтверждённый диаметр отверстия, мм.')},
    ['target_ref','expected_count','count','first_center_xyz_mm','span_mm','diameter_mm'],
    [{args:{target_ref:sheetExample('operation',10),expected_count:4,count:6,
      first_center_xyz_mm:[30,0,0],span_mm:[0,10],diameter_mm:7}}],
    ['TFlex.Model.Model3D.CircularArrayOperation.RotateStep','TFlex.Model.Model2D.ObjectNode.ParentObject',
      'TFlex.Model.Model2D.LeaderNote.SetArrowCircle','TFlex.Model.Model2D.LeaderNote.TextOnLeader'],
    ['Перед вызовом измерьте текущий фланец. Требуется родная цепочка вращение, цилиндр, массив и вычитание.']),
  operation('resize_axial_section','Изменить параметр осевого профиля','feature',
    'Изменить одну именованную координату родного профиля вращения и обновить привязанные размеры на листе.',
    {target_ref:typedObjectReference('operation','Свежая ссылка на итоговое вращение.'),
      parameter:{type:'string',pattern:'^(?:Section|Taper)(?:Radius|Z)[1-9][0-9]?$',description:'Имя связанной переменной профиля.'},
      expected_mm:{type:'number',description:'Текущее значение переменной, мм.'},
      value_mm:{type:'number',description:'Новое значение переменной, мм. Для радиуса передаётся половина диаметра.'},
      flange_band:{type:'object',additionalProperties:false,
        description:'Для правки верхней отметки фланца с зависимым круговым массивом. Передайте текущий обмер отверстий.',
        required:['expected_count','first_center_xyz_mm','span_mm','diameter_mm'],properties:{
          expected_count:{type:'integer',minimum:3,maximum:16,description:'Текущее число отверстий.'},
          first_center_xyz_mm:{...vector,description:'Мировой центр первого отверстия массива.'},
          span_mm:{type:'array',minItems:2,maxItems:2,items:{type:'number'},description:'Текущие торцы цилиндрических стенок по Z, мм.'},
          diameter_mm:positive('Текущий диаметр крепёжных отверстий, мм.')}},
      flange_independent_bores:{type:'object',additionalProperties:false,required:['span_mm','bores'],
        description:'Сквозные независимые отверстия на редактируемом фланцевом участке. Мост 62.',
        properties:{span_mm:{type:'array',minItems:2,maxItems:2,items:{type:'number'},description:'Текущие торцы отверстий вдоль Z, мм.'},
          bores:{type:'array',minItems:1,maxItems:16,description:'Подтверждённые центры и диаметры отдельных отверстий.',
            items:{type:'object',additionalProperties:false,required:['center_mm','diameter_mm'],properties:{
              center_mm:{type:'array',minItems:2,maxItems:2,items:{type:'number'},description:'Мировой центр отверстия [X,Y], мм.'},
              diameter_mm:positive('Текущий диаметр отверстия, мм.')}}}}},
      drawing_nominal:{type:'object',additionalProperties:false,required:['expected_mm','value_mm'],
        description:'Проверка существующего ассоциативного номинала. Для радиуса укажите полный диаметр до и после правки.',
        properties:{expected_mm:positive('Текущий номинал на листе.'),value_mm:positive('Новый номинал на листе.')}}},
    ['target_ref','parameter','expected_mm','value_mm'],
    [{args:{target_ref:sheetExample('operation',10),parameter:'SectionRadius4',expected_mm:32,value_mm:34,
      drawing_nominal:{expected_mm:64,value_mm:68}}}],
    ['TFlex.Model.Variable.RealValue','TFlex.Model.Document.ApplyChanges(Boolean)','TFlex.Model.Model3D.Projection.Regenerate(Boolean)'],
    ['Для родного осевого профиля с координатами SectionRadius и SectionZ. Для фланца с массивом можно изменить верхнюю отметку его основания при нативной связи резца с торцами. Порядок координат сохраняется.']),
  operation('create_block','Создать блок или куб','primitive','Создать точный прямоугольный параллелепипед. Для куба задать одинаковые размеры X, Y и Z.',{name,x_mm:positive('Полный размер по X, мм.'),y_mm:positive('Полный размер по Y, мм.'),z_mm:positive('Полный размер по Z, мм.'),center_mm:vector},['x_mm','y_mm','z_mm'],[{args:{x_mm:5,y_mm:5,z_mm:5,center_mm:[0,0,0],name:'Куб 5 мм'}}],['TFlex.Model.Model3D.Block','TFlex.Model.Model3D.Block.XSize','TFlex.Model.Model3D.Block.YSize','TFlex.Model.Model3D.Block.ZSize'],['Положение центра и поведение Symmetry необходимо подтвердить живыми измерениями на целевой версии.']),
  operation('create_cylinder','Создать цилиндр','primitive','Создать точный цилиндр с заданным диаметром, полной высотой, центром и осью.',{name,diameter_mm:positive('Диаметр, мм.'),height_mm:positive('Полная высота, мм.'),center_mm:vector,axis},['diameter_mm','height_mm'],[{args:{diameter_mm:2,height_mm:7,center_mm:[0,0,0],axis:'Z'}}],['TFlex.Model.Model3D.Cylinder','TFlex.Model.Model3D.Cylinder.Diameter','TFlex.Model.Model3D.Cylinder.Height','TFlex.Model.Model3D.TransformationGroup.AddMoveTransf','TFlex.Model.Model3D.TransformationGroup.AddRotateTransf']),
  operation('fillet_edges','Скруглить выбранные рёбра','feature','Построить физические скругления выбранных рёбер одного итогового тела.',{name,edge_refs:{type:'array',minItems:1,maxItems:100,items:reference},radius_mm:positive('Радиус, мм.')},['edge_refs','radius_mm'],[],['TFlex.Model.Model3D.EdgeBlending','TFlex.Model.Model3D.EdgeBlending.ConstantBlendAttribute'],['Ссылки рёбер получать через tflex_list_edges. Весь набор должен принадлежать одной актуальной TopLevel-операции. Большой радиус может быть недопустим.']),
  operation('chamfer_edges','Снять фаску на выбранных рёбрах','feature','Построить физические фаски с заданной шириной и углом.',{name,edge_refs:{type:'array',minItems:1,maxItems:100,items:reference},width_mm:positive('Ширина фаски, мм.'),angle_deg:{type:'number',exclusiveMinimum:0,description:'Угол фаски в градусах, обычно45; меньше90.'}},['edge_refs','width_mm','angle_deg'],[],['TFlex.Model.Model3D.EdgeBlending','TFlex.Model.Model3D.EdgeBlending.ChamferLengthAttribute'],['Выбирать рёбра по свежим ссылкам и геометрическим координатам, не по запомненному индексу.']),
  operation('create_spiral','Построить винтовое тело по профилю','advanced','Переместить замкнутый профиль по винтовой траектории. Исследовательский маршрут для реальных витков; ещё не подтверждён как рабочий.',{name,profile_ref:reference,axis_start_mm:vector,axis_end_mm:vector,anchor_start_mm:vector,anchor_end_mm:vector,radius_mm:positive('Радиус винтовой линии, мм.'),pitch_mm:positive('Осевой шаг, мм.'),turns:positive('Количество витков.'),handedness:{type:'string',enum:['right','left']}},['profile_ref','axis_start_mm','axis_end_mm','anchor_start_mm','anchor_end_mm','radius_mm','pitch_mm','turns'],[],['TFlex.Model.Model3D.Spiral'],['Не считать готовой метрической резьбой: сечение, диаметр, длину и направление необходимо задать и независимо проверить.','Изолированная проба API пока вернула ноль твёрдых тел. Команда нужна для диагностики в загруженном CAD, а не для обычного построения.','Пустой результат возвращает verification_failed, даже если EndChanges=OK.']),
  operation('transform_operation','Повернуть и переместить тело','feature','Повернуть отдельное итоговое тело вокруг глобального начала координат и затем перенести его. Изменяет существующую операцию; последующее Unite присоединяет ребро к корпусу.',{name,target_ref:reference,translation_mm:vector,rotation_deg:{...vector,description:'Углы вокруг глобальных X,Y,Z, градусы; порядок X затем Y затем Z.'}},['target_ref','translation_mm','rotation_deg'],[{args:{target_ref:{document_id:'document-id',revision:1,kind:'operation',id:1},translation_mm:[0,5,0],rotation_deg:[90,0,0]}}],['TFlex.Model.Model3D.TransformationGroup.AddMoveTransf','TFlex.Model.Model3D.TransformationGroup.AddRotateTransf'],['Только TopLevel; не изменять поглощённый исторический операнд.','Параметры задают дополнительное преобразование, не абсолютную позу. Повтор новой мутацией добавит преобразование ещё раз.','Составные вращения требуют геометрической проверки; подтверждённые случаи перечислены в карточке операции.']),
  operation('create_capsule_profile','Создать параметрический профиль с двумя полукруглыми торцами','sketch',
    'Две параллельные прямые и два касательных полукруга одного радиуса. Профиль на Top, центр в начале координат.',
    {name,axis:{type:'string',enum:['X','Y'],description:'Мировая ось, вдоль которой расположены центры дуг.'},radius_mm:positive('Радиус полукругов и половина ширины, мм.'),
      straight_length_mm:positive('Расстояние между центрами полукругов, мм.')},
    ['axis','radius_mm','straight_length_mm'],[{args:{axis:'X',radius_mm:11,straight_length_mm:38}}],
    ['TFlex.Model.Model2D.ThreePointArcOutline','TFlex.Model.Model2D.SegmentOutline','TFlex.Model.Model3D.AreaProfile'],
    ['Начинайте с пустой 3D-детали. Полный продольный размер равен straight_length_mm + 2 × radius_mm. Возьмите created_ref и выполните extrude.']),
  operation('create_arc_line_profile','Создать замкнутый профиль из дуг и прямых','sketch',
    'Создать редактируемый 3D-профиль из точных круговых дуг и отрезков на Top в мировых XY.',
    {name,segments:{type:'array',minItems:2,maxItems:64,items:{type:'object',additionalProperties:false,
      required:['start_mm'],properties:{
        start_mm:{type:'array',items:{type:'number',minimum:-100000,maximum:100000},minItems:2,maxItems:2,
          description:'Мировая точка [X,Y] начала сегмента, мм. Порядок вершин задаёт обход.'},
        via_mm:{type:'array',items:{type:'number',minimum:-100000,maximum:100000},minItems:2,maxItems:2,
          description:'Мировая точка [X,Y], через которую проходит дуга между текущей и следующей вершинами, мм.'},
      }}}},['segments'],
    [{description:'Две полудуги с противоположными промежуточными точками образуют один круг.',args:{segments:[
      {start_mm:[-5,0],via_mm:[0,5]},{start_mm:[5,0],via_mm:[0,-5]}]}}],
    ['TFlex.Model.Model2D.FreeNode','TFlex.Model.Model2D.SegmentOutline','TFlex.Model.Model2D.ThreePointArcOutline',
      'TFlex.Model.Model2D.Area.AppendContour','TFlex.Model.Model3D.AreaProfile'],
    ['Каждый сегмент заканчивается в start_mm следующего, а последний — в начале первого.',
      'Для дуги передайте via_mm на нужной стороне хорды. Отрезок задаётся без via_mm.',
      'Один простой контур в мировых XY. Должна присутствовать хотя бы одна дуга.']),
  operation('create_scalloped_profile','Создать волнистый (лопастной) профиль','sketch',
    'Замкнутый лопастной профиль на Top. Режим по умолчанию (mode отсутствует): плотный полигон r(θ)=корень/2+амплитуда·(0.5+0.5·cos(N·θ)) — требует root_diameter_mm и lobe_amplitude_mm. Режим mode="tangent": НАСТОЯЩИЕ касательные дуги — вершина-доля радиусом tip_radius_mm (центр на окружности C=crest_diameter_mm/2−tip) и корневая дуга радиусом root_radius_mm, касающиеся внешне (|Ti−Bi|=tip+root); требует tip_radius_mm, root_radius_mm, crest_diameter_mm. Корневой низ = 2·(D−root) выводится из касательности и сверяется с чертежом. Без параметрических переменных — работает и на непустом документе. Возьмите created_ref и выполните extrude.',
    {name,mode:{type:'string',enum:['tangent'],description:'Отсутствует — косинусоидальный полигон; "tangent" — истинные касательные дуги.'},
      lobe_count:{type:'integer',minimum:3,maximum:60,description:'Число долей (лопастей), N.'},
      root_diameter_mm:positive('Режим по умолчанию: диаметр впадин контура, мм (базовый Ø обода).'),
      lobe_amplitude_mm:positive('Режим по умолчанию: высота доли над впадиной, мм.'),
      tip_radius_mm:positive('Режим tangent: радиус дуги вершины доли, мм (например R10).'),
      root_radius_mm:positive('Режим tangent: радиус корневой дуги между долями, мм (например R30).'),
      crest_diameter_mm:positive('Режим tangent: диаметр вершин долей (габаритный Ø обода), мм.'),
      segments_per_lobe:{type:'integer',minimum:4,maximum:240,description:'Сегментов на долю (гладкость), по умолчанию 16.'},
      center_x_mm:{type:'number',description:'Центр X профиля, мм; по умолчанию 0.'},
      center_y_mm:{type:'number',description:'Центр Y профиля, мм; по умолчанию 0.'}},
    ['lobe_count'],
    [{args:{lobe_count:12,root_diameter_mm:250,lobe_amplitude_mm:8}},{args:{mode:'tangent',lobe_count:12,tip_radius_mm:10,root_radius_mm:30,crest_diameter_mm:230}}],
    ['TFlex.Model.Model2D.PolylineOutline','TFlex.Model.Model2D.PolylineGeometry','TFlex.Model.Model2D.ThreePointArcOutline','TFlex.Model.Model3D.AreaProfile'],
    ['Косинусоидальный контур — полигон; tangent-контур — точные дуги с касательными стыками.','Профиль на Top; выдавливание даёт тело по +Z (start_mm — нижняя отметка). tangent требует tip+root ≥ C·sin(π/N) и целого N; при малом N/большом C может не замкнуться — уменьшайте N или растите root_radius_mm.']),
  operation('create_polygon_profile','Создать многоугольный профиль','sketch','Создать замкнутый профиль из прямых отрезков на Top.',{name,points_mm:{type:'array',minItems:3,maxItems:200,items:{type:'array',minItems:2,maxItems:2,items:{type:'number'}},description:'Последовательные вершины [X,Y], мм; последняя соединяется с первой.'}},['points_mm'],[{args:{points_mm:[[0,0],[10,0],[0,10]]}}],['TFlex.Model.Model2D.PolylineOutline','TFlex.Model.Model2D.PolylineGeometry','TFlex.Model.Model3D.AreaProfile'],['Простой контур без самопересечений; только прямые отрезки.']),
  operation('create_sheet_metal_stock','Создать листовую заготовку','test',
    'Построить нативное тело SheetMetalPart из замкнутого плоского профиля.',
    {name,profile_ref:typedObjectReference('profile','Свежая ссылка на профиль замкнутого контура заготовки.'),
      thickness_mm:positive('Постоянная толщина плоского листа, мм.')},
    ['profile_ref','thickness_mm'],[{args:{profile_ref:sheetExample('profile',5),thickness_mm:1.5}}],
    ['TFlex.Model.Model3D.SheetMetalPart.Profiles','TFlex.Model.Model3D.SheetMetalPart.Thickness'],
    ['Исследовательский режим и отдельная собственная модель.']),
  operation('bend_sheet_metal','Согнуть лист по двум точкам','test',
    'Нативная гибка по оси из двух узлов на выбранной плоской грани.',
    {name,target_ref:typedObjectReference('operation','Свежая ссылка на единственное листовое тело.'),
      face_ref:typedObjectReference('face','Свежая ссылка на плоскую грань того же листового тела.'),
      first_node_ref:typedObjectReference('node','Первый нативный 3D-узел на оси гиба.'),
      second_node_ref:typedObjectReference('node','Второй нативный 3D-узел на оси гиба.'),
      angle_deg:{...positive('Величина угла гиба в градусах, строго меньше 180.'),exclusiveMaximum:180},
      radius_mm:positive('Внутренний радиус сгиба, мм.'),k_factor:sheetFactor,
      reverse_angle:{type:'boolean',description:'Инвертировать направление гиба относительно выбранной грани.'}},
    ['target_ref','face_ref','first_node_ref','second_node_ref','angle_deg','radius_mm','k_factor','reverse_angle'],
    [{args:{target_ref:sheetExample('operation',10),face_ref:sheetExample('face',10,{body_index:0,face_index:1}),
      first_node_ref:sheetExample('node',1),second_node_ref:sheetExample('node',2),angle_deg:90,radius_mm:2,k_factor:.4,reverse_angle:false}}],
    ['TFlex.Model.Model3D.Bend.Face','TFlex.Model.Model3D.Bend.BendAxisPoint1','TFlex.Model.Model3D.Bend.BendAxisPoint2','TFlex.Model.Model3D.Bend.NLF'],
    ['Исследовательский режим. Один сгиб полной ширины на выбранной плоской грани, без вырезов ослабления. В эталоне Baseline совпала с касательной неподвижного участка при Position=Center. Для другой геометрии проверяйте сторону сгиба и фактические касательные.']),
  operation('create_sheet_neutral_surface','Построить нейтральную поверхность листа','feature',
    'Подготовить ассоциативную развёртку U-образной листовой детали с двумя прямыми гибами по 90°.',
    {name,target_ref:typedObjectReference('operation','Свежая ссылка на гнутое тело.'),
      face_refs:{type:'array',minItems:5,maxItems:5,uniqueItems:true,
        items:typedObjectReference('face','Свежая грань внутренней стороны гнутого тела.'),
        description:'Три внутренние плоские грани и две внутренние цилиндрические поверхности гибов. Если поле не задано, мост определяет этот набор по геометрии Bend.'},
      thickness_mm:positive('Положительная толщина исходного листа в миллиметрах.'),k_factor:sheetFactor},
    ['target_ref','thickness_mm','k_factor'],[{args:{target_ref:sheetExample('operation',10),
      face_refs:[1,2,3,4,5].map(face_index=>sheetExample('face',10,{body_index:0,face_index})),thickness_mm:1.5,k_factor:.4}}],
    ['TFlex.Model.Model3D.OffsetSurf.AddOffsetFace','TFlex.Model.Model3D.OffsetSurf.StoreSourceBody','TFlex.Model.Model3D.OffsetSurf.SourceOperation'],
    ['Поддержаны детали с двумя 90° гибами в одну сторону и двумя круглыми сквозными отверстиями в центральной стенке. Гнутый исходник сохраняется.']),
  operation('create_sheet_development_profile','Развернуть профиль листа','feature',
    'Построить нативный плоский 3D-профиль по связанной нейтральной поверхности.',
    {name,target_ref:typedObjectReference('operation','Свежая ссылка на результат create_sheet_neutral_surface.'),
      node_ref:typedObjectReference('node','Нативный 3D-узел в центральной нейтральной грани вне отверстий. Если не задан, мост сам выбирает и создаёт узел.')},
    ['target_ref'],[{args:{target_ref:sheetExample('operation',10)}},{args:{target_ref:sheetExample('operation',10),node_ref:sheetExample('node',20)}}],
    ['TFlex.Model.Model3D.SurfaceSetDevelopmentProfile.DevelopmentFaces','TFlex.Model.Model3D.SurfaceSetDevelopmentProfile.PointOnFace'],
    ['Профиль сохраняет нативные связи с нейтральной поверхностью и отверстиями.']),
  operation('create_sheet_flat_body','Создать плоское тело развёртки','feature',
    'Выдавить ассоциативный профиль развёртки на толщину листа.',
    {name,profile_ref:typedObjectReference('profile','Свежая ссылка на профиль create_sheet_development_profile.'),
      thickness_mm:positive('Та же толщина листа, что использовалась для нейтральной поверхности.')},
    ['profile_ref','thickness_mm'],[{args:{profile_ref:sheetExample('profile',30),thickness_mm:1.5}}],
    ['TFlex.Model.Model3D.ThickenExtrusion','TFlex.Model.Model3D.ThickenExtrusion.ForwardLength'],
    ['Проверяйте габариты, толщину и вырезы на созданном теле через created_ref. Гнутое и плоское тела сосуществуют в документе.']),
  operation('create_parametric_plate_profile','Создать параметрический профиль плиты','test',
    'Создать прямоугольник с переменной шириной и круглым отверстием, которое отстоит от правого края на заданную величину.',
    {name,width_mm:positive('Исходная ширина прямоугольника вдоль мировой X, мм.'),length_mm:positive('Постоянная длина прямоугольника вдоль мировой Y, мм.'),
      diameter_mm:positive('Полный диаметр круглого внутреннего контура, мм.'),right_offset_mm:positive('Расстояние от оси отверстия до правой стороны +X, мм.')},
    ['width_mm','length_mm','diameter_mm','right_offset_mm'],
    [{args:{width_mm:60,length_mm:30,diameter_mm:6,right_offset_mm:10}}],
    ['TFlex.Model.Variable','TFlex.Model.Parameter','TFlex.Model.Model2D.FreeNode','TFlex.Model.Model2D.SegmentOutline'],
    ['Исследовательский режим. Начало прямоугольника (0,0), ось отверстия на половине длины, профиль на Top.']),
  operation('test_edit_parametric_plate_width','Изменить ширину эскиза плиты','test',
    'Изменить исходную переменную ширины и перестроить существующее выдавливание с отверстием.',
    {target_ref:{...operationReference,description:'Свежая ссылка на единственное итоговое выдавливание в закреплённом документе.'},
      profile_ref:{...operationReference,description:'Свежая ссылка на параметрический профиль того же выдавливания и ревизии.',
        properties:{...operationReference.properties,kind:{type:'string',enum:['profile']}}},
      expected_width_mm:positive('Текущая измеренная ширина плиты по мировой X, мм.'),
      width_mm:positive('Новая ширина плиты по мировой X, мм. Отступ оси от границы +X сохраняется.')},
    ['target_ref','profile_ref','expected_width_mm','width_mm'],[{args:{
      target_ref:{document_id:'fixture',revision:9,kind:'operation',id:4},
      profile_ref:{document_id:'fixture',revision:9,kind:'profile',id:3},expected_width_mm:60,width_mm:75}}],
    ['TFlex.Model.Variable.RealValue','TFlex.Model.Document.ApplyChanges(Boolean)','TFlex.Model.ModelObject.DependsOn'],
    ['Исследовательский режим. Поддерживается собственный отдельный документ с одним выдавливанием параметрического профиля плиты.']),
  operation('create_rectangle_profile','Создать прямоугольный профиль','sketch','Создать замкнутый точный прямоугольный профиль на стандартной плоскости Top для последующего выдавливания.',{name,x_mm:positive('Ширина X, мм.'),y_mm:positive('Высота Y, мм.')},['x_mm','y_mm'],[{args:{x_mm:5,y_mm:5,name:'Основание'}}],['TFlex.Model.Model2D.PolylineOutline','TFlex.Model.Model2D.Area','TFlex.Model.Model3D.AreaProfile','TFlex.Model.Model3D.StandardWorkplane'],['Плоскость Top; прямоугольник центрирован относительно начала координат плоскости. Произвольные плоскости и редактирование ограничений эскиза пока не поддержаны этим инструментом.']),
  operation('create_circle_profile','Создать круговой профиль','sketch','Создать точный круговой профиль на стандартной плоскости Top для последующего выдавливания.',{name,diameter_mm:positive('Диаметр окружности, мм.')},['diameter_mm'],[{args:{diameter_mm:2,name:'Круг Ø2'}}],['TFlex.Model.Model2D.CircleOutline','TFlex.Model.Model2D.CircleGeometry','TFlex.Model.Model3D.AreaProfile'],['Используется штатная окружность, не полигональная аппроксимация. Плоскость Top, центр в начале координат.']),
  operation('extrude','Выполнить выдавливание','feature','Вытолкнуть ранее созданный профиль. Ссылку profile_ref брать из свежего контекста того же документа.',{name,profile_ref:reference,depth_mm:positive('Длина выдавливания, мм.'),
    bind_capsule_thickness:{type:'boolean',description:'Связать выдавливание профиля с полукруглыми торцами с CapsuleThickness. Начало на Z=0, start_mm не передаётся.'},start_mm:{type:'number',description:'Смещение выдавливания по глобальной Z, мм; по умолчанию 0.'}},['profile_ref','depth_mm'],[{args:{profile_ref:{document_id:'document-id',revision:1,kind:'profile',id:1},depth_mm:5}}],['TFlex.Model.Model3D.ThickenExtrusion','TFlex.Model.Model3D.ThickenExtrusion.ForwardLength','TFlex.Model.Model3D.ThickenExtrusion.Profile'],['Одностороннее выдавливание по направлению профиля. Склейку или вырезание выполнять отдельной булевой операцией.']),
  operation('boolean','Объединить, вычесть или пересечь','boolean','Выполнить булеву операцию над двумя операциями закреплённой модели.',{name,target_ref:reference,tool_ref:reference,type:{type:'string',enum:['Unite','Subtract','Intersect'],description:'Unite — объединение; Subtract — вычитание tool из target; Intersect — пересечение.'}},['target_ref','tool_ref','type'],[{args:{target_ref:{document_id:'document-id',revision:3,kind:'operation',id:1},tool_ref:{document_id:'document-id',revision:3,kind:'operation',id:2},type:'Subtract'}}],['TFlex.Model.Model3D.BooleanOperation','TFlex.Model.Model3D.BooleanOperation.FirstOperands','TFlex.Model.Model3D.BooleanOperation.SecondOperands']),
  operation('hole','Сделать цилиндрическое отверстие','feature','Вырезать цилиндрическое отверстие вдоль глобальной оси. Центр по умолчанию совпадает с центром габаритов. Для ступенчатого профиля можно задать координаты центра по X и Y.',{name,target_ref:reference,diameter_mm:positive('Диаметр отверстия, мм.'),axis,mode:{type:'string',enum:['through','blind'],description:'through — сквозное; blind — глухое, по умолчанию от положительной стороны оси.'},depth_mm:positive('Глубина глухого отверстия, мм; для through не указывать.'),entry_face_ref:typedObjectReference('face','Для blind: текущая наружная грань прямоугольного блока, перпендикулярная оси отверстия. Центр входа совпадает с центром этой грани.')},['target_ref','diameter_mm','mode'],[{args:{target_ref:{document_id:'document-id',revision:1,kind:'operation',id:1},diameter_mm:2,axis:'Z',mode:'through',expected:{volume_mm3:109.292036732,body_count:1,tolerance_mm3:0.001}}}],['TFlex.Model.Model3D.Cylinder','TFlex.Model.Model3D.BooleanOperation','TFlex.Model.Model3D.Operation.GeometryData.AABoundBox'],['Это составная операция Cylinder + Subtract, не нативная библиотечная Hole.','Поддерживается центр глобального bounding box и оси X/Y/Z; произвольный центр грани, наклонные грани, ступенчатые и резьбовые отверстия этим инструментом пока не поддержаны.','При blind глубина должна быть меньше габарита по выбранной оси.'])
];

// Scoped live evidence is distinct from validation of the complete parameter range.
operations.find(o=>o.id==='create_cone').status='implemented_partially_verified';
const holeOperation=operations.find(entry=>entry.id==='hole');
holeOperation.inputSchema.properties.center_xy_mm={type:'array',minItems:2,maxItems:2,items:{type:'number'},
  description:'Мировой центр [X,Y] сквозного отверстия по Z. Поддерживается одно именованное выдавливание ортогонального профиля. Мост проверит зазор до всех стенок.'};
holeOperation.limitations.push('С center_xy_mm доступны только сквозные отверстия по Z в родном ступенчатом профиле. Проверяется положение и диаметр в миллиметрах.');
operations.find(o=>o.id==='create_arc_line_profile').result_kind='profile';
operations.find(o=>o.id==='create_scalloped_profile').result_kind='profile';
const axialPolygon=operations.find(o=>o.id==='create_polygon_profile');
axialPolygon.inputSchema.properties.bind_section_coordinates={type:'boolean',
  description:'В пустой детали связать осевой профиль Front с именованными SectionRadius и SectionZ. Контур строго ортогональный и лежит на положительной стороне оси.'};
axialPolygon.inputSchema.properties.bind_taper_coordinates={type:'boolean',
  description:'Связать замкнутое сечение Front с переменными TaperRadius и TaperZ. Вершины задаются как [радиус, Z]; наклонный отрезок даёт конический переход.'};
axialPolygon.inputSchema.properties.bind_planar_coordinates={type:'boolean',
  description:'В пустой детали связать ортогональный контур на Top с именованными переменными ContourX и ContourY. Передайте [-X,-Y], минимум мировых X и Y равен нулю.'};
axialPolygon.inputSchema.properties.allow_diagonal_edges={type:'boolean',
  description:'Только с bind_planar_coordinates. Разрешить наклонные прямые рёбра простого замкнутого контура Top.'};
const cylinder=operations.find(o=>o.id==='create_cylinder');
const datumFaceKeys=['datum_x_face_ref','datum_y_face_ref','datum_z_face_ref'];
cylinder.inputSchema.properties.flange_ref={...operationReference,description:'Свежая ссылка на именованное осевое вращение для зависимого резца.'};
cylinder.inputSchema.properties.flange_independent={type:'boolean',description:'Мост 62. Связать отдельный сквозной резец с уже проверенными торцами фланца, включая повторное применение на том же участке.'};
cylinder.inputSchema.properties.flange_span_mm={type:'array',minItems:2,maxItems:2,items:{type:'number'},
  description:'Текущие координаты Z двух именованных отметок фланца, мм. Резец проходит на 1 мм за каждую.'};
cylinder.inputSchema.properties.stock_ref={...operationReference,description:'Свежая ссылка на исходный блок с именованными размерами или выдавливание с CapsuleThickness для зависимого резца.'};
cylinder.inputSchema.properties.stock_opening={type:'string',enum:['through','top','bottom'],description:'Выход резца вдоль оси. top — с положительной стороны, bottom — с отрицательной. Сквозной резец выступает на 1 мм за обе грани, глухой — за грань входа. Для параметрического блока оси X и Y требуют мост версии 60. Для профиля с полукруглыми торцами доступны ось Z и выходы through и top.'};

for(const [index,key] of datumFaceKeys.entries())
  cylinder.inputSchema.properties[key]=typedObjectReference('face','Грань исходного блока с минимальной мировой координатой '+['X','Y','Z'][index]+'.');
cylinder.inputSchema.properties.datum_offsets_mm={...vector,description:'Смещения центра цилиндра по мировым осям от выбранных трёх граней, мм. Только собственная тестовая деталь и ось Z.'};
cylinder.sources.push(...sources(['TFlex.Model.Model3D.ParallelPlaneWorkplane.BasePlane','TFlex.Model.Model3D.ParallelPlaneWorkplane.Offset','TFlex.Model.Model3D.TransformationGroupBase.AddMoveToSurfaceTransf']));
const saveTestCopy=operations.find(o=>o.id==='save_test_document_copy');
const nativeTestThread=operation('test_add_native_metric_thread','Задать нативную резьбу на учебной грани','test',
  'Добавить штатную внутреннюю резьбу на цилиндрическую стенку одного собственного тестового документа.',
  {target_ref:{...operationReference,description:'Свежая ссылка единственного итогового тела тестовой детали.'},
    face_ref:{...reference,description:'Свежая ссылка на цилиндрическую грань внутреннего отверстия.'},standard:text('Точное имя стандарта из базы T-FLEX.'),
    diameter_mm:positive('Номинальный диаметр нативной резьбы в миллиметрах.'),pitch_mm:positive('Нативный шаг резьбы в миллиметрах.'),
    length_mm:positive('Длина от входа глухого отверстия сверху по мировой оси Z, строго меньше глубины, мм. Без поля резьба занимает всю стенку.')},
  ['target_ref','face_ref','standard','diameter_mm','pitch_mm'],
  [{description:'Используйте уточнённый стандарт из базы подходящего T-FLEX и свежие ссылки тестового документа.',args:{
    target_ref:{document_id:'test-document',revision:1,kind:'operation',id:1},
    face_ref:{document_id:'test-document',revision:1,kind:'face',id:1,body_index:0,face_index:0},
    standard:'Резьба метрическая',diameter_mm:8,pitch_mm:1.25}}],
  ['TFlex.Model.Model3D.Thread','TFlex.Model.Model3D.Thread.Faces','TFlex.Model.Model3D.ThreadSpecification',
    'TFlex.Model.Model3D.Thread.StartLimitType','TFlex.Model.Model3D.Thread.EndLimitType',
    'TFlex.Model.Model3D.Thread.StartLimitPoint','TFlex.Model.Model3D.Thread.EndLimitPoint',
    'TFlex.Model.Model3D.Node3D.GeometryData.Point','TFlex.Model.ModelObject.Parents',
    'TFlex.Model.ParentObject.Type','TFlex.Model.ParentObject.Object'],
  ['Длина требует T-FLEX CAD 17.1.33.0, мост версии 50 и глухую цилиндрическую стенку с входом на верхней границе тела. Для границ создаются два служебных 3D-узла.']);
nativeTestThread.result.native_thread_limit_evidence='При заданной длине результат содержит запрошенные координаты и прочитанные до и после фиксации нативные границы.';
nativeTestThread.status='experimental_unverified';
nativeTestThread.result_kind='document';
operations.push(nativeTestThread);
const threadedBore=operation('test_edit_threaded_bore_depth','Изменить глубину отверстия под резьбой M6','test',
  'Изменить существующий резец отверстия Ø5 глубиной 9 мм в учебной плите с тремя отверстиями. Проверяет сохранение резьбы M6×1 длиной 6 мм.',
  {target_ref:{...operationReference,description:'Итоговое вычитание в учебной плите.'},
    tool_ref:{...operationReference,description:'Существующий цилиндр-резец Ø5 этого вычитания.'},
    depth_mm:{type:'number',enum:[10,12],description:'10 мм для глухого отверстия, 12 мм для сквозного в плите толщиной 12 мм.'}},
  ['target_ref','tool_ref','depth_mm'],[{args:{target_ref:sheetExample('operation',12),tool_ref:sheetExample('operation',11),depth_mm:10}}],
  ['TFlex.Model.Model3D.Cylinder.Height','TFlex.Model.Model3D.Primitive.Symmetry','TFlex.Model.Model3D.BooleanOperation.SecondOperands',
    'TFlex.Model.Model3D.Thread.Faces','TFlex.Model.Model3D.Thread.StartLimitPoint','TFlex.Model.Model3D.Thread.EndLimitPoint']);
threadedBore.status='experimental_unverified';
operations.push(threadedBore);
saveTestCopy.status='experimental_unverified';
saveTestCopy.result_kind='document';
saveTestCopy.result.saved_copy_evidence='При подтверждённой копии: verified, path, sha256, bytes, working_file_unchanged и ownership_transferred.';
cylinder.status='implemented_partially_verified';
cylinder.verification={evidence:'docs/CYLINDER-R10-H40-EVIDENCE.json',scope:{diameter_mm:20,height_mm:40,axis:'Z',center_mm:[0,0,0]},full_parameter_range_verified:false};

const polygon=operations.find(o=>o.id==='create_polygon_profile');
polygon.title='Создать замкнутый многоугольный профиль';
polygon.purpose='Создать сложный замкнутый контур из прямых отрезков для выдавливания. Вершины задаются в локальной системе плоскости Top.';
polygon.inputSchema.properties.points_mm.description='Последовательные локальные вершины Top [u,v], мм; замыкание автоматическое. В выполненном построении глобальная X=-u; знак второй оси на симметричной детали отдельно не подтверждён. Для несимметричного контура подтвердить ориентацию Top.';
polygon.limitations.push('Только один простой контур: дуги, сплайны и внутренние петли пока не поддержаны. Не называть универсальным эскизом.','Круглые участки строить точными цилиндрами/окружностями и объединять; не заменять их многоугольной аппроксимацией.');
polygon.verification={status:'partial_live_evidence',evidence:'docs/BRACKET-CONSTRUCTION.md',scope:'Два четырёхугольных профиля касательных фланца; проверены итоговые габариты и одно тело, не весь диапазон входных данных.'};
polygon.limitations.push('Для обычного AreaProfile мост может вернуть габариты без площади. В expected профиля проверяйте min_mm и max_mm. Площадь рассчитайте по вершинам и независимо подтвердите объёмом после выдавливания.');
const extrusion=operations.find(o=>o.id==='extrude');
extrusion.purpose='Выдавить замкнутый профиль (включая сложный многоугольный) на заданную длину; start_mm задаёт смещение результата по глобальной Z.';
extrusion.examples.push({description:'Фланец от Z=62 до Z=80. Ссылка — результат create_polygon_profile, а не придуманное значение.',args:{profile_ref:{document_id:'document-id',revision:1,kind:'profile',id:1},depth_mm:18,start_mm:62}});
extrusion.construction_patterns=[{id:'extrude_closed_polygon',title:'Выдавливание замкнутого многоугольного профиля',steps:['create_polygon_profile','extrude'],rules:['Для проверенного симметричного фланца применялось u=-X; ориентацию Top для несимметричных контуров подтвердить отдельно.','Взять created_ref профиля из ответа, depth_mm — длина, start_mm — нижняя отметка Z.','Для присоединения выполнить boolean Unite с текущим телом. Проверить measurement/checks.']},{id:'exact_arc_flange',title:'Фланец с точными круглыми участками и прямыми касательными',steps:['create_cylinder','create_polygon_profile','extrude','boolean'],rules:['Круглые участки — точные цилиндры.','Прямолинейные перемычки — многоугольные профили по вычисленным общим касательным.','Для окружностей R и r с расстоянием d нормаль касательной имеет компоненту (R-r)/d вдоль линии центров; d>|R-r|.']}];
const booleanOp=operations.find(o=>o.id==='boolean');
booleanOp.inputSchema.required=['target_ref','type'];
booleanOp.inputSchema.properties.tool_refs={type:'array',minItems:1,maxItems:16,items:reference,description:'Один или несколько инструментов в едином Subtract, все в том же документе и ревизии. Передать только tool_ref ИЛИ tool_refs. Для внутренней физической резьбы: [винтовой резец, цилиндр отверстия] одновременно; последовательный вложенный Boolean в испытаниях вернул пустое тело.'};
booleanOp.limitations.push('tool_refs поддерживается только для единого Subtract. Нативно испытана пара инструментов отверстие+винтовой резец; произвольные наборы не объявлены проверенными. measurements.tools.before описывает каждый инструмент отдельно; legacy expected.volume_delta_mm3 относится ко всей модели.');
booleanOp.construction_patterns=[{id:'offset_bore',title:'Отверстие в заданной точке / смещённое отверстие (offset hole)',steps:['create_cylinder','boolean'],rules:['Создать цилиндр-инструмент с нужным диаметром, центром и длиной.','Выполнить Subtract из выбранного тела; встроенная hole предназначена только для центра габаритов.']},{id:'stepped_bore',title:'Ступенчатое отверстие / ступенчатая расточка (counterbore)',steps:['create_cylinder','boolean','create_cylinder','boolean'],rules:['Вычесть сквозной цилиндр малого диаметра и соосный цилиндр расточки. Для центральной ступени вдоль мировой оси подходит hole с mode=blind, если центр габаритов совпадает с осью.','Для цилиндра, занимающего интервал от Ztop-h до Ztop, его центр равен Ztop-h/2. При добавлении запаса снаружи пересчитайте центр так, чтобы нижняя плоскость инструмента осталась на Ztop-h.','После вычитания проверьте границы обеих цилиндрических граней и плоскость уступа на Ztop-h. Проверьте итоговый объём с учётом пересечения двух вырезов.']},{id:'internal_channel',title:'Внутренний прямоугольный канал',steps:['create_block','boolean'],rules:['Создать блок-инструмент шириной b, высотой h и центром Z=отметка_дна+h/2.','Вычесть блок; пересечение с отверстиями задаёт открытые выходы канала.']}];

const transform=operations.find(o=>o.id==='transform_operation');
transform.status='implemented_partially_verified';
transform.verification={evidence:'docs/SUPPORT-EVIDENCE.json',scope:'Поворот треугольного тела вокруг X на +90° и перенос [0,5,0] мм; два ребра опоры.',full_parameter_range_verified:false};
transform.construction_patterns=[{id:'vertical_triangular_rib',title:'Наклонное треугольное ребро жёсткости (inclined rib)',steps:['create_polygon_profile','extrude','transform_operation','boolean'],rules:['Задать треугольник в Top, выдавить на толщину ребра.','Для испытанной схемы points_mm=[[-X,-Z]]; затем поворот X=+90° и перенос Y=толщина/2.','Проверить физические min_mm/max_mm отдельного ребра до Unite: толщину, высоту и положение.','Объединить с корпусом, сохраняя закреплённый документ и свежие ссылки.']}];
polygon.inputSchema.properties.points_mm.description='Локальные вершины Top [u,v], мм. На установленной CAD 17 в выполненных построениях глобальные X=-u, Y=-v; для XY используйте [-X,-Y]. Для другой плоскости/версии подтвердить ориентацию.';
polygon.limitations.push('Ориентация обеих осей Top подтверждена построением несимметричного по Y профиля ребра; это не правило для остальных рабочих плоскостей.');

booleanOp.construction_patterns.find(pattern=>pattern.id==='stepped_bore').observed_example={
  evidence:'docs/RECIPE-STEPPED-BORE-EVIDENCE.json',
  scope:'Один прогон T-FLEX CAD 17: втулка Ø40×20, соосный сквозной Ø10, расточка Ø20 на 6 мм от верхнего торца.',
  steps:['create_cylinder','hole','create_cylinder','boolean'],
  checks:['Одно тело, 40×40×20 мм и 7050π мм³.','Цилиндрические грани Ø10 при Z=0…14 и Ø20 при Z=14…20, плоский уступ при Z=14.']
};
booleanOp.construction_patterns.push(
  {id:'rectangular_housing_with_bosses',title:'Прямоугольный корпус с полостью и бобышками',
    steps:['create_block','create_block','boolean','create_cylinder','boolean'],
    rules:['Вычти прямоугольный резец полости, выступающий за верхний торец. Его нижняя плоскость задаёт толщину дна.',
      'Создай каждый цилиндр с небольшим заглублением в дно. Верхняя отметка задаёт высоту бобышки над дном.',
      'Применяй Unite к свежей ссылке на корпус и новый цилиндр. Проверь четыре стенки, дно и каждый отдельный цилиндр.'],
    observed_example:{evidence:'docs/HOUSING-FORK-EVIDENCE.json',scope:'Корпус 80×60×30, полость 72×52, дно 5, две бобышки Ø10×12.',
      steps:['create_block','create_block','boolean','create_cylinder','boolean','create_cylinder','boolean'],
      checks:['Одно тело, дно Z=5, четыре стенки по 4 мм.','Бобышки в (15,15) и (65,45), от Z=5 до Z=17.']}},
  {id:'fork_with_coaxial_bores',title:'Вилка с зазором и двумя соосными отверстиями',
    steps:['create_block','create_block','boolean','create_cylinder','boolean'],
    rules:['Вычти паз за пределы открытого торца и сквозь всю высоту, оставив перемычку.',
      'Пропусти один цилиндр через обе губки вдоль общей оси. Проверь два отдельных цилиндрических участка и пустоту между ними.',
      'При расчёте объёма вычти только материал губок: зазор удалён предыдущим шагом.'],
    observed_example:{evidence:'docs/HOUSING-FORK-EVIDENCE.json',scope:'Вилка 50×30×30, зазор 10, перемычка 15, два Ø8 по Y.',
      steps:['create_block','create_block','boolean','create_cylinder','boolean'],
      checks:['Одно тело, две губки по 10 мм, ось (X=40,Z=15).','Участки отверстий Y=0…10 и Y=20…30.']}}
);
transform.construction_patterns.find(pattern=>pattern.id==='vertical_triangular_rib').observed_example={
  evidence:'docs/RECIPE-INCLINED-RIB-EVIDENCE.json',
  scope:'Один прогон T-FLEX CAD 17: основание 40×30×6, ребро толщиной 4 мм, профиль XZ (0,5), (24,5), (0,17).',
  steps:['create_block','create_polygon_profile','extrude','transform_operation','boolean'],
  checks:['Одно тело, 40×30×17 мм и 7684 мм³ с учётом пересечения 92 мм³.','Границы наклонной грани (0,−2,6)…(22,2,17), вертикальная грань на X=0.']
};

operations.find(o=>o.id==='create_sheet_neutral_surface').result_kind='surface';
for(const id of ['create_sheet_neutral_surface','create_sheet_development_profile','create_sheet_flat_body'])
  operations.find(o=>o.id===id).status='implemented_partially_verified';
operations.find(o=>o.id==='create_spiral').status='experimental_unverified';
operations.find(o=>o.id==='test_resize_cylinder').status='experimental_unverified';
operations.find(o=>o.id==='linear_array').status='experimental_unverified';
for(const id of ['create_sheet_metal_stock','bend_sheet_metal','create_parametric_plate_profile','test_edit_parametric_plate_width','test_edit_linear_bore_array','drill_side_blind_bore'])
  operations.find(o=>o.id===id).status='experimental_unverified';
operations.find(o=>o.id==='drill_side_blind_bore').result.side_blind_bore_evidence=
  'До и после фиксации: ось и диаметр стенки, положение плоского дна, точки пустоты и материала, габариты, число тел и измеренный съём объёма.';
operations.find(o=>o.id==='test_move_pattern_cutter').status='experimental_unverified';
operations.find(o=>o.id==='test_resize_through_bore').status='experimental_unverified';
delete operations.find(o=>o.id==='test_regenerate_plate_for_bore_move').inputSchema.properties.expected;
operations.find(o=>o.id==='test_move_plate_bore').status='experimental_unverified';
for(const id of ['test_resize_pocket_depth','test_resize_tower_slot'])operations.find(o=>o.id===id).status='experimental_unverified';
operations.find(o=>o.id==='test_resize_fillet').status='experimental_unverified';
const subsequentSheet=operation('add_subsequent_drawing_sheet','Добавить последующий лист учебного чертежа','test',
  'Добавить пустую страницу чертежа со штатной форматкой последующего листа в собственном тестовом документе с оформленным первым листом.',
  {first_page_name:text('Точное имя ранее оформленного первого листа.'),
    page_name:text('Новое уникальное имя листа.'),
    sheet_format:{type:'string',enum:['A4','A3'],description:'Вертикальный A4 (210×297 мм) или горизонтальный A3 (420×297 мм).'},
    test_mode:{type:'boolean',enum:[true],description:'Явное подтверждение исследовательской мутации в собственном документе.'}},
  ['first_page_name','page_name','sheet_format','test_mode'],[],
  ['TFlex.Model.Page.#ctor(TFlex.Model.Document,TFlex.Model.PageType)','TFlex.Model.Model2D.Object2D.Page',
    'TFlex.Model.Model2D.Fragment.#ctor(TFlex.Model.FileLink)','TFlex.Model.Model2D.Object2D.CreateObject()'],
  ['Только исследовательский режим, активный единственный собственный тестовый документ и подходящий мост.',
    'Штатный файл последующих листов берётся из подключённой установки. Нумерация в штампе, геометрия рамки и соответствие нормативному профилю требуют отдельной проверки.']);
subsequentSheet.status='experimental_unverified';
subsequentSheet.result_kind='document';
delete subsequentSheet.inputSchema.properties.expected;
subsequentSheet.result.subsequent_sheet_evidence='Формат и физические границы созданной страницы, новый нативный фрагмент и сохранность первой рамки.';
operations.push(subsequentSheet);
const rectangleSheet=operation('create_parametric_rectangle_sheet','Создать параметрический лист прямоугольника','drawing',
  'На новом листе построить замкнутый прямоугольник с привязанными линейными размерами и, при необходимости, внутренние окружности с диаметральными размерами.',
  {page_name:{...text('Уникальное имя нового листа.'),maxLength:80},
    width_mm:{type:'number',minimum:0.01,maximum:100000,description:'Ширина прямоугольника, мм.'},
    height_mm:{type:'number',minimum:0.01,maximum:100000,description:'Высота прямоугольника, мм.'},
    circles:{type:'array',maxItems:32,description:'Непересекающиеся внутренние окружности без касания между собой или со сторонами.',items:{
      type:'object',additionalProperties:false,required:['center_mm','diameter_mm'],properties:{
        center_mm:{type:'array',items:{type:'number',exclusiveMinimum:0},minItems:2,maxItems:2,description:'Центр [X,Y] относительно нижнего левого угла, мм.'},
        diameter_mm:positive('Диаметр, мм.')
      }
    }}},
  ['page_name','width_mm','height_mm'],[{args:{page_name:'Прямоугольник',width_mm:40,height_mm:25}}],
  ['TFlex.Model.Page.#ctor(TFlex.Model.Document,TFlex.Model.PageType)','TFlex.Model.Variable',
    'TFlex.Model.Model2D.SegmentOutline','TFlex.Model.Model2D.LinearDimension.SetSegment',
    'TFlex.Model.Model2D.CircleOutline','TFlex.Model.Model2D.CircularDimension.SetDiametral'],
  ['Требуется активный несохранённый документ 2D, созданный в текущей сессии. Новый лист содержит одну 2D деталь.']);
rectangleSheet.status='implemented_partially_verified';
rectangleSheet.result_kind='document';
delete rectangleSheet.inputSchema.properties.expected;
rectangleSheet.result.rectangle_sheet_evidence='Подтверждение построения: verified, page_name, closed_outline, variables, edges, dimensions с привязкой linked_edge и circular_contours с центрами, диаметрами и идентификаторами диаметральных размеров.';
operations.push(rectangleSheet);
const roughnessAbsolute=operation('add_roughness_absolute','Поставить учебный знак шероховатости','test',
  'Создать на выбранном собственном тестовом листе нативный знак Ra в абсолютных координатах.',
  {page_name:text('Точное уникальное имя существующего листа.'),
    x_mm:{type:'number',description:'Абсолютная позиция X на странице, мм.'},
    y_mm:{type:'number',description:'Абсолютная позиция Y на странице, мм.'},
    ra:text('Положительное номинальное значение Ra в мкм, десятичная строка.'),
    source:text('Явная ссылка или идентификатор утверждённого источника значения.'),
    test_mode:{type:'boolean',enum:[true],description:'Явное подтверждение исследовательской мутации в собственном документе.'}},
  ['page_name','x_mm','y_mm','ra','source','test_mode'],[],
  ['TFlex.Model.Model2D.RoughnessSymbol.#ctor(TFlex.Model.Document)','TFlex.Model.Model2D.RoughnessSymbol.Page',
    'TFlex.Model.Model2D.RoughnessSymbol.SetAbsolute(TFlex.Model.Parameter,TFlex.Model.Parameter)',
    'TFlex.Model.Model2D.RoughnessSymbol.SetHeightParameter(TFlex.Model.Model2D.RoughnessHeightParameterType,System.String,System.String,System.String,System.String)',
    'TFlex.Model.Model2D.RoughnessHeightParameterType.RaNom','TFlex.Model.Model2D.Object2D.CreateObject()'],
  ['Только исследовательский режим, собственный активный тестовый документ и подходящая версия моста.',
    'Проверяется нативный объект, тип и значение. Координаты после записи, печатный вид, утверждение источника и ассоциативная привязка остаются непроверенными.']);
roughnessAbsolute.status='experimental_unverified';
roughnessAbsolute.result_kind='document';
delete roughnessAbsolute.inputSchema.properties.expected;
roughnessAbsolute.result.roughness_evidence='Идентичность, лист, значение и ссылка нативного знака. Позиция и утверждение источника требуют отдельных доказательств.';
operations.push(roughnessAbsolute);
const shaftSource=operations.find(o=>o.id==='create_flange_drawing').inputSchema.properties;
const shaftDrawing=operation('create_shaft_drawing','Создать учебный чертёж вала','drawing',
  'Создать главный продольный вид цилиндра вдоль Z и вид снизу над ним на общей вертикальной оси.',
  {sheet_format:{type:'string',enum:['A3','A4'],default:'A3',description:'Физический формат листа. По умолчанию горизонтальный A3 (420×297 мм). Вертикальный A4 (210×297 мм) экспериментальный и требует мост версии 15 или новее.'},
    view_scale:shaftSource.view_scale,frame_template_path:shaftSource.frame_template_path,
    frame_fields:{...shaftSource.frame_fields,properties:{...shaftSource.frame_fields.properties,
      format:{...shaftSource.frame_fields.properties.format,description:'Обозначение физического формата листа, заданного в sheet_format (по умолчанию A3).'}}},
    end_position_mm:{...shaftSource.end_position_mm,description:'Точка привязки вида снизу [X,Y] на листе в мм. По умолчанию [210,205] для A3 и [105,205] для A4, либо на 95 мм выше заданной точки главного вида.'},
    side_position_mm:{...shaftSource.section_position_mm,description:'Точка привязки главного вида [X,Y] на листе в мм. По умолчанию [210,110] для A3 и [105,110] для A4, либо на 95 мм ниже заданной точки вида снизу.'},
    side_linear:{...shaftSource.section_linear,description:'Экспериментальный размер длины по прямому контуру главного вида. Координаты середины задаются в локальной странице проекции.'},end_diameter:shaftSource.end_diameter},
  [],[],['TFlex.Model.Model3D.SimpleDrawingProjection.SetViewType'],['Только исследовательский режим. На учебном цилиндре A4 со штатной форматкой подтверждены два вида, перестроение размеров длины и диаметра и сохранение их связей после открытия GRB в другом процессе. Автоматический выбор форматки для этого маршрута проверен с имитацией моста. Компоновку конкретной детали проверяйте отдельно.']);
shaftDrawing.status='experimental_unverified';operations.push(shaftDrawing);
const shaftRegenerate=operation('regenerate_shaft_drawing','Перестроить учебный чертёж вала','drawing',
  'Перестроить ранее созданные обычные виды учебного вала.',{},[],[],['TFlex.Model.Model3D.Projection.Regenerate'],['Только исследовательский режим. Проверены учебные цилиндры.']);
shaftRegenerate.status='experimental_unverified';operations.push(shaftRegenerate);
const sectionDimension=operation('add_section_linear_dimension','Добавить линейный размер разреза','drawing',
  'Поставить размер на отрезке существующего разреза, используя координаты и длину контура страницы проекции.',
  {section_linear:operations.find(o=>o.id==='create_flange_drawing').inputSchema.properties.section_linear},
  ['section_linear'],[],['TFlex.Model.Model2D.LinearDimension.SetSegment'],['Нужен однозначный контур. Связь и обновление размера подтверждены на учебных деталях. Компоновку листа проверяйте отдельно.']);
sectionDimension.status='implemented_partially_verified';
operations.push(sectionDimension);
const moveLinearAnnotation=operation('adjust_drawing_linear_offset','Сместить линейный размер','drawing',
  'Изменить смещение размерной линии существующего линейного размера. Мост сверяет новое смещение, номинал и нативные опоры. Признак bounds_changed показывает, изменились ли измеренные границы размера.',
  {object_id:text('ID линейного размера из инспекции листа.'),expected_mm:positive('Текущее значение размера.'),
    offset_mm:{type:'number',minimum:-200,maximum:200,description:'Знаковое смещение размерной линии в миллиметрах, не координата на листе.'}},['object_id','expected_mm','offset_mm'],
  [{description:'Подставьте ID линейного размера текущей ревизии из инспекции листа.',args:{object_id:'0x400000A',expected_mm:30,offset_mm:-15}}],
  ['TFlex.Model.Model2D.Dimension.Offset1','TFlex.Model.ModelObject.DependsOn']);
moveLinearAnnotation.result_kind='document';
moveLinearAnnotation.status='implemented_partially_verified';
operations.push(moveLinearAnnotation);
const moveDrawingView=operation('move_drawing_view','Сместить существующий базовый вид','drawing',
  'Сместить независимый базовый вид или базовый вид с одним выровненным осевым разрезом. Сохраняет идентичность проекций и опоры размеров.',
  {view_id:text('Нативный object_id проекции из инспекции листа или обёртки DrawingView из снимка выделения текущей ревизии.'),
    delta_mm:{type:'array',items:{type:'number',minimum:-100,maximum:100},minItems:2,maxItems:2,
      description:'Смещение [X, Y] в миллиметрах листа.'}},['view_id','delta_mm'],
  [{args:{view_id:'0x27000001',delta_mm:[15,-10]}}],
  ['TFlex.Model.Model3D.Projection.SetTiePoint(System.Double,System.Double)','TFlex.Model.Model3D.Projection.Bind',
    'TFlex.Model.Model3D.ProjectionWithSection.ViewSection','TFlex.Model.Model3D.Model2DSection.Projection',
    'TFlex.Model.Model2D.SectionViewSymbol.Nodes','TFlex.Model.Model2D.FreeNode.X','TFlex.Model.Model2D.FreeNode.Y',
    'TFlex.Model.Model2D.DrawingView.Transformation','TFlex.Model.ModelObject.DependsOn'],
  ['Поддержаны простая проекция со свободной точкой привязки и лист А3 или А4. Сложные зависимости, несколько связанных разрезов и неизвестную рамку мост отклоняет до записи.',
    'При вертикальной секущей с двумя свободными точками разрез следует за видом по Y. Мост проверяет границы листа, соседние виды, номера объектов и привязки размеров. Читаемость аннотаций проверяют отдельно.']);
moveDrawingView.result_kind='document';
moveDrawingView.status='implemented_partially_verified';
operations.push(moveDrawingView);
const scaleDrawingView=operation('scale_drawing_view','Изменить масштаб торцевого вида и связанного разреза','drawing',
  'Проверить нативное изменение масштаба существующего торцевого вида и связанного разреза учебной втулки с 1:1 на 1:2.',
  {view_id:text('Нативный object_id торцевой проекции из инспекции листа текущей ревизии.'),
    scale:{type:'number',enum:[0.5],description:'Масштаб двух связанных проекций. 0,5 соответствует 1:2.'},
    scale_linked_section:{type:'boolean',enum:[true],description:'Явное согласие на изменение масштаба связанного разреза.'}},['view_id','scale','scale_linked_section'],
  [{args:{view_id:'0x77000001',scale:0.5,scale_linked_section:true}}],
  ['TFlex.Model.Model3D.Projection.Scale','TFlex.Model.Document.ApplyChanges(System.Boolean)',
    'TFlex.Model.Model3D.Projection.Regenerate(System.Boolean)',
    'TFlex.Model.Model3D.ProjectionWithSection.ViewSection','TFlex.Model.ModelObject.DependsOn',
    'TFlex.Model.Model2D.Dimension.Value','TFlex.Model.Model2D.DrawingView.Transformation'],
  ['Исследовательский режим, тестовая втулка Ø40/Ø20 × 20, торцевой вид и центрированный вертикальный осевой разрез в 1:1.',
    'Требуются три ассоциативных размера. Точки привязки проекций и секущая сохраняют положение. Штамп и другие обозначения масштаба требуют отдельного обновления и проверки.']);
scaleDrawingView.result_kind='document';
scaleDrawingView.status='experimental_unverified';
operations.push(scaleDrawingView);
const addPerpendicularDrawingSection=operation('test_add_perpendicular_drawing_section','Добавить второй осевой разрез втулки','drawing',
  'Добавить перпендикулярный нативный разрез на существующем учебном листе втулки Ø40/Ø20 × 20 в масштабе 1:1.',
  {position_mm:{type:'array',items:{type:'number'},minItems:2,maxItems:2,description:'Точка размещения нового вида [X, Y] в миллиметрах листа.'},
    label:{type:'string',enum:['Б'],default:'Б',description:'Буква новой секущей и подписи вида.'}},
  ['position_mm'],[{args:{position_mm:[280,220],label:'Б'}}],
  ['TFlex.Model.Model3D.ProjectionWithSection.ViewSection','TFlex.Model.Model3D.ProjectionWithSection.UseHatch',
    'TFlex.Model.Model3D.Model2DSection.Projection','TFlex.Model.Model3D.Section2DSection.Section2D',
    'TFlex.Model.Model2D.SectionViewSymbol.Nodes','TFlex.Model.Model3D.ProjectionAreaArray',
    'TFlex.Model.Model2D.Area.GetContour','TFlex.Model.ModelObject.DependsOn'],
  ['Исследовательский режим, один открытый активный документ сеанса, существующий прямой разрез А–А и три нативных размера втулки.',
    'Мост проверяет неизменность существующих видов, секущей и опор размеров, угол 90°, связь нового вида с торцевым и границы штриховки по обеим стенкам.']);
addPerpendicularDrawingSection.result_kind='document';
addPerpendicularDrawingSection.status='experimental_unverified';
operations.push(addPerpendicularDrawingSection);
const drawingDiameterPlacement=operation('adjust_drawing_outer_diameter','Перенести существующий Ø40','drawing',
  'Изменить размещение выбранного ассоциативного диаметра на торцевом виде контрольной втулки.',
  {view_id:text('Нативный ID торцевого вида из обмера документа.'),object_id:text('Нативный ID диаметрального размера Ø40.'),
    angle_deg:{type:'number',minimum:0,exclusiveMaximum:360,description:'Угол новой позиции номинала в локальной системе вида, градусы.'},
    offset_mm:{type:'number',minimum:5,maximum:60,description:'Радиальный отступ вспомогательного узла от проекционной окружности, мм в координатах страницы вида.'}},
  ['view_id','object_id','angle_deg','offset_mm'],[{args:{view_id:'0x1',object_id:'0x2',angle_deg:210,offset_mm:24}}],
  ['TFlex.Model.Model2D.Dimension.SetArrowNodeAttachObject','TFlex.Model.Model2D.DimensionNodeType.ToNominal'],
  ['Узкий исследовательский маршрут для переноса Ø40 на собственной втулке после масштабирования и обновления штампа. Создаёт единственный вспомогательный узел положения номинала.']);
drawingDiameterPlacement.result_kind='document';
drawingDiameterPlacement.status='experimental_unverified';
operations.push(drawingDiameterPlacement);

const scaledDrawingReflow=operation('reflow_scaled_drawing','Оформить лист после смены масштаба','drawing',
  'Обновить поле масштаба штатного штампа и разнести существующую подпись прямого разреза с соседними размерами.',
  {view_id:text('Нативный object_id торцевой проекции из текущей инспекции листа. Обе проекции уже должны иметь 1:2.')},
  ['view_id'],[{args:{view_id:'0x77000001'}}],
  ['TFlex.Model.Model2D.Fragment.GetVariableValue(System.String,System.Boolean)',
    'TFlex.Model.FragmentVariableValue.TextValue','TFlex.Model.Model2D.LineText.Y','TFlex.Model.ModelObject.Regenerate'],
  ['Исследовательский режим, собственная тестовая втулка Ø40/Ø20 × 20 с одним связанным разрезом и штатной рамкой первого листа.',
    'Обновляются существующие штамп и подпись. CAD сверяет исходные опоры, номиналы и отсутствие контактов подписи с аннотациями. PDF проверяйте отдельно.']);
scaledDrawingReflow.result_kind='document';
scaledDrawingReflow.status='experimental_unverified';
operations.push(scaledDrawingReflow);
const endLinearDimension=operation('add_end_linear_dimension','Добавить линейный размер торцевого вида','drawing',
  'Поставить ассоциативный размер на единственном прямом контуре существующего торцевого вида учебного чертежа с разрезом.',
  {end_linear:{...shaftSource.section_linear,description:'Середина и длина прямого контура в локальной системе торцевой проекции в масштабе 1:1. Мост учитывает масштаб вида.',properties:{...shaftSource.section_linear.properties,
    length_mm:positive('Длина прямого контура и ожидаемое значение размера, мм.')}}},
  ['end_linear'],[],['TFlex.Model.Model2D.LinearDimension.SetSegment','TFlex.Model.Model2D.LinearDimension.SetOffsets'],
  ['Требуется версия аннотаций моста 17 или выше. В обычном режиме доступны целые размеры в миллиметрах. Компоновку проверяйте отдельно.']);
endLinearDimension.status='implemented_partially_verified';
endLinearDimension.result_kind='document';
endLinearDimension.result.drawing_evidence='end_linear содержит выбранный контур, ожидаемое и измеренное значение, а также проверку привязки после фиксации транзакции.';
operations.push(endLinearDimension);
const betweenDimension=operation('add_section_between_dimension','Добавить размер между линиями разреза','drawing',
  'Поставить размер между двумя прямыми контурами существующего разреза.',
  {section_between:operations.find(o=>o.id==='create_flange_drawing').inputSchema.properties.section_between,
    contour_extent:{type:'object',additionalProperties:false,description:'Габарит между характерными точками проекции или экстремумами дуг.',required:['axis','first','second','expected_mm'],properties:{
      axis:{type:'string',enum:['x','y'],description:'Ось измерения на выбранном виде.'},
      ...Object.fromEntries(['first','second'].map(key=>[key,{type:'object',additionalProperties:false,description:'Опора размера, прочитанная из контуров текущей ревизии.',required:['outline_id','kind'],properties:{
        outline_id:text('Идентификатор контура.'),kind:{type:'string',enum:['point','arc'],description:'Характерная точка отрезка или экстремум дуги.'},
        point_id:{type:'integer',minimum:0,maximum:4294967295,description:'Нативный номер характерной точки отрезка.'},
        side:{type:'string',enum:['min','max'],description:'Край дуги на оси измерения.'}
      }}])),
      expected_mm:positive('Контрольный габарит модели.'),offset_mm:{type:'number',description:'Смещение размерной линии.'},
      prefix:{type:'string',enum:['diameter'],description:'Ставит Ø по противоположным крайним точкам одной видимой дуги. Требуется мост 37.'}
    }}},[],[],['TFlex.Model.Model2D.LinearDimension.SetTwoOutlines','TFlex.Model.Model2D.LinearDimension.SetTwoNodes'],['Обе опоры должны быть однозначны.']);
betweenDimension.status='implemented_partially_verified';
operations.push(betweenDimension);
const diameterDimension=operation('add_end_diameter_dimension','Добавить диаметральный размер','drawing',
  'Поставить размер на окружности существующего торцевого вида.',
  {end_diameter:operations.find(o=>o.id==='create_flange_drawing').inputSchema.properties.end_diameter},
  ['end_diameter'],[],['TFlex.Model.Model2D.CircularDimension.SetDiametral'],['Нужна однозначная окружность. Связь и обновление диаметра подтверждены на учебных деталях. Компоновку проверяйте отдельно.']);
diameterDimension.status='implemented_partially_verified';
operations.push(diameterDimension);
const pitchCircleDimension=operation('add_pitch_circle_dimension','Размер делительной окружности отверстий','drawing',
  'Построить нативный диаметр окружности через центры трёх проекций отверстий.',
  {pitch_circle:{type:'object',additionalProperties:false,description:'Опоры делительной окружности и положение её размерного числа.',required:['outlines','diameter_mm','center_x_mm','center_y_mm','angle_deg','offset_mm'],properties:{
    outlines:{type:'array',minItems:3,maxItems:3,uniqueItems:true,items:text('ID окружности отверстия.'),description:'Три разные окружности отверстий на одном виде текущей ревизии.'},
    diameter_mm:positive('Контрольный диаметр делительной окружности в миллиметрах модели.'),
    center_x_mm:projectionLength('Локальная координата X центра делительной окружности в миллиметрах модели.'),
    center_y_mm:projectionLength('Локальная координата Y центра делительной окружности в миллиметрах модели.'),
    angle_deg:{type:'number',description:'Направление размещения числа диаметра на листе.'},
    offset_mm:positive('Вынос числа диаметра в миллиметрах на листе.'),
    show_centerline:{type:'boolean',description:'Мост 40. Добавить видимую штрихпунктирную окружность на те же три опоры.'},
  }}},['pitch_circle','view'],[{args:{view:'base-view',pitch_circle:{outlines:['0x3000011','0x3000012','0x3000013'],
    diameter_mm:40,center_x_mm:0,center_y_mm:0,angle_deg:35,offset_mm:22}}}],
  ['TFlex.Model.Model2D.ObjectNode','TFlex.Model.Model2D.CircleConstruction.SetThreeNodes','TFlex.Model.Model2D.CircularDimension.SetDiametral',
    'TFlex.Model.Model2D.ConstructionOutline.#ctor(TFlex.Model.Document,TFlex.Model.Model2D.Construction)','TFlex.Model.Model2D.Outline.PatternName'],
  ['Для размера требуется мост 35, для видимой делительной линии — мост 40. Привязка использует три центра на одном виде.',
    'После записи делительной линии вызовите tflex_inspect_flange_dimension_layout с include_rendered_annotations=true. Проверьте три привязки и отрисовку по ID линии из pitch_centerline_evidence. Codemode выполняет эту проверку автоматически.']);
pitchCircleDimension.status='implemented_partially_verified';
pitchCircleDimension.result_kind='document';
operations.push(pitchCircleDimension);
const pitchStepDimension=operation('add_pitch_step_dimension','Угловой шаг отверстий','drawing',
  'Построить угловой размер между двумя соседними отверстиями с центром, привязанным к трём окружностям.',
  {pitch_step:{type:'object',additionalProperties:false,description:'Три опоры и сектор углового шага.',required:['outlines','diameter_mm','center_x_mm','center_y_mm','expected_deg','offset_mm'],properties:{
    outlines:{...pitchCircleDimension.inputSchema.properties.pitch_circle.properties.outlines,description:'Первые две окружности задают сектор против часовой стрелки, третья подтверждает центр делительной окружности.'},
    diameter_mm:positive('Контрольный диаметр делительной окружности в миллиметрах модели.'),
    center_x_mm:projectionLength('Локальная координата X центра делительной окружности в миллиметрах модели.'),
    center_y_mm:projectionLength('Локальная координата Y центра делительной окружности в миллиметрах модели.'),
    expected_deg:{type:'number',exclusiveMinimum:0,exclusiveMaximum:180,description:'Измеренный шаг соседних позиций в градусах.'},
    offset_mm:positive('Вынос дуги за центры отверстий в миллиметрах на листе.'),
  }}},['pitch_step','view'],[{args:{view:'base-view',pitch_step:{outlines:['0x300000F','0x300000E','0x300000D'],
    diameter_mm:36,center_x_mm:0,center_y_mm:0,expected_deg:90,offset_mm:8}}}],['TFlex.Model.Model2D.LineConstruction.SetDividingNodes',
    'TFlex.Model.Model2D.IntersectionNode','TFlex.Model.Model2D.LineConstruction.SetThroughNodes',
    'TFlex.Model.Model2D.AngularDimension.SetTwoConstructions'],['Требуется мост 39. Три центра на одном виде текущей ревизии.']);
pitchStepDimension.status='implemented_partially_verified';
pitchStepDimension.result_kind='document';
operations.push(pitchStepDimension);
const endLeader=operation('add_end_leader','Добавить выноску торцевого вида','drawing',
  'Создать нативную выноску на однозначно выбранной окружности проекции.',
  {end_leader:operations.find(o=>o.id==='create_flange_drawing').inputSchema.properties.end_leader},
  ['end_leader'],[],['TFlex.Model.Model2D.LeaderNote.SetArrowCircle','TFlex.Model.Model2D.LeaderNote.SetLeaderFirstPoint'],
  ['Обычный режим с версией аннотаций 29 или новее. Явная форма и размер наконечника доступны только для исследования. Текст и печатное положение требуют проверки.']);
endLeader.status='implemented_partially_verified';
endLeader.result_kind='document';
operations.push(endLeader);
const radialDimension=operation('add_end_radial_dimension','Добавить радиальный размер дуги','drawing',
  'Поставить нативный радиальный размер на проекции с выбором дуги по центру, радиусу и концам.',
  {end_radial:{type:'object',description:'Параметры выбора дуги на указанном виде и расположения радиального размера.',additionalProperties:false,required:['center_x_mm','center_y_mm','radius_mm','start_x_mm','start_y_mm','end_x_mm','end_y_mm','angle_deg','offset_mm'],properties:{
    ...circleCenter,radius_mm:positive('Радиус измеренной дуги в мм при 1:1.'),
    start_x_mm:projectionLength('Координата X нативного начала дуги (StartX).'),
    start_y_mm:projectionLength('Координата Y нативного начала дуги (StartY).'),
    end_x_mm:projectionLength('Координата X нативного конца дуги (EndX).'),
    end_y_mm:projectionLength('Координата Y нативного конца дуги (EndY).'),
    angle_deg:{type:'number',description:'Угол стрелки в градусах; перевод подтверждён для одной учебной дуги. Требуется мост версии 20 или новее.'},
    placement:{type:'string',enum:['opposite'],description:'Версия 30. Помещает текст с противоположной стороны от точки привязки дуги, например снаружи разреза вместо штриховки. Проверьте экспорт.'},
    offset_mm:{type:'number',description:'Расстояние от размерного числа до окружности в мм для SetRadial. Итоговое положение числа проверьте на PDF.'}
  }}},['end_radial'],[],['TFlex.Model.Model2D.CircularDimension.SetRadial'],['Обычный режим с версией аннотаций 29 или новее. Связи для скругления и паза сохраняются после открытия GRB. Обновление радиального размера после изменения модели требует проверки.']);
radialDimension.status='implemented_partially_verified';
operations.push(radialDimension);
const angularDimension=operation('add_section_angular_dimension','Добавить угловой размер разреза','drawing',
  'Создать угловой размер между двумя прямыми контурами существующего разреза.',
  {section_angular:{type:'object',description:'Два контура разреза, направления и ожидаемый угол для экспериментального ассоциативного размера.',additionalProperties:false,required:['first','second','position','expected_deg'],properties:{
    first:operations.find(o=>o.id==='create_flange_drawing').inputSchema.properties.section_between.properties.first,
    second:operations.find(o=>o.id==='create_flange_drawing').inputSchema.properties.section_between.properties.second,
    verified_outline_corner:{type:'boolean',description:'Острый угол наклонной наружной стенки к продолжению прямой базы на явно заданном обычном виде. Мост 63 проверяет обе привязки и размещение до записи.'},
    use_construction_rays:{type:'boolean',description:'Только изолированный исследовательский сеанс. Связать угол с направленными лучами через указанные концы контуров. Порядок лучей задаёт сектор, position должен быть BetweenHeadAndHead.'},
    position:{type:'string',enum:['BetweenHeadAndHead','BetweenHeadAndTail','BetweenTailAndHead','BetweenTailAndTail'],description:'Направления измерения выбирают сектор между прямыми. Проверьте дугу и число в PDF.'},
    expected_deg:{type:'number',exclusiveMinimum:0,exclusiveMaximum:360,description:'Независимо рассчитанное ожидаемое значение угла в градусах.'},
    offset_mm:{type:'number',description:'Смещение размерной дуги относительно начала первой выносной линии, мм. Знак и выбранный сектор проверяйте по расположению дуги на PDF.'},
    text_offset:{type:'number',description:'Экспериментальное смещение размерного числа вдоль дуги. Требуется версия аннотаций моста 10 или новее. Единицы и направление требуют проверки.'},
    text_anchor_projection_mm:{type:'array',minItems:2,maxItems:2,items:{type:'number'},description:'Экспериментальный узел [X,Y] в локальных мм страницы разреза 1:1. Только исследовательский режим и единственный активный учебный документ текущего сеанса. Требуется версия аннотаций моста 24 или новее. Исключает text_offset. Фактическое положение размерного числа требует проверки PDF.'},
    shelf_offset:{type:'number',description:'Экспериментальная длина полки. Требуется версия аннотаций моста 10 или новее. Единицы и направление требуют проверки.'}
  }}},['section_angular'],[],['TFlex.Model.Model2D.AngularDimension.SetTwoOutlines'],['В обычном режиме флаг verified_outline_corner разрешает угол 25–85° между наклонным контуром и продолжением горизонтальной базы на обычном виде в масштабе 1:1. Требуется мост 63. Для остальных углов требуется исследовательский режим и мост 9 или новее. На учебных разрезах подтверждены значение и две связи после открытия для 90° и для 45° на блоке с фаской 8×45°. Испытанные компоновки 45° не приняты: в одной линейный размер пересекал знак секущей, в другой дуга пересекала контур и штриховку, а число было вне сектора. Рабочее размещение и остальные варианты угла требуют отдельной проверки PDF.']);
angularDimension.status='experimental_unverified';
operations.push(angularDimension);
// Revisions, object IDs and topological indices illustrate the shape returned by the live queries.
const sampleOperationRef = {document_id:'example-document',revision:12,kind:'operation',id:101};
const sampleEdgeRef = {...sampleOperationRef,kind:'edge',body_index:0,edge_index:2};
export const sampleFlangeSheet = 'ПС 28.00.009 — Торцевой вид и разрез';
const operationExamples = {
  activate_test_document:{description:'В собственном тестовом сеансе с уже закреплённым документом. После вызова убедитесь, что context.document.active равно true.',args:{}},
  close_test_document:{description:'Только для собственного сохранённого тестового документа. Сверьте путь и отсутствие изменений с момента сохранения, затем проверьте список документов.',args:{}},
  regenerate_flange_drawing:{description:'После открытия своего GRB с уже созданным листом фланца перечитайте виды, контуры и связи размеров.',args:{}},
  regenerate_shaft_drawing:{description:'Перестройте два существующих обычных вида учебного вала и сравните размеры с измеренной моделью.',args:{}},
  test_resize_cylinder:{description:'Учебный цилиндр Ø36 × 20. Подставьте свежую ссылку на цилиндр из закреплённого документа и проверьте перестроение длины и диаметра.',args:{
    target_ref:sampleOperationRef,diameter_mm:46,height_mm:30,
  }},
  test_resize_through_bore:{description:'Втулка Ø40 × 20 с единственным сквозным Ø20. Подставьте ссылки на итоговое вычитание и его собственный цилиндр-резец из одной ревизии.',args:{
    stock_shape:'bushing',target_ref:sampleOperationRef,tool_ref:{...sampleOperationRef,id:102},diameter_mm:24,
  }},
  fillet_edges:{description:'Блок 20 × 12 × 8 с центром в начале координат. Для R2 вдоль X запросите tflex_list_edges с границами [-10,6,4] и [10,6,4]. При matched_count=1 подставьте полученную ссылку ребра вместо условной.',args:{
    edge_refs:[sampleEdgeRef],radius_mm:2,
  }},
  chamfer_edges:{description:'Фаска 0,5 × 45° на одном прямом ребре блока. Отберите ребро по измеренным концам и направлению через tflex_list_edges. Для нескольких рёбер нужны ссылки одной исходной операции в той же ревизии.',args:{
    edge_refs:[sampleEdgeRef],width_mm:0.5,angle_deg:45,
  }},
  add_subsequent_drawing_sheet:{description:'Диагностический запрос для собственного первого листа со штатной форматкой. Сверьте имя первого листа и уникальность нового. При успехе отдельно проверьте рамку и номер в PDF обоих листов.',args:{
    first_page_name:sampleFlangeSheet,page_name:'Учебный чертёж — лист 2',sheet_format:'A4',test_mode:true,
  }},
  add_roughness_absolute:{description:'Общий знак Ra 3,2 по учебному заданию. Подставьте ссылку на реальный пункт задания. Координаты указаны на листе A3.',args:{
    page_name:sampleFlangeSheet,x_mm:200,y_mm:250,ra:'3,2',source:'Учебное задание, пункт «Общая шероховатость»',test_mode:true,
  }},
  create_shaft_drawing:{description:'Один цилиндр Ø36 × 20 вдоль Z с центром в начале координат. Два обычных вида на A3 со штатной форматкой, диаметр на торцевом виде.',args:{
    sheet_format:'A3',view_scale:1,side_position_mm:[210,110],end_position_mm:[210,205],
    end_diameter:{diameter_mm:36,center_x_mm:0,center_y_mm:0,angle_deg:45,offset_mm:10},
  }},
  add_section_linear_dimension:{description:'Плита 40 × 40 × 20 при масштабе 1:1. Проверьте, что на разрезе есть единственный наружный отрезок длиной 20 с указанной серединой.',args:{
    section_linear:{mid_x_mm:0,mid_y_mm:20,length_mm:20,offset_mm:-10},
  }},
  add_end_linear_dimension:{description:'Торцевой вид плиты 40 × 40 при 1:1. Выберите сторону длиной 40 с серединой (0,20) по измерениям этого вида.',args:{
    end_linear:{mid_x_mm:0,mid_y_mm:20,length_mm:40,offset_mm:-40},
  }},
  add_section_between_dimension:{description:'Для разреза той же плиты проверьте обе наружные образующие и фактический порядок их концов. Независимый номинал ширины равен 40 мм.',args:{
    section_between:{first:{mid_x_mm:0,mid_y_mm:-20,length_mm:20,end:false},
      second:{mid_x_mm:0,mid_y_mm:20,length_mm:20,end:false},expected_mm:40,offset_mm:18},
  }},
  add_end_diameter_dimension:{description:'Размер сквозного отверстия Ø20 с центром в начале торцевой проекции. Перед нанесением убедитесь, что найдена ровно одна такая окружность.',args:{
    end_diameter:{diameter_mm:20,center_x_mm:0,center_y_mm:0,angle_deg:160,offset_mm:30},
  }},
  add_end_leader:{description:'Выноска к окружности Ø20 на торцевом виде 1:1. Полка смещена от стрелки на (+34,+30) мм. Сверьте текст, объект привязки и видимость наконечника на PDF.',args:{
    end_leader:{diameter_mm:20,center_x_mm:0,center_y_mm:0,text:'Отверстие',angle_deg:35,offset_x_mm:34,offset_y_mm:30,arrow_type:3},
  }},
  add_end_radial_dimension:{description:'Дуга R2 на торцевом виде асимметричной плиты 1:1. В другом виде перечитайте центр, начало и конец дуги с сохранением их порядка.',args:{
    end_radial:{center_x_mm:28,center_y_mm:-18,radius_mm:2,start_x_mm:28,start_y_mm:-20,end_x_mm:30,end_y_mm:-18,angle_deg:295,offset_mm:10},
  }},
  add_section_angular_dimension:{description:'Учебная фаска 6 × 45°, масштаб 1:1. Обе связи проверялись в CAD. Размещение дуги рядом с подписью А–А требует отдельной сверки на PDF.',args:{
    section_angular:{first:{mid_x_mm:3,mid_y_mm:20,length_mm:14,end:false},
      second:{mid_x_mm:-7,mid_y_mm:17,length_mm:Math.hypot(6,6),end:true},position:'BetweenTailAndTail',expected_deg:45,offset_mm:18},
  }},
};
for(const [id,example] of Object.entries(operationExamples)) operations.find(operation=>operation.id===id).examples.push(example);
const resizeFillet = operations.find(operation=>operation.id==='test_resize_fillet');
resizeFillet.execution_disabled_reason=
  'TEST_FILLET_RESIZE_DISABLED: изменение радиуса скругления временно отключено до подтверждения безопасного нативного способа и результата BRep';
resizeFillet.example_unavailable_reason=
  'При корректной ссылке и положительном radius_mm MCP возвращает TEST_FILLET_RESIZE_DISABLED до обращения к CAD. Безопасное изменение радиуса ожидает нативной проверки.';
operations.find(operation=>operation.id==='create_spiral').example_unavailable_reason=
  'В диагностическом запуске Spiral завершил транзакцию с пустой физической геометрией и статусом verification_failed. Для выбора маршрута физической резьбы см. BASIC-METRIC-THREAD-GUIDE.md.';
for(const definition of operations.filter(o=>['create_rectangle_profile','create_circle_profile','create_polygon_profile'].includes(o.id)))Object.assign(definition.inputSchema.properties,profilePlacementProperties);
for(const definition of operations){definition.result=definition.result||{status:'succeeded | failed | verification_failed | committed_unverified | outcome_unknown',created_ref:'Свежая ссылка созданного объекта в закреплённом документе.',measurement:'Нативные измерения соответствующего типа геометрии.'};if(definition.inputSchema.properties.expected)Object.assign(definition.inputSchema.properties.expected.properties,expectedMetricProperties);}
for(const definition of operations){definition.result_kind=definition.result_kind||(['create_document','open_document','save_document','close_step_analysis','create_flange_drawing','regenerate_flange_drawing','regenerate_linked_drawing','create_shaft_drawing','regenerate_shaft_drawing','add_section_linear_dimension','add_section_between_dimension','add_end_diameter_dimension','add_end_radial_dimension','add_section_angular_dimension'].includes(definition.id)?'document':definition.id.endsWith('_profile')?'profile':definition.id==='transform_operation'?'preserve_selected':'solid');definition.result.measurements='Explicit model.before/after, target.before, tool.before, result.after; legacy measurement and expected use whole-model scope.';}
const namedDrawingOperations=['add_section_linear_dimension','add_section_between_dimension','add_section_angular_dimension',
  'add_end_linear_dimension','add_end_diameter_dimension','add_end_radial_dimension','add_end_leader','add_pitch_circle_dimension','add_pitch_step_dimension'];
for(const definition of operations.filter(o=>namedDrawingOperations.includes(o.id))){
  definition.inputSchema.properties.view={type:'string',minLength:1,maxLength:80,
    description:'Точное имя или ID вида из диагностики закреплённого листа. При двух разрезах указывайте конкретный разрез.'};
}
for(const definition of operations.filter(o=>['create_flange_drawing','regenerate_flange_drawing'].includes(o.id)))
  definition.result.drawing_evidence='Виды, контуры, размеры и кандидатные контуры областей штриховки area_geometry_candidate. Число областей не доказывает верную границу; проверенные прямоугольные петли ограничены учебной втулкой Ø40×20 с отверстием Ø20/Ø24 при 1:1. Неподдерживаемая геометрия не считается проверенной.';
for(const definition of operations){
  const id=definition.id;
  definition.guidance={...operationGuidance[id],...documentDrawingOperationGuidance[id],
    ...modelOperationGuidance[id],...definition.guidance};
  definition.common_guidance=commonGuidance;
}
operations.splice(0,operations.length,...enrichParameterGuidance(operations));
for(const definition of operations)definition.outputSchema=operationOutputSchema(definition.result_kind);
for(const definition of operations.filter(o=>['create_parametric_block','resize_parametric_block'].includes(o.id))){
  definition.result.parametric_block_evidence='Нативные переменные, измеренные размеры и состояние связанных видов до и после операции.';
  definition.outputSchema.properties.parametric_block_evidence=parametricBlockEvidenceSchema;
}

operations.find(o=>o.id==='circular_array').status='implemented_partially_verified';
const circularEdit=operations.find(o=>o.id==='resize_circular_bore_array');
circularEdit.status='implemented_partially_verified';
circularEdit.result.circular_bore_edit='Проверенное число отверстий, исходная фаза и идентификаторы сохранённых аннотаций.';
circularEdit.outputSchema.properties.circular_bore_edit={type:'object',additionalProperties:true,
  properties:{verified:{type:'boolean'},count_before:{type:'integer'},count_after:{type:'integer'},
    drawing:{type:'object',additionalProperties:true}}};
const axialEdit=operations.find(o=>o.id==='resize_axial_section');
axialEdit.status='implemented_partially_verified';
axialEdit.result.axial_section_edit='Та же родная операция, профиль и проверенные номиналы на привязанных видах до и после правки.';
axialEdit.outputSchema.properties.axial_section_edit={type:'object',additionalProperties:true,
  properties:{verified:{type:'boolean'},parameter:{type:'string'},before_mm:{type:'number'},after_mm:{type:'number'},
    projection_ids:{type:'array',items:{type:'string'}},
    updated_dimensions:{type:'array',items:{type:'object',properties:{id:{type:'string'},value_mm:{type:'number'}}}}}};

const operationGroups=[...new Set(operations.map(row=>row.group))].sort();
const operationStatuses=[...new Set(operations.map(row=>row.status))].sort();
const schemaAliases=new Map([
  ['prismaticblock','create_block'],['rectangularblock','create_block'],
  ['roundedge','fillet_edges'],['filletedge','fillet_edges'],['chamferedge','chamfer_edges'],
]);
const operationSpelling=id=>String(id).trim().toLowerCase().replace(/[ _-]+/g,'');

export function catalogSchemaId(query){
  const key=operationSpelling(query);
  return operations.find(row=>operationSpelling(row.id)===key)?.id??schemaAliases.get(key)??null;
}

const operationSearchStopWords = new Set(('выбранном выбранной выбранные выбранных выделенном выделенной выделенные выделенных '+
  'мм град градусов сторону стороной радиусом диаметром размером прошу пожалуйста надо нужно можно текущем открытом '+
  'построй построить создай создать сделай сделать добавь добавить поставь поставить выполни выполнить одно одной другом другого').split(' '));
const operationSearchAliases = {
  create_block:'кубик параллелепипед',
  create_polyline_path:'ломаная ломаную ломаной отрезки отрезков пространственный путь',
  create_arc_line_profile:'дуги дугами круговых дуг дуга хорда chord arcs',
  create_circle_profile:'окружность круглый круглая эскиз',
  create_sheet_metal_stock:'листовой металл заготовка сгиб',
  create_sphere:'шар шарик',
  fillet_edges:'закругли скругли филет',
  chamfer_edges:'снять фаску срежь кромку',
  extrude:'вытянуть вытяни выдавить выдавливать',
  boolean:'вычти вычесть объединение пересечение булева',
  hole:'сверление просверлить просверли сверли сквозное глухое отверстие',
  loft_profiles:'лофт переход по сечениям',
  sweep_profile:'протянуть протяжка по траектории',
  move_drawing_view:'перемести передвинь сдвинь сдвинуть вид',
  add_end_radial_dimension:'размер радиуса',
  add_end_diameter_dimension:'размер диаметра',
};
const chamferIntent=JSON.parse(readFileSync(new URL('../catalog/operation-intent.json',import.meta.url),'utf8')).chamfer_with_radius;
const chamferRadius=new RegExp(chamferIntent.pattern,'iu');
const boreDiameterEdit=/(?:увелич|уменьш|измен|измени|расточ|расшир|задай|поменяй)[а-яё]*\s+(?:(?:диаметр|выбранн[а-яё]+|выделенн[а-яё]+|существующ[а-яё]+|это|сквозн[а-яё]+)\s+){0,4}отверсти[ея]/iu;
const boreCenterEdit=/(?:перенес|сдвин|перемест|смест)[а-яё]*\s+(?:(?:центр|выбранн[а-яё]+|выделенн[а-яё]+|существующ[а-яё]+|это)\s+){0,4}отверсти[ея]/iu;
const newBore=/(?:сверл|просверл|выреж|сдела|добав|созда)[а-яё]*[^.!?]{0,35}отверсти/iu;
const holeAnnotation=/размер\s+(?:одного\s+)?отверсти[яй].{0,26}(?:черт[её]ж|лист|вид|проекци)/iu;
const blindBoreDepth=/глубин[а-яё]*\s*(?:[:=]|до\s+)?\s*\d/iu;
const drawingDiameter=/(?:постав|простав|нанес|добав|укаж)[а-яё]*.{0,26}(?:диаметр|[ø⌀]).{0,35}(?:черт[её]ж|лист|вид|проекци|разрез)|диаметральн[а-яё]+\s+размер/iu;
const drawingRadial=/(?:постав|простав|нанес|добав|укаж)[а-яё]*.{0,24}(?:радиус|радиальн[а-яё]+\s+размер).{0,28}(?:черт[её]ж|лист|вид|проекци|разрез|дуг)/iu;
const drawingLinear=/(?:постав|простав|нанес|добав|укаж)[а-яё]*.{0,23}(?:линейн[а-яё]+\s+размер|габарит[а-яё]*\s+размер|размер.{0,20}между)/iu;
const operationSearchCues = {
  create_sheet_metal_stock:/(?<![а-яё])(?:лист|листов[а-яё]+\s+заготовк[а-яё]*)(?=\s|[,.;!?]|$)[^.!?]{0,36}(?:для\s+(?:последующ[а-яё]+\s+)?(?:сгиб|гибк)|под\s+(?:сгиб|гибк))/iu,
  add_subsequent_drawing_sheet:/(?:втор[а-яё]+|следующ[а-яё]+|последующ[а-яё]+)\s+лист[^.!?]{0,42}(?:черт[её]ж|форматк|штамп)/iu,
  create_cone:/(?:заготовк|тел[оа]|торц).{0,90}сужа[ею]|(?:усеч[её]нн|коническ).{0,24}(?:тел|заготовк|форма)/iu,
  create_cylinder:/(?:кругл[а-яё]+ (?:стержень|заготовк)|одинаков[а-яё]+\s+диаметр).{0,55}(?:диаметр|ø|⌀|высот|длин|оси)|одинаков[а-яё]+\s+диаметр.{0,20}по всей длине/iu,
  create_torus:/кольц[оа]\s+круглого\s+сечения|центр[а-яё]* сечений.{0,24}на окружности/iu,
  revolve_profile:/(?:полн[а-яё]+\s+оборот|осесимметричн[а-яё]+.{0,35}из.{0,14}сечени)/iu,
  sweep_profile:/(?:проведи|протяни|провести|протянуть).{0,28}(?:сечение|профиль).{0,28}(?:направляющ|траектори)/iu,
  shell_body:/(?:короб|оболочк|без крышки).{0,60}стенк.{0,16}толщин/iu,
  linear_array:/(?:экземпляр|копи).{0,35}в ряд|повтори.{0,12}тел[оа].{0,26}с шагом/iu,
  resize_parametric_block:/(?:параметрическ|родно[йг])[^.]{0,25}блок[^.]{0,20}(?:шире|толщин|длин|высот)|толщину.{0,25}прямоугольного блока.{0,40}переменной/iu,
  resize_orthogonal_profile:/(?:углуби|измени глубину).{0,26}прямоугольн[а-яё]+ выемк/iu,
  resize_axial_section:/(?:наружн[а-яё]+ ступень осево[йг]|(?:углуби|измени).{0,17}осевую расточк)/iu,
  chamfer_edges:/(?:скос|фаск).{0,35}(?:шириной|углом).{0,23}45/iu,
  fillet_edges:/(?:кромк|р[её]бр).{0,35}плавн[а-яё]+ переход.{0,8}r\s*\d/iu,
  transform_operation:/(?:сдвинь|перемести).{0,20}(?:выбранн[а-яё]+ корпус|тел[оа]).{0,34}(?:ориентаци|поворачива)/iu,
  extrude:/(?:выдави|вытолкни).{0,24}(?:профиль|контур)|(?:контур|профиль).{0,30}по его нормали|из.{0,23}многоугольника призм/iu,
  boolean:/(?:общ(?:ий|ую|ая).{0,14}об[ъь][её]м|где тела пересекаются)/iu,
  create_document:/(?:нов(?:ую|ый|ая)|пуст(?:ую|ой|ая)|чист(?:ую|ый|ая)).{0,38}(?:документ|3d[- ]?детал)|(?:втулк|модел).{0,25}как 3d[- ]?документ/iu,
  open_document:/(?:открой|открыть).+\.grb|\.grb.+(?:открой|открыть)/iu,
  close_test_document:/(?:закрой|закрыть).{0,25}(?:собственн|учебн|тестов)|(?:учебн|тестов).{0,35}(?:закрой|закрыть)/iu,
  save_document:/(?:сохрани|запиши).{0,20}(?:документ|изменени|закрепл[её]нн)/iu,
  adjust_drawing_linear_offset:/(?:сдвинь|смести|перенеси|отодвинь).{0,25}размерн[а-яё]* лини/iu,
  adjust_drawing_outer_diameter:/(?:уже проставленн|существующ).{0,12}(?:ø|⌀|диаметр).{0,22}(?:угол|вынос)/iu,
  add_end_linear_dimension:/размер.{0,25}отрезка.{0,24}(?:торца|торцевом)/iu,
  add_end_diameter_dimension:/(?:проставь|укажи|нанеси|добавь).{0,12}(?:ø|⌀|диаметр).{0,42}(?:отверсти|окружност|торцев)/iu,
  add_end_leader:/надпись.{0,10}со стрелк|стрелк.{0,18}полк/iu,
  add_end_radial_dimension:/размер\s*r\s.+дуг|(?:радиус|радиальн).{0,30}дуг/iu,
  add_section_angular_dimension:/(?:угол|углов).{0,43}(?:на разрезе|разреза)|разрез.{0,28}(?:угол|углов)/iu,
};
const operationSearchWords = value => (String(value??'').toLowerCase().replaceAll('ё','е').match(/[a-zа-я]+/g)||[])
  .filter(word=>word.length>2&&!operationSearchStopWords.has(word));
function operationFieldScore(word,field,weight) {
  if(field.includes(word))return weight;
  if(word.length<4)return 0;
  return field.some(candidate=>{
    const length=Math.min(5,word.length,candidate.length);
    return length>=4&&candidate.slice(0,length)===word.slice(0,length);
  })?0.7*weight:0;
}
const operationSearchIndex = new Map(operations.map(row=>[row.id,{
  title:operationSearchWords(row.title),
  aliases:operationSearchWords(operationSearchAliases[row.id]),
  id:operationSearchWords(row.id),
  purpose:operationSearchWords(row.purpose),
  searchable:JSON.stringify(row).toLocaleLowerCase('ru'),
}]));
const genericOperationTerms = /^(?:детал|элемен|тел[аоу]?$|операц|геометр|модел|объект|нов(?:ый|ую|ое)|друг|размер|значени|всех|докумен)/;
function operationSearchRelevance(operation,terms) {
  const fields=operationSearchIndex.get(operation.id);
  let score=0, primary=0;
  for(const term of terms){
    const weight=genericOperationTerms.test(term)?0.35:1;
    const direct=Math.max(operationFieldScore(term,fields.title,4),
      operationFieldScore(term,fields.aliases,4),operationFieldScore(term,fields.id,3));
    score+=weight*Math.max(direct,operationFieldScore(term,fields.purpose,1.4));
    primary=Math.max(primary,weight*direct);
  }
  if(terms[0]&&(fields.aliases.includes(terms[0])||fields.title[0]===terms[0]))score+=3;
  return primary>=2||score>=3?score:0;
}

function preferredOperation(query){
  if ((drawingDiameter.test(query)||holeAnnotation.test(query))&&!/делительн|углов[а-яё]+\s+шаг/iu.test(query))
    return /на\s+(?:осевом\s+)?разрезе/iu.test(query)?'add_section_between_dimension':'add_end_diameter_dimension';
  if (drawingRadial.test(query))return 'add_end_radial_dimension';
  if (drawingLinear.test(query)){
    if (/между|габарит/iu.test(query))return 'add_section_between_dimension';
    return /торцев|торец/iu.test(query)?'add_end_linear_dimension':'add_section_linear_dimension';
  }
  if(boreDiameterEdit.test(query))return 'test_resize_through_bore';
  if(boreCenterEdit.test(query))return 'test_move_plate_bore';
  if(newBore.test(query)){
    const sideBlind=/глух[а-яё]+/iu.test(query)&&/боков[а-яё]+\s+гран/iu.test(query)&&blindBoreDepth.test(query);
    return sideBlind?'drill_side_blind_bore':'hole';
  }
  return null;
}

export function findOperations({query='',group,status,limit=20}={}) {
  const filterGroup=typeof group==='string'?group.trim().toLowerCase():group;
  const filterStatus=typeof status==='string'?status.trim().toLowerCase():status;
  const invalidFilters={};
  if(filterGroup&&!operationGroups.includes(filterGroup)&&filterGroup!=='recipe')invalidFilters.group=group;
  if(filterStatus&&!operationStatuses.includes(filterStatus)&&filterStatus!=='verified')invalidFilters.status=status;
  const directId=query?catalogSchemaId(query):null;
  const ambiguity=!directId&&chamferRadius.exec(query);
  if(ambiguity)return {status:'succeeded',total:0,operations:[],
    clarification:chamferIntent.question.replaceAll('{size}',ambiguity[1])};
  const preferred=directId?null:preferredOperation(query);
  const words=String(query).toLocaleLowerCase('ru').trim().split(/\s+/).filter(Boolean);
  const terms=[...new Set(operationSearchWords(query))].slice(0,32);
  const ambiguousSheet=/^\s*(?:(?:добавь|добавить|сделай|создай|построй)\s+)?лист[.!?]?\s*$/iu.test(query);
  const matches=[];
  const boreEdit=['test_resize_through_bore','test_move_plate_bore'].includes(preferred)&&!newBore.test(query);
  for(const operation of operations){
    if(ambiguousSheet&&!directId)continue;
    const {id,title,group,purpose,status,mutates,guidance}=operation;
    if(!directId&&words.length&&id==='create_arc_line_profile'&&!/дуг|хорд|\barcs?\b|\bchords?\b/iu.test(query))continue;
    if((filterGroup&&group!==filterGroup)||(filterStatus&&status!==filterStatus)||(directId&&id!==directId))continue;
    const literal=words.length>0&&words.every(word=>operationSearchIndex.get(id).searchable.includes(word));
    const patterns=(operation.construction_patterns||[]).filter(pattern=>{
      const label=(pattern.id+' '+pattern.title).toLocaleLowerCase('ru');
      return words.length>0&&words.every(word=>label.includes(word));
    });
    const relevance=directId||!words.length?0:operationSearchRelevance(operation,terms)+
      (operationSearchCues[id]?.test(query)?8:0)+(id===preferred?24:0);
    if(!directId&&words.length&&!literal&&!patterns.length&&!relevance)continue;
    if((boreEdit||preferred?.endsWith('_dimension'))&&['hole','drill_side_blind_bore'].includes(id))continue;
    const summary={id,title,group,purpose,status,mutates,when_to_use:guidance?.when_to_use,
      avoid_when:guidance?.avoid_when,next_actions:guidance?.next_actions,
      ...(operation.execution_disabled_reason&&{execution_disabled_reason:operation.execution_disabled_reason})};
    if(patterns.length)summary.matching_patterns=patterns.map(({id,title,steps,observed_example})=>({
      id,title,steps,...(observed_example?{observed_example:{scope:observed_example.scope,steps:observed_example.steps}}:{}),
    }));
    matches.push({summary,score:relevance+(literal?0.5:0)+(patterns.length?20:0)});
  }
  matches.sort((a,b)=>b.score-a.score);
  return {status:'succeeded',total:matches.length,
    operations:matches.slice(0,Math.max(1,Math.min(100,Number(limit)||20))).map(row=>row.summary),
    ...(Object.keys(invalidFilters).length&&{invalid_filters:invalidFilters,available_groups:[...operationGroups,'recipe'],
      available_statuses:[...new Set([...operationStatuses,'verified'])]})};
}

export function describeOperation(id) {
  const found=operations.find(o=>o.id===id);
  if(!found)throw new Error('UNKNOWN_OPERATION: '+id);
  return structuredClone(found);
}

function validate(schema,value,path='args') {
  if(schema.type==='object') {
    if(!value||typeof value!=='object'||Array.isArray(value))throw new Error(path+': object required');
    for(const k of schema.required||[])if(!(k in value))throw new Error(path+'.'+k+': required');
    for(const [k,v] of Object.entries(value)){if(!Object.hasOwn(schema.properties||{},k)){if(schema.additionalProperties===false)throw new Error(path+'.'+k+': unknown field');}else validate(schema.properties[k],v,path+'.'+k);}
  } else if(schema.type==='array') {
    if(!Array.isArray(value)||value.length<(schema.minItems??0)||value.length>(schema.maxItems??Infinity))throw new Error(path+': invalid array length');
    value.forEach((v,i)=>validate(schema.items,v,path+'['+i+']'));
  } else if(schema.type==='number'||schema.type==='integer') {
    if(typeof value!=='number'||!Number.isFinite(value)||(schema.type==='integer'&&!Number.isInteger(value)))throw new Error(path+': finite '+schema.type+' required');
    if(value<(schema.minimum??-Infinity)||value<=(schema.exclusiveMinimum??-Infinity)||value>(schema.maximum??Infinity)||value>=(schema.exclusiveMaximum??Infinity))throw new Error(path+': number out of range');
  } else if(schema.type==='string'&&(typeof value!=='string'||value.length<(schema.minLength??0)))throw new Error(path+': string required');
  else if(schema.type==='boolean'&&typeof value!=='boolean')throw new Error(path+': boolean required');
  else if(schema.type==='null'&&value!==null)throw new Error(path+': null required');
  if(schema.enum&&!schema.enum.includes(value))throw new Error(path+': value is not allowed');
}
/** Deliberately small schema subset shared with reviewed declarative recipes. No executable schema hooks. */
export function validateValue(schema,value) {
  const visit=(s,depth=0)=>{
    if(!s||typeof s!=='object'||Array.isArray(s)||depth>12||!['object','array','string','number','integer','boolean','null'].includes(s.type))throw new Error('Unsupported workflow input schema');
    const allowed=new Set(['type','description','title','default','enum','properties','required','additionalProperties','items','minItems','maxItems','minLength','minimum','exclusiveMinimum','maximum','exclusiveMaximum']);
    if(Object.keys(s).some(k=>!allowed.has(k)))throw new Error('Unsupported workflow schema keyword');
    if(s.enum&&(!Array.isArray(s.enum)||!s.enum.length))throw new Error('Invalid workflow enum');
    if(s.type==='object'){
      if(s.additionalProperties!==false||!s.properties||typeof s.properties!=='object'||Array.isArray(s.properties))throw new Error('Workflow object schemas must declare properties and additionalProperties:false');
      if(s.required&&(!Array.isArray(s.required)||s.required.some(k=>typeof k!=='string'||!(k in s.properties))))throw new Error('Invalid workflow required fields');
      Object.values(s.properties).forEach(x=>visit(x,depth+1));
    }
    if(s.type==='array')visit(s.items,depth+1);
    for(const k of ['minItems','maxItems','minLength','minimum','exclusiveMinimum','maximum','exclusiveMaximum'])if(s[k]!==undefined&&(!Number.isFinite(s[k])||(['minItems','maxItems','minLength'].includes(k)&&s[k]<0)))throw new Error('Invalid workflow schema bound');
  };
  visit(schema);validate(schema,value,'parameters');return structuredClone(value);
}
export function validateOperation(id,args={}) {
  const definition=describeOperation(id);validate(definition.inputSchema,args);
  if(id==='create_arc_line_profile'||id==='create_polygon_profile'){
    const segments=id==='create_arc_line_profile'?args.segments:args.points_mm.map(start_mm=>({start_mm}));
    const vertices=new Map();
    for(const [i,{start_mm}] of segments.entries()){
      const key=start_mm.join(',');
      if(vertices.has(key))throw Error('PROFILE_DUPLICATE_VERTEX: '+(vertices.get(key)+1)+' and '+(i+1)+'; implicit closing edge, supply distinct vertices');
      vertices.set(key,i);
    }
    if(id==='create_arc_line_profile'&&!segments.some(s=>s.via_mm))
      throw Error('ARC_LINE_PROFILE_REQUIRES_ARC: use create_polygon_profile for straight segments');
    for(const [i,{start_mm:[x,y],via_mm:via}] of segments.entries()){
      if(!via)continue;
      const [u,v]=segments[(i+1)%segments.length].start_mm;
      const area2=(u-x)*(via[1]-y)-(v-y)*(via[0]-x);
      if(Math.abs(area2)<=Number.EPSILON*16*Math.hypot(u-x,v-y)*Math.hypot(via[0]-x,via[1]-y))
        throw Error('PROFILE_DEGENERATE_ARC: segment '+(i+1)+' requires three distinct non-collinear points');
    }
  }
  if(['scale_drawing_view','reflow_scaled_drawing'].includes(id)&&!/^0x[0-9a-f]+$/i.test(args.view_id))
    throw Error('DRAWING_SCALE_REQUIRES_NATIVE_VIEW_ID');
  if(id==='adjust_drawing_outer_diameter'&&![args.view_id,args.object_id].every(value=>/^0x[0-9a-f]+$/i.test(value)))
    throw Error('DRAWING_DIAMETER_REQUIRES_NATIVE_IDS');
  if(id==='move_drawing_view'&&!/^0x[0-9a-f]+$/i.test(args.view_id))
    throw Error('DRAWING_MOVE_REQUIRES_NATIVE_VIEW_ID');
  if(id==='move_drawing_view'&&args.delta_mm.every(value=>Math.abs(value)<=0.001))
    throw Error('DRAWING_MOVE_REQUIRES_NONZERO_DELTA_WITHIN_100_MM');
  if(id==='create_flange_drawing'&&args.end_view==='top'&&args.section_kind!=='simple')
    throw new Error('TOP_END_VIEW_REQUIRES_SIMPLE_SECTION');
  if(id==='create_flange_drawing'&&args.additional_section&&
    (args.section_kind!=='simple'||Math.abs(args.additional_section.angle_deg%180-90)<.001||
     ['base-view','section-primary'].includes(args.additional_section.name)))
    throw Error('additional_section requires simple, a different section direction and a distinct name');
  if(id==='create_flange_drawing'&&args.junction_section&&
     (args.additional_section?.angle_deg!==0||args.additional_section.name==='channel-junction'||args.additional_section.label==='В'))
    throw Error('junction_section requires a distinct horizontal additional_section');
  if(id==='create_flange_drawing'&&args.show_section_captions&&args.section_label)
    throw Error('SECTION_CAPTION_CONFLICT: choose one caption method');
  if(id==='create_flange_drawing'&&!args.show_section_captions&&
    (args.section_caption_gap_mm!==undefined||args.additional_section?.caption_gap_mm!==undefined))
    throw Error('SECTION_CAPTION_GAP_REQUIRES_CAPTIONS');
  if(args.end_leader?.arrow_style&&(id!=='add_end_leader'||args.end_leader.arrow_type!==undefined||args.end_leader.arrow_own_size!==undefined))
    throw Error('LEADER_ARROW_STYLE_CONFLICT');
  const pair=args.section_between;
  if(id==='add_section_between_dimension'){
    if(Boolean(pair)===Boolean(args.contour_extent))throw new Error('Expected exactly one section_between or contour_extent');
    if(args.contour_extent){
      if(!args.view)throw new Error('Contour extent requires an explicit view');
      for(const anchor of [args.contour_extent.first,args.contour_extent.second])
        if(anchor.kind==='arc'?!anchor.side||anchor.point_id!==undefined:anchor.point_id===undefined||anchor.side)
          throw new Error('Invalid contour extent anchor');
      const {first,second,prefix}=args.contour_extent;
      if(prefix==='diameter'&&(first.kind!=='arc'||second.kind!=='arc'||first.outline_id!==second.outline_id||first.side===second.side))
        throw new Error('A diameter requires opposed extrema of the same visible arc');
    }
  }
  if(pair?.first.direction&&pair.second.direction&&pair.first.direction!==pair.second.direction)
    throw Error('DRAWING_DIMENSION_SUPPORTS_NOT_PARALLEL: use a segment dimension or select parallel outlines');
  if(id==='add_subsequent_drawing_sheet'){
    const first=args.first_page_name.trim(), next=args.page_name.trim();
    if(!first||!next||first.toLowerCase()===next.toLowerCase())throw new Error('Expected an existing first sheet name and a distinct new page_name');
  }
  if(id==='add_roughness_absolute'){
    if(!args.page_name.trim()||!args.source.trim())throw new Error('page_name and source must be nonempty');
    const ra=Number(args.ra.replace(',','.'));
    if(args.ra.trim()!==args.ra||!/^[0-9]+(?:[.,][0-9]+)?$/.test(args.ra)||!Number.isFinite(ra)||ra<=0)
      throw new Error('Ra must be a positive decimal string');
  }
  if(id==='add_section_angular_dimension'&&args.section_angular.text_anchor_projection_mm!==undefined&&args.section_angular.text_offset!==undefined)
    throw new Error('Choose text_anchor_projection_mm or text_offset');
  if(['create_flange_drawing','create_shaft_drawing'].includes(id)&&args.frame_fields){
    const sheetFormat=args.sheet_format??'A3';
    if(args.frame_fields.format!==undefined&&args.frame_fields.format.trim().toUpperCase().replace('А','A')!==sheetFormat)
      throw new Error(`FRAME_FORMAT_MISMATCH: frame format must match the ${sheetFormat} sheet`);
    const expectedScale=({'0.5':'1:2','1':'1:1','2':'2:1'})[String(args.view_scale??1)];
    if(args.frame_fields.scale!==undefined&&args.frame_fields.scale.trim()!==expectedScale)throw new Error('FRAME_SCALE_MISMATCH: frame scale must match the projection scale');
    const {sheet_number,sheet_count}=args.frame_fields;
    if(args.frame_fields.suppress_auto_mass===true&&args.frame_template_path!==undefined&&
        args.frame_template_path.split(/[\\/]/).at(-1).toLowerCase()!==stockFirstSheetName.toLowerCase())
      throw new Error('FRAME_MASS_POLICY_UNSUPPORTED');
    if(sheet_number!==undefined&&sheet_count!==undefined&&sheet_number>sheet_count)throw new Error('FRAME_SHEET_NUMBER_EXCEEDS_COUNT');
  }
  if(id==='taper_face'&&args.angle_deg>=89)throw new Error('taper_face requires angle_deg below89');
  if(id==='test_resize_through_bore'&&(args.target_ref.document_id!==args.tool_ref.document_id||
    args.target_ref.revision!==args.tool_ref.revision||args.target_ref.id===args.tool_ref.id))
    throw new Error('Test bore and cutter require distinct references in the same document revision');
  if(id==='create_cylinder' && [...datumFaceKeys,'datum_offsets_mm'].some(key=>key in args) &&
      (!datumFaceKeys.every(key=>args[key]) || !args.datum_offsets_mm || args.center_mm || (args.axis && args.axis!=='Z')))
    throw Error('DATUM_BORE_REQUIRES_THREE_FACES_OFFSETS_AND_Z_AXIS');
  if(id==='create_cylinder' && ('stock_ref' in args || 'stock_opening' in args) &&
      (!args.stock_ref || !args.stock_opening || !args.center_mm ||
       [...datumFaceKeys,'datum_offsets_mm'].some(key=>key in args)))
    throw Error('STOCK_BORE_DATUM_REQUIRES_STOCK_AND_CENTER');
  if(id==='create_cylinder' && ('flange_ref' in args || 'flange_span_mm' in args || 'flange_independent' in args) &&
      (!args.flange_ref || !args.flange_span_mm || !args.center_mm || (args.axis && args.axis!=='Z') ||
       [...datumFaceKeys,'datum_offsets_mm','stock_ref','stock_opening'].some(key=>key in args)))
    throw Error('FLANGE_CUTTER_REQUIRES_NAMED_ROTATION_AND_Z_AXIS');
  if(id==='create_helical_sweep')validateHelicalArgs(args);
  if(args.expected?.size_mm?.some(x=>x<0))throw new Error('args.expected.size_mm: nonnegative dimensions required');
  if(args.plane&&args.profile_workplane_ref)throw new Error('Choose plane or profile_workplane_ref, not both');
  if(id==='create_torus'&&args.major_diameter_mm<=args.minor_diameter_mm)throw new Error('Torus major diameter must exceed minor diameter');
  if(id==='sweep_profile'&&Number(args.path_ref!==undefined)+Number(args.path_points_mm!==undefined)!==1)throw new Error('Choose exactly one path source');
  if(id==='create_polygon_profile'&&args.bind_taper_coordinates&&
      (args.bind_section_coordinates||args.bind_planar_coordinates||args.plane!=='Front'||args.plane_ref||
       args.points_mm.length<4||args.points_mm.length>36||args.points_mm.some(point=>point[0]<0)))
    throw Error('TAPER_PROFILE_REQUIRES_FRONT_AND_NONNEGATIVE_RADII');
  if(id==='create_polygon_profile'&&args.allow_diagonal_edges&&!args.bind_planar_coordinates)
    throw Error('DIAGONAL_EDGES_REQUIRE_NAMED_PLANAR_PROFILE');
  if(id==='create_polygon_profile'&&args.bind_planar_coordinates &&
      (args.bind_section_coordinates || (args.plane??'Top')!=='Top' ||
       args.profile_translation_mm || args.plane_ref || args.points_mm.length<6 || args.points_mm.length>32))
    throw Error('ORTHOGONAL_PROFILE_REQUIRES_TOP_AND_6_TO_32_POINTS');
  if(id==='create_polygon_profile'&&args.bind_section_coordinates &&
      (args.plane!=='Front'||args.profile_workplane_ref))
    throw Error('AXIAL_SECTION_REQUIRES_FRONT_PLANE');
  if(id==='revolve_profile'&&args.axis_start_mm.every((v,i)=>Math.abs(v-args.axis_end_mm[i])<1e-12))throw new Error('Revolution axis must have nonzero length');
  if(args.profile_refs?.some(r=>r.kind!=='profile'))throw new Error('profile_refs require profile kind');
  if(id==='create_cone'&&args.diameter1_mm>=args.diameter2_mm)throw new Error('Cone requires diameter1_mm < diameter2_mm');
  if(id==='hole'&&args.center_xy_mm&&(args.mode!=='through'||(args.axis??'Z')!=='Z'||args.entry_face_ref))
    throw Error('ORTHOGONAL_BORE_REQUIRES_XY_AND_THROUGH_Z');
  if(id==='hole'&&args.mode==='blind'&&args.depth_mm===undefined)throw new Error('args.depth_mm: required for blind hole');
  if(id==='hole'&&args.mode==='through'&&args.depth_mm!==undefined)throw new Error('args.depth_mm: forbidden for through hole');
  if(id==='hole'&&args.entry_face_ref&&(args.mode!=='blind'||!Number.isInteger(args.entry_face_ref.face_index)||
      !Number.isInteger(args.entry_face_ref.body_index)))throw new Error('args.entry_face_ref requires a current indexed face and blind mode');
  if(id==='chamfer_edges'&&args.angle_deg>=90)throw new Error('angle_deg must be below90');
  if(args.edge_refs?.some(r=>r.kind!=='edge'||!Number.isInteger(r.body_index)||!Number.isInteger(r.edge_index)))throw new Error('Fresh edge refs with indices required');
  if(id==='create_sheet_neutral_surface'&&args.face_refs){
    const target=args.target_ref;
    const keys=new Set();
    for(const face of args.face_refs){
      if(face.document_id!==target.document_id||face.revision!==target.revision||face.id!==target.id)
        throw Error('Fresh inner face references must belong to the folded source');
      const key=face.body_index+':'+face.face_index;
      if(keys.has(key))throw Error('Duplicate sheet face reference');
      keys.add(key);
    }
  }
  if(id==='boolean'){
    if(Boolean(args.tool_ref)===Boolean(args.tool_refs))throw new Error('Choose exactly one tool_ref or tool_refs');
    if(args.tool_refs&&args.type!=='Subtract')throw new Error('Multiple tools currently require Subtract');
    const tools=args.tool_refs||[args.tool_ref],keys=new Set();
    for(const tool of tools){if(tool.kind!=='operation')throw new Error('Boolean tools require operation references');const key=tool.document_id+':'+tool.id;if(keys.has(key))throw new Error('Duplicate Boolean tool');keys.add(key);if(args.target_ref.id===tool.id&&args.target_ref.document_id===tool.document_id)throw new Error('Target and tool must differ');}
  }
  for(const [k,r] of Object.entries(args))if(k.endsWith('_ref')){
    if(['plane_ref','fixed_plane_ref'].includes(k)&&r.kind!=='plane')throw new Error(k+': plane reference required');
    if([...datumFaceKeys,'reference_face_ref','draft_face_ref','face_ref','entry_face_ref'].includes(k)&&r.kind!=='face')throw new Error(k+': face reference required');
    if(k==='lcs_ref'&&r.kind!=='lcs')throw new Error('lcs_ref requires lcs kind');
    if(k==='profile_workplane_ref'&&r.kind!=='plane')throw new Error('profile_workplane_ref requires plane kind');
    if(k==='path_ref'&&r.kind!=='path')throw new Error('path_ref requires path kind');
    if(['first_node_ref','second_node_ref','node_ref'].includes(k)&&r.kind!=='node')throw new Error(k+': node reference required');
    if(k==='profile_ref'&&r.kind!=='profile')throw new Error(k+': profile reference required');
    if(![...datumFaceKeys,'profile_ref','profile_workplane_ref','path_ref','lcs_ref','plane_ref','fixed_plane_ref','reference_face_ref','draft_face_ref','face_ref','entry_face_ref','first_node_ref','second_node_ref','node_ref'].includes(k)&&r.kind!=='operation')throw new Error(k+': operation reference required');
  }
  return structuredClone(id==='create_shaft_drawing'?{...args,...shaftDrawingPositions(args)}:args);
}
export const toolDefinitions = [
  {name:'tflex_find_operations',description:'Найти поддерживаемые инженерные операции. Неизвестную операцию сначала найти, затем получить её полное описание.',annotations:{readOnlyHint:true},inputSchema:{type:'object',properties:{query:{type:'string'},group:{type:'string',enum:[...operationGroups,'recipe']},status:{type:'string',enum:[...new Set([...operationStatuses,'verified'])]},limit:{type:'integer',minimum:1,maximum:100}}}},
  {name:'tflex_describe_operation',description:'Полная схема, ограничения, примеры и источник API операции T-FLEX. Схемы можно повторно использовать в рамках сеанса.',annotations:{readOnlyHint:true},inputSchema:{type:'object',properties:{id:{type:'string'}},required:['id']}}
];
