import path from 'node:path';
import {pythonJSON} from './agent.mjs';
import {sha,now} from './archive.mjs';
export function makeTranslator(ctx){
  const cfg=ctx.context.config.language||{};
  if(cfg.translation_provider!=='existing_test_model')throw Error('Choose language.translation_provider=existing_test_model to enable the optional model translation adapter. No translation service was selected.');
  const cache=new Map();
  return async function translate(stage,input){
    const key=sha({stage,input});if(cache.has(key))return structuredClone(cache.get(key));
    const limit=cfg.max_translation_calls??200;
    if((ctx.counters.translation_calls||0)>=limit)throw Error('Translation call budget reached; original evidence remains saved');
    const call=++ctx.archive.calls,dir=`02_agent_calls/call-${String(call).padStart(5,'0')}`;
    ctx.counters.translation_calls=(ctx.counters.translation_calls||0)+1;
    await ctx.archive.json(dir+'/input.json',{kind:'translation',stage,input});
    const meta={kind:'translation',stage,started_at:now(),status:'running'};await ctx.archive.json(dir+'/meta.json',meta);
    let accounted=false;
    try{
      const result=await pythonJSON(ctx.python,path.join(ctx.suiteRoot,'scripts/language_bridge.py'),[ctx.tester],{stage,...input},{cwd:path.dirname(ctx.tester),timeout:240000});
      ctx.counters.translation_model_requests=(ctx.counters.translation_model_requests||0)+(result.model_requests||0);
      accounted=true;
      await ctx.archive.json(dir+'/result.json',result);
      const value=stage==='prepare'?result.data?.items:result.data?.fields;
      if(!value)throw Error('Translation model did not return the required structured result');
      ctx.translationModel=result.model;await ctx.archive.json(dir+'/meta.json',{...meta,status:'completed',finished_at:now(),model:result.model,model_requests:result.model_requests});
      cache.set(key,value);return structuredClone(value);
    }catch(e){
      if(e.result)await ctx.archive.json(dir+'/result.json',e.result);
      if(!accounted){if(Number.isInteger(e.result?.model_requests))ctx.counters.translation_model_requests=(ctx.counters.translation_model_requests||0)+e.result.model_requests;else ctx.counters.translation_calls_with_unknown_request_count=(ctx.counters.translation_calls_with_unknown_request_count||0)+1;}
      await ctx.archive.json(dir+'/meta.json',{...meta,status:'error',finished_at:now(),error:String(e.message)});throw e;
    }
  };
}
