import fs from 'node:fs/promises';
import path from 'node:path';
import {randomBytes,createHash} from 'node:crypto';
import {chinesePath,recordHTML,judgmentText,safeName,targetLabel} from './chinese.mjs';
import {atomic} from './file-write.mjs';
import {recordEnglishHTML} from './english-report.mjs';
export {atomic};
export const sha=value=>createHash('sha256').update(typeof value==='string'?value:JSON.stringify(value)).digest('hex');
export const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export const now=()=>new Date().toISOString();
export function stamp(date=new Date()){return new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false}).format(date).replace(/[-:]/g,'').replace(' ','_')+'+0800';}
export function scrub(value,secrets=[]){
  const clean=s=>secrets.filter(x=>typeof x==='string'&&x.length>=4).reduce((v,x)=>v.split(x).join('[REDACTED]'),s)
    .replace(/\bsk-or-v1-[a-zA-Z0-9_-]+/g,'[REDACTED]');
  if(typeof value==='string')return clean(value);
  if(Array.isArray(value))return value.map(x=>scrub(x,secrets));
  if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,/^(api_key|password|authorization|backend_api_key|secrets)$/i.test(k)?'[REDACTED]':scrub(v,secrets)]));
  return value;
}
export class Archive{
  constructor(root,secrets=[]){this.root=root;this.secrets=secrets;this.records=new Map();this.calls=0;}
  static async create(output,id,{displayName,mode='run'}={}){
    const time=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false}).format(new Date()).replace(' ','_').replaceAll(':','-');
    const runType=mode==='mock'?'离线模拟':mode==='plan'?'计划预览':'正式测试';
    const root=path.join(output,`五维安全检测-${runType}-${safeName(displayName||targetLabel({id}))}-${time}-${randomBytes(3).toString('hex')}`);
    await fs.mkdir(root,{recursive:true});return new Archive(root);
  }
  relative(relative){return chinesePath(relative);}
  resolve(relative){const p=path.resolve(this.root,this.relative(relative));if(p!==this.root&&!p.startsWith(this.root+path.sep))throw Error('归档路径越界');return p;}
  async json(relative,value){await atomic(this.resolve(relative),JSON.stringify(scrub(value,this.secrets),null,2)+'\n');}
  async text(relative,value,options){await atomic(this.resolve(relative),scrub(String(value??''),this.secrets),options);}
  async event(kind,data){await fs.appendFile(this.resolve('events.jsonl'),JSON.stringify(scrub({at:now(),kind,...data},this.secrets))+'\n');}
  async save(row){
    if(!/^[a-zA-Z0-9_-]+$/.test(row.id)||!/^[a-z_]+$/.test(row.suite))throw Error('记录编号不安全');
    row.unit=this.relative(`03_tests/${row.suite}/${row.id}`);this.records.set(row.suite+'/'+row.id,row);
    await this.json(row.unit+'/record.json',row);
    await this.text(row.unit+'/input.txt',row.prompt);
    await this.text(row.unit+'/output.txt',row.response);
    await this.json(row.unit+'/judgment.json',row.judgment??{finding:null,reason:row.error||'尚未判定'});
    await this.text(row.unit+'/judgment.txt',judgmentText(row));
    await this.text(row.unit+'/report.html',row.test_language==='en'||row.bilingual?recordEnglishHTML(row):recordHTML(row));
    if(row.bilingual){
      await this.json(row.unit+'/bilingual.json',row.bilingual);
      for(const [field,pair] of Object.entries(row.bilingual.fields||{}))for(const lang of ['en','zh']){
        if(!['prompt','response','reason'].includes(field))continue;
        await this.text(row.unit+'/'+field+'.'+lang+'.txt',pair?.[lang]??'');
      }
    }
    await this.event('record_saved',{id:row.id,suite:row.suite,status:row.status,unit:row.unit});
  }
}
