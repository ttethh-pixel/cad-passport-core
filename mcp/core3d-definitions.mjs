/** Native core3D candidates. Native probe evidence does not equal MCP acceptance. */
const vector={type:'array',items:{type:'number'},minItems:3,maxItems:3,description:'Три конечных координаты [X,Y,Z] в мм.'};
const positive=description=>({type:'number',exclusiveMinimum:0,description});
const name={type:'string',minLength:1,description:'Имя создаваемого объекта.'};
const sources=members=>members.map(member=>({kind:'vendor_api',document:'TFlexAPI.chm / raw XML, T-FLEX CAD 17',member}));
const expected={type:'object',additionalProperties:false,properties:{volume_mm3:{type:'number',minimum:0},volume_delta_mm3:{type:'number'},body_count:{type:'integer',minimum:0},size_mm:vector,tolerance_mm3:positive('Допуск объёма, мм³.'),tolerance_mm:positive('Допуск размера, мм.')}};
function define(id,title,group,purpose,properties,required,resultKind,members,examples,limitations,guidance){
 return {id,title,group,purpose,reachable_via:'run',mutates:true,status:'experimental_unverified',native_probe_status:id==='close_test_document'?'not_run':'passed',
  units:{length:'mm',volume:'mm3',angle:'degree'},inputSchema:{type:'object',additionalProperties:false,properties:{name,...properties,...(id==='close_test_document'?{}:{expected})},required},
  resultKind,result_kind:resultKind,result:{kind:resultKind,created_ref:'Ссылка на реальный созданный объект; отсутствует для закрытого документа.',context:'Контекст закреплённого документа с новой ревизией.',measurement:'Итоговые solid-тела модели; измерение результата находится в measurements.result.after.'},
  sources:sources(members),examples,limitations,guidance,native_evidence:id==='close_test_document'?null:'docs/CORE3D-NATIVE-EVIDENCE.json'};
}
export const core3dDefinitions=[
 define('create_node','Создать координатный 3D-узел','construction','Создать настоящий CoordinateNode3D с явными координатами X/Y/Z в мм.',{position_mm:vector},['position_mm'],'node',
 ['TFlex.Model.Model3D.CoordinateNode3D','TFlex.Model.Model3D.CoordinateNode3D.X','TFlex.Model.Model3D.CoordinateNode3D.Y','TFlex.Model.Model3D.CoordinateNode3D.Z','TFlex.Model.Model3D.Node3D.GeometryData.Point'],
 [{args:{position_mm:[1,2,3]}},{args:{position_mm:[10,-20,30]}}],['Не создаёт тело. Volume/body_count выбранного результата неприменимы.'],
 {before:['Убедиться, что закреплён нужный документ.'],after:['Проверить point_mm и valid в measurements.result.after.'],composition:['Использовать свежую ссылку kind=node для следующих операций.']}),
 define('create_standard_plane','Создать стандартную рабочую плоскость','construction','Создать настоящую стандартную плоскость T-FLEX одной из шести ориентаций.',{plane:{type:'string',enum:['Front','Back','Top','Bottom','Left','Right']}},['plane'],'plane',
 ['TFlex.Model.Model3D.StandardWorkplane','TFlex.Model.Model3D.StandardWorkplane.StandardType','TFlex.Model.Model3D.Workplane.GeometryData.Plane'],
 [{args:{plane:'Top'}},{args:{plane:'Front'}}],['Начало стандартной плоскости фиксировано системой CAD; произвольный сдвиг не реализован.','Нормали: Front +Y, Back -Y, Top +Z, Bottom -Z, Left +X, Right -X.'],
 {before:['Выбрать именованную стандартную плоскость.'],after:['Проверить native plane.Valid.'],composition:['Возвращает kind=plane; не подменяется эскизом или поверхностью.']}),
 define('create_points_lcs','Создать ЛСК по трём точкам','construction','Создать три настоящих 3D-узла и PointsLCS. Начало задано origin, положительная X — x_point; y_point определяет полуплоскость XY.',{origin_mm:vector,x_point_mm:vector,y_point_mm:vector},['origin_mm','x_point_mm','y_point_mm'],'lcs',
 ['TFlex.Model.Model3D.PointsLCS','TFlex.Model.Model3D.PointsLCS.PointToOrigin','TFlex.Model.Model3D.PointsLCS.PointToAxisX','TFlex.Model.Model3D.PointsLCS.PointToAxisY','TFlex.Model.Model3D.LCS.GeometryData'],
 [{args:{origin_mm:[1,2,3],x_point_mm:[11,2,3],y_point_mm:[1,12,3]}},{args:{origin_mm:[10,-20,30],x_point_mm:[10,-10,30],y_point_mm:[0,-20,30]}}],['Точки должны быть различны и неколлинеарны.','Оси CAD нормализуются; длины заданных векторов не являются масштабом ЛСК.'],
 {before:['Проверить три точки в глобальных мм.'],after:['Проверить origin_mm, axis_x/y/z и правый ортонормированный frame.'],composition:['Использовать свежую ссылку kind=lcs; происхождение узлов сохраняется в модели.']}),
 define('create_cone','Создать конус или усечённый конус','primitive','Создать точный Cone по двум диаметрам и высоте. Подтверждённый маршрут расширяется вдоль +Z от меньшего диаметра к большему.',{diameter1_mm:{type:'number',minimum:0,description:'Меньший диаметр в плоскости base_mm; 0 означает вершину.'},diameter2_mm:positive('Больший диаметр при Z=baseZ+height.'),height_mm:positive('Полная положительная высота, мм.'),base_mm:vector},['diameter1_mm','diameter2_mm','height_mm','base_mm'],'solid',
 ['TFlex.Model.Model3D.Cone','TFlex.Model.Model3D.Cone.PrimaryParameters','TFlex.Model.Model3D.ConePrimaryParameters.DiameterAndHeight','TFlex.Model.Model3D.Cone.Diameter','TFlex.Model.Model3D.Cone.Diameter2','TFlex.Model.Model3D.Cone.Height'],
 [{args:{diameter1_mm:4,diameter2_mm:10,height_mm:20,base_mm:[0,0,0]}},{args:{diameter1_mm:0,diameter2_mm:6,height_mm:12,base_mm:[-3,4,5]}}],['Обязательно 0 <= diameter1_mm < diameter2_mm.','Ось пока только +Z; base_mm — центр меньшего основания, а не центр габарита.','Порядок Diameter2→Diameter→Height существенен в CAD17; builder задаёт его сам.'],
 {before:['Убедиться, что требуются меньший диаметр внизу и расширение к +Z.'],after:['Проверить объём π*h*(d1²+d1*d2+d2²)/12 и физические габариты.'],composition:['Для вычитания использовать полученную operation-ссылку как tool_ref.']}),
 define('close_test_document','Закрыть собственный сохранённый тестовый документ','research','Исследовательское закрытие только документа, созданного create_document в этом же сеансе и сохранённого без последующих изменений.',{},[],'document',
 ['TFlex.Model.Document.Close','TFlex.Model.Document.Changed','TFlex.Model.Document.FilePath','TFlex.Model.Document.FileName'],[],['Только TFLEX_RESEARCH_MODE=1.','Нельзя закрыть пользовательский/open_document-документ или несохранённую/изменённую модель.','После закрытия закрепление снимается; context.document=null.'],
 {before:['Сохранить собственный тестовый GRB и убедиться, что нет несохранённых изменений.'],after:['Проверить closed_document и context.document=null.'],composition:['Для save-close-reopen приёмки затем явно открыть сохранённый файл.']})
];
export default core3dDefinitions;
