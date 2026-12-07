// Private stdio service. Only browser-dispatched, freshly authorized bodies enter.
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const {createInterface}=require('node:readline');
const {ComponentManager}=require('./component-manager.cjs');
const {atomic,digest:hash,read}=require('./component-store.cjs');
const {readCompressionSettings}=require('./compression-config.cjs');
const uploads=new Map();
const initialHome=os.homedir();
const configDirectory=process.env.XDG_CONFIG_HOME||path.join(initialHome,'.config');
const originalDataRoot=process.env.BILLION_CANDY_TEST_ROOT||path.join(initialHome,'.local','share','billion-candy');
let owner,root,api,manager,queue=Promise.resolve(),diagnosticQueue=Promise.resolve();
const progress=phase=>process.stdout.write(JSON.stringify({jsonrpc:'2.0',method:'component-progress',params:{phase}})+'\n');
function fingerprints(messages){return messages.map(({cache_control,...m})=>hash(JSON.stringify({...m,
  ...(Array.isArray(m.content)?{content:m.content.map(({cache_control,...part})=>part)}:{})})));}
function selectOwner(key){
  if(!/^[a-f0-9-]{36}$/.test(key??''))throw Error('Invalid private owner key');
  if(owner&&owner!==key)throw Error('Owner boundary changed');
  owner=key;
  root=path.join(originalDataRoot,key);
}
async function open(key){
  selectOwner(key);
  if(api)return {ready:true,component:manager.status()};
  // The owner key is held in Cindy's account-partitioned KV; never an account id.
  const config={compress:readCompressionSettings(configDirectory),storage:{unified:'legacy',sqliteAutoDownload:false},providers:{}};
  fs.mkdirSync(root,{recursive:true,mode:0o700});
  for(const name of ['home','config','data','state','cache','tmp','anchors'])fs.mkdirSync(path.join(root,name),{recursive:true,mode:0o700});
  manager=new ComponentManager({root,bundled:path.join(__dirname,'components/bundled'),runner:path.join(__dirname,'engine-runner.cjs'),config,onProgress:progress});
  await manager.open();
  api=Object.fromEntries(['receive','prepare','rpc','flush'].map(method=>[method,(...args)=>manager.call(method,...args)]));
  return {ready:true,component:manager.status()};
}

function companionUsage({ownerKey, sessionId, sample}) {
  selectOwner(ownerKey);
  if (typeof sessionId !== 'string' || !sessionId || sessionId.length > 256) throw Error('Invalid companion session');
  const directory = path.join(root, 'companion-usage');
  const file = path.join(directory, hash(sessionId) + '.json');
  const history = read(file) ?? { turns: 0, cacheTurns: 0, cacheInput: 0, cacheHits: 0, completeTurns: 0, total: 0 };
  if (!sample) return history.turns ? history : null;

  const fields = ['input', 'cached', 'created', 'output'];
  const measured = value => Number.isSafeInteger(value) && value >= 0;
  if (!fields.some(field => measured(sample[field]))) return history.turns ? history : null;
  history.turns++;
  for (const field of fields) {
    if (measured(sample[field])) history[field] = (history[field] ?? 0) + sample[field];
  }
  if (measured(sample.input) && measured(sample.cached)) {
    const input = sample.input + sample.cached + (measured(sample.created) ? sample.created : 0);
    if (input > 0) {
      history.cacheTurns++;
      history.cacheInput += input;
      history.cacheHits += sample.cached;
    }
    if (measured(sample.output)) {
      history.completeTurns++;
      history.total += input + sample.output;
    }
  }
  // This ledger belongs to Cindy's conversation, independent of Bili's
  // protocol, compression lineage, and active component version.
  fs.mkdirSync(directory, {recursive: true, mode: 0o700});
  atomic(file, history);
  return history;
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
  if(method==='runtime/companion-usage')return companionUsage(params);
  if(!api)throw Error('Runtime not open');
  // Settings can select the verified bundled release by tag. Component paths
  // stay private to the worker and are never supplied by the settings page.
  if(method==='component/status')return manager.status();
  if(method==='runtime/overview')return manager.diagnose('overview');
  if (method === 'runtime/sessions') {
    const q = typeof params.q === 'string' ? params.q.slice(0, 160) : '';
    const state = ['live', 'history'].includes(params.state) ? params.state : undefined;
    const page = Number.isSafeInteger(params.page) ? Math.max(1, Math.min(params.page, 100000)) : 1;
    return manager.diagnose('sessions', { q, state, page, pageSize: 20 });
  }
  if (method === 'runtime/session-detail') {
    if (typeof params.id !== 'string' || !/^cindy-[a-f0-9]{64}$/.test(params.id)) throw Error('Invalid Bili session');
    return manager.diagnose('sessionDetail', params.id);
  }
  if(method==='component/versions')return manager.versions();
  if(method==='component/remove')return manager.removeVersion(params.id);
  if(method==='component/activate-bundled')return manager.activateBundled(params.tag);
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
  const startedAt = performance.now();
  const receipt=await api.receive({request,estimateInput:true});
  const observed = (state, blocks) => ({receipt,state,blocks,processingMs:performance.now()-startedAt});
  // Only the already-verified Anthropic native tool binding transforms. Other
  // dialects really enter Bili's decoder but stay byte-for-byte unchanged.
  if(receipt.format!=='anthropic'||!wireName)return observed('received',0);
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
  if(!native)return observed('disabled-by-bili',0);
  body.tools=[{name:'mcp__bili__compress',description:native.description,input_schema:native.inputSchema}];
  rename(body,wireName,'mcp__bili__compress',true,pi,gateway);
  const toolTarget='{ghost_id:"billion-candy",namespace:"local",tool:"compress",args:{content:...}}';
  const args=pi?'{server:"cindy",tool:"ghost_call",args:'+toolTarget+'}':gateway?toolTarget:'{args:{content:...}}';
  const note=(pi?'First inspect cindy/ghost_call using cindy_mcp_list_tools with {server:"cindy",tool:"ghost_call"}. ':'')+
    'Cindy transport: use the already registered tool '+wireName+' with '+args+' for native Bili compress. The current model writes the summary. This tool returns pending, not success; the next freshly authorized unchanged-history request commits it. Do not repeat a pending call. Only compress is available through this adapter; do not call unregistered context tools.'+
    (outcome?'\nNative compression outcome: '+JSON.stringify(outcome):'');
  const transport={tools:request.tools,note};
  const label=typeof target.label==='string'?target.label.trim().slice(0,96):undefined;
  const view=await api.prepare({sessionId:binding,request:body,transport,label});
  view.request.tools=request.tools;
  rename(view.request,'mcp__bili__compress',wireName,false,pi,gateway);
  view.request.system=Array.isArray(view.request.system)?[...view.request.system,{type:'text',text:note}]:[{type:'text',text:view.request.system??''},{type:'text',text:note}];
  await api.flush();atomic(file,{generation,fingerprints:prints});
  return {...view,...observed(view.blocks?'folded':'prepared',view.blocks),nativeSessionId:binding,outcome:outcome??null};
}
createInterface({input:process.stdin}).on('line',line=>{
  let message;
  try {message=JSON.parse(line);} catch {return;}
  if(message?.id===undefined)return;
  const run=async()=>{try{
    const result=await dispatch(message.method,message.params??{});process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:message.id,result})+'\n');
  }catch{process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:message.id,error:{code:-32603,message:'Bili unavailable; original request preserved'}})+'\n');}};
  if(['runtime/overview','runtime/sessions','runtime/session-detail'].includes(message.method)) {
    diagnosticQueue=diagnosticQueue.then(run);
  } else {
    queue=queue.then(run);
  }
});
