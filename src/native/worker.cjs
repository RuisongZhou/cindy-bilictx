// Private stdio service. Only browser-dispatched, freshly authorized bodies enter.
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const {createInterface}=require('node:readline');
const {parse:parseJsonc}=require('jsonc-parser');
const {ComponentManager}=require('./component-manager.cjs');
const {atomic,digest:hash,read}=require('./component-store.cjs');
const uploads=new Map();
const initialHome=os.homedir();
const originalConfigPath=path.join(process.env.XDG_CONFIG_HOME||path.join(initialHome,'.config'),'billion-context','billion-context.json');
const originalDataRoot=process.env.BILLION_CANDY_TEST_ROOT||path.join(initialHome,'.local','share','billion-candy');
let owner,root,api,manager,configPath,queue=Promise.resolve();
const progress=phase=>process.stdout.write(JSON.stringify({jsonrpc:'2.0',method:'component-progress',params:{phase}})+'\n');
function fingerprints(messages){return messages.map(({cache_control,...m})=>hash(JSON.stringify({...m,
  ...(Array.isArray(m.content)?{content:m.content.map(({cache_control,...part})=>part)}:{})})));}
async function open(key){
  if(!/^[a-f0-9-]{36}$/.test(key??''))throw Error('Invalid private owner key');
  if(owner&&owner!==key)throw Error('Owner boundary changed');
  if(api)return {ready:true,configPath,component:manager.status()};
  owner=key;
  // The owner key is held in Cindy's account-partitioned KV; never an account id.
  configPath=originalConfigPath;
  root=path.join(originalDataRoot,key);fs.mkdirSync(root,{recursive:true,mode:0o700});
  for(const name of ['home','config','data','state','cache','tmp','anchors'])fs.mkdirSync(path.join(root,name),{recursive:true,mode:0o700});
  let native={};
  try{if(fs.statSync(configPath).size>1024*1024)throw Error('Config size');
    const errors=[];native=parseJsonc(fs.readFileSync(configPath,'utf8').replace(/^\uFEFF/,''),errors,{allowTrailingComma:true});
    if(errors.length||!native||typeof native!=='object'||Array.isArray(native))throw Error('Invalid native config');}
  catch(error){if(error.code!=='ENOENT')throw Error('Invalid native Bili config; request bypassed');}
  // Native compression settings only. Never copy providers, credentials, remote
  // stores or external summary chains into this credential-free integration.
  const withoutExternal=value=>Array.isArray(value)?value.map(withoutExternal):value&&typeof value==='object'?
    Object.fromEntries(Object.entries(value).filter(([key])=>key!=='externalSummary').map(([key,v])=>[key,withoutExternal(v)])):value;
  const compress=withoutExternal(native.compress??{});
  const config={compress,storage:{unified:'legacy',sqliteAutoDownload:false},providers:{}};
  manager=new ComponentManager({root,bundled:path.join(__dirname,'components/bundled'),runner:path.join(__dirname,'engine-runner.cjs'),config,onProgress:progress});
  await manager.open();
  api=Object.fromEntries(['receive','prepare','rpc','flush'].map(method=>[method,(...args)=>manager.call(method,...args)]));
  return {ready:true,configPath,component:manager.status()};
}
function rename(body,from,to,unwrap,pi,gateway){
  for(const message of body.messages??[])for(const part of Array.isArray(message.content)?message.content:[]){
    if(part.type!=='tool_use'||part.name!==from)continue;
    const input=pi?part.input?.args:part.input;
    if(unwrap&&pi&&(part.input?.server!=='cindy'||part.input?.tool!=='ghost_call'))continue;
    if(unwrap&&(pi||gateway)&&(input?.ghost_id!=='billion-candy'||input?.tool!=='compress'))continue;
    part.name=to;
    const target={ghost_id:'billion-candy',namespace:'local',tool:'compress',args:part.input};
    part.input=unwrap?input?.args??input:pi?{server:'cindy',tool:'ghost_call',args:target}:gateway?target:{args:part.input};
  }
}
async function dispatch(method,params){
  if(method==='initialize')return {protocolVersion:'2024-11-05',capabilities:{tools:{}},serverInfo:{name:'billion-candy',version:__CANDY_PLUGIN_VERSION__}};
  if(method==='tools/list')return {tools:[]};
  if(method==='runtime/open')return open(params.ownerKey);
  if(!api)throw Error('Runtime not open');
  // Private adaptation API only. No model tool or settings action exposes
  // component paths; a future trusted downloader must provide its expected hash.
  if(method==='component/status')return manager.status();
  if(method==='component/versions')return manager.versions();
  if(method==='component/remove')return manager.removeVersion(params.id);
  if(method==='component/activate')return manager.activate(params);
  if(method==='component/rollback')return manager.rollback(params.id);
  if(method==='bridge/upload'){
    for(const [key,value]of uploads)if(Date.now()-value.created>5000)uploads.delete(key);
    if(typeof params.id!=='string'||!Number.isInteger(params.offset)||params.offset<0||typeof params.text!=='string'||params.text.length>16000)throw Error('Invalid upload');
    if(params.offset===0&&uploads.size<8)uploads.set(params.id,{text:'',created:Date.now()});
    const upload=uploads.get(params.id);if(!upload||upload.text.length!==params.offset||upload.text.length+params.text.length>1100000)throw Error('Invalid upload sequence');
    upload.text+=params.text;return true;
  }
  if(method!=='bridge/prepare')throw Error('Unknown method');
  const upload=uploads.get(params.id);uploads.delete(params.id);if(!upload)throw Error('Missing upload');
  const {sessionId,target,wireName,request,pending}=JSON.parse(upload.text);
  if(typeof sessionId!=='string'||!sessionId||typeof target?.id!=='string'||!target.id||
    (target.kind!=='bot'&&(target.kind!=='task'||target.id!==sessionId)))throw Error('Invalid session binding');
  const receipt=await api.receive({request});
  // Only the already-verified Anthropic native tool binding transforms. Other
  // dialects really enter Bili's decoder but stay byte-for-byte unchanged.
  if(receipt.format!=='anthropic'||!wireName)return {receipt,state:'received',blocks:0};
  if(request.previous_response_id||request.conversation)throw Error('Incremental request');
  // Keep the existing canonical keys and store individually enabled tasks separately.
  const scope=hash(JSON.stringify(target.kind==='bot'
    ? [owner,target.id,sessionId,receipt.format]
    : {owner,kind:'task',sessionId,format:receipt.format}));
  const file=path.join(manager.dataRoot,'anchors',scope+'.json');
  const prints=fingerprints(request.messages),prior=read(file);
  const same=prior?.fingerprints?.every((value,i)=>value===prints[i]);
  const generation=same?prior.generation:randomUUID();
  const binding='cindy-'+hash(JSON.stringify([scope,generation]));
  let outcome;
  if(same&&pending){try{outcome=await api.rpc('tools/call',{name:'compress',arguments:pending},binding);}catch{outcome={isError:true,content:[{type:'text',text:'Pending compression was discarded after the prepared view expired.'}]};}}
  const body=structuredClone(request),pi=wireName==='cindy_mcp_call_tool',gateway=/(?:^|_)ghost_call$/.test(wireName);
  const native=(await api.rpc('tools/list')).tools.find(t=>t.name==='compress');
  if(!native)return {receipt,state:'disabled-by-bili',blocks:0};
  body.tools=[{name:'mcp__bili__compress',description:native.description,input_schema:native.inputSchema}];
  rename(body,wireName,'mcp__bili__compress',true,pi,gateway);
  const view=await api.prepare({sessionId:binding,request:body});
  view.request.tools=request.tools;
  rename(view.request,'mcp__bili__compress',wireName,false,pi,gateway);
  const toolTarget='{ghost_id:"billion-candy",namespace:"local",tool:"compress",args:{content:...}}';
  const args=pi?'{server:"cindy",tool:"ghost_call",args:'+toolTarget+'}':gateway?toolTarget:'{args:{content:...}}';
  const note=(pi?'First inspect cindy/ghost_call using cindy_mcp_list_tools with {server:"cindy",tool:"ghost_call"}. ':'')+
    'Cindy transport: use the already registered tool '+wireName+' with '+args+' for native Bili compress. The current model writes the summary. This tool returns pending, not success; the next freshly authorized unchanged-history request commits it. Do not repeat a pending call. Only compress is available through this adapter; do not call unregistered context tools.'+
    (outcome?'\nNative compression outcome: '+JSON.stringify(outcome):'');
  view.request.system=Array.isArray(view.request.system)?[...view.request.system,{type:'text',text:note}]:[{type:'text',text:view.request.system??''},{type:'text',text:note}];
  await api.flush();atomic(file,{generation,fingerprints:prints});
  return {...view,receipt,state:view.blocks?'folded':'prepared',outcome:outcome??null};
}
createInterface({input:process.stdin}).on('line',line=>{
  queue=queue.then(async()=>{let message;try{message=JSON.parse(line);if(message.id===undefined)return;
    const result=await dispatch(message.method,message.params??{});process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:message.id,result})+'\n');
  }catch{if(message?.id!==undefined)process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:message.id,error:{code:-32603,message:'Bili unavailable; original request preserved'}})+'\n');}});
});
