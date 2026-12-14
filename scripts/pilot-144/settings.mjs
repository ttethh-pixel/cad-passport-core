export function pilotEnvironment144(data){
  const env={TFLEX_ASSISTANT_DATA:data,TFLEX_PILOT_CROPS:'1',TFLEX_UNIT_RESUME_143:'1',
    TFLEX_READ_FIRST_143:'1',TFLEX_LEADER_CONTEXT_143:'1',TFLEX_RECOVER_REQUESTS_143:'1',TFLEX_CHECKPOINT_144:'1'};
  const modes={120:'conflict',121:'joint',124:'guarded',128:'guarded'};
  for(let version=118;version<=143;version++)if(version!==142)env['TFLEX_STUDY_'+version]=modes[version]??'combined';
  return env;
}
