import path from 'node:path';
import {writeFile} from 'node:fs/promises';
import {analyzeDrawing, reviewDrawing} from '../mcp/drawing-review.mjs';

// Hand-checked spot sample. Coordinates refer to the original JPGs.
const fixtures = [
  {file:'pic3180202.jpg', name:'Фланец', marks:[
    ['counterbore','diameter','Ø82',194,466], ['counterbore','angle','15°',481,390],
    ['section','depth','17',484,790], ['section','flange_thickness','27',498,839],
    ['inner_holes','diameter','Ø9',969,670], ['inner_holes','counterbore','Ø15',1250,794],
    ['inner_holes','radius','R8',1066,765], ['outer_holes','thread','M10-7H',1415,233],
    ['outer_holes','pitch_circle','Ø101,6',1075,279]
  ]},
  {file:'pic41232152.jpg', name:'Корпус', marks:[
    ['upper_neck','thread','M45×1,5',810,35], ['upper_bore','diameter','Ø38',1782,57],
    ['central_bore','diameter','Ø15',1760,95], ['body','height','72',281,464],
    ['body','diameter','Ø50',365,1230], ['side_boss','radius','R12',1080,555],
    ['upper_radial','thread','M10×1',2041,325], ['lower_radial','thread','M10×1',2023,446],
    ['side_bore','diameter','Ø14',956,972]
  ]},
  {file:'pic12431215.jpg', name:'Опора', marks:[
    ['base','length','120',250,345], ['base','width','70',56,471], ['base','height','30',499,255],
    ['body','height','100',447,178], ['body','diameter','Ø60',248,564],
    ['rib','thickness','10',425,471], ['slot','width','20',252,42],
    ['slot','depth','30',146,103], ['bore','large_diameter','Ø30',237,197],
    ['bore','small_diameter','Ø15',230,309]
  ]}
];
const normalize = value => value.toUpperCase().replace(/[⌀∅]/gu,'Ø')
  .replace(/[ХX×]/gu,'×').replace(/\./gu,',').replace(/\s/gu,'');
const [directory, output, ...engines] = process.argv.slice(2);
if (!directory || !output) throw Error('Usage: node scripts/compare-drawing-ocr.mjs drawing_directory output.json [windows tesseract]');
const reports = [];
for (const fixture of fixtures) {
  for (const engine of engines.length ? engines : ['auto']) {
    for (const mode of ['sheet','tiles']) {
      const map = await analyzeDrawing(path.resolve(directory, fixture.file), mode, engine);
      const features = {};
      const marks = fixture.marks.map(([feature, parameter, expected, x, y]) => {
        const target = features[feature] ??= {id:feature,label:feature,required:[],parameters:{}};
        target.required.push(parameter);
        const nearby = map.candidates.filter(candidate => {
          const [left, top, width, height] = candidate.box;
          return Math.hypot(left + width/2 - x, top + height/2 - y) <= 42;
        });
        const match = nearby.find(candidate => normalize(candidate.text) === normalize(expected));
        if (match) target.parameters[parameter] = {value:expected,status:'confirmed',candidate_ids:[match.id]};
        return {feature,parameter,expected,center_px:[x,y],match:match?.id ?? null,nearby:nearby.map(({text})=>text)};
      });
      const review = reviewDrawing(map.candidates.map(({id})=>id),Object.values(features));
      reports.push({file:fixture.file,name:fixture.name,map,marks,review});
      console.log(fixture.name,map.engine,mode,`${marks.length-review.missing.length}/${marks.length}`,
        `${map.candidates.length} candidates, ${map.elapsed_ms} ms`);
    }
  }
}
await writeFile(output, JSON.stringify({criterion:'Exact token near a hand-marked location; feature associations use the reference labels.',reports},null,2)+'\n');
