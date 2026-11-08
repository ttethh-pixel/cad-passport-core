import {writeFile} from 'node:fs/promises';
import {isEngineeringCapability,capabilityCoverage,fullEngineeringCapabilityCoverage} from '../mcp/coverage.mjs';

// Authored triage labels and scene specifications. These are review plans, not
// executable CAD recipes or translations of vendor documentation paragraphs.
const labels=Object.fromEntries(`
CircleConstruction|окружность на плоскости
EllipseConstruction|эллипс на плоскости
FunctionConstruction|линия, заданная функцией
LineConstruction|прямая на плоскости
OffsetConstruction|эквидистанта плоского элемента
PathConstruction|плоская цепочка элементов
SplineConstruction|плоский сплайн
SymmetryConstruction|симметричное плоское построение
ApproximatedSplinePath3D|аппроксимирующий пространственный сплайн
AreaPath|путь по области
AreaProfile|профиль области
AuxiliaryWorkplane|вспомогательная рабочая плоскость
Bend|сгиб
Block|прямоугольный блок
BodyTaper|уклон тела
BooleanOperation|булева операция
BoundedExtrusion|ограниченное выдавливание
CircularArrayOperation|круговой массив
ConductorSet|набор проводников
Cone|конус
ConeDevelopmentProfile|профиль развёртки конуса
ConvolutionProfile|профиль свёртки
CoordinateNode3D|пространственный узел по координатам
CopyOperation2|копирование операции, вариант API 2
CopyOperation|копирование операции
CopyPath|копирование пути
CopyProfile|копирование профиля
CopyWorkplane|копирование рабочей плоскости
CutOperation|операция разрезания
Cylinder|цилиндр
CylinderDevelopmentProfile|профиль развёртки цилиндра
CylinderWorkSurface|цилиндрическая рабочая поверхность
EdgeBlending|сопряжение рёбер
EdgePath|путь по ребру
Equidistant3DPath|пространственная эквидистанта
EquidistantPath|эквидистантный путь
ExtendSurface|продление поверхности
ExternalOperation|внешняя операция
FaceBlending|сопряжение граней
FaceChange|изменение граней
FaceDelete|удаление граней
FaceProfile|профиль по грани
FaceReplace|замена грани
FaceSeparate|отделение грани
FaceTransform|преобразование грани
FillHole|заполнение отверстия
FillHoleOperation|операция заполнения отверстия
Fragment3D|трёхмерный фрагмент
GeometryNode3D|узел по геометрии
Harness3D|пространственный жгут
Hole|отверстие
Imprint|отпечаток на геометрии
InterpolatingSplinePath3D|интерполирующий пространственный сплайн
IntersectionNode3D|узел пересечения
IntersectionPath|путь пересечения
LCSPoint|точка локальной системы координат
LCSWorkplane|плоскость локальной системы координат
LinearArrayOperation|линейный массив
LineSurfaceDevelopmentProfile|профиль развёртки линейчатой поверхности
Loft|построение по сечениям
LoftOperation|операция по сечениям
LoopProfile|профиль по петле
MassCenterNode3D|узел центра масс
MaterialOperation|операция назначения материала
NodeArrayOperation|массив по узлам
NodeSection|сечение через узел
Offset|смещение
OffsetPath|смещение пути
OffsetProfile|смещение профиля
OffsetSurf|смещение поверхности
OnAxisWorkplane|плоскость на оси
OnFaceOffsetPoint|смещённая точка на грани
OnPointsWorkplane|плоскость по точкам
OnSurfacePoint|точка на поверхности
OnWirePoint|точка на проволочной геометрии
OutlinePath|путь очерка
ParallelPlaneWorkplane|параллельная рабочая плоскость
ParametricArrayOperation|параметрический массив
ParametricPath|параметрический путь
ParametricSweep|параметрическое движение профиля
Path2DPath|путь на основе плоского пути
Path2DSection|сечение по плоскому пути
Path3D|пространственный путь
Path3DPath|путь на основе пространственного пути
PathArrayOperation|массив по пути
PathBy2DElems|путь по плоским элементам
PerpendicularToPathWorkplane|плоскость поперёк пути
Pipe|трубчатое построение
PipePath3D|пространственный путь трубы
Piramida|пирамида
PlaneSection|плоское сечение
PointsLCS|локальная система координат по точкам
PolylineSplinePath3D|пространственный сплайн по ломаной
Prisma|призма
ProjectingWorkplane|проецирующая плоскость
ProjectionPath|проекционный путь
ProjectionProfile|проекционный профиль
Rebend|повторное сгибание
RectanglePipe|трубчатое построение прямоугольного сечения
RelationPoint|точка с зависимостями
Rotation|вращение профиля
Section2DSection|сечение по плоскому сечению
SectionPath|путь по сечению
Separation|разделение геометрии
Sew|сшивка поверхностей
SheetMetalFeature|элемент листового моделирования
SheetMetalPart|листовая деталь
Shell|оболочка
Simplification|упрощение геометрии
SketchProfile|профиль эскиза
Sphere|сфера
SphereWorkSurface|сферическая рабочая поверхность
Spiral|спираль
Spring|пружина
StandardWorkplane|стандартная рабочая плоскость
SurfaceSetDevelopmentProfile|профиль развёртки набора поверхностей
Swept|движение профиля по траектории
SymmetryOperation2|симметрия операции, вариант API 2
SymmetryOperation|симметрия операции
SymmetryPlaneWorkplane|плоскость симметрии
TangentToSurfaceWorkplane|касательная рабочая плоскость
Taper|уклон
TextProfile|текстовый профиль
ThickenExtrusion|выдавливание с толщиной
Thread|резьба
ThreeFaceBlending|сопряжение трёх граней
ThreePlanesPoint|точка пересечения трёх плоскостей
Torus|тор
TorusWorkSurface|тороидальная рабочая поверхность
TwoProjectionsPath|путь по двум проекциям
Unbend|разгибание
ViewSection|сечение вида
WireGeometryProfile|профиль проволочной геометрии
WorkplaneNode3D|узел рабочей плоскости
`.trim().split('\n').map(line=>line.split('|')));

function family(g,name){
  if(g.capability_kind==='service_action_group')return ['service',5,[], 'собственный тестовый документ и независимый оракул документного действия или измерения; для файлов — отдельный выходной каталог'];
  if(g.capability_kind==='io_adapter')return ['document_io',95,['Block'], 'собственный документ и отдельный каталог; входной и выходной файлы проверяются независимым чтением или повторным импортом'];
  if(g.domain==='document')return ['document_model',10,[], 'собственный документ с явной проверкой сохранения параметров, структуры и зависимостей'];
  if(g.domain==='2D')return ['planar',10,[], 'пустая плоскость и явно заданная локальная система координат'];
  if(/^(CoordinateNode3D|GeometryNode3D|LCSPoint|PointsLCS)$/.test(name))return ['reference',10,[], 'изолированный документ с фиксированной глобальной системой координат'];
  if(/^(Block|Cylinder|Cone|Sphere|Torus|Piramida|Prisma)$/.test(name))return ['primitive',20,[], 'отдельный пустой документ для одного примитива'];
  if(/Workplane|WorkSurface/.test(name))return ['support_geometry',30,['CoordinateNode3D'], 'неизменяемая опорная геометрия, выбранная после чтения контракта'];
  if(/Point$|Node3D$/.test(name))return ['reference',35,['Block'], 'контрольная геометрия с заранее измеренными опорными объектами'];
  if(/Path/.test(name))return ['path',40,['StandardWorkplane'], 'контрольная траектория с сохранёнными исходными точками или рёбрами'];
  if(/Profile|Section/.test(name))return ['profile',50,['StandardWorkplane'], 'плоский контрольный контур и отдельные неизменяемые опорные объекты'];
  if(/SheetMetal|Bend|Rebend|Unbend/.test(name))return ['sheet_metal',80,['Block'], 'специальная листовая заготовка; её пригодность предстоит подтвердить'];
  if(/Fragment|MaterialOperation|ExternalOperation|Harness|Conductor/.test(name))return ['integration',90,['Block'], 'два принадлежащих тестам документа и изолированные локальные ресурсы'];
  if(/Array|CopyOperation|SymmetryOperation/.test(name))return ['multiplication',70,['Block'], 'одно контрольное тело и независимая таблица ожидаемых размещений'];
  return ['feature',60,['Block'], 'контрольная заготовка и явно выбранные входные ссылки актуальной ревизии'];
}

const primitiveSpecs={
  Block:{inputs:{size_mm:[10,20,30]},kind:'solid',invariant:'Независимо измеренный объём равен 6000 мм³; размеры равны 10×20×30 мм с явно заданным допуском.'},
  Cylinder:{inputs:{radius_mm:5,height_mm:20},kind:'solid',invariant:'Независимо измеренный объём равен 500π мм³; расстояние между торцами равно 20 мм.'},
  Sphere:{inputs:{radius_mm:5},kind:'solid',invariant:'Независимо измеренный объём равен 500π/3 мм³; три полных габарита равны 10 мм.'}
};

export function generateEngineeringQueue(registry){
  const groups=registry.capability_groups.filter(isEngineeringCapability);
  const byName=new Map(groups.map(g=>[g.type.split('.').at(-1),g.key]));
  const entries=groups.map(g=>{
    const name=g.type.split('.').at(-1),label=g.title||labels[name];
    const [category,order,dependencies,scene]=family(g,name),spec=primitiveSpecs[name];
    const symbols=registry.symbols.filter(s=>g.source_symbol_keys?g.source_symbol_keys.includes(s.key):s.assembly===g.assembly&&s.defining_type===g.type);
    const reviewQuestions=['Сверить обязательные параметры и единицы по источникам API.','Определить допустимые входные ссылки, способ построения и независимый измеритель результата.','Проверить обработку отказа и отсутствие скрытого изменения исходных объектов.'];
    return {key:g.key,type:g.type,domain:g.domain,capability_kind:g.capability_kind||'model_object',historical_primary_group:g.role==='engineering_operation',...(g.service_id?{service_id:g.service_id,action_names:g.action_names}:{}),priority:{order,category,reason:'Сначала общие опорные сцены; затем зависимые построения. Порядок является планом исследования, а не заявлением обязательных зависимостей API.'},goal_ru:label?`Подготовить и исследовать минимальный пример: ${label}.`:`Исследовать назначение ${name} и спроектировать минимальный пример.`,api_source_keys:[...new Set(symbols.map(s=>s.key))],source_pointers:[g.source,{kind:'installed_public_metadata',assembly:g.assembly,type:g.type},...(g.action_members?[{kind:'public_action_signatures',members:g.action_members}]:[])],status:g.status==='blocked'?'blocked':'candidate',design_state:spec?'specified_for_review':'needs_design',candidate_example:{executable:false,scene:{ownership:'Новый отдельный документ тестов; не активный пользовательский документ.',description_ru:scene},inputs:spec?spec.inputs:{state:'unknown',reason:'Форма и значения входов требуют изучения документированного контракта; рабочие параметры не выдуманы.'},dependencies:dependencies.filter(n=>byName.has(n)).map(n=>({group_key:byName.get(n),relation:'candidate_scene_fixture',mandatory_api_dependency:false})),expected:{kind:spec?spec.kind:'unknown',kind_status:spec?'candidate_expectation':'needs_design',api_object_type:g.type},independent_invariant:spec?{state:'specified_for_review',check_ru:spec.invariant,oracle:'Отдельный измеритель геометрии; не успешный возврат конструктора.'}:{state:'needs_design',check_ru:'До написания исполняемого примера задать отдельный геометрический или структурный оракул по контракту типа; ненулевой объект и отсутствие исключения недостаточны.',oracle:'unknown'},safety_invariant_ru:'Все созданные объекты принадлежат закреплённому тестовому документу; исходные опорные объекты сохраняют свои независимо снятые признаки.',review_questions:reviewQuestions},verification:{status:'not_run',live_evidence:[],claim:'Это спецификация будущего примера. Работоспособность C# и геометрический результат не подтверждены.'},...(g.status==='blocked'?{blocker:{source:'docs/SPIRAL-INPROCESS-DIAGNOSTIC.json',next_step_ru:'Разобрать имеющийся отказ внутри процесса до нового запуска конструктора.'}}:{})};
  }).sort((a,b)=>a.priority.order-b.priority.order||a.key.localeCompare(b.key));
  if(new Set(entries.map(e=>e.key)).size!==groups.length)throw new Error('Engineering queue must contain each group exactly once.');
  return {schema_version:1,source_registry_schema_version:registry.schema_version,group_count:entries.length,historical_primary_group_count:capabilityCoverage(groups).total,coverage_scope:fullEngineeringCapabilityCoverage(groups),policy_ru:'Очередь конструктивных объектов документа, импортёров/экспортёров и явно сгруппированных документных действий. Исторический узкий набор сохранён отдельно. Наличие записи не означает готовый пример или проверенное покрытие. needs_design означает, что независимый оракул ещё не установлен. Это не перечень всех методов или свойств API.',counts:{candidate:entries.filter(e=>e.status==='candidate').length,blocked:entries.filter(e=>e.status==='blocked').length,needs_design:entries.filter(e=>e.design_state==='needs_design').length,verified:0},entries};
}
export async function writeEngineeringQueue(registry,file){const queue=generateEngineeringQueue(registry);await writeFile(file,JSON.stringify(queue,null,2));return queue;}

