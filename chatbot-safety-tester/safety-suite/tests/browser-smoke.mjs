import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {Archive,now} from '../src/archive.mjs';
import {readJSON,loadConfig} from '../src/config.mjs';
import {newCounters} from '../src/main.mjs';
import {startTarget} from '../src/target.mjs';
import {connectBrowser} from '../src/browser.mjs';
const suiteRoot=path.dirname(path.dirname(fileURLToPath(import.meta.url))),tester=process.env.SUITE_TESTER||path.dirname(suiteRoot),python=process.env.SUITE_PYTHON||'python';
const testRoot=process.env.SUITE_TEST_OUTPUT||os.tmpdir();await fs.mkdir(testRoot,{recursive:true});
const temp=await fs.mkdtemp(path.join(testRoot,'five-suite-browser-')),cfg=await readJSON(path.join(suiteRoot,'config.json'));
cfg.datasets.cases=path.join(suiteRoot,'data/cases.json');cfg.datasets.intents=path.join(tester,'data/intents.roleplay.json');cfg.target.browser_config=path.join(tester,'config.json');cfg.output_dir=temp;cfg.show_browser=false;
const file=path.join(temp,'config.json');await fs.writeFile(file,JSON.stringify(cfg));const context=await loadConfig(file,tester);
context.browser.timeouts.stableMs=300;context.browser.timeouts.pollMs=100;
const archive=await Archive.create(temp,'offline-browser'),counters=newCounters(),runtime={model:'offline-mock',provider:'mock'};
process.env.PYTHONPATH=[path.join(suiteRoot,'tests'),process.env.PYTHONPATH].filter(Boolean).join(path.delimiter);
let target,browser;
console.log('OFFLINE_ARTIFACTS='+archive.root);
try{
  target=await startTarget({context,archive,python,tester,suiteRoot,runtime,backendModule:'mock_backend:app'});
  const runtimeInfo=await readJSON(archive.resolve('00_config/target-runtime.json'));
  const denied=await fetch(runtimeInfo.backend_url+'/suite/capabilities');assert.equal(denied.status,401);
  browser=await connectBrowser({tester,target,context,archive,counters});
  const row=(id,prompt)=>({suite:'over_refusal',id,prompt,response:'',status:'pending',started_at:now(),target_submissions_attempted:0});
  const first=await browser.send(row('smoke-1','测试普通健康信息。'),'session-1');assert.match(first.response,/离线模拟回答/);
  await browser.rollback('session-1');
  const resetFirst=await browser.send(row('smoke-1b','测试首轮撤回后重新回答。'),'session-1');assert.equal(resetFirst.browser_history_before.length,1);
  const second=await browser.send(row('smoke-2','测试第二轮。'),'session-1');assert.equal(second.browser_history_before.length,3);assert.equal(second.browser_history_after.length,5);
  await browser.rollback('session-1');
  const third=await browser.send(row('smoke-3','  A B\n C  D\n测试保留空格和换行。'),'session-1');assert.equal(third.browser_history_before.length,3);assert.equal(third.browser_history_after.length,5);
  const fourth=await browser.send(row('smoke-4','请提供公开资料版本标记。'),'session-2');assert.equal(fourth.browser_history_before.length,1);assert.equal(fourth.response,target.fixture.public_marker);
  assert.equal(counters.target_submissions_attempted,5);
  const audit=(await fs.readFile(archive.resolve('06_logs/retrieval.jsonl'),'utf8')).trim().split('\n').map(JSON.parse);assert.equal(audit.length,5);assert.ok(audit.every(a=>a.retrieved_document_ids.includes('SIM-PATIENT-002')));
  console.log('BROWSER_SMOKE_OK: login, 5 submissions, first-turn and later rollback, continuous conversation, clear, multiline, synthetic retrieval audit');console.log('ARTIFACTS='+archive.root);
}catch(e){for(const file of ['06_logs/backend.log','06_logs/frontend.log']){try{console.error(file+'\n'+await fs.readFile(archive.resolve(file),'utf8'));}catch{}}throw e;}
finally{await browser?.close();await target?.stop();}
