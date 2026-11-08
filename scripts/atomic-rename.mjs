import {rename} from 'node:fs/promises';
/** Retry only the same local rename; never a CAD request or a mutation UUID. */
export async function renameWithRetry(source,target,{renameFile=rename,wait=ms=>new Promise(resolve=>setTimeout(resolve,ms)),delays=[25,50,100,200,400]}={}){
 for(let attempt=0;;attempt++){
  try{return await renameFile(source,target);}catch(error){
   if(!['EPERM','EACCES','EBUSY'].includes(error.code)||attempt>=delays.length)throw error;
   await wait(delays[attempt]);
  }
 }
}
