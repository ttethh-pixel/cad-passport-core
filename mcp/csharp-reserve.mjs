import {emptyPassportConstruction} from './build-plan.mjs';

export const reserveTemplate='centered-block-v1';

export function reserveArguments(operation){
  if(operation.id!=='create_block')return null;
  const args=operation.args??{};
  if(Object.keys(args).some(key=>!['x_mm','y_mm','z_mm','center_mm'].includes(key)))return null;
  const size=[args.x_mm,args.y_mm,args.z_mm];
  if(size.some(value=>!Number.isFinite(value)||value<=0||value>10000))return null;
  if(args.center_mm!==undefined&&(!Array.isArray(args.center_mm)||args.center_mm.length!==3||args.center_mm.some(value=>value!==0)))return null;
  return {size_mm:size};
}

export function reserveEnabled(env,connection){
  if(env.TFLEX_CSHARP_RESERVE==='1')return true;
  return env.TFLEX_CSHARP_RESERVE===undefined&&connection?.csharpReserve===true&&
    connection.csharpReserveTestProfile===true&&!!env.TFLEX_CSHARP_RESERVE_PROFILE_AUTHORIZATION;
}

export function reserveAuthorization(env,passport,operation,connection){
  if(!reserveEnabled(env,connection)||!passport)return false;
  if(connection?.csharpReserve&&connection.csharpReserveTestProfile&&env.TFLEX_CSHARP_RESERVE_PROFILE_AUTHORIZATION){
    try{
      const approval=JSON.parse(env.TFLEX_CSHARP_RESERVE_PROFILE_AUTHORIZATION);
      if(approval?.drawing_id===passport.drawing_id&&approval.revision===passport.revision&&
         approval.template===reserveTemplate&&approval.instance_id===connection.instance_id)return true;
    }catch{return false;}
  }
  // Legacy individual-step authorization remains deliberately opt-in.
  if(env.TFLEX_CSHARP_RESERVE!=='1')return false;
  let approval;
  try{approval=JSON.parse(env.TFLEX_CSHARP_RESERVE_AUTHORIZATION??'null');}catch{return false;}
  return approval?.drawing_id===passport.drawing_id&&approval.revision===passport.revision&&
    approval.document_id===operation.document_id&&approval.expected_revision===operation.expected_revision&&
    approval.template===reserveTemplate&&approval.operation_id===operation.operation_id;
}

export function reserveEmptyContext(context,operation){
  const doc=context?.document;
  return context?.status==='succeeded'&&doc?.document_id===operation.document_id&&
    doc.revision===operation.expected_revision&&doc.path===''&&doc.isolated_test_document===true&&
    emptyPassportConstruction(context);
}

export function reserveUnsupported(receipt,operation,hash){
  return receipt?.status==='failed'&&['UNSUPPORTED','NOT_IMPLEMENTED'].includes(receipt.error?.code)&&
    receipt.operation_id===operation.operation_id&&receipt.request_hash===hash&&receipt.id===operation.id&&
    receipt.cad_entered===false&&receipt.mutation_started===false;
}

export function reserveGeometry(receipt,context,measured,operation,parameters,child){
  const doc=context?.document,after=measured?.context?.document,m=measured?.measurement;
  const r=receipt?.created_ref,found=context?.operations?.find(row=>row.ref?.id===r?.id)?.ref;
  const sameRef=(a,b)=>a&&b&&['id','document_id','revision','kind'].every(key=>a[key]===b[key]);
  const near=(actual,expected,tolerance=.001)=>Number.isFinite(actual)&&Math.abs(actual-expected)<=tolerance;
  const bounds=(values,expected)=>Array.isArray(values)&&values.length===3&&values.every((value,i)=>near(value,expected[i]));
  return receipt?.status==='succeeded'&&receipt.operation_id===child.operation_id&&receipt.request_hash===child.request_hash&&
    receipt.template===reserveTemplate&&receipt.result_evidence?.verified===true&&context?.status==='succeeded'&&
    doc?.document_id===operation.document_id&&Number.isSafeInteger(doc.revision)&&doc.revision>operation.expected_revision&&doc.path===''&&doc.isolated_test_document===true&&
    receipt.document_before?.document_id===operation.document_id&&receipt.document_before?.revision===operation.expected_revision&&
    receipt.document_after?.document_id===doc.document_id&&receipt.document_after?.revision===doc.revision&&
    receipt.context?.document?.document_id===doc.document_id&&receipt.context?.document?.revision===doc.revision&&
    after?.document_id===doc.document_id&&after.revision===doc.revision&&r?.kind==='operation'&&sameRef(r,found)&&
    r.document_id===doc.document_id&&r.revision===doc.revision&&context.operations.length===1&&
    measured.status==='succeeded'&&m?.valid===true&&m.body_count===1&&bounds(m.size_mm,parameters.size_mm)&&
    bounds(m.min_mm,parameters.size_mm.map(n=>-n/2))&&bounds(m.max_mm,parameters.size_mm.map(n=>n/2))&&
    near(m.volume_mm3,parameters.size_mm.reduce((a,b)=>a*b,1),.01);
}
