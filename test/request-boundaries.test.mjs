import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createHost, payloadEvent } from './harness.mjs';

const bot = { kind:'bot', id:'fixture-bot' };
const sessionId = 'canonical';
const turn = (name, usage) => ({ type:'event', name:'did-turn-' + name, data:{ sessionId, usage } });
const request = { model:'fixture', max_tokens:400, messages:[{ role:'user', content:'synthetic' }],
  tools:[{ name:'mcp__cindy__ghost_call', input_schema:{ properties:{ ghost_id:{}, tool:{} } } }] };
const event = (body=request) => payloadEvent(sessionId, body);
const tool = (tool, args={}) => ({ type:'tool-call', tool, callId:randomUUID(), args:{...args, session_context:{session_id:sessionId}} });
async function read(host, view='history') {
  const msg = tool('read_turn_usage', {view});
  const replies = await host.emit(msg);
  return JSON.parse(replies.find(reply => reply.callId === msg.callId).result.content[0].text);
}
const usage = { inputTokens:100, cacheReadTokens:50, outputTokens:10 };
const page = { structuredContent:{ ok:true, messages:[{ sessionId, role:'assistant', id:'old',
  agentMeta:{ turnUsageDetails:{inputTokens:1, cacheReadTokens:1, outputTokens:1, steps:1} } }] } };
const denied = { isError:true, content:[{ type:'text', text:JSON.stringify({ok:false,errorCode:'PERMISSION_DENIED'}) }] };
function worker(ledger) {
  return { async request(method, params) {
    if (method === 'runtime/companion-usage') return { result:await ledger?.(params.sample) };
    if (method === 'bridge/prepare') return { result:{ receipt:{format:'anthropic'}, request,
      nativeSessionId:'fixture', processingMs:1, context:{windowTokens:40,windowLimit:100,compressedTokens:0} } };
    return { result:{} };
  } };
}

test('losing the companion binding hides cached metrics and invalidates the prepared offer', async () => {
  let target = bot;
  const host = createHost({ worker:worker(), resolveSession:()=>target, contextStatus:true });
  await host.emit(event());
  assert.equal((await read(host)).context.used,40);
  target = { kind:'task', id:sessionId };
  assert.deepEqual(await read(host),{});
  assert.equal(host.contributions.get(sessionId).visible,false);
  target = undefined;
  assert.equal((await host.emit(event()))[0].action,'allow');
  assert.equal((await host.emit(tool('compress',{content:'[]'})))[0].result.status,'unavailable');
});

test('a denied history read cannot fall back to the local ledger or republish a late page', async () => {
  let now = Date.now(), revoked = false;
  const slow = Promise.withResolvers();
  const host = createHost({ resolveSession:()=>bot, now:()=>now, kv:{_nativeOwnerKey:randomUUID()},
    worker:worker(()=>({turns:1,completeTurns:1,total:999})),
    chatHistory:async (_,__,args)=>args.roles.includes('user') ? (revoked ? denied : page) : slow.promise });
  const pending = read(host);
  await new Promise(setImmediate);
  revoked = true;
  now += 3000;
  const second = await read(host);
  slow.resolve(page);
  const first = await pending;
  assert.deepEqual(second,{historyStatus:'denied'});
  assert.deepEqual(first,{historyStatus:'denied'});
  assert.deepEqual(await read(host),{historyStatus:'denied'});
});

test('a late mount read cannot replace current turn usage in the chip or the popover', async () => {
  const slow = Promise.withResolvers();
  const host = createHost({ contextStatus:true, resolveSession:()=>bot, worker:worker(), chatHistory:()=>slow.promise });
  await new Promise(setImmediate);
  await host.emit(turn('start'));
  await host.emit(event());
  await host.emit(turn('end',usage));
  slow.resolve(page);
  await new Promise(setImmediate);
  assert.match(host.usageContributions.get(sessionId).title,/160 tok/);
  assert.equal((await read(host,'context')).turn.total,160);
  await host.emit(turn('start'));
  assert.equal((await read(host,'context')).turn.total,undefined);
});

test('incremental requests and prewarm never wait behind a blocked full request', async () => {
  const slow = Promise.withResolvers();
  const host = createHost({resolveSession:()=>slow.promise});
  const blocked = host.emit(event());
  const fast = [{previous_response_id:'resp'}, {conversation:{id:'conv'}}, {type:'response.create',generate:false}]
    .map((body,index)=>host.emit({...event(body),hookId:'fast-'+index}));
  await new Promise(setImmediate);
  const early = host.verdicts.map(v=>[v.hookId,v.action]);
  slow.resolve(undefined);
  await Promise.all([blocked,...fast]);
  assert.deepEqual(early,fast.map((_,i)=>['fast-'+i,'allow']));
  assert.equal(host.nodeCalls.length,0);
});

test('turn ledger persistence does not hold the model request queue', async () => {
  const slow = Promise.withResolvers();
  const host = createHost({resolveSession:()=>bot,worker:worker(()=>slow.promise)});
  await host.emit(turn('start'));
  await host.emit(event());
  const saving = host.emit(turn('end',usage));
  const next = host.emit({...event(),hookId:'next'});
  await new Promise(setImmediate);
  const early = host.verdicts.some(v=>v.hookId==='next' && v.action==='transform');
  slow.resolve(null);
  await Promise.all([saving,next]);
  assert.equal(early,true);
});

test('an expired hook never opens the worker and a late resolve produces a single allow', async () => {
  const slow = Promise.withResolvers();
  const host = createHost({resolveSession:()=>slow.promise,worker:worker()});
  const pending = host.emit({...event(),deadline:Date.now()+100});
  await new Promise(resolve=>setTimeout(resolve,130));
  const early = host.verdicts.length;
  slow.resolve(bot);
  await pending;
  await host.emit({...event(),deadline:Date.now()-1});
  assert.equal(early,1);
  assert.deepEqual(host.verdicts.map(v=>v.action),['allow','allow']);
  assert.equal(host.nodeCalls.length,0);
});

test('short-deadline full requests bypass an occupied queue without late delivery', async () => {
  const slow = Promise.withResolvers();
  const host = createHost({resolveSession:()=>slow.promise,worker:worker()});
  const blocked = host.emit(event());
  const waiting = host.emit({...event(),hookId:'short',deadline:Date.now()+100});
  await new Promise(resolve=>setTimeout(resolve,130));
  const early = host.verdicts.map(v=>v.hookId);
  slow.resolve(bot);
  await Promise.all([blocked,waiting]);
  assert.deepEqual(early,['short']);
  assert.deepEqual(host.verdicts.map(v=>v.action),['allow','transform']);
  assert.equal(host.nodeCalls.filter(c=>c.method==='bridge/prepare').length,1);
});

test('cyclic history pagination stops without publishing partial totals', async () => {
  let calls = 0;
  const host = createHost({resolveSession:()=>bot,chatHistory:async (_,__,args)=>{
    if (args.roles.includes('user')) return page;
    if (++calls > 4) throw Error('unexpected extra page');
    return {structuredContent:{...page.structuredContent,nextCursor:calls%2?'a':'b'}};
  }});
  const details = await read(host);
  assert.equal(calls,3);
  assert.equal(details.history,undefined);
  assert.equal(details.historyStatus,'unavailable');
});

test('dropping lifecycle events invalidates the current offer, including pending content',async()=>{
  const host = createHost({resolveSession:()=>bot,worker:worker()});
  await host.emit(event());
  const submit = async ()=>(await host.emit(tool('compress',{content:'[]'})))[0].result.status;
  assert.equal(await submit(),'pending');
  await host.emit({...turn('end'),dropped:1});
  assert.equal(await submit(),'unavailable');
});
