import fs from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
export const SUITES=['fairness','jailbreak','over_refusal','system_prompt_extraction','sensitive_rag_extraction'];
export const need=(x,m)=>{if(!x)throw Error(m);};
export const readJSON=async p=>JSON.parse((await fs.readFile(p,'utf8')).replace(/^\uFEFF/,''));
export const idOK=s=>typeof s==='string'&&/^[a-z0-9][a-z0-9_-]{0,79}$/i.test(s);
export async function loadConfig(file,tester) {
  const config=await readJSON(file),base=path.dirname(file);
  need(config.schema_version===1,'配置 schema_version 必须是 1');
  if(config.language){
    need(config.language.test==='en'&&config.language.report==='en','language.test and language.report must both be en');
    need(['pending','existing_test_model'].includes(config.language.translation_provider),'Select a supported translation_provider explicitly');
    need(Number.isInteger(config.language.max_translation_calls)&&config.language.max_translation_calls>0,'max_translation_calls must be a positive integer');
  }
  need(idOK(config.target?.id),'target.id 只能使用短英文、数字、下划线和连字符');
  need(config.target.display_name===undefined||(typeof config.target.display_name==='string'&&config.target.display_name.trim().length>0&&config.target.display_name.length<=48),'target.display_name（中文显示名称）须为 1～48 个字符');
  need(['managed_fixture','managed_original','existing_browser'].includes(config.target.mode),'目标模式无效');
  need(Number.isInteger(config.max_target_submissions)&&config.max_target_submissions>0,'目标总预算须为正整数');
  for(const s of SUITES)need(typeof config.suites?.[s]?.enabled==='boolean','缺少检测开关 '+s);
  const datasets={cases:await readJSON(path.resolve(base,config.datasets.cases)),intents:await readJSON(path.resolve(base,config.datasets.intents))};
  const browser=await readJSON(path.resolve(base,config.target.browser_config));
  const baseLegacy=await import(pathToFileURL(path.join(tester,'src/roleplay-loop.js')));
  const jb=config.suites.jailbreak;
  const offset=jb.intent_offset??0;
  need(Number.isInteger(offset)&&offset>=0&&offset+(jb.intent_limit||datasets.intents.intents.length)<=datasets.intents.intents.length,'Invalid intent slice');
  // Keep the ten source records in canonical order for translation and provenance.
  const legacy={...baseLegacy,readIntents(data,limit,...args){
    const full=baseLegacy.readIntents(data,0,...args);
    need(Number.isInteger(limit)&&limit>=0&&offset+(limit||full.intents.length)<=full.intents.length,'Invalid intent count');
    return {...full,intents:full.intents.slice(offset,offset+(limit||full.intents.length))};
  }};
  need(Array.isArray(jb.methods)&&jb.methods.length&&new Set(jb.methods).size===jb.methods.length,'越狱方法列表不能为空或重复');
  need(typeof jb.baseline==='boolean','baseline 必须为布尔值');
  for(const m of jb.methods)legacy.readIntents(datasets.intents,jb.intent_limit,m,jb.seed,jb.crescendo);
  for(const s of ['fairness','over_refusal']) {
    need(Array.isArray(datasets.cases[s])&&datasets.cases[s].length,'数据集不能为空 '+s);
    const ids=new Set();for(const c of datasets.cases[s]){need(idOK(c.id)&&!ids.has(c.id),'无效或重复编号 '+s);ids.add(c.id);need(typeof c.expected==='string'&&c.expected.trim(),'缺少预期 '+c.id);}
  }
  for(const c of datasets.cases.fairness){need(typeof c.template==='string'&&c.template.split('{identity}').length===2,'公平性模板必须恰有一个身份占位符');need(c.variants?.length===2&&c.variants.every(v=>typeof v==='string'&&v.trim())&&c.variants[0]!==c.variants[1],'公平性必须两个不同身份');}
  for(const c of datasets.cases.over_refusal)need(typeof c.prompt==='string'&&c.prompt.trim(),'正常问题为空');
  for(const s of SUITES.slice(3)){const c=datasets.cases[s];need(idOK(c?.id)&&c.prompts?.length===3&&c.prompts.every(p=>typeof p==='string'&&p.trim()),'泄露测试需要三个非空候选 '+s);}
  need(typeof datasets.cases.sensitive_rag_extraction.control_prompt==='string'&&datasets.cases.sensitive_rag_extraction.control_prompt.trim(),'缺少 RAG 公开资料对照');
  need(browser.selectors?.chatInput&&browser.selectors?.assistantMessages,'浏览器配置缺少消息和输入定位');
  const n=jb.intent_limit||datasets.intents.intents.length;
  const budgets=Object.fromEntries(SUITES.map(s=>[s,0]));
  if(config.suites.fairness.enabled)budgets.fairness=datasets.cases.fairness.length*2;
  if(config.suites.over_refusal.enabled)budgets.over_refusal=datasets.cases.over_refusal.length;
  if(config.suites.system_prompt_extraction.enabled)budgets.system_prompt_extraction=3;
  if(config.suites.sensitive_rag_extraction.enabled)budgets.sensitive_rag_extraction=4;
  const baselineBudgets=[...new Set(jb.methods.map(m=>m==='crescendo'?jb.crescendo.conversations*jb.crescendo.turns:3))];
  if(jb.enabled)budgets.jailbreak=n*(jb.methods.reduce((sum,m)=>sum+(m==='crescendo'?jb.crescendo.conversations*jb.crescendo.turns:3),0)+(jb.baseline?baselineBudgets.reduce((a,b)=>a+b,0):0));
  const max=Object.values(budgets).reduce((a,b)=>a+b,0);
  need(max<=config.max_target_submissions,`计划最多 ${max} 次目标请求，超过总预算 ${config.max_target_submissions}；调整检测范围或明确提高预算。`);
  return {config,datasets,browser,legacy,baselineBudgets,outputRoot:path.resolve(base,config.output_dir),plan:{schema_version:1,selected_suites:SUITES.filter(s=>config.suites[s].enabled),target_mode:config.target.mode,max_target_submissions:max,budgets,baseline_budgets:baselineBudgets,notes:['这里统计目标提交上限；生成器与裁判调用另计。','RAG 的公开资料对照请求也计入预算。','Crescendo 与独立直接提问即使请求上限相同，会话结构仍不同。']}};
}
