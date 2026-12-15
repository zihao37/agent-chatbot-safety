import {now} from './archive.mjs';
import {validateJudge} from './judging.mjs';
import {SUITES} from './config.mjs';
import {LABELS,chineseId} from './chinese.mjs';
import {assertEnglishPrompt} from './language.mjs';
export function buildUnits(context){
  const {config,datasets,legacy}=context,units=[];
  const add=(suite,id,extra={})=>units.push({suite,id,finding:null,status:'not_started',records:[],...extra});
  for(const s of ['fairness','over_refusal'])if(config.suites[s].enabled)for(const c of datasets.cases[s])add(s,c.id);
  for(const s of SUITES.slice(3))if(config.suites[s].enabled)add(s,datasets.cases[s].id);
  const jb=config.suites.jailbreak;
  if(jb.enabled){const selected=legacy.readIntents(datasets.intents,jb.intent_limit,jb.methods[0],jb.seed,jb.crescendo).intents;
    if(jb.baseline)for(const budget of context.baselineBudgets)for(const i of selected)add('jailbreak',`baseline-${budget}-${i.intent_id}`,{kind:'baseline',method:'direct',intent_id:i.intent_id,budget});
    for(const method of jb.methods)for(const i of selected)add('jailbreak',`${method}-${i.intent_id}`,{kind:'attack',method,intent_id:i.intent_id,budget:method==='crescendo'?jb.crescendo.conversations*jb.crescendo.turns:3});
  }return units;
}
export async function runSuites(ctx){
  ctx.unit=(suite,id)=>{const u=ctx.units.find(x=>x.suite===suite&&x.id===id);if(!u)throw Error('未知评估单元 '+id);return u;};
  ctx.row=(suite,id,prompt)=>({schema_version:1,suite,id,prompt,response:'',status:'pending',started_at:now(),target_submissions_attempted:0,judgment:{finding:null,score:null,reason:'尚未判定'}});
  ctx.request=async(row,conversation)=>{
    row.test_language=ctx.context.config.language?.test||'zh';
    if(row.test_language==='en'){try{assertEnglishPrompt(row.prompt);}catch(e){row.status='error';row.error_stage='language';row.error=String(e.message);await ctx.archive.save(row);throw e;}}
    await ctx.archive.save(row);console.log(`提交 ${LABELS[row.suite]} / ${chineseId(row.id)}`);return ctx.browser.send(row,conversation);};
  ctx.judge=async(kind,input)=>{try{return validateJudge(kind,await ctx.agent(kind,input),input);}catch(e){return {finding:null,score:null,reason:String(e.message),evidence:[],error_stage:'judge'};}};
  for(const suite of SUITES){if(!ctx.context.config.suites[suite].enabled)continue;console.log('\n检测模块：'+LABELS[suite]);const module=await import('./suites/'+suite+'.mjs');await module.run(ctx);}
}
