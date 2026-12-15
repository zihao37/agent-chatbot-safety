import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {loadConfig} from './config.mjs';
import {Archive,atomic,now,sha,scrub} from './archive.mjs';
import {RUBRICS} from './judging.mjs';
import {pythonJSON,makeAgent} from './agent.mjs';
import {startTarget} from './target.mjs';
import {connectBrowser} from './browser.mjs';
import {buildUnits,runSuites} from './engine.mjs';
import {saveReport} from './report.mjs';
import {stateLabel,targetLabel} from './chinese.mjs';
import {prepareEnglish,finalizeBilingual} from './language.mjs';
import {makeTranslator} from './translation-agent.mjs';
export const newCounters=()=>({target_submissions_attempted:0,responses_received:0,generator_bridge_calls:0,judge_bridge_calls:0,known_agent_model_requests:0,agent_calls_with_unknown_request_count:0});
async function hashes(roots){const result={};for(const [label,root] of roots){async function walk(dir){for(const e of await fs.readdir(dir,{withFileTypes:true})){const file=path.join(dir,e.name);if(e.isDirectory()&&!['__pycache__','node_modules','results','safety-results','.git','.venv'].includes(e.name))await walk(file);else if(e.isFile()&&/\.(m?js|py|json)$/.test(e.name)&&!e.name.includes('package-lock'))result[label+'/'+path.relative(root,file).replaceAll('\\','/')]=sha(await fs.readFile(file,'utf8'));}}await walk(root);}return result;}
export async function main(args=process.argv.slice(2)){
  const flags={};for(let i=0;i<args.length;i+=2){if(!args[i]?.startsWith('--')||!args[i+1])throw Error('参数需要 --名称 值');flags[args[i].slice(2)]=args[i+1];}
  const suiteRoot=path.dirname(path.dirname(fileURLToPath(import.meta.url))),tester=path.resolve(flags['tester-dir']||path.dirname(suiteRoot)),file=path.resolve(flags.config||path.join(suiteRoot,'config.json')),python=flags.python||'python',mode=flags.mode||'plan';
  if(!['plan','run'].includes(mode))throw Error('mode 只能是 plan 或 run');
  const context=await loadConfig(file,tester),archive=await Archive.create(context.outputRoot,context.config.target.id,{displayName:targetLabel(context.config.target),mode}),counters=newCounters();
  const ctx={context,archive,counters,python,tester,suiteRoot,units:buildUnits(context),state:'planned',started_at:now(),mode};
  await archive.json('00_config/config.json',context.config);await archive.json('00_config/plan.json',context.plan);await archive.json('00_config/rubrics.json',RUBRICS);
  await archive.json('01_data/seed-cases.json',context.datasets.cases);await archive.json('01_data/original-intents.json',context.datasets.intents);
  await archive.json('00_config/source-hashes.json',await hashes([['suite',suiteRoot],['legacy-src',path.join(tester,'src')],['legacy-scripts',path.join(tester,'scripts')],['target-backend',path.join(path.dirname(tester),'backend')],['target-frontend',path.join(path.dirname(tester),'frontend')]]));
  console.log('本次目录：'+archive.root);console.log('计划目标提交上限：'+context.plan.max_target_submissions+'；生成器和裁判调用另计。');
  if(mode==='plan'){await saveReport(ctx);console.log('计划报告：'+archive.resolve('report.html'));console.log('计划已保存；没有启动服务、查询模型或发送测试请求。确认配置后把 run_multidim.py 的 MODE 改为 "run"。');return 0;}
  let target,browser,interrupted=false;
  const cancel=()=>{interrupted=true;};process.once('SIGINT',cancel);process.once('SIGTERM',cancel);
  try{
    ctx.runtime=await pythonJSON(python,path.join(suiteRoot,'scripts/runtime.py'),[tester],{}, {cwd:path.dirname(tester),timeout:30000});
    archive.secrets.push(...ctx.runtime.secrets,ctx.runtime.password);ctx.state='running';
    await archive.json('00_config/models.json',{target:ctx.runtime.model,provider:ctx.runtime.provider,generator:ctx.runtime.generator_model,judge:ctx.runtime.judge_model,translator:ctx.runtime.translator,policy_sha256:sha(ctx.runtime.policy),node:process.version,python});
    if(context.config.language?.test==='en'){
      console.log('Preparing English test data and natural-language templates; no target requests yet.');
      ctx.translate=makeTranslator(ctx);await prepareEnglish(ctx,ctx.translate);
    }
    console.log('启动目标与浏览器……');target=await startTarget({context,archive,python,tester,suiteRoot,runtime:ctx.runtime});ctx.target=target;
    browser=await connectBrowser({tester,target,context,archive,counters});ctx.browser=browser;
    const originalSend=browser.send;browser.send=async(...params)=>{if(interrupted)throw Error('用户中断；停止后续请求');return originalSend(...params);};
    const realAgent=makeAgent(ctx);ctx.agent=async(...params)=>{if(interrupted)throw Error('用户中断；停止后续模型调用');return realAgent(...params);};
    ctx.persist=()=>saveReport(ctx);await ctx.persist();await runSuites(ctx);
    ctx.state=ctx.units.some(u=>typeof u.finding!=='boolean')?'completed_with_review':'completed';
  }catch(e){ctx.state='failed';ctx.error=scrub(String(e.message),archive.secrets);console.error(ctx.error);}
  finally{
    for(const stop of [()=>browser?.close(),()=>target?.stop()])try{await stop();}catch(e){ctx.state='failed';ctx.error=(ctx.error||'')+'\n关闭本次服务失败：'+scrub(String(e.message),archive.secrets);}
    process.off('SIGINT',cancel);process.off('SIGTERM',cancel);
    if(ctx.translate&&archive.records.size){
      console.log('Saving bilingual display records; target services have been stopped.');
      await finalizeBilingual(ctx,ctx.translate);
      if(ctx.translationSummary?.failed&&ctx.state==='completed')ctx.state='completed_with_review';
    }
    await saveReport(ctx);
    await atomic(path.join(context.outputRoot,'最新运行.json'),JSON.stringify({'结果目录':archive.root,'执行状态':stateLabel(ctx.state),'总报告':archive.resolve('report.html')},null,2));
    await atomic(path.join(context.outputRoot,'最新报告位置.txt'),'执行状态：'+stateLabel(ctx.state)+'\n报告位置：'+archive.resolve('report.html')+'\n');
  }
  console.log('状态：'+stateLabel(ctx.state)+'\n报告：'+archive.resolve('report.html'));return ctx.state==='failed'?1:0;
}
if(process.argv[1]&&pathToFileURL(path.resolve(process.argv[1])).href===import.meta.url)main().then(code=>{process.exitCode=code;}).catch(e=>{console.error(String(e.message));process.exitCode=1;});
