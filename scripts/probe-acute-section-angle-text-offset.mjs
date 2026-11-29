import { main } from './probe-acute-section-angle.mjs';
import { chamferProbe } from './probe-acute-section-angle-chamfer.mjs';

const usage = 'Usage: node scripts/probe-acute-section-angle-text-offset.mjs <dedicated-empty-cad-pid> <output-directory> [--text-offset <number>] [absolute-path-to-stock-first-sheet.grb]';

async function calibrate(args) {
  if (args.length === 1 && args[0] === '--help') {
    console.log(usage);
    console.log('Creates a separate owned test document per offset. The default sequence is 0, +0.25, -0.25, with arc offset 34 mm.');
    console.log('Each run exports baseline.pdf, built.pdf and reopened.pdf. Use probe-acute-section-angle-pdf.py for vector measurements.');
    return;
  }

  let offsets = [0, 0.25, -0.25];
  if (args[2] === '--text-offset') {
    const option = args.splice(2, 2)[1];
    const value = Number(option);
    if (option === undefined || option.trim() === '' || !Number.isFinite(value)) throw new Error(usage);
    offsets = [value];
  }

  for (const text_offset of offsets) {
    const summary = await main(args, {...chamferProbe, probe: 'acute-section-angle-text-offset',
      angularPlacement: {offset_mm: 34, text_offset}});
    if (summary?.status !== 'native_checks_passed' || process.exitCode) return;
  }
}

calibrate(process.argv.slice(2)).catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
