import {createHash} from 'node:crypto';

const finitePoint=p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite);
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const reject=code=>{throw Error(code)};

export function designChainCad141(report){
 const {source,view,checked,frames=[]}=report;
 if(!/^[0-9a-f]{64}$/.test(source??'')||!view||checked?.status!=='CHAIN_VALUES_FOR_REVIEW'||
    checked.review_only!==true||checked.ready_for_construction!==false||checked.unit_evidence?.unit!=='mm'||
    checked.sum?.matches!==true||checked.questions?.length!==0)reject('CHAIN_EVIDENCE_REQUIRED');
 const rows=checked.readings;
 if(!Array.isArray(rows)||rows.length<3||rows.length>12)reject('CHAIN_ROWS_REQUIRED');
 const [total,...parts]=rows,direction=total.direction;
 if(direction!=='horizontal')reject('CHAIN_DIRECTION_UNSUPPORTED');
 const i=0;
 if(total.kind!=='total'||parts.some(r=>r.kind!=='part')||new Set(rows.map(r=>r.label_id)).size!==rows.length)
  reject('CHAIN_KIND_MISMATCH');
 const ids=new Set();
 for(const row of rows){
  const {label_id,frame_id,value,unit,stations_px,basis_px,anchors_px}=row;
  if(typeof label_id!=='string'||!label_id||!frame_id||ids.has(frame_id)||row.view_id!==view||row.direction!==direction||
    unit!=='mm'||!Number.isFinite(value)||value<=0||value>1e6||stations_px?.length!==2||basis_px?.length!==2||
    anchors_px?.length!==2||!anchors_px.every(finitePoint))reject('CHAIN_ROW_INVALID');
  if(!stations_px.every(Number.isFinite)||stations_px[0]>=stations_px[1]||
    !basis_px.every((basis,k)=>basis?.station_px===stations_px[k]&&finitePoint(basis.edge_point_px)&&
      Math.abs(basis.edge_point_px[i]-stations_px[k])<=3&&Math.abs(anchors_px[k][i]-stations_px[k])<=3))
   reject('CHAIN_BASIS_INVALID');
  const [frame,...duplicates]=frames.filter(f=>f.frame_id===frame_id);
  if(frame?.label_id!==label_id||frame.purpose!=='chain_value140'||!/^[0-9a-f]{64}$/.test(frame.sha256??'')||duplicates.length)
   reject('CHAIN_FRAME_INVALID');
  ids.add(frame_id);
 }
 const note=frames.filter(f=>f.frame_id===checked.unit_evidence.frame_id&&f.purpose==='chain_unit140');
 if(note.length!==1||!/^[0-9a-f]{64}$/.test(note[0].sha256??''))reject('CHAIN_UNIT_FRAME_INVALID');
 if(!equal(total.basis_px[0],parts[0].basis_px[0])||!equal(total.basis_px[1],parts.at(-1).basis_px[1])||
    parts.some((p,k)=>k>0&&!equal(p.basis_px[0],parts[k-1].basis_px[1])))reject('CHAIN_JUNCTION_MISMATCH');
 const length=parts.reduce((sum,p)=>sum+p.value,0);
 if(Math.abs(length-total.value)>1e-6||Math.abs(checked.sum.parts-length)>1e-6||checked.sum.total!==total.value)
  reject('CHAIN_SUM_MISMATCH');
 const parameters=parts.map((p,k)=>({name:'CHAIN_PART_'+(k+1),label_id:p.label_id,value_mm:p.value}));
 const stations=[{...total.basis_px[0],offset_mm:0,expression:'0'}];
 for(const [k,part] of parts.entries()){
  stations.push({...part.basis_px[1],offset_mm:stations[k].offset_mm+part.value,
   expression:parameters.slice(0,k+1).map(p=>p.name).join('+')});
 }
 const publicStations=stations.map((s,k)=>({id:'station-'+k,offset_mm:s.offset_mm,expression:s.expression,
  source_station_px:s.station_px,source_point_px:s.edge_point_px}));
 const dimensions=rows.map((r,k)=>({label_id:r.label_id,value_mm:r.value,kind:r.kind,
  from_id:publicStations[k?k-1:0].id,to_id:publicStations[k||parts.length].id,
  frame_id:r.frame_id,image_sha256:frames.find(f=>f.frame_id===r.frame_id).sha256}));
 const evidence_id=createHash('sha256').update(JSON.stringify([source,view,publicStations,dimensions,checked.unit_evidence.frame_id])).digest('hex');
 return {status:'PARAMETRIC_CHAIN_DRAFT',review_only:true,ready_for_construction:false,
  evidence_id,source_sha256:source,view_id:view,unit:'mm',direction,
  stations:publicStations,parameters,dimensions};
}
