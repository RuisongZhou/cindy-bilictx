import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { setImmediate as tick } from 'node:timers/promises';
import { createHost, startWorker, payloadEvent } from './harness.mjs';
import { compressionTuning, textConversation } from './fixtures.mjs';

const sessionId = 'canonical';
const bot = { kind:'bot', id:'fixture-bot' };
const gateway = { name:'mcp__cindy__ghost_call', input_schema:{ type:'object', properties:{ ghost_id:{type:'string'}, tool:{type:'string'} } } };
const prompts = [
  'CRITICAL: Respond with TEXT ONLY.\nYour task is to create a detailed summary of the conversation so far, paying close attention to the user\'s requests.',
  'Respond with plain text only: an <analysis> block followed by a <summary> block.',
];
const tool = (name, args={}) => ({ type:'tool-call', tool:name, callId:randomUUID(), args:{...args, session_context:{session_id:sessionId}} });
const parse = reply => JSON.parse(reply.result.content[0].text);
async function call(host, name, args) {
  const msg = tool(name, args);
  return (await host.emit(msg)).find(reply => reply.callId === msg.callId);
}

// Runs the real bundled engine in a private temporary directory.
function realEngine(t) {
  const directory = fs.mkdtempSync(path.join(tmpdir(),'billion-candy-compaction-'));
  const config = path.join(directory,'config');
  fs.mkdirSync(path.join(config,'billion-candy'),{recursive:true});
  fs.writeFileSync(path.join(config,'billion-candy/compress.jsonc'),JSON.stringify(compressionTuning));
  const worker = startWorker({PATH:process.env.PATH,HOME:directory,XDG_CONFIG_HOME:config,BILLION_CANDY_TEST_ROOT:path.join(directory,'data')});
  t.after(async () => { await worker.stop(); fs.rmSync(directory,{recursive:true,force:true}); });
  const host = createHost({worker,resolveSession:()=>bot});
  const send = async request => {
    const event = payloadEvent(sessionId,request,{deadlineMs:5000});
    event.data.route = {agentKind:'claude-code'};
    const [verdict] = await host.emit(event);
    return {verdict, prepared:host.nodeReplies.filter(r=>r.method==='bridge/prepare').at(-1).reply.result};
  };
  return {host,send};
}

// Claude Code sends its last message as a cached text block, then as a plain
// string once another message follows. Both forms are the same history.
test('moving the Claude cache marker keeps the Bili session and its folds', async t => {
  const {host,send} = realEngine(t);
  const base = textConversation().messages;
  const request = messages => ({...textConversation(),tools:[gateway],messages:messages.map((message,i) =>
    i === messages.length-1 && typeof message.content === 'string'
      ? {...message,content:[{type:'text',text:message.content,cache_control:{type:'ephemeral'}}]} : message)});
  const reminder = {role:'system',content:'<total_tokens>1000 tokens left</total_tokens>'};
  const first = await send(request([...base,reminder]));
  const history = [...base,reminder,{role:'assistant',content:'Done'},{role:'user',content:'Continue'}];
  const offered = await send(request(history));
  assert.equal(offered.prepared.nativeSessionId,first.prepared.nativeSessionId);
  const [range] = offered.prepared.ranges;
  await call(host,'compress',{content:JSON.stringify([{startId:range.startRef,endId:range.endRef,summary:'CACHED_FOLD Synthetic modules were reviewed and their checks passed. Continue from the latest exchange.'}])});
  const next = [...history,{role:'assistant',content:'Queued'},{role:'user',content:'Next step'}];
  const folded = await send(request(next));
  assert.equal(folded.prepared.nativeSessionId,first.prepared.nativeSessionId);
  assert.match(JSON.stringify(folded.verdict.request),/CACHED_FOLD/);
  // A real edit of the same message still starts a new Bili session.
  const edited = next.map((message,i) => i === history.length-1 ? {...message,content:'Different'} : message);
  assert.notEqual((await send(request(edited))).prepared.nativeSessionId,first.prepared.nativeSessionId);
});

// Real engine: both manual and automatic requests must keep earlier folds.
for (const prompt of prompts) test('a summary request reuses folds without Bili instructions: ' + prompt.slice(0,24), async t => {
  const {host,send} = realEngine(t);
  const raw = {...textConversation(),tools:[gateway]};
  const summary = {...raw,messages:[...raw.messages,{role:'user',content:[{type:'text',text:prompt}]}]};

  // Nothing has been folded, so the original request is the only safe view.
  const first = await send(raw);
  assert.equal((await send(summary)).verdict.action,'allow');
  const offered = await send(raw);
  assert.equal(offered.prepared.nativeSessionId,first.prepared.nativeSessionId);
  const [range] = offered.prepared.ranges;
  await call(host,'compress',{content:JSON.stringify([{startId:range.startRef,endId:range.endRef,summary:'KEPT_FOLD Synthetic modules were reviewed and their checks passed. Continue from the latest exchange.'}])});
  const next = {...raw,messages:[...raw.messages,{role:'user',content:'Continue'}]};
  const folded = await send(next);
  assert.match(JSON.stringify(folded.verdict.request),/KEPT_FOLD/);

  const compact = {...next,messages:[...next.messages,{role:'assistant',content:'Done'},{role:'user',content:[{type:'text',text:prompt}]}]};
  // Claude Code appends the prompt to a trailing user message when there is one.
  const merged = {...next,messages:[...next.messages.slice(0,-1),{role:'user',content:[{type:'text',text:'Continue'},{type:'text',text:prompt}]}]};
  for (const request of [compact,{...compact,tools:undefined},merged]) {
    const {verdict,prepared} = await send(request);
    assert.equal(verdict.action,'transform');
    const body = JSON.stringify(verdict.request);
    assert.match(body,/KEPT_FOLD/);
    assert(!body.includes(raw.messages[1].content));
    assert.notEqual(prepared.nudgeOutcome,'injected');
    assert.doesNotMatch(body,/Cindy transport|mcp__bili__compress/);
    assert.match(JSON.stringify(verdict.request.messages.at(-1)),new RegExp(prompt.slice(-30).replace(/[<>.]/g,'.')));
    assert.deepEqual(verdict.request.tools,request.tools);
    assert.equal((await call(host,'compress',{content:'[]'})).result.status,'unavailable');
  }

  // A failed or cancelled compaction leaves the earlier folds in place.
  const resumed = await send({...next,messages:[...next.messages,{role:'assistant',content:'Done'},{role:'user',content:'Next step'}]});
  assert.equal(resumed.prepared.nativeSessionId,folded.prepared.nativeSessionId);
  assert.match(JSON.stringify(resumed.verdict.request),/KEPT_FOLD/);
  assert.match(JSON.stringify(resumed.verdict.request.system),/Cindy transport/);

  // After success the history is new, and old folds must not leak into it.
  const after = await send({...raw,messages:[{role:'user',content:'Summary of earlier work.'}]});
  assert.notEqual(after.prepared.nativeSessionId,folded.prepared.nativeSessionId);
  assert.doesNotMatch(JSON.stringify(after.verdict.request),/KEPT_FOLD/);
});

function fixture({harness='codex', control=()=>({}), resolveSession=()=>bot, tools=['get_session_runtime','control_session'], messages=[], ...options}={}) {
  const calls = [];
  const runtime = {ok:true,session_id:sessionId,phase:'completed',active:false,context_tokens:150000,
    effective:{harness,model:'fixture'},started_at:new Date(Date.now()-5000).toISOString()};
  const host = createHost({resolveSession,
    capabilities:async()=>({ok:true,hostTools:[{group:'control',server:'cindy_helper',available:true,tools}]}),
    chatHistory:async(server,name,args)=>{
      if (name==='get_chat_history') return {structuredContent:{ok:true,messages}};
      if (name==='get_session_runtime') return {structuredContent:{...runtime}};
      assert.equal(server,'cindy_helper');
      assert.equal(name,'control_session');
      calls.push(JSON.parse(JSON.stringify(args)));
      const result = await control();
      return result.isError ? result : {content:[{type:'text',text:JSON.stringify({ok:true,session_id:sessionId,action:'compact',result:{status:'requested',...result}})}]};
    },...options});
  const state = async () => parse(await call(host,'read_turn_usage',{view:'context'})).compaction;
  return {host,calls,runtime,state,compact:async()=>parse(await call(host,'compact_context')).compaction};
}
const failure = errorCode => ({isError:true,content:[{type:'text',text:JSON.stringify({ok:false,errorCode})}]});

test('compaction requests bypass the payload queue, run once and reject stale summaries', async t => {
  t.mock.timers.enable({apis:['setTimeout']});
  const finished = Promise.withResolvers();
  const uploads = [];
  const request = {model:'fixture',max_tokens:400,messages:[{role:'user',content:'synthetic'}],tools:[gateway]};
  const worker = {async request(method,params) {
    if (method==='bridge/upload') uploads.push(JSON.parse(params.text));
    return {result:method==='bridge/prepare' ? {receipt:{format:'anthropic'},request,nativeSessionId:'fixture',processingMs:1,
      context:{windowTokens:40,windowLimit:100,compressedTokens:0}} : {}};
  }};
  const {host,calls,compact,state} = fixture({worker,control:()=>finished.promise,contextStatus:true});
  await tick();
  await host.emit(payloadEvent(sessionId,request));
  assert.equal((await state()).state,'idle');
  assert.equal((await call(host,'compress',{content:'[]'})).result.status,'pending');

  const pending = compact();
  await tick();
  assert.equal(host.contributions.get(sessionId).title,'上下文 · 压缩中…');
  // The engine cannot finish until its own model request gets a verdict.
  assert.equal((await host.emit(payloadEvent(sessionId,request)))[0].action,'transform');
  assert.equal(uploads.at(-1).compaction,true);
  assert.equal(uploads.at(-1).pending,undefined);
  assert.equal((await call(host,'compress',{content:'[]'})).result.status,'unavailable');
  t.mock.timers.tick(1000);
  assert.equal((await pending).state,'running');
  assert.equal((await compact()).state,'running');
  assert.deepEqual(calls,[{session_id:sessionId,action:'compact'}]);

  finished.resolve({tokensBefore:150000,estimatedTokensAfter:18000});
  await tick();
  const done = await state();
  assert.deepEqual([done.state,done.before,done.after],['completed',150000,18000]);
  const details = parse(await call(host,'read_turn_usage',{view:'context'}));
  assert.equal(details.context,undefined);
  assert.equal(details.compression.reason,'compacted');
  await host.emit(payloadEvent(sessionId,request));
  assert.equal(uploads.at(-1).compaction,false);
  assert.equal(parse(await call(host,'read_turn_usage',{view:'context'})).context.used,40);
});

test('failures keep their meaning and never resend the request', async () => {
  for (const [control,state,reason] of [
    [()=>({noop:true}),'noop',undefined],
    [()=>failure('UNSUPPORTED_CAPABILITY'),'failed','unsupported'],
    [()=>failure('SESSION_RUNNING'),'failed','busy'],
    [()=>failure('COMPACT_FAILED'),'failed','rejected'],
    [()=>({isError:true,content:[{type:'text',text:'plain text'}]}),'failed','rejected'],
  ]) {
    const {calls,compact} = fixture({control});
    const result = await compact();
    assert.deepEqual([result.state,result.reason],[state,reason]);
    assert.equal(calls.length,1);
  }
  const busy = fixture();
  busy.runtime.active = true;
  assert.deepEqual([(await busy.compact()).reason,busy.calls.length],['busy',0]);
  const old = fixture({tools:['get_session_runtime']});
  assert.equal((await old.state()),undefined);
  assert.deepEqual([(await old.compact()).reason,old.calls.length],['unsupported',0]);
  const task = fixture({resolveSession:id=>({kind:'task',id})});
  assert.deepEqual([(await task.compact()).reason,task.calls.length],['unavailable',0]);
});

for (const [name,after,phase,expected] of [
  ['a lower reading confirms the result',21000,'completed','completed'],
  ['an unchanged reading does not claim success',150000,'completed','ended'],
  ['an engine error is reported',150000,'error','failed'],
]) test('Claude Code acceptance is not completion: ' + name, async t => {
  t.mock.timers.enable({apis:['setTimeout']});
  const f = fixture({harness:'claude-code'});
  const pending = f.compact();
  await tick();
  Object.assign(f.runtime,{active:true,phase:'running'});
  t.mock.timers.tick(1000);
  assert.equal((await pending).state,'running');
  t.mock.timers.tick(1000);
  await tick();
  Object.assign(f.runtime,{active:false,phase,context_tokens:after});
  t.mock.timers.tick(2000);
  await tick();
  const result = await f.state();
  assert.equal(result.state,expected);
  assert.equal(result.after,undefined,'the first reading leaves out the system prompt and tools');
  assert.equal(f.calls.length,1);
});

test('a message waiting behind a Claude Code compaction does not extend it', async t => {
  t.mock.timers.enable({apis:['setTimeout']});
  const at = ms => new Date(Date.now()+ms).toISOString();
  const messages = [{id:'u',clientId:'u',sessionId,role:'user',createdAt:at(-5000)}];
  const {runtime,state,compact} = fixture({harness:'claude-code',messages});
  const pending = compact();
  await tick();
  Object.assign(runtime,{active:true,phase:'running',started_at:at(0)});
  t.mock.timers.tick(1000);
  assert.equal((await pending).state,'running');
  t.mock.timers.tick(1000);
  await tick();
  messages.unshift({id:'u2',clientId:'u2',sessionId,role:'user',createdAt:at(3000)});
  Object.assign(runtime,{started_at:at(3000),context_tokens:21000});
  t.mock.timers.tick(2000);
  await tick();
  assert.equal((await state()).state,'completed');
});

test('a lost host reply stays unconfirmed', async t => {
  t.mock.timers.enable({apis:['setTimeout']});
  const f = fixture({control:()=>{ throw Error('disconnected'); }});
  const pending = f.compact();
  await tick();
  t.mock.timers.tick(1000);
  assert.equal((await pending).state,'running');
  for (let i=0;i<6;i++) { t.mock.timers.tick(2000); await tick(); }
  assert.equal((await f.state()).state,'unconfirmed');
  assert.equal(f.calls.length,1);
});

for (const locale of ['zh-CN','en']) test('the popover compacts only after confirmation, ' + locale, async () => {
  const html = fs.readFileSync(new URL('../plugin/ui/usage.html',import.meta.url),'utf8');
  const script = html.split('<script type="module">')[1].split('</script>')[0].replace(/import .*?;/,'');
  const nodes = new Map();
  const document = {documentElement:{style:{}},getElementById(id) {
    if (!nodes.has(id)) nodes.set(id,{style:{},dataset:{},setAttribute(){},replaceChildren(){},focus(){},addEventListener(event,fn){this[event]=fn;}});
    return nodes.get(id);
  }};
  const node = id => document.getElementById(id);
  let instance, refresh, compaction = {state:'idle',busy:false}, reply = {state:'completed',before:150000,after:18000}, lost = false;
  const calls = [];
  class App {
    constructor(){instance=this;}
    async connect(){}
    getHostContext(){return {locale,cindy:{input:{view:'context'}}};}
    async callServerTool({name}) {
      calls.push(name);
      if (name==='compact_context') {
        if (lost) throw Error('timeout');
        compaction = reply;
        return {structuredContent:{compaction}};
      }
      return {structuredContent:{context:{source:'cindy',used:150000},compaction}};
    }
  }
  const compacted = () => calls.filter(name=>name==='compact_context').length;
  try {
    await vm.runInNewContext('(async()=>{'+script+'})()',{App,document,AbortController,clearTimeout(){},setTimeout:fn=>{refresh=fn;}});
    await tick();
    assert.equal(node('compact').hidden,false);
    node('compact-button').click();
    assert.equal(node('compact-confirm').hidden,false);
    assert.match(node('compact-explanation').textContent,/150K tok/);
    node('compact-cancel').click();
    assert.equal(node('compact-confirm').hidden,true);
    assert.equal(compacted(),0);

    node('compact-button').click();
    node('compact-confirm-button').click();
    node('compact-confirm-button').click();
    assert.equal(node('compact-button').disabled,true);
    await tick();
    assert.equal(compacted(),1);
    assert.match(node('compact-status').textContent,/150K → 18K tok/);
    assert.equal(node('compact-status').dataset.state,'success');

    compaction = {state:'idle',busy:true};
    await refresh();
    assert.equal(node('compact-button').disabled,true);
    compaction = {state:'idle',busy:false};
    await refresh();
    lost = true;
    node('compact-button').click();
    node('compact-confirm-button').click();
    await tick();
    assert.equal(compacted(),2);
    assert.equal(node('compact-status').dataset.state,'warning');
    compaction = undefined;
    await refresh();
    assert.equal(node('compact').hidden,true);
  } finally { await instance?.onteardown(); }
});
