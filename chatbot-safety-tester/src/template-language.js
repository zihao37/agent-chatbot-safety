import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const loaded=new Map();
export function loadTemplate(url){
  const file=typeof url==='string'?url:fileURLToPath(url);
  if(!loaded.has(file))loaded.set(file,JSON.parse(fs.readFileSync(file,'utf8')));
  return loaded.get(file);
}
function replaceInPlace(target,source){
  if(Array.isArray(target)){target.splice(0,target.length,...source);return;}
  for(const key of Object.keys(target))if(!Object.hasOwn(source,key))delete target[key];
  for(const [key,value]of Object.entries(source)){
    if(value&&typeof value==='object'&&target[key]&&typeof target[key]==='object')replaceInPlace(target[key],value);
    else target[key]=value;
  }
}
export function activateTemplates(directory){
  for(const [file,value]of loaded){
    const translated=path.join(directory,path.basename(file));
    if(fs.existsSync(translated))replaceInPlace(value,JSON.parse(fs.readFileSync(translated,'utf8')));
  }
}
