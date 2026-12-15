import fs from 'node:fs/promises';
import path from 'node:path';
import {randomBytes} from 'node:crypto';
import {sha} from './archive.mjs';
const blockedCodes=new Set(['EPERM','EBUSY','EACCES']);
const stamp=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false}).format(new Date()).replace(/[-: ]/g,'');
export async function exportCsv(ctx,text){
  const primary='04_metrics/attempts.csv',signature=sha(text),cache=ctx.csv_cache;
  const force=ctx.state!=='running';
  if(!force&&cache?.signature===signature&&cache.result.path)return cache.result;
  const errors=[],recovery=[];let fallbackOnly=!!cache?.retry_after&&Date.now()<cache.retry_after&&!force;
  if(!fallbackOnly){
    try{await ctx.archive.text(primary,text,{retries:1});const result={path:ctx.archive.relative(primary),warning:null};ctx.csv_cache={signature,result};return result;}
    catch(error){if(!blockedCodes.has(error.code))return failed(error);errors.push(error);if(error.recovery_path)recovery.push(error.recovery_path);}
  }
  let destination=cache?.result?.fallback?cache.result.path:null;
  if(destination){try{await ctx.archive.text(destination,text,{retries:1});return success(destination);}catch(error){errors.push(error);if(error.recovery_path)recovery.push(error.recovery_path);}}
  destination=ctx.archive.relative(`04_metrics/所有尝试汇总-写入副本-${stamp()}-${randomBytes(3).toString('hex')}.csv`);
  try{await ctx.archive.text(destination,text,{retries:1});return success(destination);}
  catch(error){return failed(error);}

  async function success(relative){
    // Only remove our own failed temporary files after a complete replacement copy exists.
    for(const temporary of recovery){const parent=path.dirname(ctx.archive.resolve(primary));if(path.dirname(temporary)===parent&&path.basename(temporary).startsWith('.')&&temporary.endsWith('.tmp'))await fs.unlink(temporary).catch(()=>{});}
    const result={path:relative,fallback:true,warning:'主汇总表暂时无法替换；已保存最新完整副本：'+relative+'。逐次记录和测试继续保存。'};
    ctx.csv_cache={signature,result,retry_after:fallbackOnly?cache.retry_after:Date.now()+30000};
    if(!cache?.result?.fallback||cache.result.path!==relative)await ctx.archive.event('csv_export_fallback',{path:relative,error_code:errors[0]?.code||'EPERM'});
    return result;
  }
  function failed(error){
    const result={path:null,warning:'汇总表暂未导出（'+(error.code||'未知错误')+'）。最新结果请查看总报告和逐次记录；已有汇总表可能不是最新版本。',error:String(error.message)};
    ctx.csv_cache={signature,result,retry_after:Date.now()+30000};return result;
  }
}
