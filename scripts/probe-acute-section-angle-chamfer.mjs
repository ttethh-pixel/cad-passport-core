import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { main } from './probe-acute-section-angle.mjs';

const stockSize = [12, 40, 20];
const chamferWidth = 8;
const chamferAngle = 45;
const stockVolume = stockSize.reduce((product, size) => product * size, 1);
const chamferedVolume = stockVolume - stockSize[0] * chamferWidth ** 2 / 2;
const originalRim = {min_mm: [-6, 20, -10], max_mm: [6, 20, -10]};
const chamferBoundaries = [
  [[-6, 12, -10], [6, 12, -10]], [[-6, 20, -2], [6, 20, -2]],
  [[-6, 12, -10], [-6, 20, -2]], [[6, 12, -10], [6, 20, -2]],
];

function matchBounds(edge, min, max, sameVector) {
  return sameVector(edge.min_mm, min) && sameVector(edge.max_mm, max);
}

async function build({run, call, check, sameVector}) {
  const [x, y, z] = stockSize;
  const blank = await run('create_block', {name: 'Заготовка призмы', x_mm: x, y_mm: y, z_mm: z,
    center_mm: [0, 0, 0], expected: {body_count: 1, size_mm: stockSize, volume_mm3: stockVolume}});
  const source = blank.created_ref;
  check(source?.kind === 'operation' && source.document_id === blank.context.document.document_id &&
    source.revision === blank.context.document.revision, 'Expected a fresh owned stock operation');
  const selected = await call('tflex_list_edges', {target_ref: source, bounds: {...originalRim, tolerance_mm: 0.001}});
  const edge = selected.edges?.[0];
  check(selected.matched_count === 1 && selected.edges.length === 1 &&
    matchBounds(edge, originalRim.min_mm, originalRim.max_mm, sameVector),
  'Expected the unique 12 mm edge along X at Y=20, Z=-10');
  const ref = edge.ref;
  check(ref?.kind === 'edge' && ref.id === source.id && ref.document_id === source.document_id &&
    ref.revision === source.revision && Number.isInteger(ref.body_index) && Number.isInteger(ref.edge_index),
  'The edge reference does not belong to the current owned stock revision');

  // TFlexAPI3D.xml: EdgeBlending.ChamferLengthAttribute.#ctor(Parameter,Parameter), width and angle.
  await run('chamfer_edges', {name: 'Призма с фаской 8 × 45°', edge_refs: [ref], width_mm: chamferWidth,
    angle_deg: chamferAngle, expected: {body_count: 1, size_mm: stockSize, volume_mm3: chamferedVolume}});
}

async function verifyModel({call, snapshot, measurement, check, sameVector}) {
  check(sameVector(measurement.min_mm, [-6, -20, -10]) && sameVector(measurement.max_mm, [6, 20, 10]),
    'Expected the world bounds of the centered stock to survive the chamfer');
  const finished = snapshot.operations.filter(item => item.top_level === true);
  check(finished.length === 1 && finished[0].type === 'EdgeBlending', 'Expected a single top-level chamfer operation');
  const {edges} = await call('tflex_list_edges', {target_ref: finished[0].ref});
  check(!edges.some(edge => matchBounds(edge, originalRim.min_mm, originalRim.max_mm, sameVector)),
    'The original sharp edge is still present');
  for (const [min, max] of chamferBoundaries) {
    check(edges.filter(edge => matchBounds(edge, min, max, sameVector)).length === 1,
      `Expected one chamfer boundary at ${min.join(', ')} to ${max.join(', ')}`);
  }
}

export const chamferProbe = {probe: 'acute-section-angle-chamfer', build, verifyModel,
  allowAnalyticPolyline: true};

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2), chamferProbe).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
