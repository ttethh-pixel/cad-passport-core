import {existsSync} from 'node:fs';

const marker=new URL('./passport-preview-143.enabled',import.meta.url);
if(process.argv.includes('--dsh-vision')&&existsSync(marker)){
  const modes={120:'conflict',121:'joint',124:'guarded',128:'guarded'};
  for(let version=118;version<=143;version++){
    if(version===142)continue;
    process.env['TFLEX_STUDY_'+version]??=modes[version]??'combined';
  }
  process.env.TFLEX_CHECKPOINT_144??='1';
  process.env.TFLEX_PILOT_CROPS??='1';
  process.env.TFLEX_UNIT_RESUME_143??='1';
  process.env.TFLEX_READ_FIRST_143??='1';
  process.env.TFLEX_LEADER_CONTEXT_143??='1';
  process.env.TFLEX_RECOVER_REQUESTS_143??='1';
}
