// A successful check is local evidence for review. It never authorizes CAD.
const projectionTolerancePx=3;
const unitNames=new Map([['mm','mm'],['мм','mm'],['in','in'],['дюйм','in']]);

function readLiteral(literal,unit){
 if(literal==null||typeof literal==='string'&&/^(?:UNREADABLE)?$/i.test(literal.trim()))
  return {error:'READ_DIMENSION'};
 if(typeof literal!=='string')return {error:'CHECK_LITERAL'};
 const parts=/^(\d{1,9})(?:[.,](\d{1,6}))?(?:\s*([a-zа-я]+))?$/iu.exec(literal.trim());
 if(!parts)return {error:'CHECK_LITERAL'};
 const [,whole,fraction='',suffix]=parts;
 if(suffix&&unitNames.get(suffix.toLowerCase())!==unit)return {error:'CHECK_UNIT'};
 // The scaled integer keeps decimal commas and dots exact through the sum.
 const scaled=Number(whole)*1e6+Number(fraction.padEnd(6,'0'));
 if(!Number.isSafeInteger(scaled)||scaled<=0)return {error:'CHECK_LITERAL'};
 return {scaled,value:scaled/1e6};
}

function dimensionGeometry(proof){
 const chain=proof?.chain;
 if(proof?.status!=='CHAIN_FOR_REVIEW'||!chain||!Array.isArray(chain.part_ids)||chain.part_ids.length<2||
    !Array.isArray(chain.rows)||!Array.isArray(chain.stations_px)||!Array.isArray(chain.traces))return null;
 const {total_id,direction,view_id,part_ids,rows,stations_px,traces}=chain;
 const axis=direction==='horizontal'?0:direction==='vertical'?1:-1;
 const labels=[total_id,...part_ids];
 const last=stations_px.length-1;
 const point=p=>Array.isArray(p)&&p.length===2&&p.every(x=>Number.isFinite(x)&&x>=0);
 if(axis<0||typeof view_id!=='string'||!view_id||labels.some(x=>typeof x!=='string'||!x)||
    new Set(labels).size!==labels.length||labels.length!==rows.length||labels.length!==stations_px.length||
    labels.length!==traces.length||!stations_px.every((x,k)=>Number.isFinite(x)&&x>=0&&(!k||x>stations_px[k-1])))return null;
 if(!traces.every((t,k)=>point(t?.from_px)&&point(t.to_px)&&
    Math.abs(t.from_px[axis]-stations_px[k])<=projectionTolerancePx&&
    Math.abs(t.from_px[axis]-t.to_px[axis])<=projectionTolerancePx))return null;
 const byLabel=new Map(rows.map(r=>[r?.label_id,r]));
 const dims=[];
 for(const [k,label_id] of labels.entries()){
  const row=byLabel.get(label_id);
  const indices=k?[k-1,k]:[0,last];
  const stations=indices.map(i=>stations_px[i]);
  const ends=row?.anchors_px;
  if(!ends||ends.length!==2||!ends.every(point)||ends[1][axis]<=ends[0][axis]||
     !ends.every((p,i)=>Math.abs(p[axis]-stations[i])<=projectionTolerancePx))return null;
  dims.push({label_id,view_id,direction,kind:k?'part':'total',
   anchors_px:ends.map(p=>[...p]),stations_px:stations,
   basis_px:indices.map(i=>({station_px:stations_px[i],edge_point_px:[...traces[i].to_px]}))});
 }
 return dims;
}

function group(rows,key){
 const mapped=new Map();
 if(!Array.isArray(rows))return mapped;
 for(const row of rows){
  const id=row?.[key]??null;
  if(!mapped.has(id))mapped.set(id,[]);
  mapped.get(id).push(row);
 }
 return mapped;
}

function sumAndProportions(observed){
 const [total,...parts]=observed;
 const expected=BigInt(total.scaled);
 const actual=parts.reduce((sum,row)=>sum+BigInt(row.scaled),0n);
 const sum={matches:actual===expected,parts:Number(actual)/1e6,total:total.value};
 const [first,last]=total.stations_px;
 const totalSpanPx=last-first;
 const questions=[];
 let cumulative=0n;
 for(let k=0;k<parts.length;k++){
  const part=parts[k];
  cumulative+=BigInt(part.scaled);
  const [start,end]=part.stations_px;
  const intervalDelta=Math.abs(totalSpanPx*part.scaled/total.scaled-(end-start));
  const stationDelta=k<parts.length-1?Math.abs(totalSpanPx*Number(cumulative)/total.scaled-(end-first)):0;
  if(intervalDelta>projectionTolerancePx||stationDelta>projectionTolerancePx)
   questions.push({label_id:part.label_id,code:'CHECK_PROPORTIONS',
    interval_delta_px:+intervalDelta.toFixed(3),station_delta_px:+stationDelta.toFixed(3)});
 }
 return {sum,questions};
}

export function checkChainValues140(proof,frames,answers,unit){
 const readings=[];
 const report=(status,questions=[],extra={})=>({status,review_only:true,ready_for_construction:false,readings,questions,...extra});
 const dims=dimensionGeometry(proof);
 if(!dims)return report('CHECK_CHAIN_GEOMETRY',[{label_id:null,code:'CHECK_GEOMETRY'}]);
 if(unit!=='mm'&&unit!=='in')return report('CHECK_CHAIN_UNIT',[{label_id:null,code:'CONFIRM_UNIT'}]);

 const known=new Set(dims.map(d=>d.label_id)),framesByLabel=group(frames,'label_id'),answersByLabel=group(answers,'label_id');
 const framesById=group(frames,'frame_id');
 const questions=[],observed=[];
 for(const id of framesByLabel.keys())if(!known.has(id))questions.push({label_id:id,code:'UNKNOWN_FRAME_LABEL'});
 for(const id of answersByLabel.keys())if(!known.has(id))questions.push({label_id:id,code:'UNKNOWN_DIMENSION'});
 for(const dim of dims){
  const label=dim.label_id;
  const frameList=framesByLabel.get(label)??[];
  const answerList=answersByLabel.get(label)??[];
  const [frame]=frameList,[answer]=answerList;
  if(frameList.length!==1||typeof frame?.frame_id!=='string'||!frame.frame_id||
     framesById.get(frame.frame_id)?.length!==1){
   questions.push({label_id:label,code:'CHECK_FRAME'});
   continue;
  }
  if(answerList.length>1){questions.push({label_id:label,code:'DUPLICATE_READING'});continue}
  if(!answer){questions.push({label_id:label,code:'READ_DIMENSION',frame_id:frame.frame_id});continue}
  if(answer.frame_id!==frame.frame_id){questions.push({label_id:label,code:'WRONG_FRAME',frame_id:frame.frame_id});continue}
  const parsed=readLiteral(answer.literal,unit);
  if(parsed.error){questions.push({label_id:label,code:parsed.error,frame_id:frame.frame_id});continue}
  const reading={...dim,frame_id:frame.frame_id,literal:answer.literal,value:parsed.value,unit};
  readings.push(reading);
  observed.push({...reading,scaled:parsed.scaled});
 }
 if(questions.length)return report('CHECK_CHAIN_READINGS',questions);
 const checked=sumAndProportions(observed);
 if(!checked.sum.matches)checked.questions.unshift({label_id:dims[0].label_id,code:'CHECK_SUM'});
 const status=!checked.sum.matches?'CHECK_CHAIN_SUM':checked.questions.length?'CHECK_CHAIN_PROPORTIONS':'CHAIN_VALUES_FOR_REVIEW';
 return report(status,checked.questions,{sum:checked.sum,projection_tolerance_px:projectionTolerancePx});
}
