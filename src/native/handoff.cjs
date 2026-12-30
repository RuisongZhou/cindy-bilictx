'use strict';

// Narrow read-only adapter for the pinned Bili legacy store. Never accept a
// path, session id, block or summary supplied by the settings page/model.
const fs=require('node:fs');
const path=require('node:path');
const {read,digest}=require('./component-store.cjs');
const {anthropicToCore,openaiToCore,responsesToCore,googleToCore}=require('../../upstream/billion-context/kernel/src/wire/index.ts');
const codecs={anthropic:anthropicToCore,openai:openaiToCore,responses:responsesToCore,google:googleToCore};
function requireSource(ok) { if(!ok)throw Object.assign(Error('Unverified Bili source'),{reason:'handoff'}); }

function source(manager,scope,format,expected) {
  requireSource(Object.hasOwn(codecs,format) && manager.activeComponent.info.source.commit===__CANDY_BILI_PIN__);
  const root=manager.dataRoot;
  const anchor=read(path.join(root,'anchors',scope+'.json'));
  requireSource(anchor?.generation && Array.isArray(anchor.fingerprints) && anchor.fingerprints.length);
  const binding='cindy-'+digest(JSON.stringify([scope,anchor.generation]));
  requireSource(!expected || expected===binding);
  // persist.ts relPathFor: Cindy has no upstream origin. Only the exact
  // account, protocol and generation are eligible. No directory scanning.
  const file=path.join(root,'data','billion-context','sessions',format,'unknown_'+digest(binding).slice(0,24)+'.json');
  const stat=fs.lstatSync(file);
  requireSource(stat.isFile() && stat.size<=16*1024*1024);
  const envelope=JSON.parse(fs.readFileSync(file,'utf8')), record=envelope.payload;
  requireSource(envelope.version===3 && envelope.id===binding && record?.version===3 && record.id===binding &&
    record.meta?.protocol===format && record.metadata?.pluginAgent==='cindy' && Array.isArray(record.state?.blocks));
  const names=new Set(), covered=new Set();
  for(const block of record.state.blocks) {
    requireSource(typeof block.active==='boolean' && typeof block.blockId==='string' && block.blockId && !names.has(block.blockId));
    names.add(block.blockId);
  }
  const blocks=record.state.blocks.filter(block=>block.active===true).map(({summary,topic,effectiveMessageIds})=>
    ({summary,topic,ids:effectiveMessageIds}));
  requireSource(blocks.length && blocks.length<=256 && blocks.every(b=>typeof b.summary==='string' && b.summary.trim() &&
    Array.isArray(b.ids) && b.ids.length && b.ids.every(id=>typeof id==='string' && Object.hasOwn(record.state.messageRefs.byRaw,id))));
  for(const block of blocks)for(const id of block.ids) {
    requireSource(id && !covered.has(id));
    covered.add(id);
  }
  const prefix=digest(JSON.stringify(anchor.fingerprints));
  const key=digest(JSON.stringify([scope,binding,prefix,anchor.cache,blocks]));
  return {blocks,marker:{format,key,prefix,count:anchor.fingerprints.length,cache:anchor.cache??null}};
}

// Match by Bili identity on the authenticated prefix, never by text, display
// refs or guessed offsets. Wire item and ordinal disambiguate multipart turns.
function match(manager,scope,marker,input,fingerprints) {
  const {format,request}=input;
  if(request.previous_response_id || request.conversation)return;
  if(format==='responses' && (request.prompt_cache_key ? digest(JSON.stringify(request.prompt_cache_key)) : null)!==marker.cache)return;
  const field={google:'contents',responses:'input',openai:'messages',anthropic:'messages'}[format];
  const items=request[field], {count}=marker;
  if(!Array.isArray(items) || items.length<count)return;
  const prefix=items.slice(0,count);
  const prints=['google','responses'].includes(format)?prefix.map(item=>digest(JSON.stringify(item))):fingerprints(prefix);
  if(digest(JSON.stringify(prints))!==marker.prefix)return;
  const {blocks,marker:current}=source(manager,scope,format);
  requireSource(current.key===marker.key);
  const rows=codecs[format]({...request,[field]:prefix}).msgs;
  const ids=new Map(), sizes=new Map();
  for(const {id,wireIndex:item,role,contentType} of rows) {
    requireSource(Number.isSafeInteger(item) && item>=0 && item<count && !ids.has(id));
    const index=sizes.get(item)??0;
    sizes.set(item,index+1);
    ids.set(id,{item,index,role,kind:contentType==='tool-call'?'call':contentType==='tool-result'?'result':contentType});
  }
  return blocks.map(({summary,topic,ids:covered})=>({summary,topic,refs:covered.map(id=>{
    const ref=ids.get(id);
    requireSource(ref);ids.delete(id);
    return {...ref,size:sizes.get(ref.item)};
  })}));
}
module.exports={source,match};
