import { main } from './probe-acute-section-angle.mjs';
import { chamferProbe } from './probe-acute-section-angle-chamfer.mjs';

const usage = 'Usage: node scripts/probe-acute-section-angle-text-anchor.mjs <dedicated-empty-cad-pid> <output-directory> [--trials <1-5>] [absolute-path-to-stock-first-sheet.grb]';
const radius = 34;
// Fixture vertex [-10, 12] in the section projection. Sheet PDF angles use positive Y down.
const vertex = [-10, 12];
const angles = [112.5, 106.25, 118.75, 100, 125];

async function calibrate(args) {
  if (args.length === 1 && args[0] === '--help') {
    console.log(usage);
    console.log('Requires bridge drawing annotations version 24 or newer. Each trial creates a new owned A3 sheet with a stock frame in the same CAD lifetime.');
    console.log('Exports baseline.pdf, built.pdf and reopened.pdf per trial. Use probe-acute-section-angle-pdf.py and inspect the sheets before accepting placement.');
    return;
  }

  let count = angles.length;
  if (args[2] === '--trials') {
    const countArgument = args.splice(2, 2)[1];
    if (!/^[1-5]$/.test(countArgument ?? '')) throw new Error(usage);
    count = Number(countArgument);
  }
  if (![2, 3].includes(args.length)) throw new Error(usage);

  let expectedInstanceId;
  for (const angle of angles.slice(0, count)) {
    const radians = angle * Math.PI / 180;
    const textAnchor = [vertex[0] + radius * Math.cos(radians), vertex[1] - radius * Math.sin(radians)];
    const summary = await main(args, {...chamferProbe, probe: 'acute-section-angle-text-anchor', expectedInstanceId,
      angularPlacement: {offset_mm: radius, text_anchor_projection_mm: textAnchor}});
    if (summary?.status !== 'native_checks_passed' || process.exitCode) return;
    expectedInstanceId = summary.instance_id;
  }
}

calibrate(process.argv.slice(2)).catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
