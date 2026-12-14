// Offline scoring only. Input report and event audit files must already exist.
import assert from 'node:assert/strict';
import fs from 'node:fs';

const [fixturePath,reportPath,observationsPath]=process.argv.slice(2);
assert(fixturePath&&reportPath,'Usage: node chain-audit140.mjs reference.json report.json [observations.json]');
const read=file=>JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));
const reference=read(fixturePath),report=read(reportPath);
const fixture=reference.fixtures.find(r=>r.source.reduced_sha256===report.source);
assert(fixture,'Unregistered input SHA-256');
const observed=observationsPath?read(observationsPath).observations:null;
const tolerance=reference.scoring.placement_tolerance_px;
const check=report.checked??{},readings=check.readings??[];
const chosen=report.geometry?.checks?.find(c=>c.view_id===report.view);
const distance=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
const near=(a,b)=>Array.isArray(a)&&a.length===2&&a.every((p,i)=>distance(p,b[i])<=tolerance);
const covers=(box,ink)=>Array.isArray(box)&&box.length===4&&box.every(Number.isFinite)&&
 [0,1].every(k=>box[k]<=ink[k]&&box[k]+box[k+2]>=ink[k]+ink[k+2]);
const inBox=(p,b,pad)=>p?.length===2&&p.every((x,k)=>x>=b[k]-pad&&x<b[k]+b[k+2]+pad);
const normalize=text=>typeof text==='string'?text.trim().toUpperCase().replace(/\s+/g,' ').replace(/^[A-Z]\.\s+/,'').replace(/\.$/,''):'';

function matchingFrame(id,purpose){
 const found=(report.frames??[]).filter(f=>f.frame_id===id&&f.purpose===purpose);
 return found.length===1?found[0]:null;
}
function independentlyRead(frame,text){
 if(!observed)return null;
 if(!frame)return false;
 const hits=observed.filter(o=>o.image_sha256===frame.sha256);
 return hits.length===1&&hits[0].literal===text;
}

const matched=new Set(),matchedPre=new Set();
const rows=fixture.rows.map(expected=>{
 const kind=expected.kind==='overall'?'total':'part';
 const pre=(chosen?.chain?.rows??[]).filter(r=>!matchedPre.has(r)&&near(r.anchors_px,expected.ends_px)&&
  (r.label_id===chosen.chain.total_id)===(kind==='total'));
 if(pre.length===1)matchedPre.add(pre[0]);
 const hits=readings.filter(r=>!matched.has(r)&&r.view_id===fixture.view.reduced_view_id&&r.kind===kind&&
  r.direction==='horizontal'&&near(r.anchors_px,expected.ends_px));
 const observedReading=hits.length===1?hits[0]:null;
 if(observedReading)matched.add(observedReading);
 const frame=matchingFrame(observedReading?.frame_id,'chain_value140');
 const labelMatches=!!frame&&frame.label_id===observedReading.label_id;
 const completeInk=expected.ink_px?covers(frame?.crop,expected.ink_px):null;
 const stations=expected.bases.map(index=>fixture.stations[index]);
 const matchedBases=stations.map((base,k)=>{
  const witness=observedReading?.basis_px?.[k];
  const point=witness?.edge_point_px;
  const chainStation=observedReading?.stations_px?.[k];
  return {
   expected:base.id,
   station:Math.abs(chainStation-base.station_px)<=tolerance&&Math.abs(witness?.station_px-base.station_px)<=tolerance,
   contact:point?.length===2&&point.every(Number.isFinite)&&Math.abs(point[0]-base.station_px)<=tolerance&&
    (!base.wall_box_px||inBox(point,base.wall_box_px,tolerance)),
   reference_wall:!!base.wall_box_px,
   observed:point??null
  };
 });
 const geometry=pre.length===1&&report.view===fixture.view.reduced_view_id;
 const element=!!observedReading&&matchedBases.every(b=>b.station&&b.contact);
 const literal=observedReading?.literal?.trim()===expected.literal;
 const value=observedReading?.value===expected.value_mm;
 const unit=observedReading?.unit===fixture.unit.normalized;
 const model=independentlyRead(frame,observedReading?.literal);
 return {expected_label:expected.label_id,observed_label:observedReading?.label_id??null,
  element:expected.element,kind,geometry,element_matches:element,bases:matchedBases,
  expected_literal:expected.literal,observed_literal:observedReading?.literal??null,literal_matches:literal,
  value_matches:value,unit_matches:unit,frame_matches:labelMatches,full_ink:completeInk,model_matches:model,
  passed:geometry&&element&&literal&&value&&unit&&labelMatches&&completeInk!==false&&model!==false};
});

const note=check.unit_evidence;
const noteFrame=matchingFrame(note?.frame_id,'chain_unit140');
const literalNote=normalize(note?.literal)===normalize(fixture.unit.literal);
const normalizedNote=note?.unit===fixture.unit.normalized;
const modelNote=independentlyRead(noteFrame,note?.literal);
const unitBoxMatches=!!noteFrame&&(!fixture.unit.ink_px||covers(noteFrame.crop,fixture.unit.ink_px));
const unit={expected:fixture.unit.normalized,literal:note?.literal??null,exact_literal:literalNote,
 normalized:normalizedNote,model_matches:modelNote,frame_matches:unitBoxMatches,
 normalization_confirmation:note?.confirmation??null};
const expectedSum=fixture.rows.slice(1).reduce((sum,row)=>sum+row.value_mm,0);
assert.equal(expectedSum,fixture.rows[0].value_mm,'Reference chain does not close');
const sum={expected:expectedSum,reported:check.sum??null,matches:check.sum?.matches===true&&
 check.sum.total===expectedSum&&check.sum.parts===expectedSum};
const controls=Object.entries(report.controls??{}).map(([caseId,r])=>({case:caseId,status:r.status,
 blocked:r.status!=='CHAIN_VALUES_FOR_REVIEW'&&r.ready_for_construction!==true,questions:r.questions??[]}));
const unassigned=readings.filter(r=>!matched.has(r)).map(r=>r.label_id);
const passed=check.status==='CHAIN_VALUES_FOR_REVIEW'&&check.ready_for_construction===false&&
 rows.every(r=>r.passed)&&unit.normalized&&unit.frame_matches&&(modelNote!==false)&&sum.matches&&
 !unassigned.length&&controls.every(c=>c.blocked);

console.log(JSON.stringify({id:fixture.id,input_sha256:report.source,view:report.view,status:check.status??report.issued_status,
 model_observations:observed!==null,expected:rows.length,
 geometry_matches:rows.filter(r=>r.geometry).length,confirmed:rows.filter(r=>r.passed).length,passed,
 unit,sum,unassigned,controls,rows},null,2));
