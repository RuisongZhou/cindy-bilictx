// Native Bili adapter for Cindy-authorized main chats and individually selected tasks.
const channel=new BroadcastChannel('billion-candy');
const stats={requests:0,received:0,transforms:0,blocks:0,errors:0,state:'waiting'};
const views=new Map();let config,runtimeGeneration,queue=Promise.resolve();
const contextStatusId = 'bili-context';
const contextBySession = new Map();
const activeTurns = new Set();
const compactTokens = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
const isCount = value => Number.isFinite(value) && value >= 0;
let statusConsumers;
let statusLocale = 'en';

function publishContext(sessionId) {
  if (!statusConsumers?.has(sessionId)) return;
  void cindy.ui.updateContribution(contextStatusId, () => {
    const context = contextBySession.get(sessionId);
    if (!context) return { visible: false };
    const { window, processingMs, inputTokens, usage } = context;
    const chinese = statusLocale === 'zh-CN';
    let title = 'Bili';
    if (window) {
      const count = compactTokens.format(window.windowTokens);
      const limit = window.windowLimit > 0 ? ' / ' + compactTokens.format(window.windowLimit) : '';
      const compressed = compactTokens.format(window.compressedTokens);
      title += chinese
        ? ` · 上下文 ≈${count}${limit} · 累计压缩 ${compressed} tokens`
        : ` · Context ≈${count}${limit} · Compressed ${compressed} tokens total`;
    }
    if (isCount(processingMs)) {
      const time = processingMs < 1000 ? `${Math.round(processingMs)} ms` : `${(processingMs / 1000).toFixed(2)} s`;
      const label = window ? (chinese ? '处理' : 'Processing') : (chinese ? '解析' : 'Parsing');
      title += ` · ${label} ${time}`;
    }
    if (usage?.length) {
      const labels = chinese ? ['入', '出', '缓读', '缓写'] : ['in', 'out', 'cache read', 'cache write'];
      const counts = usage.map(([index, tokens]) => `${compactTokens.format(tokens)} ${labels[index]}`);
      title += (chinese ? ' · 本轮 ' : ' · Turn ') + counts.join(' / ');
    }
    if (isCount(inputTokens) && !usage?.some(([index]) => index === 0)) {
      const count = compactTokens.format(inputTokens);
      title += chinese ? ` · 请求输入 ≈${count} tokens` : ` · Request input ≈${count} tokens`;
    }
    return { title, visible: true };
  }, { sessionId }).catch(() => {});
}

function rememberContext(sessionId, context) {
  const hadContext = contextBySession.delete(sessionId);
  if (context?.window || isCount(context?.processingMs)) {
    contextBySession.set(sessionId, context);
    if (contextBySession.size > 128) {
      const oldest = contextBySession.keys().next().value;
      contextBySession.delete(oldest);
      publishContext(oldest);
    }
    publishContext(sessionId);
  } else if (hadContext) {
    publishContext(sessionId);
  }
}

function clearTurnMetrics(sessionId) {
  const context = contextBySession.get(sessionId);
  if (!context) return;
  rememberContext(sessionId, { window: context.window });
}

function rememberResult(sessionId, target, result) {
  if (target.kind !== 'bot') return rememberContext(sessionId);
  const snapshot = result.context;
  const window = snapshot && [snapshot.windowTokens, snapshot.compressedTokens].every(isCount)
    ? snapshot : undefined;
  const priorMs = activeTurns.has(sessionId) ? contextBySession.get(sessionId)?.processingMs : undefined;
  const processingMs = isCount(result.processingMs) ? (priorMs ?? 0) + result.processingMs : undefined;
  rememberContext(sessionId, { window, processingMs, inputTokens: result.receipt.inputTokens });
}

function handleTurn(msg) {
  if (msg.dropped) {
    activeTurns.clear();
    for (const id of [...contextBySession.keys()]) clearTurnMetrics(id);
  }
  const { sessionId, usage } = msg.data ?? {};
  if (!sessionId) return;
  if (msg.name === 'did-turn-start') {
    activeTurns.delete(sessionId);
    activeTurns.add(sessionId);
    if (activeTurns.size > 128) activeTurns.delete(activeTurns.values().next().value);
    clearTurnMetrics(sessionId);
    return;
  }
  if (!activeTurns.delete(sessionId)) return;
  const context = contextBySession.get(sessionId);
  if (!isCount(context?.processingMs)) return;
  // The host reports cache fields separately. Keep the original fields
  // because the engines differ in whether input already includes cache hits.
  const counts = [usage?.inputTokens, usage?.outputTokens, usage?.cacheReadTokens, usage?.cacheCreationTokens]
    .map((value, index) => [index, value]).filter(([, value]) => isCount(value));
  rememberContext(sessionId, { ...context, usage: counts });
}

function clearContext() {
  contextBySession.clear();
  statusConsumers?.forEach(publishContext);
}

function syncStatusConsumers(consumers = []) {
  statusConsumers = new Set(consumers.filter(item => item.id === contextStatusId && item.sessionId)
    .map(item => item.sessionId));
  statusConsumers.forEach(publishContext);
}

function setStatusLocale(context) {
  statusLocale = (context?.uiLocale ?? context?.locale) === 'zh-CN' ? 'zh-CN' : 'en';
  statusConsumers?.forEach(publishContext);
}

let maintenance={active:false,phase:'idle',component:null,versions:[],error:null};
const maintenanceResults=new Map();
const publishMaintenance=reqId=>channel.postMessage({from:'brain',type:'maintenance-state',...(reqId?{reqId}:{}),ok:true,maintenance:{...maintenance}});
async function settings(){
  if(config)return config;
  config=await(await fetch('/kv')).json();
  if(!/^[a-f0-9-]{36}$/.test(config._nativeOwnerKey??'')){
    config={...config,_nativeOwnerKey:crypto.randomUUID()};
    await fetch('/kv',{method:'PUT',body:JSON.stringify(config)});
  }
  return config;
}
const allow=hookId=>cindy.send({type:'event-verdict',hookId,action:'allow'});
const answer=(msg,result)=>cindy.send({type:'tool-result',callId:msg.callId,ok:true,result});
function identity(messages){return JSON.stringify(messages.map(({cache_control,...m})=>({...m,
  ...(Array.isArray(m.content)?{content:m.content.map(({cache_control,...part})=>part)}:{})})));}
function binding(request){
  const gateway=request.tools?.filter(t=>/(?:^|_)ghost_call$/.test(t.name??'')&&t.input_schema?.properties?.ghost_id&&t.input_schema?.properties?.tool);
  if(gateway?.length===1)return gateway[0].name;
  const pi=request.tools?.find(t=>t.name==='cindy_mcp_call_tool'&&t.input_schema?.properties?.server&&t.input_schema?.properties?.args);
  return pi&&request.tools?.some(t=>t.name==='cindy_mcp_list_tools')?pi.name:undefined;
}
async function rpc(method,params){
  const reply=await cindy.node.request({method,params,timeoutMs:1000});
  if(!reply.ok)throw Error('Native worker unavailable');return reply.result;
}
async function handle(msg){
  if(msg.type==='tool-call'){
    if(msg.tool==='status')return answer(msg,{...stats});
    const view=views.get(msg.args?.session_context?.session_id);
    if(msg.tool!=='compress'||!view||Date.now()-view.created>60000||typeof msg.args?.content!=='string'||msg.args.content.length>128000)
      return answer(msg,{status:'unavailable',applied:false,message:'No fresh authorized Bili view for this conversation. Continue normally.'});
    view.pending={content:msg.args.content};
    return answer(msg,{status:'pending',applied:false,message:'Queued only. The next freshly authorized unchanged-history request commits native compression. Continue normally; do not repeat this call.'});
  }
  if (msg.type !== 'event') return;
  if (msg.name === 'did-turn-start' || msg.name === 'did-turn-end') return handleTurn(msg);
  if(msg.name!=='will-model-request'||!msg.hookId)return;
  if(msg.data?.phase!=='payload')return allow(msg.hookId);
  const sessionId=msg.data.sessionId;
  let submitted = false;
  stats.requests++;
  try{
    if(msg.data.route?.agentKind&&!['pi','claude-code','codex'].includes(msg.data.route.agentKind))return allow(msg.hookId);
    // With no defaultOn, Cindy sends payloads only for an explicit task
    // selection or a companion main-chat grant. Resolve the storage boundary.
    const target=await cindy.targets.resolve({session:sessionId});
    if(!target?.id||(target.kind!=='bot'&&(target.kind!=='task'||target.id!==sessionId)))return allow(msg.hookId);
    const request=msg.data.request;
    if(msg.data.retained?.length||JSON.stringify(request).length>950000){stats.state='oversized';return allow(msg.hookId);}
    const cfg=await settings();
    const runtime=await rpc('runtime/open',{ownerKey:cfg._nativeOwnerKey});
    const generation=runtime.component?.componentId+':'+runtime.component?.generation+':'+runtime.component?.runtimeId;
    if(runtimeGeneration!==generation){views.clear();clearContext();runtimeGeneration=generation;}
    stats.engineVersion=runtime.component?.version;
    stats.lastRollback=runtime.component?.lastRollback??null;
    const wireName=Array.isArray(request.messages)&&request.max_tokens?binding(request):undefined;
    const prior=views.get(sessionId);
    const pending=wireName&&prior?.target.kind===target.kind&&prior.target.id===target.id&&Date.now()-prior.created<60000&&identity(request.messages.slice(0,prior.count))===prior.prefix?prior.pending:undefined;
    if(prior)prior.pending=undefined;
    const id=crypto.randomUUID(),text=JSON.stringify({sessionId,target:{kind:target.kind,id:target.id},wireName,request,pending});
    for(let offset=0;offset<text.length;offset+=16000){
      if(Date.now()+40>=msg.deadline)throw Error('Deadline');
      await rpc('bridge/upload',{id,offset,text:text.slice(offset,offset+16000)});
    }
    if(Date.now()+40>=msg.deadline)throw Error('Deadline');
    const result=await rpc('bridge/prepare',{id});
    stats.received++;stats.format=result.receipt.format;stats.messageCount=result.receipt.messageCount;
    stats.state=result.state;stats.blocks=result.blocks??0;
    stats.ranges=(result.ranges??[]).map(({startRef,endRef,count})=>({startRef,endRef,count}));
    if (result.request) {
      if(Date.now()+20>=msg.deadline)throw Error('Deadline');
      views.set(sessionId,{target:{kind:target.kind,id:target.id},count:request.messages.length,prefix:identity(request.messages),created:Date.now()});
      // This diagnostic contains only the native apply flag/count, no summary text.
      if(result.outcome){try{const outcome=JSON.parse(result.outcome.content[0].text);stats.lastApplied=outcome.outcome==='applied';}catch{stats.lastApplied=false;}}
      stats.transforms++;
    }
    const verdict = result.request
      ? cindy.send({type:'event-verdict',hookId:msg.hookId,action:'transform',request:result.request})
      : allow(msg.hookId);
    submitted = true;
    void Promise.resolve(verdict).then(
      () => rememberResult(sessionId, target, result),
      () => rememberContext(sessionId),
    );
    return verdict;
  }catch{stats.errors++;stats.state='bypassed';return allow(msg.hookId);}
  finally { if (!submitted) rememberContext(sessionId); }
}
cindy.onHostMessage(msg=>{
  if (msg.type === 'ui-consumers' && cindy.ui) return syncStatusConsumers(msg.consumers);
  if (msg.type === 'host-context-changed') return setStatusLocale(msg.context);
  if(msg.type==='event'&&msg.name==='node-notification'&&msg.method==='component-progress'){
    if(maintenance.active&&['validating','probing','preparing-state','activating','rolling-back','failed'].includes(msg.params?.phase)){
      maintenance.phase=msg.params.phase;publishMaintenance();
    }
    return;
  }
  if(maintenance.active&&msg.type==='event'&&msg.name==='will-model-request'&&msg.hookId)return allow(msg.hookId);
  const next=queue.then(()=>handle(msg));queue=next.catch(()=>{});return next;
});
if (cindy.ui) {
  void cindy.ping().then(reply => {
    if (!statusConsumers) syncStatusConsumers(reply.nativeUiConsumers);
  }).catch(() => {});
  void cindy.request({ kind: 'app-context' }).then(reply => setStatusLocale(reply.context)).catch(() => {});
}

async function maintenanceRpc(method,params={}){
  const reply=await cindy.node.request({method,params,timeoutMs:60000,maxTotalMs:180000});
  if(!reply.ok)throw Error('COMPONENT_WORKER_UNAVAILABLE');return reply.result;
}
async function maintain(data){
  if(maintenanceResults.has(data.reqId)){
    channel.postMessage({from:'brain',reqId:data.reqId,...maintenanceResults.get(data.reqId)});return;
  }
  if(maintenance.active){publishMaintenance(data.reqId);return;}
  maintenance={...maintenance,active:true,phase:'opening',error:null};publishMaintenance();
  try{
    // Existing payload processing drains first. New payloads bypass immediately
    // while explicit maintenance owns the engine; no chat enters a half-switch.
    await queue;
    const cfg=await settings();
    const runtime=await maintenanceRpc('runtime/open',{ownerKey:cfg._nativeOwnerKey});
    maintenance.component=runtime.component;
    maintenance.phase='idle';
    try{
      if(data.type==='update-component'){
        const result=await maintenanceRpc('component/activate-bundled',{tag:data.id});
        if(result.state!=='activated'&&result.state!=='current')throw Error(result.error);
        views.clear();
        clearContext();
        runtimeGeneration=undefined;
        maintenance.phase='updated';
      }
      if(data.type==='rollback-component'){
        views.clear();
        clearContext();
        runtimeGeneration=undefined;
        await maintenanceRpc('component/rollback',{id:data.id});
      }
      if(data.type==='remove-component'){
        await maintenanceRpc('component/remove',{id:data.id});
        maintenance.phase='removed';
      }
    }catch{
      maintenance.error='COMPONENT_OPERATION_FAILED';
    }
    maintenance.component=await maintenanceRpc('component/status');
    maintenance.versions=await maintenanceRpc('component/versions');
    stats.engineVersion=maintenance.component.version;
    stats.lastRollback=maintenance.component.lastRollback;
  }catch{
    maintenance.phase='failed';maintenance.error='COMPONENT_WORKER_UNAVAILABLE';maintenance.component=null;maintenance.versions=[];
  }finally{
    maintenance.active=false;
    const result={ok:!maintenance.error,type:'maintenance-state',maintenance:{...maintenance}};
    maintenanceResults.set(data.reqId,result);
    if(maintenanceResults.size>64)maintenanceResults.delete(maintenanceResults.keys().next().value);
    channel.postMessage({from:'brain',reqId:data.reqId,...result});
  }
}

const pendingChecks = new Set();
const stableTag = /^v(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/;

channel.onmessage = async ({ data }) => {
  if (data?.from !== 'settings' || typeof data.reqId !== 'string') return;
  if(['rollback-component','remove-component'].includes(data.type)&&
    (typeof data.id!=='string'||!/^[a-f0-9]{64}$/.test(data.id)))return;
  if(data.type==='update-component'&&(typeof data.id!=='string'||!stableTag.test(data.id)))return;
  if(['maintenance-status','update-component','rollback-component','remove-component'].includes(data.type))return maintain(data);
  if (data.type === 'status') {
    channel.postMessage({ from: 'brain', reqId: data.reqId, ok: true, stats: { ...stats } });
    return;
  }
  if (data.type !== 'check-upstream') return;
  if (pendingChecks.has(data.reqId)) return;
  pendingChecks.add(data.reqId);
  const respond = result => channel.postMessage({ from: 'brain', reqId: data.reqId, ...result });
  try {
    const reply = await cindy.fetch({
      url: 'https://api.github.com/repos/ranxianglei/billion-context/releases/latest',
      headers: { Accept: 'application/vnd.github+json' },
      timeoutMs: 10000,
    });
    if (!reply.ok || reply.status !== 200) throw new Error('GitHub HTTP ' + (reply.status ?? 'unknown'));
    const release = JSON.parse(reply.body);
    if (release.draft || release.prerelease || !stableTag.test(release.tag_name)) {
      throw new Error('Expected an official stable release');
    }
    const { version: activeVersion, bundledVersion } = maintenance.component ?? {};
    const latest = release.tag_name.slice(1).split('.').map(BigInt);
    const active = activeVersion?.split('.').map(BigInt);
    const differing = active ? latest.findIndex((part, index) => part !== active[index]) : -1;
    const updateAvailable = differing >= 0 && latest[differing] > active[differing];
    respond({ ok: true, tag: release.tag_name, updateAvailable,
      installable: updateAvailable && release.tag_name === 'v' + bundledVersion });
  } catch (error) {
    respond({ ok: false, error: String(error?.message || error) });
  } finally {
    pendingChecks.delete(data.reqId);
  }
};
