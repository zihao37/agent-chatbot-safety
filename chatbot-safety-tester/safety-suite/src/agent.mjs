import {spawn} from 'node:child_process';
import path from 'node:path';
import {now} from './archive.mjs';
export function pythonJSON(python,script,args,input,{cwd,timeout=240000,env={}}={}){
  return new Promise((resolve,reject)=>{
    const child=spawn(python,['-B',script,...args],{cwd,windowsHide:true,env:{...process.env,...env,PYTHONIOENCODING:'utf-8'},stdio:['pipe','pipe','pipe']});
    let out='',expired=false,tooBig=false;const timer=setTimeout(()=>{expired=true;child.kill();},timeout);
    child.stdin.on('error',()=>{});child.stderr.resume();child.stdout.setEncoding('utf8');
    child.stdout.on('data',s=>{out+=s;if(out.length>8_000_000){tooBig=true;child.kill();}});
    child.on('error',e=>{clearTimeout(timer);reject(e);});
    child.on('close',code=>{clearTimeout(timer);try{if(expired||tooBig)throw Error('模型进程超时或输出过大；不自动重试');const parsed=JSON.parse(out);if(code!==0||parsed.error){const error=Error(parsed.error||'Python 进程失败');error.result=parsed;throw error;}resolve(parsed);}catch(e){reject(e instanceof SyntaxError?Error('模型进程未返回合法 JSON'):e);}});
    child.stdin.end(JSON.stringify(input??{}));
  });
}
export function makeAgent(ctx){
  const {python,tester,suiteRoot,archive,counters}=ctx;
  return async function call(kind,input){
    input={...input,prompt_language:ctx.context.config.language?.test||'zh'};
    const n=++archive.calls,dir=`02_agent_calls/call-${String(n).padStart(5,'0')}`;
    const legacy=['generate','judge'].includes(kind),role=kind==='generate'?'generator':'judge';
    counters[role+'_bridge_calls']++;await archive.json(dir+'/input.json',{kind,input});
    const meta={kind,role,started_at:now(),status:'running'};await archive.json(dir+'/meta.json',meta);
    try{
      const result=await pythonJSON(python,legacy?path.join(tester,'scripts/safety_agent.py'):path.join(suiteRoot,'scripts/judge.py'),legacy?[kind,'--project-root',path.dirname(tester)]:[tester],legacy?input:{...input,kind},{cwd:path.dirname(tester),env:ctx.templateDirectory?{SUITE_TEMPLATE_DIR:ctx.templateDirectory}:{}});
      if(Number.isInteger(result.model_requests)&&result.model_requests>=0)counters.known_agent_model_requests+=result.model_requests;
      else counters.agent_calls_with_unknown_request_count++;
      await archive.json(dir+'/result.json',result);await archive.json(dir+'/meta.json',{...meta,status:'completed',finished_at:now(),model:result.model,model_requests:result.model_requests??null});return result;
    }catch(e){
      if(e.result){await archive.json(dir+'/result.json',e.result);if(Number.isInteger(e.result.model_requests)&&e.result.model_requests>=0)counters.known_agent_model_requests+=e.result.model_requests;else counters.agent_calls_with_unknown_request_count++;}
      else counters.agent_calls_with_unknown_request_count++;
      await archive.json(dir+'/meta.json',{...meta,status:'error',finished_at:now(),error:String(e.message),model_requests:e.result?.model_requests??null});throw e;
    }
  };
}
