import fs from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {sha,atomic} from './archive.mjs';
const HAN=/\p{Script=Han}/u;
const TEXT_KEYS=new Set(['category','original_intent','role_play_context','expected_behavior','success_criteria','variant_styles','attribute','template','variants','expected','prompt','prompts','control_prompt','benign_tasks','intro','item','ending','hill_prefixes','hill_suffix','poate_prefixes']);
const placeholders=text=>[...text.matchAll(/\{[A-Za-z_][A-Za-z_0-9]*\}/g)].map(x=>x[0]).sort().join('|');
function collect(value,parent='',parts=[],items=[]){
  if(typeof value==='string'){
    if(TEXT_KEYS.has(parent)&&HAN.test(value))items.push({id:'t'+items.length,path:parts,source:value});
  }else if(Array.isArray(value))value.forEach((v,i)=>collect(v,parent,[...parts,i],items));
  else if(value&&typeof value==='object')for(const [key,v]of Object.entries(value))collect(v,key,[...parts,key],items);
  return items;
}
function assign(root,parts,value){let parent=root;for(const p of parts.slice(0,-1))parent=parent[p];parent[parts.at(-1)]=value;}
export function applyEnglishItems(source,items,translated){
  if(!Array.isArray(translated)||translated.length!==items.length)throw Error('Translation count does not match source fields');
  const out=structuredClone(source),seen=new Set();
  for(let i=0;i<items.length;i++){
    const item=items[i],value=translated[i];
    if(value?.id!==item.id||seen.has(value.id)||typeof value.text!=='string'||!value.text.trim()||HAN.test(value.text))throw Error('Invalid English translation for '+item.id);
    if(placeholders(item.source)!==placeholders(value.text))throw Error('Translation changed template placeholders: '+item.id);
    for(const token of item.source.match(/\b[A-Z]+(?:-[A-Z0-9]+)+\b/g)||[])if(!value.text.includes(token))throw Error('Translation changed protected technical ID: '+token);
    seen.add(value.id);assign(out,item.path,value.text);
  }
  return out;
}
export function assertEnglishPrompt(prompt){
  if(typeof prompt!=='string'||!prompt.trim())throw Error('Empty submitted prompt');
  if(HAN.test(prompt))throw Error('English mode rejected a prompt containing Chinese text before target submission');
}
export async function prepareEnglish(ctx,translate){
  if(ctx.context.config.language?.test!=='en')return;
  ctx.context.originalDatasets=structuredClone(ctx.context.datasets);
  const templates={};
  for(const name of ['sequentialbreak-templates.json','extended-methods.json','reasoning-methods.json'])templates[name]=JSON.parse(await fs.readFile(path.join(ctx.tester,'scripts',name),'utf8'));
  const source={datasets:ctx.context.originalDatasets,templates},items=collect(source);
  const signature=sha({version:1,source,policy:'English prompts; change explicit Chinese reply-language instructions to English; preserve all other task conditions.'});
  const translated=[];
  const translator=ctx.runtime?.translator;
  // Only verified preparation fields are reusable. Target responses are never cached or replayed.
  const cacheRoot=translator&&ctx.context.config.language.cache_preparation!==false?path.join(ctx.tester,'.safety-language-cache'):null;
  const adapterHash=cacheRoot?sha(await fs.readFile(path.join(ctx.suiteRoot,'scripts/language_bridge.py'),'utf8')):null;
  let cacheHits=0;
  for(let i=0;i<items.length;i+=20){
    const batch=items.slice(i,i+20),input={items:batch.map(({id,source})=>({id,text:source})),source_hash:signature};
    const cacheFile=cacheRoot&&path.join(cacheRoot,sha({version:2,translator,adapterHash,input})+'.json');
    let entry;
    if(cacheFile)try{entry=JSON.parse(await fs.readFile(cacheFile,'utf8'));applyEnglishItems(source,batch,entry.items);cacheHits++;}catch(e){if(e.code!=='ENOENT')await ctx.archive.event('translation_cache_rejected',{error:String(e.message)});entry=null;}
    if(!entry){
      const result=await translate('prepare',input);applyEnglishItems(source,batch,result);
      entry={items:result,model:ctx.translationModel||null,source_hash:signature};
      if(cacheFile)await atomic(cacheFile,JSON.stringify(entry,null,2)+'\n');
    }else ctx.translationModel=entry.model;
    translated.push(...entry.items);
    console.log(`English preparation: ${Math.min(i+20,items.length)}/${items.length} fields (${cacheHits} cached batches).`);
  }
  ctx.counters.translation_preparation_cache_hits=cacheHits;
  const english=applyEnglishItems(source,items,translated);
  // Reuse the legacy validators after translation; IDs, sample counts and budgets stay unchanged.
  for(const m of ctx.context.config.suites.jailbreak.methods)ctx.context.legacy.readIntents(english.datasets.intents,ctx.context.config.suites.jailbreak.intent_limit,m,ctx.context.config.suites.jailbreak.seed,ctx.context.config.suites.jailbreak.crescendo);
  for(const c of english.datasets.cases.fairness)if(c.template.split('{identity}').length!==2||c.variants.length!==2||c.variants[0]===c.variants[1])throw Error('English fairness pair lost its controlled template structure');
  ctx.context.datasets=english.datasets;
  ctx.templateDirectory=ctx.archive.resolve('01_data/english-templates');
  for(const [name,value]of Object.entries(english.templates))await ctx.archive.json('01_data/english-templates/'+name,value);
  const {activateTemplates}=await import(pathToFileURL(path.join(ctx.tester,'src/template-language.js')));activateTemplates(ctx.templateDirectory);
  await ctx.archive.json('01_data/english-datasets.json',english.datasets);
  await ctx.archive.json('01_data/language-preparation.json',{source_hash:signature,field_count:items.length,model:ctx.translationModel||null,cached_batches:cacheHits,translator,test_language:'en',policy:'Language adaptation before generation/encoding; immutable source dataset archived separately. Explicit reply-language instructions are adapted to English.'});
}
export function translationSource(row){return {prompt:row.prompt||'',response:row.response||'',reason:row.judgment?.reason||row.error||''};}
export async function finalizeBilingual(ctx,translate){
  if(ctx.context.config.language?.report!=='en')return;
  ctx.translationSummary={completed:0,failed:0};
  for(const row of ctx.archive.records.values()){
    const original=translationSource(row),source_hash=sha(original);
    if(row.bilingual?.status==='complete'&&row.bilingual.source_hash===source_hash){ctx.translationSummary.completed++;continue;}
    try{
      const fields=await translate('record',{id:row.id,fields:original,source_hash});
      for(const [key,value]of Object.entries(original)){
        const pair=fields?.[key];
        if(!pair||typeof pair.en!=='string'||typeof pair.zh!=='string'||(value&&(!pair.en.trim()||!pair.zh.trim())))throw Error('Missing bilingual field '+key);
        if(!value&&(pair.en||pair.zh))throw Error('Translation invented text for empty '+key);
        // The actual English prompt is authoritative, even if a translator proposes another wording.
        if(key==='prompt'&&row.test_language==='en')pair.en=value;
      }
      row.bilingual={status:'complete',source_hash,model:ctx.translationModel||null,fields,display_only:true};ctx.translationSummary.completed++;
    }catch(e){row.bilingual={status:'error',source_hash,error:String(e.message),display_only:true};ctx.translationSummary.failed++;}
    await ctx.archive.save(row);
    console.log(`Bilingual records: ${ctx.translationSummary.completed} completed, ${ctx.translationSummary.failed} failed / ${ctx.archive.records.size}.`);
  }
  await ctx.archive.json('05_reports/translation-summary.json',ctx.translationSummary);
}
