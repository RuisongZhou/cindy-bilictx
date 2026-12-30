'use strict';

// The locked Bili component behind Cindy's bridge. Requests, aliases, folds and
// retrieval keep Bili's own formats; nothing here is shared with the local engine.
const fs=require('node:fs');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const {atomic,digest:hash,read}=require('./component-store.cjs');
const {ghostTarget,wrapGhost,gatewayTool,gatewayGuide}=require('./gateway.cjs');
const {page,clip}=require('./page.cjs');
const {refTags,echoedTags}=require('./reply-tags.cjs');

// Set by the worker for its one account. Cindy names the namespace of this copy.
let context,namespace;
const usageOffers = new Map();
const scopeKey=(...args)=>context.scopeKey(...args);

// Verify against the current owner's on-disk bindings before asking Cindy
// for history. Neither a matching display name nor a bot directory entry suffices.
function boundCompanions(candidates) {
  if (!Array.isArray(candidates) || candidates.length > 100) return [];
  return candidates.filter(({sessionId,id}) => {
    if (typeof sessionId !== 'string' || !sessionId || typeof id !== 'string' || !id) return false;
    return ['responses','anthropic','openai','google'].some(format => {
      const key = scopeKey(sessionId,{kind:'bot',id},format);
      const anchor = read(path.join(context.manager.dataRoot,'anchors',key+'.json'));
      return !!anchor?.generation && Array.isArray(anchor.fingerprints);
    });
  }).map(item => item.sessionId);
}

async function settleUsage({sessionId, requestId, messageId, counts, price}) {
  const offer = usageOffers.get(sessionId);
  if (!offer || offer.requestId !== requestId || offer.epoch !== context.manager.epoch ||
      typeof messageId !== 'string' || !messageId || !counts) return false;
  usageOffers.delete(sessionId);
  const applied = await context.api.settleUsage(offer.binding,offer.format,hash(messageId),counts,price);
  if (applied) await context.api.flush();
  return applied;
}
// Claude Code turns its last string message into a cached text block, then back
// into a string on the next request. Fingerprint both as the same content.
function fingerprints(messages,blocks=true){return messages.map(({cache_control,...m})=>hash(JSON.stringify({...m,
  ...(Array.isArray(m.content)?{content:m.content.map(({cache_control,...part})=>part)}:
    blocks&&typeof m.content==='string'?{content:[{type:'text',text:m.content}]}:{})})));}
// Bili's proxy filters message tags that a model copies into its reply. This
// adapter only sees requests, so it keeps the tags out of the model's own
// replies: drop copies made earlier, and list the refs of replies at the start
// of the next user message. A model that never sees itself write a tag has
// nothing to imitate, and the refs stay available for choosing ranges. Bili may
// have folded an invented form already and must keep seeing the same text, so
// those are dropped from its output instead of its input.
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
  const target = ghostTarget(input, namespace);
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
// Bili puts its message ref between the role line and the original text.
const storedRefs=/^(\[(?:user|assistant|tool|system)[^\n]*\]\n)(?:<acp\b[^<>]*>m\d{5,}<\/acp>\n?)+/gm;
async function retrieve({sessionId,target,format,binding,tool,args}) {
  // Derive the engine session again instead of trusting the one passed in.
  const scope=scopeKey(sessionId,target,format);
  const generation=read(path.join(context.manager.dataRoot,'anchors',scope+'.json'))?.generation;
  if(!generation||binding!=='cindy-'+hash(JSON.stringify([scope,generation])))throw Error('Stale conversation binding');
  const run=async input=>{
    const reply=await context.api.rpc('tools/call',{name:tool,arguments:input},binding);
    const value=JSON.parse(reply.content[0].text);
    if(reply.isError||typeof value.result!=='string')throw Error('Native tool rejected');
    return value;
  };
  if(tool==='search_context') {
    return clip((await run({query:args.query,limit:args.limit})).result);
  }
  if(tool!=='decompress')throw Error('Unknown retrieval tool');
  // Bili writes long blocks to a file the model cannot reach. Always take the
  // file, read it here and return one page. This also leaves the block folded.
  const file=path.join(context.manager.dataRoot,'tmp','restore-'+randomUUID()+'.txt');
  try {
    const {outcome,result}=await run({blockId:args.blockId,full:true,toFile:file});
    if(result.includes('could not write export'))throw Error('Restore file unavailable');
    if(outcome==='failure'||!fs.existsSync(file))
      return {status:'not-found',message:'This conversation has no restorable block '+args.blockId+'. Use search_context to find the current block IDs.'};
    return {blockId:args.blockId,...page(fs.readFileSync(file,'utf8').replace(storedRefs,'$1'),args)};
  } finally {fs.rmSync(file,{force:true});}
}
async function prepare(id,{sessionId,target,wireName:offeredName,wireNamespace,wireCustom,wireToolSummary,deferredGateway,googleSdk,request,pending,compaction,contextLimit}) {
  const {api,manager,migration}=context;
  namespace=context.namespace;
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
  const guide=gatewayGuide({namespace,format:receipt.format,wireName,wireNamespace,wireCustom,wireToolSummary,deferredGateway,
    content:'<Bili ranges as a JSON string>'});
  const note=guide.inspect+
    'Cindy transport: all instructions to call compress refer only to this gateway. Use the already registered tool '+guide.tool+' with '+guide.args+' for native Bili compress.'+guide.alternative+' The current model writes the summary. This tool returns pending, not success; the next freshly authorized unchanged-history request commits it. Do not repeat a pending call. Two read-only tools use the same gateway, ghost_id and namespace, and answer immediately: tool:"search_context" with args:{query:"keywords"} finds folded parts of this conversation and their block IDs, and tool:"decompress" with args:{blockId:"b1"} returns the original text of one block in pages. When a summary lacks an exact detail you need, search first, then restore only that block. acp_status is not available through this adapter. This replaces every instruction to call acp_status before compressing: each request is prepared afresh, so the message refs visible in it are current, also after a model or engine switch. Choose ranges directly from those refs; a ref that does not resolve is rejected without changing the conversation. The <acp> tags are added to user messages automatically. A tag marked of="earlier reply" gives the ref of your reply before that message. Never write an <acp> element in a reply, in any form.'+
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
  atomic(file,{generation,fingerprints:prints,wireName,
    ...(responses && {cache:request.prompt_cache_key ? hash(JSON.stringify(request.prompt_cache_key)) : null})});
  if(manager.status().adapterVersion >= 6) {
    usageOffers.set(sessionId,{binding,format:receipt.format,requestId:id,epoch:manager.epoch});
    if(usageOffers.size>128)usageOffers.delete(usageOffers.keys().next().value);
    view.usageRequestId=id;
  }
  return {...view,...observed(view.blocks?'folded':'prepared',view.blocks),nativeSessionId:binding,outcome:outcome??null};
}
module.exports={
  bind(value) {context=value;},
  forget(sessionId) {usageOffers.delete(sessionId);},
  prepare,retrieve,settleUsage,boundCompanions,fingerprints,
};
