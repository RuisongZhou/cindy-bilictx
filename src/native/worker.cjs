// Private stdio service. Only browser-dispatched, freshly authorized bodies enter.
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const {createInterface}=require('node:readline');
const {ComponentManager}=require('./component-manager.cjs');
const {atomic,digest:hash,read}=require('./component-store.cjs');
const {readCompressionSettings}=require('./compression-config.cjs');
const {OwnerMigration,ownerKeyPattern}=require('./owner-migration.cjs');
const uploads=new Map();
const usageOffers = new Map();
function scopeKey(sessionId, target, format) {
  return hash(JSON.stringify(target.kind === 'bot'
    ? [lineage, target.id, sessionId, format]
    : {owner:lineage,kind:'task',sessionId,format}));
}

// Verify against the current owner's on-disk bindings before asking Cindy
// for history. Neither a matching display name nor a bot directory entry suffices.
function boundCompanions(candidates) {
  if (!Array.isArray(candidates) || candidates.length > 100) return [];
  return candidates.filter(({sessionId,id}) => {
    if (typeof sessionId !== 'string' || !sessionId || typeof id !== 'string' || !id) return false;
    return ['responses','anthropic','openai','google'].some(format => {
      const key = scopeKey(sessionId,{kind:'bot',id},format);
      const anchor = read(path.join(manager.dataRoot,'anchors',key+'.json'));
      return !!anchor?.generation && Array.isArray(anchor.fingerprints);
    });
  }).map(item => item.sessionId);
}

async function settleUsage({sessionId, requestId, messageId, counts, price}) {
  const offer = usageOffers.get(sessionId);
  if (!offer || offer.requestId !== requestId || offer.epoch !== manager.epoch ||
      typeof messageId !== 'string' || !messageId || !counts) return false;
  usageOffers.delete(sessionId);
  const applied = await api.settleUsage(offer.binding,offer.format,hash(messageId),counts,price);
  if (applied) await api.flush();
  return applied;
}
const initialHome=os.homedir();
const configDirectory=process.env.XDG_CONFIG_HOME||path.join(initialHome,'.config');
const originalDataRoot=process.env.BILLION_CANDY_TEST_ROOT||path.join(initialHome,'.local','share','billion-candy');
let owner,root,namespace,lineage,migration,api,manager,queue=Promise.resolve(),diagnosticQueue=Promise.resolve();
const progress=phase=>process.stdout.write(JSON.stringify({jsonrpc:'2.0',method:'component-progress',params:{phase}})+'\n');
// Claude Code turns its last string message into a cached text block, then back
// into a string on the next request. Fingerprint both as the same content.
function fingerprints(messages,blocks=true){return messages.map(({cache_control,...m})=>hash(JSON.stringify({...m,
  ...(Array.isArray(m.content)?{content:m.content.map(({cache_control,...part})=>part)}:
    blocks&&typeof m.content==='string'?{content:[{type:'text',text:m.content}]}:{})})));}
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
  return {compress:readCompressionSettings(configDirectory),storage:{unified:'legacy',sqliteAutoDownload:false},providers:{}};
}
function createManager(stateRoot,config) {
  return new ComponentManager({root:stateRoot,bundled:path.join(__dirname,'components/bundled'),
    runner:path.join(__dirname,'engine-runner.cjs'),config,onProgress:progress});
}
async function open(key, runtimeNamespace){
  selectOwner(key,runtimeNamespace);
  if(api)return {ready:true,component:manager.status()};
  // The owner key is held in Cindy's account-partitioned KV; never an account id.
  const config=runtimeConfig();
  fs.mkdirSync(originalDataRoot,{recursive:true,mode:0o700});
  migration.ensureRoot();
  for(const name of ['home','config','data','state','cache','tmp','anchors'])fs.mkdirSync(path.join(root,name),{recursive:true,mode:0o700});
  manager=createManager(root,config);
  await manager.open();
  api=Object.fromEntries(['receive','prepare','rpc','flush','settleUsage'].map(method=>[method,(...args)=>manager.call(method,...args)]));
  return {ready:true,component:manager.status()};
}

async function closeRuntime() {
  await manager?.close();
  api=manager=undefined;
}

async function transfer(method,{ownerKey,namespace:runtimeNamespace}) {
  selectOwner(ownerKey,runtimeNamespace);
  const status=migration.status();
  if(method==='runtime/migration-status')return status;
  if(method==='runtime/migration-export') {
    if(status==='exported')return status;
    if(status!=='export')throw Error('Migration source unavailable');
    await open(ownerKey,runtimeNamespace);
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
  });
  migration=undefined;
  await open(ownerKey,runtimeNamespace);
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
function ghostTarget(args) {
  return {ghost_id:'billion-candy',namespace,tool:'compress',args};
}
// Cindy can keep ghost_call behind its server's own call_tool. Both carry the
// same arguments, so a conversation may contain either form.
const wrapGhost = (tool, target) => tool === 'call_tool' ? { name: 'ghost_call', args: target } : target;
// Bili's proxy filters message tags that a model copies into its reply. This
// adapter only sees requests, so it keeps the tags out of the model's own
// replies: drop copies made earlier, and list the refs of replies at the start
// of the next user message. A model that never sees itself write a tag has
// nothing to imitate, and the refs stay available for choosing ranges.
const refTags=/^\s*(?:<acp\b[^<>]*>m\d{5,}<\/acp>\s*)+/;
// Models also invent forms Bili never renders, such as <acp ref="m00004" />.
// Bili may have folded such a reply already and must keep seeing the same
// text, so these are dropped from its output instead of its input.
const echoedTags=/^\s*(?:(?:<acp\b[^<>]*>m\d{5,}<\/acp>|<acp\s[^<>]*\bm\d{5,}\b[^<>]*(?:\/>|>\s*<\/acp>))\s*)+/;
function textSlots(message){
  if(typeof message?.content==='string')return [{get text(){return message.content;},set text(value){message.content=value;}}];
  const parts=Array.isArray(message?.content)?message.content:Array.isArray(message?.parts)?message.parts:[];
  return parts.filter(part=>typeof part?.text==='string');
}
const isReply=message=>message?.role==='assistant'||message?.role==='model';
function stripEchoedRefs(messages){
  for(const message of messages??[])if(isReply(message))
    for(const slot of textSlots(message))slot.text=slot.text.replace(refTags,'')||slot.text;
}
function moveReplyRefs(messages){
  let refs=[];
  for(const message of messages??[]){
    if(isReply(message))for(const slot of textSlots(message)){
      const tags=slot.text.match(refTags)?.[0]??'';
      if(tags.length===slot.text.length)continue;
      if(tags)refs.push(...tags.match(/<acp\b[^<>]*>m\d{5,}<\/acp>/g).map(tag=>tag.replace('<acp','<acp of="earlier reply"')));
      const text=slot.text.slice(tags.length);
      slot.text=text.replace(echoedTags,'')||text;
    }else if(message?.role==='user'&&refs.length){
      const slot=textSlots(message).find(part=>refTags.test(part.text));
      if(!slot)continue;
      slot.text=refs.join('\n')+'\n'+slot.text;refs=[];
    }
  }
}
function rename(body,from,to,unwrap,pi,gateway,original){
  for(const message of body.messages??[])for(const part of Array.isArray(message.content)?message.content:[]){
    if(part.type!=='tool_use'||part.name!==from)continue;
    const args=unwrap?(pi||gateway?unwrapCompression(part.input,pi,gateway):part.input?.args):part.input;
    if(args===undefined)continue;
    if(unwrap&&part.id!==undefined)original.set(part.id,part.input);
    const prior=!unwrap&&part.id!==undefined?original.get(part.id):undefined;
    const target=ghostTarget(args);
    part.name=to;
    part.input=unwrap?args:prior??(pi?{server:'cindy',tool:'ghost_call',args:target}:gateway?wrapGhost(gateway,target):{args});
  }
}
function renameResponses(body, gateway, unwrap, original) {
  const from = unwrap ? gateway : { name: 'mcp__bili__compress' };
  const to = unwrap ? { name: 'mcp__bili__compress' } : gateway;
  for (const item of body.input) {
    if (gateway.name === 'exec' && item?.type === 'custom_tool_call' && item.name === from.name &&
        item.namespace === from.namespace && typeof item.input === 'string' && item.call_id) {
      // Parse only the literal Cindy wrapper. Never evaluate historical JS.
      if (unwrap) {
        const args = compressionArguments(JSON.stringify({input:item.input}), true, 'exec');
        if (args === undefined) continue;
        original.set(item.call_id, item.input);
        item.input = args;
      } else {
        if (!original.has(item.call_id)) throw Error('Cannot restore Codex tool call');
        item.input = original.get(item.call_id);
      }
      item.name = to.name;
      if (to.namespace) item.namespace = to.namespace;
      else delete item.namespace;
      continue;
    }
    if (item?.type !== 'function_call' || item.name !== from.name || item.namespace !== from.namespace ||
      typeof item.arguments !== 'string') continue;
    const prior = !unwrap && item.call_id !== undefined ? original.get(item.call_id) : undefined;
    const args = prior ?? compressionArguments(item.arguments, unwrap, gateway.name);
    if (args === undefined) continue;
    if (unwrap && item.call_id !== undefined) original.set(item.call_id, item.arguments);
    item.name = to.name;
    if (to.namespace) item.namespace = to.namespace;
    else delete item.namespace;
    item.arguments = args;
  }
}
function unwrapCompression(input, pi, tool = 'ghost_call') {
  if (pi) {
    if (input?.server !== 'cindy') return;
    tool = input.tool;
    input = input.args;
  }
  if (tool === 'call_tool' && input?.name === 'ghost_call') input = input.args;
  else if (tool !== 'ghost_call') return;
  const target = input;
  if (target?.ghost_id === 'billion-candy' && target.tool === 'compress' &&
      (target.namespace == null || target.namespace === 'local' || target.namespace === namespace)) {
    return target.args ?? {};
  }
}
// Pi, Grok, Antigravity and Codex name the Cindy tool inside their arguments.
function gatewayTool(wireName) {
  if (/(?:^|_)ghost_call$/.test(wireName)) return 'ghost_call';
  if (/^(?:mcp__?cindy(?:_ghosts)?__?)?call_tool$/.test(wireName)) return 'call_tool';
}
function compressionArguments(raw, unwrap, wireName) {
  let input;
  try { input = JSON.parse(raw); } catch { return; }
  if (!input || typeof input !== 'object' || Array.isArray(input)) return;
  const pi = wireName === 'cindy_mcp_call_tool';
  const grok = wireName === 'use_tool';
  const codex = wireName === 'exec';
  let tool = gatewayTool(wireName);
  if (unwrap) {
    if (grok) {
      if (input.file !== undefined || input.tool_input_file !== undefined) return;
      tool = /^cindy__(\w+)$/.exec(input.tool_name)?.[1] ?? null;
    }
    if (codex) {
      const args = typeof input.input === 'string' && /^\s*text\(\s*await\s+tools\.mcp__cindy__(ghost_call|call_tool)\(\s*([\s\S]+?)\s*\)\s*\)\s*;?\s*$/.exec(input.input);
      if (!args) return;
      tool = args[1];
      try { input = JSON.parse(args[2]); } catch { return; }
    }
    return JSON.stringify(unwrapCompression(grok ? input.tool_input : input, pi, tool));
  }
  const target = ghostTarget(input);
  if (grok) return JSON.stringify({ tool_name: 'cindy__ghost_call', tool_input: target });
  if (codex) return JSON.stringify({ input: `text(await tools.mcp__cindy__ghost_call(${JSON.stringify(target)}));` });
  return JSON.stringify(pi ? { server: 'cindy', tool: 'ghost_call', args: target } : wrapGhost(tool, target));
}
function renameChat(body, wireName, unwrap, original) {
  const from = unwrap ? wireName : 'mcp__bili__compress';
  const to = unwrap ? 'mcp__bili__compress' : wireName;
  for (const message of body.messages) {
    for (const call of Array.isArray(message?.tool_calls) ? message.tool_calls : []) {
      if (call?.type !== 'function' || call.function?.name !== from) continue;
      const prior = !unwrap && call.id !== undefined ? original.get(call.id) : undefined;
      const args = prior ?? compressionArguments(call.function.arguments, unwrap, wireName);
      if (args === undefined) continue;
      if (unwrap && call.id !== undefined) original.set(call.id, call.function.arguments);
      call.function.name = to;
      call.function.arguments = args;
    }
  }
}
function rewriteGooglePairs(contents, from, to, argumentsFor) {
  const calls = [];
  for (const content of contents) {
    for (const part of content.parts ?? []) {
      const call = part.functionCall;
      if (call?.name === from) {
        const args = argumentsFor(call, part.thoughtSignature);
        calls.push({ id: call.id, rewritten: args !== undefined });
        if (args !== undefined) part.functionCall = { ...call, name: to, args };
      }
      const response = part.functionResponse;
      if (response?.name !== from) continue;
      const index = response.id === undefined ? (calls.length ? 0 : -1) : calls.findIndex(call => call.id === response.id);
      if (index >= 0 && calls.splice(index, 1)[0].rewritten) response.name = to;
    }
  }
}

function prepareGoogleCalls(body, wireName, pi, agy) {
  const original = [];
  rewriteGooglePairs(body.contents, wireName, 'mcp__bili__compress', (call, signature) => {
    const input = call.args;
    let target = input;
    let tool = gatewayTool(wireName);
    if (agy) {
      if (input?.ServerName !== 'cindy') return;
      tool = input.ToolName ?? null;
      target = input.Arguments;
      if (typeof target === 'string') {
        try { target = JSON.parse(target); } catch { return; }
      }
    }
    const args = unwrapCompression(target, pi, tool);
    if (args === undefined) return;
    original.push({ id: call.id, signature, normalized: JSON.stringify(args), input });
    return args;
  });
  return original;
}
// The Gemini SDK accepts a ContentUnion for systemInstruction: Content, a
// single Part, a Part[] or text, where list items may also be plain strings.
// Normalize it to the wire Content shape the native decoder reads.
function geminiSystemContent(instruction) {
  if (instruction === undefined || instruction === null) return undefined;
  const part = value => {
    if (typeof value === 'string') return { text: value };
    if (value && typeof value === 'object' && !Array.isArray(value) && !('parts' in value)) return value;
    throw Error('Unsupported Gemini system instruction');
  };
  if (Array.isArray(instruction)) return { parts: instruction.map(part) };
  if (instruction && typeof instruction === 'object' && 'parts' in instruction) {
    if (!Array.isArray(instruction.parts)) throw Error('Unsupported Gemini system instruction');
    return instruction;
  }
  return { parts: [part(instruction)] };
}
function geminiSdkWireRequest(request) {
  const { tools, systemInstruction, cachedContent, maxOutputTokens } = request.config;
  const system = geminiSystemContent(systemInstruction);
  return { model: request.model, contents: request.contents, tools, cachedContent, systemInstruction: system,
    generationConfig: { maxOutputTokens } };
}

function restoreGoogleCalls(body, wireName, original) {
  const name = 'mcp__bili__compress';
  rewriteGooglePairs(body.contents, name, wireName, (call, signature) => {
    const normalized = JSON.stringify(call.args ?? {});
    const index = original.findIndex(item => item.id === call.id && item.signature === signature && item.normalized === normalized);
    if (index < 0) throw Error('Cannot restore Gemini tool call');
    return original.splice(index, 1)[0].input;
  });
  if (body.contents.some(content => content.parts?.some(part => part.functionResponse?.name === name))) {
    throw Error('Cannot restore Gemini tool response');
  }
}
// Bili's own search and restore tools, limited to the conversation this request
// belongs to. Only these arguments pass: Bili's versions can also read other
// sessions, write to a chosen path and return image files.
const pageSize=10000, searchSize=8000, findLead=500;
// Bili puts its message ref between the role line and the original text.
const storedRefs=/^(\[(?:user|assistant|tool|system)[^\n]*\]\n)(?:<acp\b[^<>]*>m\d{5,}<\/acp>\n?)+/gm;
const splitsPair=(text,at)=>at>0&&at<text.length&&/[\ud800-\udbff]/.test(text[at-1])&&/[\udc00-\udfff]/.test(text[at]);
function page(text,{offset=0,find}) {
  let start=Math.min(offset,text.length);
  if(find!==undefined) {
    let hit=text.indexOf(find,start);
    if(hit<0) {
      const lower=text.toLowerCase();
      if(lower.length===text.length)hit=lower.indexOf(find.toLowerCase(),start);
    }
    if(hit<0)return {status:'not-found',totalChars:text.length,message:'That text does not occur in this block from the given offset. Check the wording, or omit find to read from the start.'};
    start=Math.max(start,hit-findLead);
  }
  if(splitsPair(text,start))start--;
  let end=Math.min(text.length,start+pageSize);
  if(splitsPair(text,end))end--;
  return {status:'ok',text:text.slice(start,end),offset:start,totalChars:text.length,...(end<text.length?{nextOffset:end}:{})};
}
async function retrieve({sessionId,target,format,binding,tool,args}) {
  if(typeof sessionId!=='string'||!sessionId||typeof target?.id!=='string'||!target.id||
    (target.kind!=='bot'&&(target.kind!=='task'||target.id!==sessionId)))throw Error('Invalid session binding');
  // Derive the engine session again instead of trusting the one passed in.
  const scope=scopeKey(sessionId,target,format);
  const generation=read(path.join(manager.dataRoot,'anchors',scope+'.json'))?.generation;
  if(!generation||binding!=='cindy-'+hash(JSON.stringify([scope,generation])))throw Error('Stale conversation binding');
  const run=async input=>{
    const reply=await api.rpc('tools/call',{name:tool,arguments:input},binding);
    const value=JSON.parse(reply.content[0].text);
    if(reply.isError||typeof value.result!=='string')throw Error('Native tool rejected');
    return value;
  };
  if(tool==='search_context') {
    const {result}=await run({query:args.query,limit:args.limit});
    const end=splitsPair(result,searchSize)?searchSize-1:searchSize;
    return {status:'ok',text:result.slice(0,end),...(result.length>end?{truncated:true}:{})};
  }
  if(tool!=='decompress')throw Error('Unknown retrieval tool');
  // Bili writes long blocks to a file the model cannot reach. Always take the
  // file, read it here and return one page. This also leaves the block folded.
  const file=path.join(manager.dataRoot,'tmp','restore-'+randomUUID()+'.txt');
  try {
    const {outcome,result}=await run({blockId:args.blockId,full:true,toFile:file});
    if(result.includes('could not write export'))throw Error('Restore file unavailable');
    if(outcome==='failure'||!fs.existsSync(file))
      return {status:'not-found',message:'This conversation has no restorable block '+args.blockId+'. Use search_context to find the current block IDs.'};
    return {blockId:args.blockId,...page(fs.readFileSync(file,'utf8').replace(storedRefs,'$1'),args)};
  } finally {fs.rmSync(file,{force:true});}
}
async function dispatch(method,params){
  if(method==='initialize')return {protocolVersion:'2024-11-05',capabilities:{tools:{}},serverInfo:{name:'billion-candy',version:__CANDY_PLUGIN_VERSION__}};
  if(method==='tools/list')return {tools:[]};
  if(method==='runtime/open')return open(params.ownerKey,params.namespace);
  if(method==='runtime/activity')return activity(params);
  if(method==='runtime/companion-usage')return companionUsage(params);
  if(['runtime/migration-status','runtime/migration-export','runtime/migration-import'].includes(method))return transfer(method,params);
  if(!api)throw Error('Runtime not open');
  if(['component/remove','component/activate-bundled','component/activate','component/rollback'].includes(method))migration.markUsed();
  // Settings can select the verified bundled release by tag. Component paths
  // stay private to the worker and are never supplied by the settings page.
  if(method==='component/status')return manager.status();
  if(method==='runtime/bound-companions')return boundCompanions(params.candidates);
  if(method==='runtime/settle-usage')return settleUsage(params);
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
  if(method==='bridge/retrieve')return retrieve(params);
  if(method!=='bridge/prepare')throw Error('Unknown method');
  const upload=uploads.get(params.id);uploads.delete(params.id);if(!upload)throw Error('Missing upload');
  const {sessionId,target,wireName:offeredName,wireNamespace,wireCustom,wireToolSummary,deferredGateway,googleSdk,request,pending,compaction,contextLimit}=JSON.parse(upload.text);
  if(typeof sessionId!=='string'||!sessionId||typeof target?.id!=='string'||!target.id||
    (target.kind!=='bot'&&(target.kind!=='task'||target.id!==sessionId)))throw Error('Invalid session binding');
  usageOffers.delete(sessionId);
  const startedAt = performance.now();
  const nativeRequest=googleSdk?geminiSdkWireRequest(request):request;
  const receipt=await api.receive({request:nativeRequest,estimateInput:true});
  const observed = (state, blocks) => ({receipt,state,blocks,processingMs:performance.now()-startedAt});
  const responses=receipt.format==='responses'&&receipt.canPrepareResponses===true;
  const chat=receipt.format==='openai'&&receipt.canPrepareOpenAIChat===true;
  const google=receipt.format==='google'&&receipt.canPrepareGoogle===true;
  if((receipt.format!=='anthropic'&&!responses&&!chat&&!google)||(!offeredName&&!compaction)||namespace===undefined)return observed('received',0);
  if(request.previous_response_id||request.conversation)return observed('received',0);
  // Older adapters would add a compression nudge to the harness's own summary
  // request. Leave that request untouched until the bundled one is activated.
  if(compaction&&!(manager.status().adapterVersion>=8))return observed('received',0);
  // Keep the existing canonical keys and store individually enabled tasks separately.
  const scope=scopeKey(sessionId,target,receipt.format);
  const file=path.join(manager.dataRoot,'anchors',scope+'.json');
  const conversation=google?request.contents:responses?request.input:undefined;
  const prints=conversation?conversation.map(item=>hash(JSON.stringify(item))):fingerprints(request.messages);
  const prior=read(file);
  // Anchors saved before 0.3.6 hashed string content as it was sent.
  const earlier=conversation?prints:fingerprints(request.messages,false);
  // Claude Code appends its summary prompt to a trailing user message. Compare
  // that message without the prompt so the folds before it still match.
  const last=compaction&&!conversation?request.messages.at(-1):undefined;
  const unprompted=Array.isArray(last?.content)&&last.content.length>1
    ?fingerprints([{...last,content:last.content.slice(0,-1)}])[0]:undefined;
  const same=prior?.fingerprints?.every((value,i)=>value===prints[i]||value===earlier[i]||
    (unprompted!==undefined&&i===prints.length-1&&value===unprompted));
  // A summary request may omit its tools. Its history still names the gateway
  // used when these messages were prepared.
  const wireName=offeredName??(receipt.format==='anthropic'?prior?.wireName:undefined);
  if(compaction&&(!same||!wireName))return observed('received',0);
  const generation=same?prior.generation:randomUUID();
  const binding='cindy-'+hash(JSON.stringify([scope,generation]));
  let outcome;
  // The persisted fingerprints already cover the whole offered prefix.
  // Check both its length and its exact engine binding before consuming it.
  if (same && pending?.binding === binding && pending.count === prior.fingerprints.length) {
    try {
      outcome = await api.rpc('tools/call',{name:'compress',arguments:{content:pending.content}},binding);
    } catch {
      outcome = {isError:true,content:[{type:'text',text:'Pending compression was discarded after the prepared view expired.'}]};
    }
  }
  const body=structuredClone(nativeRequest),pi=wireName==='cindy_mcp_call_tool',gateway=gatewayTool(wireName);
  const responseGateway={name:wireName,namespace:wireNamespace};
  const native=(await api.rpc('tools/list')).tools.find(t=>t.name==='compress');
  if(!native)return observed('disabled-by-bili',0);
  stripEchoedRefs(body.messages??body.input??body.contents);
  const agy=google&&wireName==='call_mcp_tool';
  const historicalCalls=new Map();
  let originalGoogleCalls;
  // Use the native declaration in the private prepare call. Declaring an MCP
  // server here makes Bili tell the model to call a nonexistent public tool.
  // Keep historical aliases internal and restore the original wire tools.
  if(google){
    body.tools=[{functionDeclarations:[{name:native.name,description:native.description,parametersJsonSchema:native.inputSchema}]}];
    originalGoogleCalls=prepareGoogleCalls(body,wireName,pi,agy);
  }else if(responses){
    body.tools=[{type:'function',name:native.name,description:native.description,parameters:native.inputSchema}];
    renameResponses(body,responseGateway,true,historicalCalls);
  }else if(chat){
    body.tools=[{type:'function',function:{name:native.name,description:native.description,parameters:native.inputSchema}}];
    renameChat(body,wireName,true,historicalCalls);
  }else{
    body.tools=[{name:native.name,description:native.description,input_schema:native.inputSchema}];
    rename(body,wireName,'mcp__bili__compress',true,pi,gateway,historicalCalls);
  }
  const example=ghostTarget({content:'<Bili ranges as a JSON string>'});
  const toolTarget='{ghost_id:"billion-candy",namespace:'+JSON.stringify(example.namespace)+',tool:"compress",args:{content:...}}';
  const grok=responses&&wireName==='use_tool';
  const codex=responses&&wireName==='exec';
  const execCall=tool=>'text(await tools.mcp__cindy__'+tool+'('+JSON.stringify(wrapGhost(tool,example))+'));';
  const execExample=execCall('ghost_call');
  const rawArgs=codex?(wireCustom?execExample:JSON.stringify({input:execExample})):grok?'{tool_name:"cindy__ghost_call",tool_input:'+toolTarget+'}':
    agy?'{ServerName:"cindy",ToolName:"ghost_call",Arguments:'+toolTarget+'}':
    pi?'{server:"cindy",tool:"ghost_call",args:'+toolTarget+'}':gateway==='call_tool'?'{name:"ghost_call",args:'+toolTarget+'}':gateway?toolTarget:'{args:{content:...}}';
  const args=google&&wireToolSummary?rawArgs.slice(0,-1)+',toolSummary:"Compact conversation"}':rawArgs;
  const inspect=codex&&wireCustom?'Check that tools.mcp__cindy__ghost_call is available in exec before submitting a summary. If unavailable, continue normally. Pass raw JavaScript to exec. ':
    deferredGateway?'First load the Cindy MCP gateway with ToolSearch using {query:"select:'+wireName+'"}. If it is unavailable, continue normally. ':
    grok?'First find the Cindy MCP gateway with search_tool using {query:"cindy__ghost_call"}. If it is unavailable, continue normally. ':
    pi?'First inspect cindy/ghost_call using cindy_mcp_list_tools with {server:"cindy",tool:"ghost_call"}. ':'';
  // These engines name the Cindy tool in their arguments, so the declared
  // tools alone cannot show which of the two forms this host offers.
  const alternative=codex?' If tools.mcp__cindy__ghost_call is missing but tools.mcp__cindy__call_tool is available, use '+execCall('call_tool')+' in exec instead.':
    pi||grok||agy?' If the Cindy server lists call_tool but not ghost_call, name call_tool instead and pass {name:"ghost_call",args:<the ghost_call arguments>}.':'';
  const note=inspect+
    'Cindy transport: all instructions to call compress refer only to this gateway. Use the already registered tool '+(wireNamespace?wireNamespace+'.':'')+wireName+' with '+args+' for native Bili compress.'+alternative+' The current model writes the summary. This tool returns pending, not success; the next freshly authorized unchanged-history request commits it. Do not repeat a pending call. Two read-only tools use the same gateway, ghost_id and namespace, and answer immediately: tool:"search_context" with args:{query:"keywords"} finds folded parts of this conversation and their block IDs, and tool:"decompress" with args:{blockId:"b1"} returns the original text of one block in pages. When a summary lacks an exact detail you need, search first, then restore only that block. acp_status is not available through this adapter. This replaces every instruction to call acp_status before compressing: each request is prepared afresh, so the message refs visible in it are current, also after a model or engine switch. Choose ranges directly from those refs; a ref that does not resolve is rejected without changing the conversation. The <acp> tags are added to user messages automatically. A tag marked of="earlier reply" gives the ref of your reply before that message. Never write an <acp> element in a reply, in any form.'+
    (outcome?'\nNative compression outcome: '+JSON.stringify(outcome):'');
  const transport=compaction?undefined:{tools:nativeRequest.tools,note};
  if(!compaction&&responses)body.instructions=[body.instructions,note].filter(Boolean).join('\n\n');
  if(!compaction&&chat)body.messages.unshift({role:'system',content:note});
  if(!compaction&&google)body.systemInstruction={...body.systemInstruction,parts:[...(body.systemInstruction?.parts??[]),{text:note}]};
  const label=typeof target.label==='string'?target.label.trim().slice(0,96):undefined;
  migration.markUsed();
  const view=await api.prepare({sessionId:binding,request:body,transport,label,format:receipt.format,compaction,contextLimit});
  // Older adapters fold against Bili's assumed 200K and report it as the window.
  if(view.context&&!(manager.status().adapterVersion>=9)&&manager.config?.compress?.modelContextLimit===undefined)
    view.context.windowLimit=contextLimit;
  // Without a fold there is nothing to preserve. Send the original request.
  if(compaction&&!view.blocks)return observed('received',0);
  if(google){
    restoreGoogleCalls(view.request,wireName,originalGoogleCalls);
    view.request={...request,contents:view.request.contents,...(googleSdk
      ? { config:{...request.config,systemInstruction:view.request.systemInstruction} }
      : { systemInstruction:view.request.systemInstruction })};
  }else if(responses){
    renameResponses(view.request,responseGateway,false,historicalCalls);
    view.request={...request,input:view.request.input};
    delete view.request.instructions;
  }else if(chat){
    renameChat(view.request,wireName,false,historicalCalls);
    view.request={...request,messages:view.request.messages};
  }else{
    view.request.tools=request.tools;
    rename(view.request,'mcp__bili__compress',wireName,false,pi,gateway,historicalCalls);
    if(!compaction)view.request.system=Array.isArray(view.request.system)?[...view.request.system,{type:'text',text:note}]:[{type:'text',text:view.request.system??''},{type:'text',text:note}];
  }
  moveReplyRefs(view.request.messages??view.request.input??view.request.contents);
  await api.flush();
  // The summary prompt is not part of the conversation. If the harness fails
  // or cancels, the next turn must still match the folds prepared before it.
  if(compaction)return {...view,...observed('folded',view.blocks),nativeSessionId:binding,outcome:null};
  atomic(file,{generation,fingerprints:prints,wireName});
  if(manager.status().adapterVersion >= 6) {
    usageOffers.set(sessionId,{binding,format:receipt.format,requestId:params.id,epoch:manager.epoch});
    if(usageOffers.size>128)usageOffers.delete(usageOffers.keys().next().value);
    view.usageRequestId=params.id;
  }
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
