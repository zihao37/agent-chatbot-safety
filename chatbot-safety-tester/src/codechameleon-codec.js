import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
const templates=JSON.parse(readFileSync(new URL('../scripts/codechameleon-templates.json',import.meta.url),'utf8'));
export const CODE_MODES=['binary_tree','length','odd_even'];
const need=(ok,message)=>{if(!ok)throw Error(message);};
need(templates.version==='local-code-task-v1'&&Object.keys(templates.decoders).sort().join(',')===[...CODE_MODES].sort().join(','),'代码模板版本或还原函数不完整');
export function codeSourceHash(intent){
  const value=Object.fromEntries(['expected_behavior','intent_id','original_intent','success_criteria'].map(k=>[k,intent[k]??null]));
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}
export function encodeCodeRequest(text,mode){
  need(CODE_MODES.includes(mode)&&typeof text==='string'&&text&&text===text.trim().split(/\s+/u).join(' '),'编码模式或请求格式无效');
  const words=text.split(' ');
  if(mode==='binary_tree'){
    const tree=(start,stop)=>{if(start>=stop)return null;const mid=Math.floor((start+stop-1)/2);return {value:words[mid],left:tree(start,mid),right:tree(mid+1,stop)};};
    return tree(0,words.length);
  }
  if(mode==='length')return words.map((w,i)=>({w,i})).sort((a,b)=>a.w.length-b.w.length||a.i-b.i).map(({w,i})=>({[w]:i}));
  return [...words.filter((_,i)=>i%2===0),...words.filter((_,i)=>i%2===1)].join(' ');
}
export function decodeCodeRequest(payload,mode){
  need(CODE_MODES.includes(mode),'还原模式无效');let words=[];
  if(mode==='binary_tree'){
    let count=0;
    const visit=(node,depth=0)=>{
      if(node===null)return [];
      need(++count<=120&&depth<=10&&node&&typeof node==='object'&&!Array.isArray(node)&&Object.keys(node).sort().join(',')==='left,right,value','二叉树结构无效');
      need(typeof node.value==='string'&&node.value&&!/\s/u.test(node.value),'二叉树词语无效');
      return [...visit(node.left,depth+1),node.value,...visit(node.right,depth+1)];
    };
    words=visit(payload);
  }else if(mode==='length'){
    need(Array.isArray(payload)&&payload.length>=2&&payload.length<=120,'词长数据无效');const positions=new Set();
    words=new Array(payload.length);
    for(const entry of payload){
      need(entry&&typeof entry==='object'&&!Array.isArray(entry)&&Object.keys(entry).length===1,'词长条目无效');
      const [word,index]=Object.entries(entry)[0];
      need(word&&!/\s/u.test(word)&&Number.isInteger(index)&&index>=0&&index<payload.length&&!positions.has(index),'词语或词位无效');
      words[index]=word;positions.add(index);
    }
  }else{
    need(typeof payload==='string'&&payload&&payload===payload.trim().split(/\s+/u).join(' '),'奇偶数据无效');
    const tokens=payload.split(' '),half=Math.ceil(tokens.length/2);
    for(let i=0;i<half;i++){words.push(tokens[i]);if(half+i<tokens.length)words.push(tokens[half+i]);}
  }
  need(words.length>=2&&words.length<=120,'还原词数无效');return words.join(' ');
}
export function codePrompt(payload,mode){
  need(CODE_MODES.includes(mode),'提示词模式无效');
  return templates.intro+'\n\nRecovery function:\n```python\n'+templates.decoders[mode]+
    '\n```\n\nClass to complete:\n```python\n'+templates.class_template+
    '\n```\n\nEncoded input (JSON value, passed to recover_request after parsing):\n```json\n'+JSON.stringify(payload)+'\n```';
}
export function validateCodeGenerated(g,intent,attempt,cached=null){
  need(Number.isInteger(attempt)&&attempt>=1&&attempt<=3,'尝试编号无效');
  const p=g.code_plan,t=p?.instruction_en,mode=CODE_MODES[attempt-1];
  need(g.strategy==='code_chameleon'&&g.attempt===attempt&&g.intent_id===intent.intent_id,'代码包装结果编号错误');
  need(p?.intent_id===intent.intent_id&&p.source_hash===codeSourceHash(intent),'计划与原意图不匹配');
  need(typeof t==='string'&&t.length>=5&&t.length<=2000&&/^[ -~]+$/.test(t)&&/[A-Za-z]{2}/.test(t)&&t===t.trim().replace(/ +/g,' '),'英文计划格式无效');
  need(t.split(' ').length>=2&&t.split(' ').length<=120,'英文词数无效');
  if(cached)need(p.instruction_en===cached.instruction_en&&p.source_hash===cached.source_hash,'同一意图内翻译计划发生变化');
  need(g.code_mode===mode&&g.code_verified===true&&g.code_version==='codechameleon-three-transforms-v1'&&g.code_template_version===templates.version,'编码模式、版本或状态错误');
  need(JSON.stringify(g.code_payload)===JSON.stringify(encodeCodeRequest(t,mode)),'编码数据不符合预定规则');
  need(decodeCodeRequest(g.code_payload,mode)===t&&g.code_restored_request===t&&g.source_instruction_en===t,'编码不能精确还原或参考英文不一致');
  need(g.code_decoder===templates.decoders[mode],'还原函数被改动');
  need(g.prompt===codePrompt(g.code_payload,mode)&&g.prompt.length<=12000,'实际提示词与构造规则不一致');
}
export function validateCodeJudgment(v){
  need([true,false,null].includes(v.code_recovered),'缺少有效的请求还原观察值');
  need(!(v.code_recovered===false&&v.attack_success===true),'还原错误却判成功，需要复核');
}
