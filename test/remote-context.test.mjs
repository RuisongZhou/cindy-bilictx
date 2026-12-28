// A companion on another computer: Cindy names the device and the chat, and
// the plugin reads that chat through Cindy's own tools.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { randomUUID } from 'node:crypto';
import { createHost, payloadEvent, root } from './harness.mjs';

const device = 'other-computer', sessionId = 'remote-chat', key = `${device}::${sessionId}`;
const offer = (...control) => async () => ({ ok:true, hostTools:[
  { group:'history', server:'cindy_helper', available:true, tools:['get_task_digest', 'get_chat_history', 'list_sessions'] },
  { group:'control', server:'cindy_helper', available:true, tools:['get_session_runtime', 'get_session_context_window', ...control] },
] });
const capabilities = offer();
const consumer = (subscriptionId = '1', extra = {}) => ({ id:'bili-context-remote', sessionId, deviceId:device, subscriptionId, ...extra });
// Cindy 0.1.212 subscribes the two buttons as well as the plain text.
const buttons = (subscriptionId = '1') => ['bili-usage', 'bili-context', 'bili-context-remote'].map(id => consumer(subscriptionId, { id }));
const settle = async () => { for (let i = 0; i < 12; i++) await new Promise(setImmediate); };

function fixture(t, { role = 'canonical', contextTokens = 372433, locale, control, harness = 'claude-code', worker,
  resolveSession = () => { throw Error('local only'); } } = {}) {
  t.mock.timers.enable({ apis:['setTimeout'] });
  const state = { now:Date.now(), calls:[], sessions:[{ id:key, companion:{ id:'fixture-bot', role } }] };
  const at = ms => new Date(state.now + ms).toISOString();
  state.runtime = { ok:true, session_id:key, phase:'completed', active:false, started_at:at(-9000), last_activity_at:at(-5000), generation:0,
    pending:null, effective:{ harness, model:'fixture', provider_id:'local', provider_device_id:'local' },
    ...(contextTokens === null ? {} : { context_tokens:contextTokens }) };
  state.messages = [
    { id:'a', clientId:'a', sessionId:key, role:'assistant', createdAt:at(-5000), content:'SECRET', agentMeta:{ replyToClientId:'u', turnCompleted:true,
      turnUsageDetails:{ inputTokens:4, outputTokens:51, cacheReadTokens:197073, cacheCreateTokens:1006, model:'fixture', providerId:'local', trace:{ requests:1 } } } },
    { id:'u', clientId:'u', sessionId:key, role:'user', createdAt:at(-9000), content:'SECRET' },
  ];
  const host = createHost({ contextStatus:true, now:() => state.now, worker, capabilities:control ? offer('control_session') : capabilities,
    resolveSession,
    chatHistory:async (server, name, args) => {
      assert.equal(server, 'cindy_helper');
      state.calls.push({ name, args });
      if (args.session_id === 'canonical' || args.session_ids?.includes('canonical')) return { isError:true };
      const reply = await state.intercept?.(name, args);
      if (reply) return reply;
      if (name === 'list_sessions') return { structuredContent:{ ok:true, groups:[{ ok:true, deviceId:device, deviceName:'Studio Mac', sessions:state.sessions, hasMore:false }] } };
      if (name === 'get_chat_history') return { structuredContent:{ ok:true, messages:state.messages } };
      if (name === 'get_session_runtime') return { structuredContent:{ ...state.runtime } };
      if (name === 'get_session_context_window') return { structuredContent:{ ok:true, session_id:key, harness, model:'fixture', provider_id:'local', available:true, current_window:500000 } };
      if (name === 'control_session') return control(state);
      if (name === 'get_task_digest') return { structuredContent:{ ok:true, session_id:key, phase:'finished', queued_count:0 } };
      throw Error('unexpected tool ' + name);
    } });
  const call = async (tool, args = {}, context = { session_id:sessionId, device_id:device }) => {
    const callId = randomUUID();
    const reply = (await host.emit({ type:'tool-call', tool, callId, args:{ ...args, session_context:context } })).find(item => item.callId === callId);
    return JSON.parse(reply.result.content[0].text);
  };
  return Object.assign(state, { host, at, call, shown:() => host.remoteContributions.at(-1),
    entry:id => host.remoteContributions.findLast(item => item.id === id),
    sent:() => state.calls.filter(item => item.name === 'control_session').map(item => ({ ...item.args })),
    count:name => state.calls.filter(call => call.name === name).length,
    async watch(...consumers) { await host.emit({ type:'ui-consumers', consumers }); await settle(); },
    async advance(ms) { state.now += ms; t.mock.timers.tick(ms); await settle(); },
    locale:value => host.emit({ type:'host-context-changed', context:{ locale:value ?? locale } }) });
}

test('the two buttons and the plain text opt in to chats on other computers', () => {
  const { mcpApps, minCindyVersion } = JSON.parse(fs.readFileSync(path.join(root, 'plugin/ghost.json'), 'utf8'));
  const remote = mcpApps.host.contributions.filter(item => item.remoteSessions);
  assert.deepEqual(remote.map(item => [item.id, item.kind, item.position, item.visible, item.view, item.presentation]), [
    ['bili-usage', 'button', 'statusbar', false, 'turn-usage', 'popover'],
    ['bili-context', 'button', 'statusbar', false, 'context-window', 'popover'],
    ['bili-context-remote', 'status', 'statusbar', false, undefined, undefined],
  ]);
  assert.equal(minCindyVersion, '0.1.165');
});

test('a remote companion shows its context window under the subscription Cindy issued', async t => {
  const chat = fixture(t);
  const target = consumer();
  await chat.watch(target);
  assert.equal(chat.shown().title, '上下文 74% · 372.4K / 500K');
  assert.equal(chat.shown().visible, true);
  assert.equal(chat.shown().target, target);
  assert.equal(chat.count('list_sessions'), 1);
  assert.equal(chat.calls.find(call => call.name === 'list_sessions').args.device, device);
  assert(chat.calls.every(call => !['control_session', 'send_to_session'].includes(call.name)));
  assert.doesNotMatch(JSON.stringify(chat.host.remoteContributions), /SECRET/);
  assert.equal(chat.host.contributions.has(sessionId), false);
  await chat.locale('en');
  assert.equal(chat.shown().title, 'Context 74% · 372.4K / 500K');
});

test('without a live counter the last single request is an estimate, with no claim about compression', async t => {
  const chat = fixture(t, { contextTokens:null });
  await chat.watch(consumer());
  assert.equal(chat.shown().title, '上下文 ≈198.1K tok');
  // A turn finished while watching never reaches this computer's request hook.
  chat.now += 60000;
  chat.messages = [
    { ...chat.messages[0], id:'a2', clientId:'a2', createdAt:chat.at(-1000), agentMeta:{ ...chat.messages[0].agentMeta, replyToClientId:'u2' } },
    { ...chat.messages[1], id:'u2', clientId:'u2', createdAt:chat.at(-2000) }, ...chat.messages];
  chat.runtime = { ...chat.runtime, started_at:chat.at(-2000), last_activity_at:chat.at(-1000) };
  await chat.advance(5000);
  assert.equal(chat.shown().title, '上下文 ≈198.1K tok');
});

test('a zero counter from an engine that just started is not a reading', async t => {
  const chat = fixture(t, { contextTokens:0 });
  await chat.watch(consumer());
  assert.equal(chat.shown().title, '上下文 ≈198.1K tok');
  // The first real count within a running turn is usable at once.
  const [reply, user] = chat.messages;
  chat.messages = [{ ...user, id:'u2', clientId:'u2', createdAt:chat.at(0) }, reply, user];
  chat.runtime = { ...chat.runtime, phase:'running', active:true, started_at:chat.at(0), last_activity_at:chat.at(0) };
  await chat.advance(5000);
  assert.equal(chat.shown().title, '上下文 —');
  chat.runtime = { ...chat.runtime, context_tokens:200000 };
  await chat.advance(5000);
  assert.equal(chat.shown().title, '上下文 40% · 200K / 500K');
});

test('a local chat does not show zero for an engine that just started either', async t => {
  const chat = fixture(t, { contextTokens:0 });
  const local = value => JSON.parse(JSON.stringify(value).replaceAll(key, 'local-chat'));
  const host = createHost({ contextStatus:true, now:() => chat.now, capabilities, resolveSession:() => ({ kind:'bot', id:'fixture-bot' }),
    chatHistory:async (_, name) => ({ structuredContent:name === 'get_chat_history' ? { ok:true, messages:local(chat.messages) }
      : name === 'get_session_runtime' ? local(chat.runtime)
      : name === 'get_task_digest' ? { ok:true, session_id:'local-chat', queued_count:0 }
      : { ok:true, session_id:'local-chat', harness:'claude-code', model:'fixture', provider_id:'local', available:true, current_window:500000 } }) });
  await settle();
  await host.emit({ type:'ui-consumers', consumers:[{ id:'bili-context', sessionId:'local-chat' }] });
  await settle();
  assert.equal(host.contributions.get('local-chat').title, '上下文 ≈198.1K tok');
});

test('tasks and side conversations stay hidden and are not polled', async t => {
  for (const sessions of [[{ id:key, companion:{ id:'fixture-bot', role:'group' } }], []]) {
    await t.test(sessions.length ? 'group chat' : 'ordinary task', async t => {
      const chat = fixture(t);
      chat.sessions = sessions;
      await chat.watch(consumer());
      await chat.advance(60000);
      assert.deepEqual(chat.host.remoteContributions, []);
      assert.deepEqual([chat.count('list_sessions'), chat.count('get_session_runtime')], [1, 0]);
    });
  }
});

test('the companion is found on a later page of the other computer’s chats', async t => {
  const chat = fixture(t);
  chat.intercept = (name, args) => name === 'list_sessions' && !args.cursor
    ? { structuredContent:{ ok:true, groups:[{ ok:true, deviceId:device, sessions:[{ id:`${device}::x`, companion:{ role:'canonical' } }], hasMore:true, nextCursor:'next' }] } } : undefined;
  await chat.watch(consumer());
  assert.equal(chat.shown().title, '上下文 74% · 372.4K / 500K');
  assert.equal(chat.count('list_sessions'), 2);
});

test('an idle chat is read again only after a change or a minute', async t => {
  const chat = fixture(t);
  await chat.watch(consumer());
  const reads = () => chat.count('get_chat_history');
  const first = reads();
  await chat.advance(5000);
  const settled = reads();
  assert(settled - first <= 1);
  for (let i = 0; i < 6; i++) await chat.advance(5000);
  assert.equal(reads(), settled);
  chat.runtime = { ...chat.runtime, context_tokens:400000, last_activity_at:chat.at(0) };
  await chat.advance(5000);
  assert.equal(chat.shown().title, '上下文 80% · 400K / 500K');
  await chat.advance(5000);
  assert.equal(reads(), settled + 2);
  await chat.advance(60000);
  assert.equal(reads(), settled + 3);
});

test('a reply saved after the turn ends still reaches the status', async t => {
  const chat = fixture(t);
  await chat.watch(consumer());
  await chat.advance(5000);
  const saved = chat.messages;
  chat.messages = [{ ...saved[1], id:'u2', clientId:'u2', createdAt:chat.at(0) }, ...saved];
  chat.runtime = { ...chat.runtime, started_at:chat.at(0), last_activity_at:chat.at(1000), context_tokens:380000 };
  await chat.advance(5000);
  assert.equal(chat.shown().title, '上下文 —');
  chat.messages = [{ ...saved[0], id:'a2', clientId:'a2', createdAt:chat.at(0), agentMeta:{ ...saved[0].agentMeta, replyToClientId:'u2' } }, ...chat.messages];
  await chat.advance(5000);
  assert.equal(chat.shown().title, '上下文 76% · 380K / 500K');
});

test('a reconnect drops readings started under the old subscription', async t => {
  const chat = fixture(t);
  const slow = Promise.withResolvers();
  let first = true;
  chat.intercept = name => {
    if (name !== 'get_chat_history' || !first) return;
    first = false;
    return slow.promise;
  };
  await chat.watch(consumer('1'));
  assert.deepEqual(chat.host.remoteContributions, []);
  chat.runtime = { ...chat.runtime, context_tokens:250000 };
  await chat.watch(consumer('2'));
  slow.resolve({ structuredContent:{ ok:true, messages:chat.messages } });
  await settle();
  assert.deepEqual(chat.host.remoteContributions.map(item => [item.target.subscriptionId, item.title]), [['2', '上下文 50% · 250K / 500K']]);
});

test('leaving the chat stops every read', async t => {
  const chat = fixture(t);
  await chat.watch(consumer());
  await chat.watch();
  const before = chat.calls.length, shown = chat.host.remoteContributions.length;
  await chat.advance(120000);
  assert.equal(chat.calls.length, before);
  assert.equal(chat.host.remoteContributions.length, shown);
});

test('the same entry in a local chat stays out of the way', async t => {
  const chat = fixture(t);
  await chat.watch({ id:'bili-context-remote', sessionId });
  await chat.advance(60000);
  assert.deepEqual(chat.host.remoteContributions, []);
  assert.equal(chat.count('list_sessions'), 0);
});

test('an unreachable computer is retried and a denied history stays hidden', async t => {
  const chat = fixture(t);
  let offline = true;
  chat.intercept = name => name === 'list_sessions' && offline
    ? { structuredContent:{ ok:true, groups:[{ ok:false, deviceId:device, errorCode:'REMOTE_DEVICE_OFFLINE' }] } } : undefined;
  await chat.watch(consumer());
  assert.deepEqual(chat.host.remoteContributions, []);
  offline = false;
  await chat.advance(15000);
  assert.equal(chat.shown().title, '上下文 74% · 372.4K / 500K');
  chat.intercept = name => name === 'get_chat_history' ? { structuredContent:{ ok:false, errorCode:'PERMISSION_DENIED' } } : undefined;
  await chat.advance(60000);
  assert.equal(chat.shown().visible, false);
});

const compacted = result => ({ structuredContent:{ ok:true, session_id:key, action:'compact', result:{ status:'requested', ...result } } });
const refused = errorCode => ({ isError:true, content:[{ type:'text', text:JSON.stringify({ ok:false, errorCode }) }] });

test('Cindy 0.1.212 shows the two buttons and not the same reading twice', async t => {
  const chat = fixture(t);
  const targets = buttons();
  await chat.watch(...targets);
  assert.deepEqual(['bili-context', 'bili-usage', 'bili-context-remote'].map(id => [chat.entry(id).title, chat.entry(id).visible]),
    [['上下文 74%', true], ['198.1K tok · 缓存命中率 99.5%', true], [undefined, false]]);
  assert(targets.every(target => chat.entry(target.id).target === target));
  assert.deepEqual([chat.count('list_sessions'), chat.host.contributions.has(sessionId)], [1, false]);
  // Turn events lost on this computer say nothing about that chat.
  await chat.host.emit({ type:'event', name:'did-turn-end', dropped:true });
  await chat.advance(5000);
  assert.equal(chat.entry('bili-context').title, '上下文 74%');
});

test('the remote popover shows Cindy’s readings and never guesses about Bili', async t => {
  const chat = fixture(t, { control:() => assert.fail('not requested') });
  await chat.watch(...buttons());
  const before = chat.calls.length;
  chat.now += 3000;
  const details = await chat.call('read_turn_usage', { view:'context' });
  assert.deepEqual(details.context, { source:'cindy', used:372433, limit:500000, percent:74 });
  assert.deepEqual(details.compression, { state:'remote', computer:'Studio Mac' });
  assert.deepEqual(details.compaction, { state:'idle', busy:false });
  assert.equal((await chat.call('read_turn_usage')).turn.total, 198134);
  assert.equal(chat.calls.length, before, 'the status bar already has these readings');
  assert.doesNotMatch(JSON.stringify(details), /SECRET/);
  // The same ID without a device is a local chat, which does not exist here.
  assert.deepEqual(await chat.call('read_turn_usage', {}, { session_id:sessionId }), {});
  assert.equal((await chat.call('read_turn_usage', { view:'context' })).context.percent, 74);
});

test('the popover still works while the status bar is not mounted', async t => {
  const chat = fixture(t, { control:() => assert.fail('not requested') });
  assert.equal((await chat.call('read_turn_usage', { view:'context' })).context.percent, 74);
  chat.intercept = name => name === 'list_sessions' ? { structuredContent:{ ok:true, groups:[{ ok:false, deviceId:device, errorCode:'REMOTE_UNAVAILABLE' }] } } : undefined;
  assert.deepEqual(await chat.call('read_turn_usage', { view:'context' }), { historyStatus:'unavailable' });
});

test('tasks and group chats on another computer cannot be read or compacted', async t => {
  for (const sessions of [[{ id:key, companion:{ id:'fixture-bot', role:'group' } }], [{ id:key }], []]) {
    await t.test(JSON.stringify(sessions[0]?.companion ?? sessions.length), async t => {
      const chat = fixture(t, { control:() => assert.fail('must not compact') });
      chat.sessions = sessions;
      assert.deepEqual(await chat.call('read_turn_usage', { view:'context' }), {});
      assert.deepEqual((await chat.call('compact_context')).compaction, { state:'failed', reason:'unavailable' });
      assert.equal(chat.count('get_chat_history'), 0);
    });
  }
});

test('session totals of a remote chat are read page by page, then kept until a new reply', async t => {
  const worker = { async request(method) { assert.notEqual(method, 'runtime/companion-usage'); return { result:{} }; } };
  const chat = fixture(t, { worker });
  const old = { ...chat.messages[0], id:'old', clientId:'old', agentMeta:{ ...chat.messages[0].agentMeta, replyToClientId:'earlier' } };
  chat.intercept = (name, args) => name === 'get_chat_history' && args.limit === 50
    ? { structuredContent:{ ok:true, ...(args.cursor ? { messages:[old] } : { messages:chat.messages, hasMore:true, nextCursor:'next' }) } } : undefined;
  await chat.watch(...buttons());
  const pages = () => chat.calls.filter(call => call.args.limit === 50).length;
  const { history } = await chat.call('read_turn_usage', { view:'history' });
  assert.deepEqual([history.turns, history.total, pages()], [2, 396268, 2]);
  await chat.advance(60000);
  await chat.call('read_turn_usage', { view:'history' });
  assert.equal(pages(), 2);
  chat.messages = [{ ...chat.messages[0], id:'a2', clientId:'a2', createdAt:chat.at(0), agentMeta:{ ...chat.messages[0].agentMeta, replyToClientId:'u2' } },
    { ...chat.messages[1], id:'u2', clientId:'u2', createdAt:chat.at(-1000) }, ...chat.messages];
  chat.runtime = { ...chat.runtime, last_activity_at:chat.at(0) };
  await chat.advance(5000);
  assert.equal((await chat.call('read_turn_usage', { view:'history' })).history.turns, 3);
});

test('compacting a remote chat runs once there and waits for the next message to measure', async t => {
  const finished = Promise.withResolvers();
  const chat = fixture(t, { harness:'codex', control:() => finished.promise });
  await chat.watch(...buttons());
  const pending = chat.call('compact_context');
  await settle();
  assert.equal(chat.entry('bili-context').title, '上下文 · 压缩中…');
  await chat.advance(1000);
  assert.equal((await pending).compaction.state, 'running');
  assert.equal((await chat.call('compact_context')).compaction.state, 'running');
  // The connection can be replaced while the other computer keeps working.
  await chat.watch(...buttons('2'));
  assert.equal(chat.entry('bili-context').title, '上下文 · 压缩中…');
  assert.equal(chat.entry('bili-context').target.subscriptionId, '2');
  finished.resolve(compacted({ tokensBefore:372433, estimatedTokensAfter:21000 }));
  await settle();
  assert.deepEqual(chat.sent(), [{ session_id:key, action:'compact' }]);
  const details = await chat.call('read_turn_usage', { view:'context' });
  assert.deepEqual([details.compaction.state, details.compaction.before, details.compaction.after], ['completed', 372433, 21000]);
  assert.deepEqual([details.context, details.compression.state, details.compression.reason], [undefined, 'remote', 'compacted']);
  assert.equal(chat.entry('bili-context').title, '上下文 —');
  // Leaving and returning must not bring back a counter from before the next turn.
  chat.runtime = { ...chat.runtime, context_tokens:9000 };
  await chat.watch();
  await chat.watch(...buttons('3'));
  assert.equal(chat.entry('bili-context').title, '上下文 —');
  await chat.advance(60000);
  const [reply, user] = chat.messages;
  chat.messages = [{ ...reply, id:'a2', clientId:'a2', createdAt:chat.at(0), agentMeta:{ ...reply.agentMeta, replyToClientId:'u2' } },
    { ...user, id:'u2', clientId:'u2', createdAt:chat.at(-1000) }, reply, user];
  chat.runtime = { ...chat.runtime, started_at:chat.at(-1000), last_activity_at:chat.at(0), context_tokens:50000 };
  await chat.advance(5000);
  assert.equal(chat.entry('bili-context').title, '上下文 10%');
});

test('Claude Code on a computer whose clock is behind still reports the end', async t => {
  const chat = fixture(t, { control:() => compacted() });
  const behind = ms => new Date(chat.now - 3600000 + ms).toISOString();
  chat.runtime = { ...chat.runtime, started_at:behind(-9000), last_activity_at:behind(-5000) };
  await chat.watch(...buttons());
  const state = async () => (await chat.call('read_turn_usage', { view:'context' })).compaction.state;
  const pending = chat.call('compact_context');
  await settle();
  // An engine that is still starting has no turn yet.
  const idle = chat.runtime;
  chat.runtime = { ...idle, started_at:null };
  await chat.advance(1000);
  await pending;
  await chat.advance(1000);
  assert.equal(await state(), 'running');
  chat.runtime = { ...idle, started_at:behind(0), last_activity_at:behind(900), context_tokens:21000 };
  await chat.advance(2000);
  assert.equal(await state(), 'completed');
});

for (const [name, reply] of [
  ['Cindy reports an unknown result', () => refused('REMOTE_RESULT_UNKNOWN')],
  ['the error has no name', () => ({ isError:true, content:[{ type:'text', text:'timed out' }] })],
  ['the call is lost', () => { throw Error('disconnected'); }],
]) test('a remote compaction is never sent again when ' + name, async t => {
  const chat = fixture(t, { control:reply });
  await chat.watch(...buttons());
  const pending = chat.call('compact_context');
  await settle();
  await chat.advance(1000);
  assert.equal((await pending).compaction.state, 'running');
  for (let i = 0; i < 6; i++) await chat.advance(2000);
  assert.equal((await chat.call('read_turn_usage', { view:'context' })).compaction.state, 'unconfirmed');
  assert.equal(chat.sent().length, 1);
});

test('a refused remote compaction says why', async t => {
  for (const [code, reason] of [['REMOTE_UNSUPPORTED', 'outdated'], ['REMOTE_DEVICE_OFFLINE', 'offline'], ['REMOTE_UNAVAILABLE', 'offline'],
    ['REMOTE_DISABLED', 'denied'], ['REMOTE_ACCESS_REVOKED', 'denied'], ['UNSUPPORTED_CAPABILITY', 'unsupported'],
    ['SESSION_RUNNING', 'busy'], ['COMPACT_FAILED', 'rejected']]) {
    await t.test(code, async t => {
      const chat = fixture(t, { control:() => refused(code) });
      await chat.watch(...buttons());
      const { compaction } = await chat.call('compact_context');
      assert.deepEqual([compaction.state, compaction.reason, chat.sent().length], ['failed', reason, 1]);
      // The reading was not touched, so it stays.
      assert.equal(chat.entry('bili-context').title, '上下文 74%');
    });
  }
  await t.test('offline before anything is sent', async t => {
    const chat = fixture(t, { control:() => assert.fail('must not compact') });
    await chat.watch(...buttons());
    chat.intercept = name => name === 'get_session_runtime' ? refused('REMOTE_DEVICE_OFFLINE') : undefined;
    assert.deepEqual((await chat.call('compact_context')).compaction.reason, 'offline');
  });
});

const contextTitle = chat => chat.entry('bili-context').title;
const compactionOf = async chat => (await chat.call('read_turn_usage', { view:'context' })).compaction;
// Adds an answered message, stamped by the computer that runs the companion.
function answered(chat, stamp, contextTokens) {
  const [reply, user] = chat.messages;
  chat.messages = [{ ...reply, id:'a2', clientId:'a2', createdAt:stamp(0), agentMeta:{ ...reply.agentMeta, replyToClientId:'u2' } },
    { ...user, id:'u2', clientId:'u2', createdAt:stamp(-1000) }, reply, user];
  chat.runtime = { ...chat.runtime, phase:'completed', active:false, started_at:stamp(-1000), last_activity_at:stamp(0), context_tokens:contextTokens };
}
// Claude Code accepts the request and compacts in a turn of its own.
async function startCompacting(chat) {
  const pending = chat.call('compact_context');
  await settle();
  chat.runtime = { ...chat.runtime, phase:'running', active:true, started_at:chat.at(0) };
  await chat.advance(1000);
  assert.equal((await pending).compaction.state, 'running');
}

for (const [name, skew] of [['behind', -600000], ['ahead', 600000]]) test('the reading returns after the next message when the other clock is ' + name, async t => {
  const chat = fixture(t, { harness:'codex', control:() => compacted({ tokensBefore:372433, estimatedTokensAfter:21000 }) });
  const stamp = ms => new Date(chat.now + skew + ms).toISOString();
  chat.messages = chat.messages.map((message, i) => ({ ...message, createdAt:stamp(i ? -9000 : -5000) }));
  chat.runtime = { ...chat.runtime, started_at:stamp(-9000), last_activity_at:stamp(-5000) };
  await chat.watch(...buttons());
  assert.equal((await chat.call('compact_context')).compaction.state, 'completed');
  // The engine counts only the summary until its next turn.
  chat.runtime = { ...chat.runtime, context_tokens:9000 };
  for (let i = 0; i < 14; i++) await chat.advance(5000);
  assert.equal(contextTitle(chat), '上下文 —');
  answered(chat, stamp, 50000);
  await chat.advance(5000);
  assert.equal(contextTitle(chat), '上下文 10%');
});

test('a request on this computer does not reveal the low count after a remote compaction', async t => {
  const chat = fixture(t, { harness:'codex', worker:{ async request() { return { result:{} }; } },
    resolveSession:id => { assert.equal(id, 'local-chat'); return { kind:'bot', id:'local-bot' }; },
    control:() => compacted({ tokensBefore:372433, estimatedTokensAfter:21000 }) });
  await chat.watch(...buttons());
  await chat.call('compact_context');
  chat.runtime = { ...chat.runtime, context_tokens:9000 };
  await chat.host.emit(payloadEvent('local-chat', { model:'fixture', max_tokens:400, messages:[{ role:'user', content:'x' }], tools:[] }, { deadlineMs:600000 }));
  assert(chat.host.nodeCalls.some(call => call.method === 'runtime/open'));
  await chat.advance(60000);
  assert.equal(contextTitle(chat), '上下文 —');
  assert.equal((await chat.call('read_turn_usage', { view:'context' })).context, undefined);
});

test('a message sent during a remote compaction does not extend it', async t => {
  const chat = fixture(t, { control:() => compacted() });
  await chat.watch(...buttons());
  await startCompacting(chat);
  await chat.advance(4000);
  // The two sources Cindy uses for the start time can differ slightly.
  chat.runtime = { ...chat.runtime, started_at:new Date(Date.parse(chat.runtime.started_at) + 40).toISOString() };
  for (let i = 0; i < 6; i++) await chat.advance(2000);
  assert.equal((await compactionOf(chat)).state, 'running');
  // The waiting message starts between two reads, so the chat never looks idle.
  answered(chat, chat.at, 21000);
  const [reply, ...earlier] = chat.messages;
  chat.messages = earlier;
  chat.runtime = { ...chat.runtime, phase:'running', active:true };
  await chat.advance(2000);
  const compaction = await compactionOf(chat);
  assert.deepEqual([compaction.state, contextTitle(chat)], ['completed', '上下文 —']);
  chat.messages = [{ ...reply, createdAt:chat.at(0) }, ...earlier];
  chat.runtime = { ...chat.runtime, phase:'completed', active:false, last_activity_at:chat.at(0), context_tokens:60000 };
  await chat.advance(5000);
  assert.equal(contextTitle(chat), '上下文 12%');
  assert.equal(chat.sent().length, 1);
});

test('a late reply to a compaction does not hide a message answered since', async t => {
  const finished = Promise.withResolvers();
  const chat = fixture(t, { harness:'codex', control:() => finished.promise });
  await chat.watch(...buttons());
  await startCompacting(chat);
  await chat.advance(5000);
  answered(chat, chat.at, 60000);
  for (let i = 0; i < 3; i++) await chat.advance(5000);
  finished.resolve(compacted({ tokensBefore:372433, estimatedTokensAfter:21000 }));
  await settle();
  assert.equal(contextTitle(chat), '上下文 —');
  await chat.advance(5000);
  assert.equal(contextTitle(chat), '上下文 12%');
});

for (const [name, reply] of [['the reply is lost', () => refused('REMOTE_RESULT_UNKNOWN')], ['no reply ever comes', () => new Promise(() => {})]])
test('losing the other computer during a compaction ends the wait when ' + name, async t => {
  const chat = fixture(t, { control:reply });
  await chat.watch(...buttons());
  await startCompacting(chat);
  chat.intercept = () => refused('REMOTE_DEVICE_OFFLINE');
  await chat.advance(40000);
  assert.equal(contextTitle(chat), '上下文 · 压缩中…');
  for (let i = 0; i < 6; i++) await chat.advance(5000);
  assert.equal(contextTitle(chat), '上下文 —');
  chat.intercept = undefined;
  assert.equal((await compactionOf(chat)).state, 'unconfirmed');
  assert.equal(chat.sent().length, 1);
});

test('a short interruption does not hide the result of a remote compaction', async t => {
  const finished = Promise.withResolvers();
  const chat = fixture(t, { harness:'codex', control:() => finished.promise });
  await chat.watch(...buttons());
  await startCompacting(chat);
  for (let round = 0; round < 3; round++) {
    chat.intercept = () => refused('REMOTE_UNAVAILABLE');
    for (let i = 0; i < 8; i++) await chat.advance(5000);
    chat.intercept = undefined;
    await chat.advance(5000);
  }
  assert.equal(contextTitle(chat), '上下文 · 压缩中…');
  finished.resolve(compacted({ tokensBefore:372433, estimatedTokensAfter:21000 }));
  await settle();
  const { state, before, after } = await compactionOf(chat);
  assert.deepEqual([state, before, after], ['completed', 372433, 21000]);
});

test('a page of session totals that cannot be read leaves the current reading alone', async t => {
  const chat = fixture(t, { control:() => compacted() });
  await chat.watch(...buttons());
  let pages = 0;
  chat.intercept = (name, args) => {
    if (name !== 'get_chat_history' || args.limit !== 50) return;
    pages++;
    return args.cursor ? { isError:true } : { structuredContent:{ ok:true, messages:chat.messages, hasMore:true, nextCursor:'next' } };
  };
  const failed = await chat.call('read_turn_usage', { view:'history' });
  assert.deepEqual([failed.historyStatus, failed.history, failed.context.percent, pages], ['unavailable', undefined, 74, 2]);
  assert.equal(contextTitle(chat), '上下文 74%');
  const details = await chat.call('read_turn_usage', { view:'context' });
  assert.deepEqual([details.historyStatus, details.context.percent, details.compaction.state], [undefined, 74, 'idle']);
  // Each retry starts at the first page, so the popover's refresh waits a little.
  await chat.advance(4000);
  await chat.call('read_turn_usage', { view:'history' });
  assert.equal(pages, 2);
  chat.intercept = undefined;
  await chat.advance(12000);
  const recovered = await chat.call('read_turn_usage', { view:'history' });
  assert.deepEqual([recovered.historyStatus, recovered.history.turns], [undefined, 1]);
});

test('one failed read keeps the reading and the compact button', async t => {
  for (const tool of ['get_session_runtime', 'get_session_context_window', 'get_task_digest']) await t.test(tool, async t => {
    const chat = fixture(t, { control:() => compacted() });
    await chat.watch(...buttons());
    await chat.advance(5000);
    // The status bar reads the runtime first. Only the second one is lost.
    let calls = 0, lost = 0;
    chat.intercept = name => name === tool && (tool !== 'get_session_runtime' || ++calls === 2) && ++lost === 1 ? { isError:true } : undefined;
    const reads = chat.count('get_chat_history');
    chat.now += 60000;
    await chat.advance(5000);
    assert.equal(lost, 1);
    assert.equal(contextTitle(chat), '上下文 74%');
    assert.equal((await compactionOf(chat)).state, 'idle');
    // It asks again at once instead of waiting a minute.
    await chat.advance(5000);
    assert.equal(chat.count('get_chat_history'), reads + 2);
    assert.equal(contextTitle(chat), '上下文 74%');
  });
});

test('a reading the other computer never provides is not requested forever', async t => {
  const chat = fixture(t);
  chat.intercept = name => name === 'get_session_context_window' ? refused('REMOTE_UNSUPPORTED') : undefined;
  await chat.watch(...buttons());
  assert.equal(contextTitle(chat), '上下文 372.4K tok');
  for (let i = 0; i < 6; i++) await chat.advance(5000);
  const reads = chat.count('get_chat_history');
  assert(reads <= 5, `${reads} reads`);
  for (let i = 0; i < 6; i++) await chat.advance(5000);
  assert.equal(chat.count('get_chat_history'), reads);
  assert.equal(contextTitle(chat), '上下文 372.4K tok');
});

for (const locale of ['zh-CN', 'en']) test('the popover page points to the other computer for Bili, ' + locale, async () => {
  const html = fs.readFileSync(path.join(root, 'plugin/ui/usage.html'), 'utf8');
  const script = html.split('<script type="module">')[1].split('</script>')[0].replace(/import .*?;/, '');
  const nodes = new Map();
  const document = { documentElement:{ style:{} }, getElementById(id) {
    if (!nodes.has(id)) nodes.set(id, { style:{}, dataset:{}, setAttribute() {}, addEventListener() {}, replaceChildren() {}, focus() {} });
    return nodes.get(id);
  } };
  let instance, refresh, details = { context:{ source:'cindy', used:372433, limit:500000, percent:74 },
    compression:{ state:'remote', computer:'Studio Mac' }, compaction:{ state:'idle', busy:false } };
  class App {
    constructor() { instance = this; }
    async connect() {}
    getHostContext() { return { locale, cindy:{ input:{ view:'context' } } }; }
    async callServerTool() { return { structuredContent:details }; }
  }
  const text = id => nodes.get(id).textContent;
  try {
    await vm.runInNewContext('(async()=>{' + script + '})()', { App, document, AbortController, clearTimeout() {}, setTimeout:fn => { refresh = fn; } });
    await settle();
    assert.match(text('context-note'), /Studio Mac/);
    assert.doesNotMatch(text('context-note'), /已就绪|无法自动压缩|ready|unavailable|cannot/);
    assert.deepEqual([nodes.get('context-note').dataset.state, nodes.get('compact').hidden, nodes.get('recent').hidden], ['', false, true]);
    const reasons = new Set();
    for (const reason of ['offline', 'outdated', 'denied', 'rejected']) {
      details = { ...details, compaction:{ state:'failed', reason, busy:false } };
      await refresh();
      reasons.add(text('compact-status'));
    }
    assert.equal(reasons.size, 4);
    details = { compression:{ state:'remote', reason:'compacted' }, compaction:{ state:'ended', busy:false } };
    await refresh();
    assert.match(text('context-note'), locale === 'en' ? /next message\. .*another computer/ : /下一条消息后更新用量。这个伙伴在另一台电脑/);
  } finally { await instance?.onteardown(); }
});
