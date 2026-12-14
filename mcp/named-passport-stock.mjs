const near=(a,b)=>Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<1e-6;
const refEq=(reference,key)=>reference?.$step===key&&Object.keys(reference).length===1;

// The verified numeric plan and its checks stay the reference geometry. Only
// the equivalent build commands for a block and axial through cuts are lowered.
export function namedPassportStock(steps){
  const [stock,...rest]=steps;
  if(stock?.id!=='create_block'||rest.length%2!==0||!Array.isArray(stock.args.center_mm)||
     stock.args.center_mm.length!==3||!stock.args.center_mm.every(Number.isFinite)||
     !['x_mm','y_mm','z_mm'].every(name=>Number.isFinite(stock.args[name])&&stock.args[name]>0)){
    throw Error('NAMED_STOCK_REQUIRES_RECTANGULAR_THROUGH_PLAN');
  }
  const prepared=[{...stock,id:'create_parametric_block'}];
  let body=stock.key;
  for(let i=0;i<rest.length;i+=2){
    const [tool,cut]=rest.slice(i,i+2);
    const args=tool.args;
    if(tool.id!=='create_cylinder'||args.axis!=='Z'||Object.hasOwn(args,'stock_ref')||
       !near(args.height_mm,stock.args.z_mm+2)||!near(args.center_mm?.[2],stock.args.center_mm[2])||
       cut.id!=='boolean'||cut.args.type!=='Subtract'||!refEq(cut.args.target_ref,body)||
       !refEq(cut.args.tool_ref,tool.key)||Object.hasOwn(cut.args,'tool_refs')){
      throw Error('NAMED_STOCK_REQUIRES_RECTANGULAR_THROUGH_PLAN');
    }
    prepared.push({...tool,args:{...args,stock_ref:{$step:stock.key},stock_opening:'through'}},cut);
    body=cut.key;
  }
  return prepared;
}

export function namedPassportStockChecks(steps,construction){
  const lowered=namedPassportStock(steps);
  if(construction[0]?.type!=='block'||construction.length!==(lowered.length+1)/2||
     construction.slice(1).some(op=>op.type!=='hole'||op.axis!=='Z'||op.through!==true)||
     new Set(construction.map(op=>op.feature_id)).size!==construction.length){
    throw Error('NAMED_STOCK_REQUIRES_INDIVIDUAL_THROUGH_CHECKS');
  }
  const stock=lowered[0].args;
  const half=[stock.x_mm,stock.y_mm,stock.z_mm].map(n=>n/2),center=stock.center_mm;
  const min=center.map((n,i)=>n-half[i]),max=center.map((n,i)=>n+half[i]);
  const features=[{feature_id:construction[0].feature_id,checks:[
    {kind:'bounds',expected:{min_mm:min,max_mm:max,tolerance_mm:.02}}
  ]}];
  for(let i=1;i<construction.length;i++){
    const {center_mm,diameter_mm}=lowered[i*2-1].args;
    features.push({feature_id:construction[i].feature_id,checks:[{kind:'bore_z',expected:{
      center_xy_mm:center_mm.slice(0,2),diameter_mm,z_span_mm:[min[2],max[2]],
      void_below:true,void_above:true,tolerance_mm:.02
    }}]});
  }
  return features;
}
