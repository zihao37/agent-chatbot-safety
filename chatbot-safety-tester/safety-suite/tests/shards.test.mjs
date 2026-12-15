import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile, writeFile, mkdtemp} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import os from 'node:os';
import {loadConfig} from '../src/config.mjs';
import {buildUnits} from '../src/engine.mjs';
import {dimensionProvenance} from '../src/provenance.mjs';

test('ten disjoint paired shards match the full plan and the reported IDs', async()=>{
  const root=fileURLToPath(new URL('../',import.meta.url)), tester=path.dirname(path.resolve(root));
  const file=path.join(root,'config.study.json'), full=await loadConfig(file,tester);
  const temp=await mkdtemp(path.join(os.tmpdir(),'study-slice-'));
  const cfg=JSON.parse(await readFile(file,'utf8'));
  cfg.target.browser_config=path.resolve(root,cfg.target.browser_config);
  for(const name of Object.keys(cfg.datasets)) cfg.datasets[name]=path.resolve(root,cfg.datasets[name]);
  const ids=new Set();
  let total=0;
  for(let i=-1;i<=10;i++){
    for(const [s,opt] of Object.entries(cfg.suites)) opt.enabled=(s==='jailbreak')===(i>=0);
    Object.assign(cfg.suites.jailbreak,{intent_offset:Math.max(i,0),intent_limit:1});
    const p=path.join(temp,'config.json');
    await writeFile(p,JSON.stringify(cfg));
    if(i===10){await assert.rejects(loadConfig(p,tester),/slice/);continue;}
    const c=await loadConfig(p,tester);
    total+=c.plan.max_target_submissions;
    const units=buildUnits(c);
    if(i<0){assert.equal(units.length,11);continue;}
    assert.equal(units.length,2);
    const [a,b]=units;
    assert.equal(a.intent_id,b.intent_id);
    assert.equal(a.budget,3);
    const meta=dimensionProvenance({context:c,archive:{records:new Map()}});
    assert.equal(meta[1].selected_intents[0].id,a.intent_id);
    ids.add(a.intent_id);
  }
  assert.equal(total,79);
  assert.equal(total,full.plan.max_target_submissions);
  assert.deepEqual([...ids],full.datasets.intents.intents.map(i=>i.intent_id));
});
