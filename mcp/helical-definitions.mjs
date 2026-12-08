/** Experimental typed definitions integrated in the catalogue; live MCP acceptance pending.
 * ParametricSweep is a legacy managed wrapper that reloads as Swept in CAD 17.1.33.
 * Evidence: docs/SPIRAL-RESEARCH-NOTES.md. Do not call it an exact analytic helix.
 */
export const HELICAL_LIMITS=Object.freeze({sectionsPerTurn:[24,48,96],maxSections:1025,maxTurns:40,maxRadiusMm:1000,maxPitchMm:1000,maxVertices:16});
const number=description=>({type:'number',description});
const positive=description=>({type:'number',exclusiveMinimum:0,description});
const point={type:'array',items:number('Конечная координата в мм.'),minItems:2,maxItems:2};
const sources=['ParametricSweep.#ctor(Document)','ParametricSweep.ParamType','ParametricSweep.Parametric','VariableParametric.Origin','VariableParametric.AxisX','VariableParametric.AxisY','VariableParametric.AxisZ','Parametric.Number','Parametric.Quantity','Sweep.Profile','Profile.GeometryData.SheetContour'];
export const helicalDefinitions=[{
 id:'create_helical_sweep',title:'Винтовое тело по замкнутому профилю',group:'feature',
 purpose:'Создать непрерывное физическое винтовое BRep интерполяцией сечений штатной ParametricSweep. Это отдельный инструмент/виток, не готовая метрическая резьба.',
 status:'experimental_unverified',reachable_via:'run',mutates:true,result_kind:'solid',resultKind:'solid',native_probe_status:'limited_research_evidence',
 examples:[{description:'Diagnostic triangle, explicit 0.002 mm sampled acceptance at density96. This threshold is not a guaranteed bound or a default for other sizes.',args:{name:'Helical diagnostic',points_mm:[[-.3,-.3],[.3,0],[-.3,.3]],radius_mm:4,pitch_mm:1,turns:5,sections_per_turn:96,handedness:'right',origin_mm:[0,0,0],axis:'Z',initial_phase_deg:180,max_sampled_deviation_mm:.002}}],
 units:{length:'mm',volume:'mm3',angle:'degree'},
 inputSchema:{type:'object',additionalProperties:false,properties:{
  name:{type:'string',minLength:1},
  points_mm:{type:'array',items:point,minItems:3,maxItems:16,description:'Один простой замкнутый профиль: [радиальное смещение от radius_mm, осевая координата Z]. Последняя точка НЕ повторяет первую; замыкание автоматическое. Только прямые стороны; итоговый радиус каждой точки >0. Осевая ширина строго меньше шага.'},
  radius_mm:positive('Базовый радиус профиля, не диаметр; не более 1000 мм.'),
  pitch_mm:positive('Положительное осевое продвижение за полный оборот, не более 1000 мм.'),
  turns:positive('Положительное число оборотов, допускается дробное; не более 40 и ceil(turns*sections_per_turn)+1 <=1025.'),
  sections_per_turn:{type:'integer',enum:[24,48,96],description:'Контроль плотности интерполяции. Сам по себе не гарантирует допуск; всего не более1025сечений.'},
  handedness:{type:'string',enum:['right','left'],description:'right: угол растёт с Z вокруг локальной +Z. Проверено только right; left требует отдельной живой приёмки.'},
  origin_mm:{type:'array',items:number('Координата начала оси в мм, модуль не более 1000000.'),minItems:3,maxItems:3},
  axis:{type:'string',enum:['X','Y','Z'],description:'Положительная мировая ось. Z: без поворота; X: Ry(+90); Y: Rx(-90).'},
  initial_phase_deg:{type:'integer',enum:[180],description:'Начальный профиль: локальная плоскость XZ, X<0. Локальная +Z направлена по выбранной положительной мировой оси.'},
  max_sampled_deviation_mm:positive('Порог приёмки измеренных отклонений; не команда ядру и не гарантированная погрешность. Неуспех проверки оставляет outcome verification_failed, не разрешает автоматический повтор.')
 },required:['name','points_mm','radius_mm','pitch_mm','turns','sections_per_turn','handedness','origin_mm','axis','initial_phase_deg','max_sampled_deviation_mm']},
 sources:sources.map(member=>({kind:'vendor_api',document:'Installed TFlexAPI3D.xml and CHM17.1.30; runtime17.1.33',member:'TFlex.Model.Model3D.'+member})),
 result:{geometry:'Continuous native solid with spline side surfaces; may simplify to analytic faces.',accuracy:'Report observed edge radial/pitch residuals, off-grid nominal-to-supporting-surface distance, sample counts and unknown_between_samples=true. Never label the sample maximum a global error bound.',placement:'Explicit origin_mm and positive world axis X/Y/Z; raw native WORLD edge points plus the complete orthonormal frame permit independent inverse-frame verification. Placement is not accepted solely from requested values.',persistence:'On reopen expect native wrapper Swept; bind by document/revision/object ID rather than ParametricSweep CLR type.'},
 verification:{evidence:'docs/SPIRAL-RESEARCH-NOTES.md',scope:'Five right-hand turns, pitch1, diagnostic triangle radii3.7..4.3, densities24/48/96; separate reopen3/3exit0.',full_parameter_range_verified:false,interpolation_error_bound_mm:null},
 limitations:['Only runs in an owned isolated CAD instance with research mode and mass-property support. Do not infer admission from native research evidence.','Left-handed, fractional turns, arbitrary polygons, world transforms, regeneration after variable edits and Boolean use remain unverified.','The triangle proof is not a metric-profile proof. No thread fit, root fillet, runout, length clipping or target Boolean is implicit.','Observed max edge radial errors at outer radius4.3: D24=.014491772, D48=.003613150, D96=.000902680mm; no radius-independent .001mm promise.','Core bounding boxes contain conservative padding; check actual BRep curves/surfaces.','Hard caps are enforced by validateHelicalArgs and must also be enforced inside the C# bridge. Existing catalogue schema validator does not enforce maximum.'],
 guidance:{before:['Pin document/revision, validate polygon and all cross-field caps before BeginChanges.','Choose an explicit sampled acceptance threshold; inspect convergence on representative geometry.'],after:['Require one connected solid, positive volume, valid body and independent handedness/axial/radius samples.','Persist actual operation type and sample-based accuracy evidence. Verification failure is not proof of rollback.'],composition:['Placement is explicit; a separate reviewed Boolean is required for cutting/unite.']}
}];
export const helicalConvergenceEvidence=Object.freeze({radiusRangeMm:[3.7,4.3],pitchMm:1,turns:5,rows:[
 {sectionsPerTurn:24,volumeMm3:22.0524224270462,maxEdgeRadialMm:.0144917719788946,maxPitchResidualMm:.0000674330592378425,maxOffgridProjectionMm:.0124510560732668},
 {sectionsPerTurn:48,volumeMm3:22.0538017133866,maxEdgeRadialMm:.00361314956873304,maxPitchResidualMm:.00000833300127389691,maxOffgridProjectionMm:.00304046256386594},
 {sectionsPerTurn:96,volumeMm3:22.0538972448868,maxEdgeRadialMm:.000902679291619357,maxPitchResidualMm:.00000104052997239399,maxOffgridProjectionMm:.000397098654780971}
],isGlobalBound:false,unknownBetweenSamples:true});
function finite(v,label){if(typeof v!=='number'||!Number.isFinite(v))throw new Error(label+': finite number required');return v;}
function positiveValue(v,label,max=Infinity){finite(v,label);if(v<=0||v>max)throw new Error(label+': out of range');return v;}
function cross(a,b,c){return (b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);}
function overlaps(a,b,c,d){const eps=1e-10;const xs=[cross(a,b,c),cross(a,b,d),cross(c,d,a),cross(c,d,b)];if(xs[0]*xs[1]<0&&xs[2]*xs[3]<0)return true;const on=(p,q,r)=>Math.abs(cross(p,q,r))<=eps&&r[0]>=Math.min(p[0],q[0])-eps&&r[0]<=Math.max(p[0],q[0])+eps&&r[1]>=Math.min(p[1],q[1])-eps&&r[1]<=Math.max(p[1],q[1])+eps;return on(a,b,c)||on(a,b,d)||on(c,d,a)||on(c,d,b);}
export function validateHelicalArgs(a){
 if(!a||typeof a!=='object'||Array.isArray(a))throw new Error('args required');
 const declared=helicalDefinitions[0].inputSchema;for(const k of Object.keys(a))if(!(k in declared.properties))throw new Error('Unknown field: '+k);for(const k of declared.required)if(!(k in a))throw new Error('Required: '+k);
 if(typeof a.name!=='string'||!a.name.trim())throw new Error('name required');
 positiveValue(a.radius_mm,'radius_mm',1000);positiveValue(a.pitch_mm,'pitch_mm',1000);positiveValue(a.turns,'turns',40);positiveValue(a.max_sampled_deviation_mm,'max_sampled_deviation_mm',1000);
 if(!HELICAL_LIMITS.sectionsPerTurn.includes(a.sections_per_turn))throw new Error('sections_per_turn must be24/48/96');
 if(!['right','left'].includes(a.handedness)||!['X','Y','Z'].includes(a.axis)||a.initial_phase_deg!==180)throw new Error('Invalid canonical frame/handedness');
 if(!Array.isArray(a.origin_mm)||a.origin_mm.length!==3||a.origin_mm.some(v=>typeof v!=='number'||!Number.isFinite(v)||Math.abs(v)>1000000))throw new Error('Invalid origin_mm');
 const sectionCount=Math.ceil(a.turns*a.sections_per_turn)+1;if(sectionCount>1025)throw new Error('Hard limit1025sections exceeded');
 if(!Array.isArray(a.points_mm)||a.points_mm.length<3||a.points_mm.length>16)throw new Error('3..16vertices required');
 const points=a.points_mm.map((p,i)=>{if(!Array.isArray(p)||p.length!==2)throw new Error('Point requires2coordinates');const r=a.radius_mm+finite(p[0],'radial offset '+i),z=finite(p[1],'axial coordinate '+i);if(r<=0||r>1000||Math.abs(z)>1000)throw new Error('Profile coordinate out of range');return [r,z];});
 let twiceArea=0,radialMoment=0;for(let i=0;i<points.length;i++){const p=points[i],q=points[(i+1)%points.length];if(Math.abs(q[0]-p[0])+Math.abs(q[1]-p[1])<1e-9)throw new Error('Duplicate adjacent/closing vertex');const c=p[0]*q[1]-q[0]*p[1];twiceArea+=c;radialMoment+=(p[0]+q[0])*c;for(let j=i+1;j<points.length;j++){if(j===i+1||(i===0&&j===points.length-1))continue;if(overlaps(p,q,points[j],points[(j+1)%points.length]))throw new Error('Self-intersecting/touching polygon');}}
 if(Math.abs(twiceArea)<1e-12)throw new Error('Degenerate profile area');const z=points.map(p=>p[1]);if(Math.max(...z)-Math.min(...z)>=a.pitch_mm)throw new Error('Axial profile width must be smaller than pitch');
 const area=Math.abs(twiceArea)/2,centroidRadius=radialMoment/(3*twiceArea);
 return {sectionCount,absoluteRadialAxialPoints:points,areaMm2:area,centroidRadiusMm:centroidRadius,nominalVolumeMm3:area*centroidRadius*2*Math.PI*a.turns,axialAdvanceMm:a.pitch_mm*a.turns,angularSign:a.handedness==='right'?1:-1,globalErrorBoundMm:null};
}
/** Own derivation from ISO68-1:2023 cl5/Fig1, not ISO external rounded-root design profile.
 * Primary standard preview: https://cdn.standards.iteh.ai/samples/85107/2562fb7b223244f5a95c287e78f257a6/ISO-68-1-2023.pdf
 * ISO724:2023 distinguishes d3 rounded-root external design from this flat basic root.
 */
export function makeMetricBasicCutterProfile({nominal_diameter_mm:d,pitch_mm:p,side,radial_overlap_mm:overlap}){
 positiveValue(d,'nominal_diameter_mm',2000);positiveValue(p,'pitch_mm',1000);positiveValue(overlap,'radial_overlap_mm',p/64);if(!['external','internal'].includes(side))throw new Error('side external/internal required');
 const H=Math.sqrt(3)*p/2,h=5*H/8,R=d/2,r=R-h;if(r-overlap<=0)throw new Error('Nonpositive root/bore radius');let pts;
 if(side==='external')pts=[[r,-p/8],[R+overlap,-7*p/16-overlap/Math.sqrt(3)],[R+overlap,7*p/16+overlap/Math.sqrt(3)],[r,p/8]];
 else pts=[[r-overlap,-3*p/8-overlap/Math.sqrt(3)],[R,-p/16],[R,p/16],[r-overlap,3*p/8+overlap/Math.sqrt(3)]];
 return {profile_variant:'iso68_basic_flat_root_no_fits',side,radius_mm:R,points_mm:pts.map(([rr,z])=>[rr-R,z]),nominal_major_diameter_mm:d,basic_minor_diameter_mm:2*r,pitch_diameter_mm:d-3*H/4,pitch_mm:p,included_angle_deg:60,radial_overlap_mm:overlap,source:'ISO68-1:2023 clause5/Figure1; polygon derived independently',source_url:'https://www.iso.org/standard/85107.html',required_blank:side==='external'?{outside_diameter_mm:d}:{bore_diameter_mm:2*r},limitations:['Profile-data draft only; no CAD acceptance or Boolean verification.','External flat basic root is not ISO724:2023 rounded-root external design diameter d3.','No fit/tolerance class, crest/root fillets, drill tip, runout or axial clipping.','Axial overrun of the cutter must be explicitly clipped to the intended thread interval.']};
}
export default helicalDefinitions;

