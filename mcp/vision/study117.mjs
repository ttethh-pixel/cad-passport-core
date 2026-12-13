// Explicitly opt in until the paired evaluation justifies a default.
export function enabled117(key){
 const study=process.env.TFLEX_STUDY_117;
 return ['pad','schema','color','budget','nominals'].includes(key)&&
  (study===key||study==='combined'||study==='combined2');
}
