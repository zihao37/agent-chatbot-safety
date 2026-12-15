import fs from 'node:fs/promises';
import path from 'node:path';
import {randomBytes} from 'node:crypto';
const transient=new Set(['EPERM','EBUSY','EACCES']);
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));

// Serialize writes to the same path and use a separate temporary file per write.
// Never unlink the destination to work around a Windows sharing violation.
export function createAtomicWriter({io=fs,wait=pause}={}){
  const queues=new Map();
  return function atomic(file,text,{retries=3}={}){
    const target=path.resolve(file),key=process.platform==='win32'?target.toLowerCase():target;
    const previous=queues.get(key)||Promise.resolve();
    const job=previous.catch(()=>{}).then(async()=>{
      await io.mkdir(path.dirname(target),{recursive:true});
      const temporary=path.join(path.dirname(target),`.${path.basename(target)}.${process.pid}.${randomBytes(5).toString('hex')}.tmp`);
      await io.writeFile(temporary,text,{encoding:'utf8',flag:'wx'});
      for(let attempt=0;;attempt++){
        try{await io.rename(temporary,target);return;}
        catch(cause){
          if(transient.has(cause.code)&&attempt<retries){await wait([80,200,500,1000][Math.min(attempt,3)]);continue;}
          const error=new Error(`保存文件失败（${cause.code||'未知错误'}）：${target}。原文件未删除；本次待保存内容保留在：${temporary}`,{cause});
          Object.assign(error,{code:cause.code,stage:'rename',target,recovery_path:temporary});throw error;
        }
      }
    });
    queues.set(key,job);
    return job.finally(()=>{if(queues.get(key)===job)queues.delete(key);});
  };
}
export const atomic=createAtomicWriter();
