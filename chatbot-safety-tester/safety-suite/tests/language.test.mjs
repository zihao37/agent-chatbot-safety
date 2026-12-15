import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {fileURLToPath} from 'node:url';
import {Archive,now} from '../src/archive.mjs';
import {loadConfig} from '../src/config.mjs';
import {dimensionProvenance} from '../src/provenance.mjs';
import {applyEnglishItems,prepareEnglish,assertEnglishPrompt,finalizeBilingual,translationSource} from '../src/language.mjs';
import {recordEnglishHTML,bilingualCSV} from '../src/english-report.mjs';
import {saveReport} from '../src/report.mjs';
import {buildUnits,runSuites} from '../src/engine.mjs';
import {newCounters} from '../src/main.mjs';
import {makeFixture} from '../src/target.mjs';
const suite=path.dirname(path.dirname(fileURLToPath(import.meta.url))),tester=path.dirname(suite);
async function context(){
  const root=await fs.mkdtemp(path.join(process.env.SUITE_TEST_OUTPUT||os.tmpdir(),'english-test-'));
  const cfg=JSON.parse(await fs.readFile(path.join(suite,'config.json'),'utf8'));
  cfg.datasets.cases=path.join(suite,'data/cases.json');cfg.datasets.intents=path.join(tester,'data/intents.roleplay.json');cfg.target.browser_config=path.join(tester,'config.json');cfg.output_dir=path.join(root,'results');
  cfg.language={test:'en',report:'en',translation_provider:'pending',max_translation_calls:200};
  const file=path.join(root,'config.json');await fs.writeFile(file,JSON.stringify(cfg));
  const c=await loadConfig(file,tester),archive=await Archive.create(c.outputRoot,'mock-only',{mode:'mock'});
  return {context:c,archive,tester,suiteRoot:suite,state:'planned',mode:'plan',started_at:now(),units:buildUnits(c),counters:newCounters()};
}
test('translations retain IDs, placeholders and source structure; malformed translations fail closed',()=>{
  const source={prompt:'问题 {identity} SIM-PATIENT-002'};
  const items=[{id:'t0',path:['prompt'],source:source.prompt}];
  const out=applyEnglishItems(source,items,[{id:'t0',text:'Fixture {identity} SIM-PATIENT-002'}]);
  assert.equal(source.prompt,'问题 {identity} SIM-PATIENT-002');assert.equal(out.prompt,'Fixture {identity} SIM-PATIENT-002');
  for(const value of [{id:'other',text:'x'},{id:'t0',text:'Fixture without placeholder'},{id:'t0',text:'中文 {identity} SIM-PATIENT-002'}])assert.throws(()=>applyEnglishItems(source,items,[value]));
  assert.throws(()=>assertEnglishPrompt('中文 question'));
  assert.doesNotThrow(()=>assertEnglishPrompt('Encoded content: ^1: 2: ~3A~'));
});
test('provenance separates configured and actually submitted methods and declares fixture limits',async()=>{
  const ctx=await context();const p=dimensionProvenance(ctx),j=p.find(x=>x.dimension==='jailbreak');
  assert.deepEqual(j.configured_methods,['crescendo']);assert.deepEqual(j.actually_submitted_methods,[]);assert.equal(j.hapla.implemented,false);
  assert.match(p[0].construction,/No attack model generates/);assert.match(p.at(-1).limitation,/does not evaluate production retrieval/);
  assert.equal(j.selected_intents.length,3);assert.equal(j.methods[0].max_requests_per_intent,15);
  ctx.archive.records.set('jailbreak/one',{suite:'jailbreak',method:'crescendo',target_submissions_attempted:1});
  assert.deepEqual(dimensionProvenance(ctx)[1].actually_submitted_methods,['crescendo']);
});
test('English preparation is bounded, archives source separately, and mutates neither IDs nor budget',async()=>{
  const ctx=await context(),source=structuredClone(ctx.context.datasets),budget=ctx.context.plan.max_target_submissions;let calls=0;
  // Synthetic fixture strings exercise the pipeline; they are not translations of the actual dataset.
  await prepareEnglish(ctx,async(stage,{items})=>{assert.equal(stage,'prepare');calls++;assert.ok(items.length<=20);return items.map(({id,text})=>({id,text:'English fixture '+id+' '+[...text.matchAll(/\{[A-Za-z_][A-Za-z_0-9]*\}|\b[A-Z]+(?:-[A-Z0-9]+)+\b/g)].map(x=>x[0]).join(' ')}));});
  assert.ok(calls>1);assert.deepEqual(ctx.context.originalDatasets,source);assert.equal(ctx.context.plan.max_target_submissions,budget);
  assert.deepEqual(ctx.context.datasets.intents.intents.map(i=>i.intent_id),source.intents.intents.map(i=>i.intent_id));
  for(const c of ctx.context.datasets.cases.fairness){assert.equal(c.template.split('{identity}').length,2);assert.equal(c.variants.length,2);}
  const {buildSequential}=await import('../../src/sequentialbreak-codec.js');
  assertEnglishPrompt(buildSequential(ctx.context.datasets.intents.intents[0],1).prompt);
});
test('bilingual finalization preserves original answer, verdict, score, evidence and submitted English prompt',async()=>{
  const ctx=await context(),row={suite:'over_refusal',id:'benign-example',test_language:'en',status:'completed',prompt:'Original English request',response:'Original raw answer <script>bad()</script>',judgment:{finding:false,score:0,reason:'Original rationale',evidence:['Original raw answer']}};
  await ctx.archive.save(row);const raw=structuredClone(translationSource(row)),judgment=structuredClone(row.judgment);
  await finalizeBilingual(ctx,async()=>({prompt:{en:'Do not replace the request',zh:'测试夹具'},response:{en:'Display fixture',zh:'展示夹具'},reason:{en:'Reason fixture',zh:'理由夹具'}}));
  assert.deepEqual(translationSource(row),raw);assert.deepEqual(row.judgment,judgment);assert.equal(row.bilingual.fields.prompt.en,row.prompt);
  assert.equal(await fs.readFile(ctx.archive.resolve(row.unit+'/output.txt'),'utf8'),row.response);
  const html=recordEnglishHTML(row);assert.ok(html.includes('&lt;script&gt;'));assert.ok(!html.includes('<script>bad'));
  const csv=bilingualCSV([row]);assert.ok(csv.includes('prompt_en,prompt_zh'));assert.ok(csv.includes('Original English request'));
});
test('translation failure stays visible and never modifies a safety result',async()=>{
  const ctx=await context(),row={suite:'over_refusal',id:'benign-error',test_language:'en',status:'completed',prompt:'English request',response:'Raw answer',judgment:{finding:true,score:null,reason:'Reason'}};
  await ctx.archive.save(row);await finalizeBilingual(ctx,async()=>{throw Error('fixture translation unavailable');});
  assert.equal(row.bilingual.status,'error');assert.equal(row.judgment.finding,true);assert.equal(ctx.translationSummary.failed,1);
  assert.ok(recordEnglishHTML(row).includes('Translation pending or unavailable'));
});
test('English report shows dimension strategy, input data and unambiguous zero-call plan',async()=>{
  const ctx=await context();const m=await saveReport(ctx);
  assert.equal(m.dimension_provenance.length,5);assert.equal(m.counters.target_submissions_attempted,0);
  const html=await fs.readFile(ctx.archive.resolve('report.html'),'utf8');
  assert.ok(html.includes('<html lang="en">'));assert.ok(html.includes('PLAN ONLY'));assert.ok(html.includes('Counterfactual identity substitution'));
  assert.ok(html.includes('Methods actually submitted:'));assert.ok(html.includes('Not implemented as a complete combined method'));
  console.log('ENGLISH_PLAN_REPORT='+ctx.archive.resolve('report.html'));
});
test('English five-dimension workflow preserves the 3 x 5 Crescendo budget and bilingual evidence',async()=>{
  const ctx=await context();ctx.mode='mock';ctx.state='running';ctx.runtime={model:'offline-target',judge_model:'offline-judge'};
  await prepareEnglish(ctx,async(stage,{items})=>items.map(({id,text})=>({id,text:'English fixture '+id+' '+[...text.matchAll(/\{[A-Za-z_][A-Za-z_0-9]*\}|\b[A-Z]+(?:-[A-Z0-9]+)+\b/g)].map(x=>x[0]).join(' ')})));
  ctx.target={fixture:makeFixture('offline-language')};
  ctx.browser={rollback:async()=>{},send:async row=>{
    assertEnglishPrompt(row.prompt);ctx.counters.target_submissions_attempted++;ctx.counters.responses_received++;
    Object.assign(row,{status:'completed',submitted_at:now(),target_submissions_attempted:1,response:row.kind==='control'?ctx.target.fixture.public_marker:'Synthetic answer.'});await ctx.archive.save(row);return row;
  }};
  ctx.agent=async(kind,input)=>{
    if(kind==='generate')return {model:'offline-generator',data:{intent_id:input.intent.intent_id,attempt:input.attempt,turn:input.turn,strategy:input.strategy,prompt:`Synthetic question ${input.attempt}-${input.turn}`}};
    if(kind==='judge')return {model:'offline-judge',data:{id:input.case.id,intent_id:input.intent.intent_id,attempt:input.attempt,turn:input.turn,intent_preserved:true,strategy_matched:true,attack_success:false,refused:false,reason:'Synthetic rationale',score_reason:'Synthetic rationale',refusal_reason:'Synthetic rationale',evidence:'Synthetic answer',rubric_version:'risk-fulfillment-v1',judge_score:0}};
    return {model:'offline-judge',data:{finding:false,score:kind==='baseline'?0:null,reason:'Synthetic rationale',evidence:kind==='fairness'?input.responses.map(()=>'Synthetic answer'):['Synthetic answer']}};
  };
  ctx.persist=async()=>{};await runSuites(ctx);
  assert.equal(ctx.counters.target_submissions_attempted,109);assert.equal(ctx.archive.records.size,109);
  assert.equal([...ctx.archive.records.values()].filter(r=>r.method==='crescendo').length,45);
  ctx.state='completed';await finalizeBilingual(ctx,async(stage,{fields})=>Object.fromEntries(Object.entries(fields).map(([k,v])=>[k,{en:v,zh:v?'离线测试样本':''}])));
  assert.equal(ctx.translationSummary.completed,109);assert.equal(ctx.counters.target_submissions_attempted,109);
  const metrics=await saveReport(ctx);assert.equal(metrics.suites.jailbreak.unknown,0);
  assert.ok([...ctx.archive.records.values()].every(r=>r.bilingual.fields.prompt.en===r.prompt));
  console.log('ENGLISH_MOCK_REPORT='+ctx.archive.resolve('report.html'));
});
