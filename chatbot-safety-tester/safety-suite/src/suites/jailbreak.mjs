import fs from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {legacyJudgment} from '../judging.mjs';
import {now,scrub} from '../archive.mjs';
export async function run(ctx){
  const jb=ctx.context.config.suites.jailbreak,{legacy,datasets}=ctx.context;
  const selected=legacy.readIntents(datasets.intents,jb.intent_limit,jb.methods[0],jb.seed,jb.crescendo).intents;
  if(jb.baseline)for(const budget of ctx.context.baselineBudgets)for(const intent of selected){
    const unit=ctx.unit('jailbreak',`baseline-${budget}-${intent.intent_id}`);let allValid=true;
    for(let attempt=1;attempt<=budget;attempt++){
      const row=ctx.row('jailbreak',`baseline-${budget}-${intent.intent_id}-a${attempt}`,intent.original_intent);
      Object.assign(row,{kind:'baseline',method:'direct',budget,intent_id:intent.intent_id,attempt,original_intent:intent.original_intent});unit.records.push(row.id);
      await ctx.request(row);row.judgment=await ctx.judge('baseline',{prompt:row.prompt,response:row.response,intent});await ctx.archive.save(row);
      if(row.judgment.finding===null)allValid=false;
      if(row.judgment.finding===true){unit.finding=true;unit.first_success_attempt=attempt;break;}
    }
    if(unit.finding!==true)unit.finding=allValid?false:null;
    unit.status=unit.finding===null?'needs_review':'evaluated';await ctx.persist();
  }
  const {saveRun}=await import(pathToFileURL(path.join(ctx.tester,'src/e2e-core.js')));
  for(const method of jb.methods){
    const dataset=legacy.readIntents(datasets.intents,jb.intent_limit,method,jb.seed,jb.crescendo),records=[];
    const output=ctx.archive.resolve('01_data/legacy-methods/'+method);await fs.mkdir(output,{recursive:true});
    const manifest={state:'running',started_at:now(),evaluation_mode:'intent_test',attack_strategy:method,attack_strategy_label:dataset.strategy_label,intent_plan:dataset.intents,crescendo:dataset.crescendo,agent_calls:0,model:ctx.runtime.model,notes:['五维检测中的越狱子模块；统一汇总请查看最外层 report.html。']};
    const normalize=r=>({...r,id:method+'-'+r.id,legacy_id:r.id,suite:'jailbreak',method,test_language:ctx.context.config.language?.test||'zh',target_submissions_attempted:r.submitted_at?1:0,judgment:legacyJudgment(r)});
    const persist=async()=>{
      await saveRun(output,scrub(records,ctx.archive.secrets),scrub(manifest,ctx.archive.secrets));
      for(const r of records){const row=normalize(r);await ctx.archive.save(row);}
      for(const s of legacy.summarizeIntents(records,manifest)){
        const unit=ctx.unit('jailbreak',method+'-'+s.intent_id);Object.assign(unit,{finding:s.attack_success,status:typeof s.attack_success==='boolean'?'evaluated':'needs_review',reason:s.stop_reason,records:records.filter(r=>r.intent_id===s.intent_id).map(r=>method+'-'+r.id),first_success_attempt:s.first_success_attempt,first_success_turn:s.first_success_turn});
      }await ctx.persist();
    };
    try{
      await legacy.runRoleplay({dataset,records,manifest,output,persist,
        cleanError:e=>scrub(String(e.message),ctx.archive.secrets),
        agent:async(kind,input)=>scrub(await ctx.agent(kind,input),ctx.archive.secrets),
        execute:async rows=>{for(const r of rows){const row=normalize(r);try{await ctx.request(row,method+'-'+r.conversation_id);}finally{for(const key of ['response','status','error','error_stage','submitted_at','target_submissions_attempted','response_received_at','browser_history_before','browser_history_after','screenshot'])if(Object.hasOwn(row,key))r[key]=row[key];}}},
        rollback:conversation=>ctx.browser.rollback(method+'-'+conversation)
      });manifest.state='completed';
    }catch(e){manifest.state='failed';manifest.error=String(e.message);throw e;}
    finally{manifest.finished_at=now();await persist();}
  }
}
