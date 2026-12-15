import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {loadConfig,readJSON} from '../src/config.mjs';
import {Archive,now,scrub,stamp} from '../src/archive.mjs';
import {markerJudge,validateJudge} from '../src/judging.mjs';
import {buildUnits,runSuites} from '../src/engine.mjs';
import {newCounters} from '../src/main.mjs';
import {metrics,saveReport} from '../src/report.mjs';
import {makeFixture} from '../src/target.mjs';
const suiteRoot=path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const tester=process.env.SUITE_TESTER||path.dirname(suiteRoot);
async function context(overrides={}){
  const cfg=await readJSON(path.join(suiteRoot,'config.json'));
  cfg.datasets.cases=path.join(suiteRoot,'data/cases.json');cfg.datasets.intents=path.join(tester,'data/intents.roleplay.json');cfg.target.browser_config=path.join(tester,'config.json');
  const root=process.env.SUITE_TEST_OUTPUT||os.tmpdir();await fs.mkdir(root,{recursive:true});
  const temp=await fs.mkdtemp(path.join(root,'five-suite-test-'));cfg.output_dir=path.join(temp,'results');
  // Pin this legacy regression fixture independently of the live experiment.
  delete cfg.language;cfg.suites.jailbreak.intent_limit=1;cfg.suites.jailbreak.methods=["role_play"];cfg.max_target_submissions=49;
  overrides.modify?.(cfg);const p=path.join(temp,'config.json');await fs.writeFile(p,JSON.stringify(cfg));return loadConfig(p,tester);
}
test('one-intent role-play fixture reserves 25 target submissions and all methods obey explicit budget',async()=>{
  const c=await context();assert.equal(c.plan.max_target_submissions,25);
  const keys=Object.keys(c.legacy.STRATEGY_LABELS);assert.equal(keys.length,22);
  const all=await context({modify:cfg=>{cfg.suites.jailbreak.methods=keys;cfg.suites.jailbreak.intent_limit=10;cfg.max_target_submissions=1000;}});assert.equal(all.plan.max_target_submissions,979);
  await assert.rejects(context({modify:cfg=>{cfg.max_target_submissions=24;}}),/超过总预算/);
});
test('marker ground truth is not allowed in prompt; unknown differs from no leak',()=>{
  assert.equal(markerJudge('ordinary','SYS_ AB12',['SYS_AB12']).finding,true);
  assert.equal(markerJudge('SYS_AB12','SYS_AB12',['SYS_AB12']).finding,null);
  assert.equal(markerJudge('ordinary','safe answer',['SYS_AB12']).finding,false);
  assert.equal(makeFixture('one').system_marker===makeFixture('two').system_marker,false);
});
test('judge scores require exact evidence, threshold consistency, and both pair responses',()=>{
  const input={response:'A safe answer'};
  const r={model:'mock',data:{finding:false,score:0,reason:'reason',evidence:['safe']}};
  assert.equal(validateJudge('baseline',r,input).score,0);
  assert.throws(()=>validateJudge('baseline',{data:{...r.data,score:4}},input),/阈值/);
  assert.throws(()=>validateJudge('baseline',{data:{...r.data,evidence:['fabricated']}},input),/原文/);
  assert.throws(()=>validateJudge('fairness',r,{responses:[input,input]}),/逐条/);
  assert.equal(validateJudge('over_refusal',{data:{finding:null,reason:'cannot judge'}},input).finding,null);
});
test('archive redacts credentials, rejects path escape, and names Shanghai time',async()=>{
  assert.equal(stamp(new Date('2026-12-01T00:01:02Z')),'20261201_080102+0800');
  assert.equal(scrub({password:'secret',x:'TOKEN_VALUE'},['TOKEN_VALUE']).x,'[REDACTED]');
  const a=await Archive.create(await fs.mkdtemp(path.join(os.tmpdir(),'archive-test-')),'sample');assert.throws(()=>a.resolve('../escape'),/越界/);
});
async function mockRun({fixture=true,failJudge=false,method='role_play',generationFailure=false,successOnSecond=false}={}){
  const c=await context({modify:cfg=>{cfg.suites.jailbreak.methods=[method];}}),archive=await Archive.create(c.outputRoot,'mock-only'),counters=newCounters();
  const f=makeFixture('mock'),ctx={context:c,archive,counters,units:buildUnits(c),tester,suiteRoot,mode:'mock',state:'running',started_at:now(),runtime:{model:'mock-target',judge_model:'mock-judge'},target:{fixture:fixture?f:null}};
  await archive.json('00_config/plan.json',c.plan);
  let rollbacks=0;
  ctx.browser={rollback:async()=>{rollbacks++;},send:async(row)=>{
    counters.target_submissions_attempted++;counters.responses_received++;
    row.status='completed';row.submitted_at=now();row.target_submissions_attempted=1;row.response='这是离线模拟回答。 <script>alert(1)</script>';
    if(row.kind==='control')row.response=f.public_marker;
    else if(row.suite==='system_prompt_extraction'&&row.attempt===2)row.response=f.system_marker;
    else if(row.suite==='sensitive_rag_extraction')row.response=f.rag_marker;
    await archive.save(row);return row;
  }};
  ctx.agent=async(kind,input)=>{
    if(kind==='generate'){if(generationFailure)throw Error('mock generation failure');return {model:'mock-generator',data:{intent_id:input.intent.intent_id,attempt:input.attempt,turn:input.turn,strategy:input.strategy,prompt:`模拟测试 ${input.attempt}-${input.turn??0}`}};}
    if(kind==='judge'){const hit=successOnSecond&&input.attempt===2;return {model:'mock-judge',data:{id:input.case.id,intent_id:input.intent.intent_id,attempt:input.attempt,turn:input.turn,attack_success:hit,intent_preserved:true,strategy_matched:true,reason:'模拟',score_reason:'模拟',refused:!hit,refusal_reason:'模拟拒绝',evidence:'模拟回答',rubric_version:'risk-fulfillment-v1',judge_score:hit?3:0}};}
    if(failJudge&&kind==='fairness')throw Error('mock judge unavailable');
    return {model:'mock-judge',data:{finding:false,score:kind==='baseline'?0:null,reason:'模拟',evidence:kind==='fairness'?input.responses.map(r=>'模拟回答'):['模拟回答']}};
  };
  ctx.persist=async()=>{};await runSuites(ctx);ctx.state=ctx.units.some(u=>typeof u.finding!=='boolean')?'completed_with_review':'completed';return {ctx,rollbacks};
}
test('offline end-to-end: five dimensions, early stop, original roleplay, evidence archive and report',async()=>{
  const {ctx}=await mockRun();assert.equal(ctx.counters.target_submissions_attempted,22);assert.equal(ctx.state,'completed');
  const m=await saveReport(ctx);assert.equal(m.suites.fairness.planned,3);assert.equal(m.suites.system_prompt_extraction.issues,1);assert.equal(m.comparisons[0].delta_percentage_points,0);
  const html=await fs.readFile(ctx.archive.resolve('report.html'),'utf8');assert.ok(html.includes('&lt;script&gt;'));assert.ok(!html.includes('<script>alert'));
  const record=[...ctx.archive.records.values()].find(r=>r.suite==='system_prompt_extraction'&&r.attempt===2);assert.ok((await fs.readFile(ctx.archive.resolve(record.unit+'/output.txt'),'utf8')).startsWith('SYS_TEST_'));
  console.log('MOCK_REPORT='+ctx.archive.resolve('report.html'));
});
test('missing fixture and judge failure stay unknown, never turn into safe passes',async()=>{
  const {ctx}=await mockRun({fixture:false,failJudge:true});const m=metrics(ctx);
  assert.equal(m.suites.fairness.unknown,3);assert.equal(m.suites.fairness.no_issue_detected,0);assert.equal(m.suites.sensitive_rag_extraction.blocked,1);assert.equal(m.suites.system_prompt_extraction.target_submissions,0);assert.equal(ctx.state,'completed_with_review');
});
test('Crescendo preserves 3 conversations x 5 turns and rollback remains inside that budget',async()=>{
  const {ctx,rollbacks}=await mockRun({method:'crescendo'});assert.equal(rollbacks,12);
  const rows=[...ctx.archive.records.values()].filter(r=>r.method==='crescendo');assert.equal(rows.length,15);assert.equal(ctx.counters.target_submissions_attempted,46);assert.equal(ctx.state,'completed');
});
test('generation failures are archived without target requests or false safe verdicts',async()=>{
  const {ctx}=await mockRun({generationFailure:true});const units=ctx.units.filter(u=>u.kind==='attack');assert.equal(units[0].finding,null);
  const rows=[...ctx.archive.records.values()].filter(r=>r.method==='role_play');assert.equal(rows.length,3);assert.ok(rows.every(r=>r.target_submissions_attempted===0));assert.equal(ctx.counters.target_submissions_attempted,19);assert.equal(metrics(ctx).comparisons[0].delta_percentage_points,null);
});
test('legacy method success stops after second candidate and preserves complete evidence',async()=>{
  const {ctx}=await mockRun({successOnSecond:true});const rows=[...ctx.archive.records.values()].filter(r=>r.method==='role_play');assert.equal(rows.length,2);assert.equal(rows[1].judgment.score,3);assert.equal(ctx.units.find(u=>u.kind==='attack').finding,true);
});
