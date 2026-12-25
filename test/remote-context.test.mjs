// A companion on another computer: Cindy names the device and the chat, and
// the plugin reads that chat through Cindy's own tools.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createHost, root } from './harness.mjs';

const device = 'other-computer', sessionId = 'remote-chat', key = `${device}::${sessionId}`;
const capabilities = async () => ({ ok:true, hostTools:[
  { group:'history', server:'cindy_helper', available:true, tools:['get_task_digest', 'get_chat_history', 'list_sessions'] },
  { group:'control', server:'cindy_helper', available:true, tools:['get_session_runtime', 'get_session_context_window'] },
] });
const consumer = (subscriptionId = '1', extra = {}) => ({ id:'bili-context-remote', sessionId, deviceId:device, subscriptionId, ...extra });
const settle = async () => { for (let i = 0; i < 12; i++) await new Promise(setImmediate); };

function fixture(t, { role = 'canonical', contextTokens = 372433, locale } = {}) {
  t.mock.timers.enable({ apis:['setTimeout'] });
  const state = { now:Date.now(), calls:[], sessions:[{ id:key, companion:{ id:'fixture-bot', role } }] };
  const at = ms => new Date(state.now + ms).toISOString();
  state.runtime = { ok:true, session_id:key, phase:'completed', active:false, started_at:at(-9000), last_activity_at:at(-5000), generation:0,
    pending:null, effective:{ harness:'claude-code', model:'fixture', provider_id:'local', provider_device_id:'local' },
    ...(contextTokens === null ? {} : { context_tokens:contextTokens }) };
  state.messages = [
    { id:'a', clientId:'a', sessionId:key, role:'assistant', createdAt:at(-5000), content:'SECRET', agentMeta:{ replyToClientId:'u', turnCompleted:true,
      turnUsageDetails:{ inputTokens:4, outputTokens:51, cacheReadTokens:197073, cacheCreateTokens:1006, model:'fixture', providerId:'local', trace:{ requests:1 } } } },
    { id:'u', clientId:'u', sessionId:key, role:'user', createdAt:at(-9000), content:'SECRET' },
  ];
  const host = createHost({ contextStatus:true, now:() => state.now, capabilities, resolveSession:() => { throw Error('local only'); },
    chatHistory:async (server, name, args) => {
      assert.equal(server, 'cindy_helper');
      state.calls.push({ name, args });
      if (args.session_id === 'canonical' || args.session_ids?.includes('canonical')) return { isError:true };
      const reply = await state.intercept?.(name, args);
      if (reply) return reply;
      if (name === 'list_sessions') return { structuredContent:{ ok:true, groups:[{ ok:true, deviceId:device, sessions:state.sessions, hasMore:false }] } };
      if (name === 'get_chat_history') return { structuredContent:{ ok:true, messages:state.messages } };
      if (name === 'get_session_runtime') return { structuredContent:{ ...state.runtime } };
      if (name === 'get_session_context_window') return { structuredContent:{ ok:true, session_id:key, harness:'claude-code', model:'fixture', provider_id:'local', available:true, current_window:500000 } };
      if (name === 'get_task_digest') return { structuredContent:{ ok:true, session_id:key, phase:'finished', queued_count:0 } };
      throw Error('unexpected tool ' + name);
    } });
  return Object.assign(state, { host, at, shown:() => host.remoteContributions.at(-1),
    count:name => state.calls.filter(call => call.name === name).length,
    async watch(...consumers) { await host.emit({ type:'ui-consumers', consumers }); await settle(); },
    async advance(ms) { state.now += ms; t.mock.timers.tick(ms); await settle(); },
    locale:value => host.emit({ type:'host-context-changed', context:{ locale:value ?? locale } }) });
}

test('only the plain status entry opts in to chats on other computers', () => {
  const { mcpApps, minCindyVersion } = JSON.parse(fs.readFileSync(path.join(root, 'plugin/ghost.json'), 'utf8'));
  const remote = mcpApps.host.contributions.filter(item => item.remoteSessions);
  assert.deepEqual(remote.map(item => [item.id, item.kind, item.position, item.visible, item.view, item.tool]),
    [['bili-context-remote', 'status', 'statusbar', false, undefined, undefined]]);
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
