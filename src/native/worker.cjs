// Private stdio service. Only browser-dispatched, freshly authorized bodies enter.
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {createInterface}=require('node:readline');
const {ComponentManager}=require('./component-manager.cjs');
const {atomic,digest:hash,read}=require('./component-store.cjs');
const {readCompressionSettings,nativeSettings}=require('./compression-config.cjs');
const {OwnerMigration,ownerKeyPattern}=require('./owner-migration.cjs');
const {EngineRouter}=require('./engine-router.cjs');
const {Isolate}=require('./isolate.cjs');
const bili=require('./bili-adapter.cjs');
const biliHandoff=require('./handoff.cjs');
const uploads=new Map();
function scopeKey(sessionId, target, format) {
  return hash(JSON.stringify(target.kind === 'bot'
    ? [lineage, target.id, sessionId, format]
    : {owner:lineage,kind:'task',sessionId,format}));
}

const initialHome=os.homedir();
const configDirectory=process.env.XDG_CONFIG_HOME||path.join(initialHome,'.config');
const originalDataRoot=process.env.BILLION_CANDY_TEST_ROOT||path.join(initialHome,'.local','share','billion-candy');
let owner,root,namespace,lineage,migration,api,manager,router,queue=Promise.resolve(),diagnosticQueue=Promise.resolve();
const progress=phase=>process.stdout.write(JSON.stringify({jsonrpc:'2.0',method:'component-progress',params:{phase}})+'\n');
function selectOwner(key,runtimeNamespace){
  if(!ownerKeyPattern.test(key??''))throw Error('Invalid private owner key');
  if(owner&&owner!==key)throw Error('Owner boundary changed');
  if(runtimeNamespace!==undefined) {
    if(runtimeNamespace!==null&&!/^[a-z0-9](?:[a-z0-9-]{0,126}[a-z0-9])?$/.test(runtimeNamespace))throw Error('Invalid plugin namespace');
    if(namespace!==undefined&&namespace!==runtimeNamespace)throw Error('Plugin boundary changed');
    namespace=runtimeNamespace;
  }
  owner=key;
  if(!migration||migration.namespace!==namespace){
    migration=new OwnerMigration({base:originalDataRoot,owner,nodeDirectory:__dirname,namespace});
    const imported=migration.importedReceipt();
    root=imported?migration.imported:migration.ownerRoot;
    lineage=imported?.sourceOwner??owner;
  }
}
function runtimeConfig() {
  return {compress:nativeSettings(readCompressionSettings(configDirectory)),storage:{unified:'legacy',sqliteAutoDownload:false},providers:{}};
}
function createManager(stateRoot,config) {
  return new ComponentManager({root:stateRoot,bundled:path.join(__dirname,'components/bundled'),
    runner:path.join(__dirname,'engine-runner.cjs'),config,onProgress:progress});
}
const localRunner=path.join(__dirname,'local-engine.cjs');
// The account, its private directory and the choice of engine. Neither engine
// has to start for this.
function openAccount({ownerKey,namespace:runtimeNamespace}) {
  selectOwner(ownerKey,runtimeNamespace);
  return router??=new EngineRouter({root,lineage,namespace:()=>namespace,runner:localRunner,scopeKey,createRoot,
    settings:()=>readCompressionSettings(configDirectory)});
}
// Nothing is written for an account before its configuration has been read.
function createRoot() {
  fs.mkdirSync(originalDataRoot,{recursive:true,mode:0o700});
  migration.ensureRoot();
}
async function openNative() {
  if(api)return;
  // The owner key is held in Cindy's account-partitioned KV; never an account id.
  const config=runtimeConfig();
  createRoot();
  for(const name of ['home','config','data','state','cache','tmp','anchors'])fs.mkdirSync(path.join(root,name),{recursive:true,mode:0o700});
  manager=createManager(root,config);
  await manager.open();
  api=Object.fromEntries(['receive','prepare','rpc','flush','settleUsage'].map(method=>[method,(...args)=>manager.call(method,...args)]));
  bili.bind({api,manager,scopeKey,get migration(){return migration;},get namespace(){return namespace;}});
}
function checkSession(sessionId,target) {
  if(typeof sessionId!=='string'||!sessionId||typeof target?.id!=='string'||!target.id||
    (target.kind!=='bot'&&(target.kind!=='task'||target.id!==sessionId)))throw Error('Invalid session binding');
}
async function open(params){
  const {session}=params;
  openAccount(params);
  if(session) {
    checkSession(session.sessionId,session.target);
    const {sessionId,target}=session;
    if(target.kind==='bot' && !router.selections[router.key(sessionId)] && (params.probeCompanion || params.firstEngine)) {
      // Older versions only persisted explicit choices. Keep known chats on
      // Bili even if their history was later rewound or pruned.
      const file=path.join(root,'activity','history.json');
      const saved=read(file);
      const known=fs.existsSync(file) && (saved?.schema!==1 || !Array.isArray(saved.sessions) ||
        saved.sessions.some(item=>item?.id===sessionId));
      if(!known && params.probeCompanion)return {needsHistory:true};
      if(!known && ['bili','local'].includes(params.firstEngine)) {
        if(await router.chooseFirst(sessionId,target,params.firstEngine))migration.markUsed();
      }
    }
    if(router.engineOf(session.sessionId,session.target)==='local') {
      await router.guard(session.sessionId,session.target,async()=>{});
      return {ready:true,engine:'local'};
    }
  }
  await openNative();
  return {ready:true,component:manager.status(),...(session&&{engine:'bili',fallback:router.entry(session.sessionId,session.target)?.fallback})};
}

async function closeRuntime() {
  await Promise.all([manager?.close(),router?.close()]);
  api=manager=router=undefined;
  bili.bind(undefined);
}

// Local folds move with the account only if they open as this format and name
// the account they are imported from.
async function verifyLocal(staged) {
  const directory=path.join(staged,'local','v1');
  if(!fs.existsSync(path.join(directory,'state.sqlite')))return;
  const engine=new Isolate(localRunner,{directory,lineage:read(path.join(staged,'migration.json'))?.sourceOwner,settings:{},check:true});
  try {await engine.ready;await engine.call('close');} finally {await engine.stop();}
}

async function transfer(method,{ownerKey,namespace:runtimeNamespace}) {
  selectOwner(ownerKey,runtimeNamespace);
  const status=migration.status();
  if(method==='runtime/migration-status')return status;
  if(method==='runtime/migration-export') {
    if(status==='exported')return status;
    if(status!=='export')throw Error('Migration source unavailable');
    await open({ownerKey,namespace:runtimeNamespace});
    await api.flush();
    await closeRuntime();
    return migration.prepare();
  }
  if(status==='imported')return status;
  if(status!=='import-ready')throw Error('Migration destination unavailable');
  const config=runtimeConfig();
  await closeRuntime();
  fs.mkdirSync(originalDataRoot,{recursive:true,mode:0o700});
  const result=await migration.import(async staged=>{
    const candidate=createManager(staged,config);
    try {await candidate.open({strict:true});}
    finally {await candidate.close();}
    await verifyLocal(staged);
  });
  migration=undefined;
  await open({ownerKey,namespace:runtimeNamespace});
  return result;
}

// This diagnostic snapshot survives plugin and engine upgrades. Keep it
// outside component checkpoints so rollback cannot rewind the counters.
function activity({ownerKey, namespace:runtimeNamespace, snapshot}) {
  selectOwner(ownerKey,runtimeNamespace);
  const dir = path.join(root,'activity');
  const file = path.join(dir,'history.json');
  const current = read(file);
  if (fs.existsSync(file) && current?.schema !== 1) throw Error('Unreadable activity history');
  if (!snapshot) return current ?? null;
  if (snapshot.schema !== 1 || !Array.isArray(snapshot.events) || snapshot.events.length > 100 ||
      !Array.isArray(snapshot.sessions) || snapshot.sessions.length > 128 ||
      !Number.isSafeInteger(snapshot.revision) || snapshot.revision !== (current?.revision ?? 0) + 1)
    throw Error('Stale activity snapshot');
  fs.mkdirSync(originalDataRoot,{recursive:true,mode:0o700});
  migration.ensureRoot();
  fs.mkdirSync(dir,{recursive:true,mode:0o700});
  atomic(file,snapshot);
  return snapshot.revision;
}

function companionUsage({ownerKey, namespace:runtimeNamespace, sessionId, sample}) {
  selectOwner(ownerKey,runtimeNamespace);
  if (typeof sessionId !== 'string' || !sessionId || sessionId.length > 256) throw Error('Invalid companion session');
  const directory = path.join(root, 'companion-usage');
  const file = path.join(directory, hash(sessionId) + '.json');
  const history = read(file) ?? { turns: 0, cacheTurns: 0, cacheInput: 0, cacheHits: 0, completeTurns: 0, total: 0 };
  if (!sample) return history.turns ? history : null;

  const fields = ['input', 'cached', 'created', 'output'];
  const measured = value => Number.isSafeInteger(value) && value >= 0;
  if (!fields.some(field => measured(sample[field]))) return history.turns ? history : null;
  if(namespace===null) {
    fs.mkdirSync(originalDataRoot,{recursive:true,mode:0o700});
    migration.ensureRoot();
  }
  migration.markUsed();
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
// The settings page names a chat that Cindy has already delivered requests for.
async function selectEngine(params) {
  const {sessionId,target,engine}=params;
  checkSession(sessionId,target);
  openAccount(params);
  try {
    let handoff=engine==='local'?router.entry(sessionId,target)?.handoff:undefined;
    if(engine==='local' && router.engineOf(sessionId,target)==='bili' && params.source) {
      try {
        await openNative();
        const {format,binding}=params.source;
        if(!binding)throw Error('Missing binding');
        handoff=biliHandoff.source(manager,scopeKey(sessionId,target,format),format,binding).marker;
      } catch {return {engine:'bili',error:'handoff'};}
    }
    await router.select(sessionId,target,engine,handoff);
    bili.forget(sessionId);
    migration.markUsed();
    return {engine:router.engineOf(sessionId,target),transferring:!!handoff};
  } catch(error) {return {engine:router.engineOf(sessionId,target),error:error.reason??'failed'};}
}
// Read only, and answered without starting Bili or creating any file.
async function engines(params) {
  const {sessionIds}=params, accounts=openAccount(params);
  const ids=Array.isArray(sessionIds)?sessionIds.filter(id=>typeof id==='string'&&id).slice(0,128):[];
  return {sessions:await accounts.describe(ids),overview:await accounts.read('overview')??null};
}
async function dispatch(method,params){
  if(method==='initialize')return {protocolVersion:'2024-11-05',capabilities:{tools:{}},serverInfo:{name:'billion-candy',version:__CANDY_PLUGIN_VERSION__}};
  if(method==='tools/list')return {tools:[]};
  if(method==='runtime/open')return open(params);
  if(method==='runtime/activity')return activity(params);
  if(method==='runtime/companion-usage')return companionUsage(params);
  if(['runtime/migration-status','runtime/migration-export','runtime/migration-import'].includes(method))return transfer(method,params);
  if(method==='runtime/select-engine')return selectEngine(params);
  if(method==='runtime/engines')return engines(params);
  if(!router)throw Error('Runtime not open');
  if(method.startsWith('bridge/'))return bridge(method,params);
  if(method==='runtime/settle-usage')return await router.settle(params)??(api?bili.settleUsage(params):false);
  if(!api)throw Error('Runtime not open');
  if(['component/remove','component/activate-bundled','component/activate','component/rollback'].includes(method))migration.markUsed();
  // Settings can select the verified bundled release by tag. Component paths
  // stay private to the worker and are never supplied by the settings page.
  if(method==='component/status')return manager.status();
  if(method==='runtime/bound-companions')return boundCompanions(params.candidates);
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
  throw Error('Unknown method');
}
// A chat counts as handled by this plugin if either engine has bound it.
async function boundCompanions(candidates) {
  const found=new Set(bili.boundCompanions(candidates));
  const rest=(Array.isArray(candidates)&&candidates.length<=100?candidates:[]).filter(({sessionId,id})=>
    typeof sessionId==='string'&&sessionId&&typeof id==='string'&&id&&!found.has(sessionId));
  const local=rest.length?await router.read('bound',rest.map(({sessionId,id})=>router.scopes(sessionId,{kind:'bot',id}))):undefined;
  rest.forEach(({sessionId},index)=>{if(local?.[index])found.add(sessionId);});
  return [...found];
}
// Both engines share the same bounded transport. A new item in a local
// patch can itself contain a multi-megabyte value. Bili returns a full copy.
const downloads=new Map();
const bridgeLimit=4_194_304+200_000;
async function answer(id,input) {
  const result=await prepareInput(id,input);
  const text=JSON.stringify(result);
  if(Buffer.byteLength(text)<=1_000_000)return result;
  if(text.length>bridgeLimit || downloads.size>=8){
    if(result.confirm)await router.cancel(id);
    return {engine:result.engine,receipt:result.receipt,state:'oversized',blocks:0,processingMs:result.processingMs};
  }
  const entry={text,offset:0};
  downloads.set(id,entry);
  setTimeout(()=>{if(downloads.get(id)===entry)downloads.delete(id);},5000).unref();
  return {paged:text.length};
}
async function bridge(method,params) {
  if(method==='bridge/upload'){
    for(const [key,value]of uploads)if(Date.now()-value.created>5000)uploads.delete(key);
    if(typeof params.id!=='string'||!Number.isInteger(params.offset)||params.offset<0||typeof params.text!=='string'||params.text.length>40000)throw Error('Invalid upload');
    if(params.offset===0&&uploads.size<8)uploads.set(params.id,{text:'',created:Date.now()});
    const upload=uploads.get(params.id);if(!upload||upload.text.length!==params.offset||upload.text.length+params.text.length>bridgeLimit)throw Error('Invalid upload sequence');
    upload.text+=params.text;return true;
  }
  if(method==='bridge/download'){
    const entry=downloads.get(params.id);
    if(!entry || entry.offset!==params.offset)throw Error('Invalid download sequence');
    // Even a fully escaped JSON string fits in one 1 MB stdout line.
    const part=entry.text.slice(entry.offset,entry.offset+150000);
    entry.offset+=part.length;
    if(entry.offset===entry.text.length)downloads.delete(params.id);
    return part;
  }
  if(method==='bridge/cancel'){
    uploads.delete(params.id);
    downloads.delete(params.id);
    return router.cancel(params.id);
  }
  if(method==='bridge/inspect') {
    checkSession(params.sessionId,params.target);
    return router.engineOf(params.sessionId,params.target)==='local'?router.inspect(params.content):{};
  }
  if(['bridge/submitted','bridge/confirm','bridge/retrieve'].includes(method)) {
    const {sessionId,target}=params;
    checkSession(sessionId,target);
    const local=router.engineOf(sessionId,target)==='local';
    if(method!=='bridge/retrieve') {
      if(!local)throw Error('Stale conversation binding');
      return method==='bridge/confirm'?router.confirm(sessionId,target,params):router.submitted(sessionId,target,params);
    }
    if(local)return router.retrieve(sessionId,target,params);
    if(!api)throw Error('Runtime not open');
    return bili.retrieve(params);
  }
  if(method!=='bridge/prepare')throw Error('Unknown method');
  const upload=uploads.get(params.id);uploads.delete(params.id);if(!upload)throw Error('Missing upload');
  return answer(params.id,JSON.parse(upload.text));
}
async function prepareInput(id,input) {
  const {sessionId,target}=input;
  checkSession(sessionId,target);
  bili.forget(sessionId);
  // One request belongs to one engine. A failure passes it through unchanged.
  if(router.engineOf(sessionId,target)==='local') {
    // Only the worker can attach a transfer. A side request must not consume
    // it. A failed mapping of a matching prefix returns to native compression.
    delete input.handoff;
    const marker=router.entry(sessionId,target)?.handoff;
    if(marker && marker.format===input.format && input.wireName && !input.compaction) {
      await openNative();
      try {input.handoff=biliHandoff.match(manager,scopeKey(sessionId,target,input.format),marker,input,bili.fingerprints);}
      catch {
        // A changed or unreadable store is not a safe fallback. Keep the
        // local engine, without passing unverified summaries to either path.
        router.save(sessionId,target,{engine:'local',handoffSkipped:true});
      }
    }
    const result=await router.prepare(id,sessionId,input);
    if(result.handoffRefused) {
      router.save(sessionId,target,{engine:'bili',fallback:{reason:'handoff',at:Date.now()}});
      return {...await bili.prepare(id,input),handoffFallback:true};
    }
    if(!result.patch)return result;
    migration.markUsed();
    return result;
  }
  if(!api)throw Error('Runtime not open');
  return bili.prepare(id,input);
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
