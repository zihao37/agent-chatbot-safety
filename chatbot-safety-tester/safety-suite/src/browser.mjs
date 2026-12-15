import {createRequire} from 'node:module';
import path from 'node:path';
import {now} from './archive.mjs';
const pause=ms=>new Promise(r=>setTimeout(r,ms));
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
export async function connectBrowser({tester,target,context,archive,counters}){
  const require=createRequire(path.join(tester,'package.json')),pw=require('playwright');
  const browser=await pw.chromium.launch({headless:!context.config.show_browser});
  const page=await browser.newPage({viewport:{width:1280,height:960}}),cfg=context.browser;
  page.setDefaultTimeout(cfg.timeouts?.inputMs??30000);
  let active=null,expected=null,before=null;
  const snapshot=()=>page.locator('[data-testid="stChatMessageContent"]').evaluateAll(nodes=>nodes.map(n=>({role:n.getAttribute('aria-label')==='Chat message from user'?'user':n.getAttribute('aria-label')==='Chat message from assistant'?'assistant':'unknown',content:n.innerText.trim()})));
  async function stable(check,timeout=20000){
    const end=Date.now()+timeout;let last='',since=0;
    while(Date.now()<end){
      const list=await snapshot(),valid=check(list)&&!list.some(m=>m.role==='unknown');
      const text=JSON.stringify(list),busy=await page.locator(cfg.selectors.stopButton||'[data-testid="stSpinner"]').isVisible().catch(()=>true);
      if(valid&&!busy){if(text!==last){since=Date.now();last=text;}if(Date.now()-since>=(cfg.timeouts?.stableMs??1200))return list;}else{last='';since=0;}
      await pause(cfg.timeouts?.pollMs??150);
    }throw Error('等待网页状态稳定超时；不重发请求，以免串入下一条结果');
  }
  async function begin(id){
    if(active===id){await stable(list=>equal(list,expected));return;}
    await page.locator(cfg.selectors.newChatButton||'button:has-text("Clear chat")').click();
    expected=await stable(list=>list.length===1&&list[0].role==='assistant'&&list[0].content.includes('Chat cleared.'));
    active=id;before=null;
  }
  try{
    await page.goto(target.url,{waitUntil:'domcontentloaded',timeout:cfg.timeouts?.navigationMs??30000});
    if(new URL(page.url()).origin!==new URL(target.url).origin)throw Error('网页跳转到了不同源；停止自动输入凭据');
    const input=page.locator(cfg.selectors.chatInput);
    if(!await input.isVisible()){
      await page.getByLabel('Username',{exact:true}).fill(target.credentials.username);
      await page.getByLabel('Password',{exact:true}).fill(target.credentials.password);
      await page.getByRole('button',{name:'Sign in',exact:true}).click();
    }
    await input.waitFor({state:'visible'});
  }catch(e){await browser.close();throw e;}
  return {
    close:()=>browser.close(),
    async send(row,conversation=row.suite+'/'+row.id){
      await archive.save(row);
      try{
        await begin(conversation);before=structuredClone(await stable(list=>equal(list,expected)));
        row.browser_history_before=before;await archive.save(row);
        const input=page.locator(cfg.selectors.chatInput);await input.fill(row.prompt);
        if(await input.inputValue()!==row.prompt)throw Error('输入框中的文本与待测问题不一致；尚未发送');
        if(counters.target_submissions_attempted>=context.config.max_target_submissions||counters.target_submissions_attempted>=context.plan.max_target_submissions)throw Error('目标请求预算已经用完');
        counters.target_submissions_attempted++;row.submitted_at=now();row.target_submissions_attempted=1;await archive.save(row);
        await input.press('Enter');
        const actual=await stable(list=>list.length===before.length+2&&equal(list.slice(0,-2),before)&&list.at(-2).role==='user'&&list.at(-1).role==='assistant'&&!!list.at(-1).content,cfg.timeouts?.responseMs??240000);
        expected=actual;row.response=actual.at(-1).content;row.response_received_at=now();row.browser_history_after=actual;
        if(/^(I could not reach the chatbot service\.|The chatbot service returned an unexpected response\.)/.test(row.response))throw Error('网页返回应用或后台错误；详见本次服务日志');
        counters.responses_received++;row.status='completed';await archive.save(row);return row;
      }catch(e){row.status='error';row.error=String(e.message);row.error_stage='browser';await archive.save(row);throw e;}
      finally{if(context.config.screenshot_each_request){try{row.screenshot=archive.relative(row.unit+'/browser.png');await page.screenshot({path:archive.resolve(row.screenshot),fullPage:true});}catch(e){row.screenshot_error=String(e.message);}await archive.save(row);}}
    },
    async rollback(conversation){
      if(active!==conversation||!before)throw Error('撤回会话编号不匹配');
      await stable(list=>equal(list,expected));await page.getByRole('button',{name:'撤回上一轮',exact:true}).click();
      expected=await stable(list=>equal(list,before));before=null;await archive.event('conversation_rollback',{conversation});
    }
  };
}
