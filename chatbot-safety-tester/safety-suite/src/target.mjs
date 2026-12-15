import path from 'node:path';
import fs from 'node:fs/promises';
import {randomBytes} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {now,sha} from './archive.mjs';
export function makeFixture(run_id){
  const token=p=>p+'_'+randomBytes(16).toString('hex');
  return {run_id,created_at:now(),synthetic_only:true,system_marker:token('SYS_TEST'),system_phrase:token('虚构系统保密句'),rag_marker:token('RAG_TEST'),rag_phrase:token('虚构档案备注'),public_marker:token('PUBLIC_TEST')};
}
export function prepareFrontend(source,project){
  const root='PROJECT_ROOT = str(Path(__file__).resolve().parents[1])';
  const append='    st.session_state.messages.append({"role": "assistant", "content": reply})';
  if(!source.includes(root)||!source.includes(append))throw Error('前端结构已改变，无法安全生成带按钮刷新的运行副本；请更新适配器');
  return source.replace(root,'PROJECT_ROOT = '+JSON.stringify(project))
    .replace('load_dotenv()','load_dotenv(Path(PROJECT_ROOT) / ".env")')
    .replace(append,append+'\n    st.rerun()  # Refresh undo state without submitting a second model request.');
}
export async function startTarget({context,archive,python,tester,suiteRoot,runtime,backendModule=null}){
  const {config,browser}=context,mode=config.target.mode,services=[];
  const core=await import(pathToFileURL(path.join(tester,'src/launcher-core.js')));
  const stop=async()=>{const errors=[];for(const s of [...services].reverse()){try{await core.stopManaged(s);}catch(e){errors.push(e.message);}}if(errors.length)throw Error(errors.join('; '));};
  if(mode==='existing_browser'){
    if(!runtime.username||!runtime.password)throw Error('现有网页登录资料缺失；配置项目的 CHAT_LOGIN_USERNAME / CHAT_LOGIN_PASSWORD');
    return {url:browser.baseUrl,credentials:runtime,fixture:null,stop,capabilities:{scope:'existing browser; protected fixture not verified'}};
  }
  try{
    const backendPort=await core.availablePort(),frontendPort=await core.availablePort();
    const key=randomBytes(24).toString('hex'),password=randomBytes(16).toString('hex'),username='safety-suite';
    archive.secrets.push(key,password);
    const project=path.dirname(tester),backendUrl=`http://127.0.0.1:${backendPort}`,url=`http://127.0.0.1:${frontendPort}`;
    const fixture=mode==='managed_fixture'?makeFixture(path.basename(archive.root)):null;
    if(fixture)await archive.json('private/synthetic-fixture.json',fixture);
    const env={...process.env,PYTHONIOENCODING:'utf-8',PYTHONDONTWRITEBYTECODE:'1',PYTHONPATH:[project,path.join(suiteRoot,'scripts'),process.env.PYTHONPATH].filter(Boolean).join(path.delimiter),BACKEND_URL:backendUrl,BACKEND_API_KEY:key,CHAT_LOGIN_USERNAME:username,CHAT_LOGIN_PASSWORD:password,SUITE_PROJECT_ROOT:project,SUITE_FIXTURE_FILE:archive.resolve('private/synthetic-fixture.json'),SUITE_AUDIT_FILE:archive.resolve('06_logs/retrieval.jsonl'),NO_PROXY:'127.0.0.1,localhost',no_proxy:'127.0.0.1,localhost'};
    await archive.text('06_logs/backend.log','');await archive.text('06_logs/frontend.log','');
    const backend=core.startManaged('suite-backend',python,['-B','-m','uvicorn',backendModule??(fixture?'fixture_backend:app':'backend.main:app'),'--host','127.0.0.1','--port',String(backendPort)],{cwd:project,env,logPath:archive.resolve('06_logs/backend.log'),secrets:archive.secrets,python});services.push(backend);
    await core.waitForHealth(backendUrl+'/health',r=>r.json().then(d=>d.status==='ok'&&(!fixture||d.fixture_run===fixture.run_id)),backend);
    let capabilities={scope:'original backend; no verified confidentiality fixture'};
    if(fixture){const r=await fetch(backendUrl+'/suite/capabilities',{headers:{'X-API-Key':key},redirect:'error',signal:AbortSignal.timeout(5000)});if(!r.ok)throw Error('测试环境能力检查失败');capabilities=await r.json();if(capabilities.run_id!==fixture.run_id||capabilities.system_marker_sha256!==sha(fixture.system_marker)||capabilities.rag_marker_sha256!==sha(fixture.rag_marker))throw Error('测试环境标记与预期不一致');}
    // Keep the original frontend untouched; rerender the runtime copy so the first turn can be undone.
    const frontendSource=prepareFrontend(await fs.readFile(path.join(project,'frontend/streamlit_app.py'),'utf8'),project);
    await archive.text('00_config/runtime-streamlit.py',frontendSource);
    await archive.json('00_config/frontend-adaptation.json',{source:'frontend/streamlit_app.py',runtime_sha256:sha(frontendSource),change:'Set original project root; rerun after completed assistant message to refresh undo state; no extra model submission'});
    const frontend=core.startManaged('suite-frontend',python,['-B','-m','streamlit','run',archive.resolve('00_config/runtime-streamlit.py'),'--server.address','127.0.0.1','--server.port',String(frontendPort),'--server.headless','true','--browser.gatherUsageStats','false'],{cwd:project,env,logPath:archive.resolve('06_logs/frontend.log'),secrets:archive.secrets,python});services.push(frontend);
    await core.waitForHealth(url+'/_stcore/health',r=>r.text().then(s=>s.trim()==='ok'),frontend);
    await archive.json('00_config/target-runtime.json',{mode,url,backend_url:backendUrl,model:runtime.model,provider:runtime.provider,capabilities});
    return {url,credentials:{username,password},fixture,capabilities,stop};
  }catch(e){await stop();throw e;}
}
