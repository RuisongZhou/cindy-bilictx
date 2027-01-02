// The local engine through the plugin's real entry points and worker. Only
// Cindy itself is simulated.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { createHost, payloadEvent, root, startWorker } from './harness.mjs';
import { image, asks, constraint, entry, filler, formats, gatewayName, growth, interruptedNotice, itemsOf, logChat, logEntries, loginChat, loginSummary, opening, result, call as toolCall, say, tailSteps, toRequest, user } from './compression-fixtures.mjs';

const tuning = { turnAligned: true };
const biliTuning = { nudgeGrowthTokens: 1000, preserveRecentMessages: 2, preserveRecentTokens: 200, minCompressRangeChars: 1000, messageTimestamps: false };
const count = (value, text) => JSON.stringify(value).split(text).length - 1;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

function fixture(t, { config = tuning, target = id => ({ kind: 'task', id }), wrap = worker => worker, ...options } = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'candy-local-host-'));
  const env = { PATH: process.env.PATH, HOME: directory, XDG_CONFIG_HOME: path.join(directory, 'config'), BILLION_CANDY_TEST_ROOT: path.join(directory, 'data') };
  const setConfig = value => { fs.mkdirSync(path.join(directory, 'config/billion-candy'), { recursive: true }); fs.writeFileSync(path.join(directory, 'config/billion-candy/compress.jsonc'), JSON.stringify(value)); };
  setConfig(config);
  const kv = { _nativeOwnerKey: randomUUID() }, state = { directory, setConfig, target, clock: 0, account: path.join(directory, 'data', kv._nativeOwnerKey) };
  // Migration runs two copies. Both can still flush logs and state while the
  // fixture is being torn down, so stop every writer before removing its home.
  state.extraWorkers = [];
  t.after(async () => {
    await Promise.all([state.worker, ...state.extraWorkers].map(worker => worker?.stop()));
    fs.rmSync(directory, { recursive: true, force: true });
  });
  state.start = async (storedKV = kv) => {
    await state.worker?.stop();
    state.worker = startWorker(env, { timeoutMs: 15000 });
    const worker = { onNotification: listener => state.worker.onNotification(listener), request: (method, params) => state.worker.request(method, params) };
    state.host = createHost({ worker: wrap(worker, state), kv: storedKV, now: () => Date.now() + state.clock, resolveSession: id => state.target(id), ...options });
    return state;
  };
  const chat = (format = 'anthropic', id = 'chat-' + format) => {
    const settings = message => state.host.fromSettings({ reqId: randomUUID(), ...message });
    return {
      id, format,
      async send(steps, { route, deadlineMs = 10000 } = {}) {
        const request = Array.isArray(steps) ? toRequest(format, steps) : steps, event = payloadEvent(id, request, { deadlineMs: deadlineMs + state.clock });
        if (route) event.data.route = { ...event.data.route, ...route };
        const verdicts = await state.host.emit(event);
        assert.equal(verdicts.filter(item => item.type === 'event-verdict').length, 1, 'one verdict per request');
        return { action: verdicts[0].action, sent: verdicts[0].request, reply: state.host.nodeReplies.filter(item => item.method === 'bridge/prepare').at(-1)?.reply.result };
      },
      call: async (tool, args = {}) => (await state.host.emit({ type: 'tool-call', tool, callId: randomUUID(), args: { ...args, session_context: { session_id: id } } })).find(item => item.type === 'tool-result').result,
      submit(entries) { return this.call('compress', { content: typeof entries === 'string' ? entries : JSON.stringify(entries) }); },
      select: async engine => { const { ok, error, engine: chosen } = (await settings({ type: 'select-engine', id, query: { engine } })).at(-1); return { ok, error, engine: chosen }; },
      status: async () => (await state.host.emit({ type: 'tool-call', tool: 'status', callId: randomUUID(), args: { session_context: { session_id: id } } }))[0].result,
    };
  };
  const ask = async type => (await state.host.fromSettings({ type, reqId: randomUUID() })).at(-1);
  const dashboard = async () => ({ ...await ask('dashboard'), engines: (await ask('engines')).engines });
  return Object.assign(state, { chat, dashboard });
}
// Cindy has to have delivered a request before a chat can be switched.
async function local(chat, steps = loginChat) { await chat.send(steps); assert.deepEqual(await chat.select('local'), { ok: true, error: undefined, engine: 'local' }); }
const offsetOf = format => format === 'openai' ? 1 : 0;
const loginEntry = (format, summary = loginSummary) => entry('m0000' + (2 + offsetOf(format)), 'm0000' + (8 + offsetOf(format)), summary);
const grow = (steps, rounds = 1) => [...steps, ...Array.from({ length: rounds }, (_, index) => [say('ok ' + index), user('next ' + index)]).flat()];
const stages = async state => (await state.dashboard()).stats.stages;

for (const format of formats) test('a chosen chat folds, restores and restarts through Cindy, ' + format, async t => {
  const state = fixture(t); await state.start();
  const chat = state.chat(format), other = state.chat(format, 'other-' + format);
  await local(chat);
  const first = await chat.send(loginChat);
  assert.equal(first.reply.engine, 'local');
  assert.equal(count(first.sent, 'ERR_A_4711'), 1);
  assert.match(JSON.stringify(first.sent), /registered tool mcp__cindy__ghost_call with/);
  assert.deepEqual(await chat.submit([loginEntry(format)]).then(({ status, applied }) => ({ status, applied })), { status: 'pending', applied: false });
  assert.equal((await stages(state)).applied, 0);
  const second = await chat.send(grow(loginChat));
  assert.equal(second.reply.blocks, 1);
  assert.equal(count(second.sent, '[Folded section b1 '), 1);
  assert.deepEqual([count(second.sent, 'ERR_A_4711'), count(second.sent, 'ERR_B_9235'), count(second.sent, constraint)], [0, 0, 1]);
  assert.deepEqual((await stages(state)).applied, 1);
  assert.match((await chat.call('search_context', { query: 'ERR_A_4711' })).text, /\bb1\b/);
  const page = await chat.call('decompress', { blockId: 'B1', find: 'err_b_9235' });
  assert.match(page.text, /ERR_B_9235 new log/);

  // Every other chat stays on Bili and cannot reach this one.
  assert.notEqual((await other.send(loginChat)).reply.engine, 'local');
  assert.match((await other.call('search_context', { query: 'ERR_A_4711' })).text, /No compressed blocks/);

  await state.start();
  const third = await chat.send(grow(loginChat, 2));
  assert.deepEqual([third.reply.engine, third.reply.blocks, count(third.sent, 'ERR_A_4711')], ['local', 1, 0]);
  assert.match((await chat.call('decompress', { blockId: 'b1', find: 'ERR_A_4711' })).text, /ERR_A_4711 old log/);
  assert.equal(state.host.summaries.length, 0);
});

test('F07 another task, another account and extra arguments never reach a fold', async t => {
  const state = fixture(t); await state.start();
  const one = state.chat('anthropic', 'one'), two = state.chat('anthropic', 'two');
  for (const [chat, label] of [[one, 'SECRET_ONE'], [two, 'SECRET_TWO']]) {
    const steps = loginChat.with(3, result('call_a', label + ' ' + filler('log', 9000)));
    await local(chat, steps);
    await chat.send(steps);
    await chat.submit([loginEntry('anthropic')]);
    assert.equal((await chat.send(grow(steps))).reply.blocks, 1);
  }
  const bindings = state.host.nodeReplies.filter(item => item.method === 'bridge/prepare').map(item => item.reply.result.nativeSessionId);
  const file = path.join(state.directory, 'chosen.txt');
  const page = await two.call('decompress', { blockId: 'b1', toFile: file, binding: bindings[1], session_id: 'one', engine: 'bili' });
  assert(page.text.includes('SECRET_TWO') && !page.text.includes('SECRET_ONE') && !fs.existsSync(file));
  for (const binding of new Set(bindings)) assert.equal(count(await two.call('search_context', { query: 'SECRET_ONE', binding }), 'SECRET_ONE'), 0);
  const forged = { sessionId: 'two', target: { kind: 'task', id: 'two' }, format: 'anthropic', binding: bindings.find(value => value.startsWith('local-')), tool: 'search_context', args: { query: 'SECRET', limit: 5 } };
  assert((await state.worker.request('bridge/retrieve', forged)).error);
  assert((await state.worker.request('bridge/retrieve', { ...forged, target: { kind: 'bot', id: 'x' } })).error);
  const params = { ownerKey: randomUUID(), namespace: 'local' };
  assert((await state.worker.request('runtime/engines', { ...params, sessionIds: ['one'] })).error, 'one worker serves one account');
  await state.worker.stop();
  state.worker = startWorker({ PATH: process.env.PATH, HOME: state.directory, XDG_CONFIG_HOME: path.join(state.directory, 'config'), BILLION_CANDY_TEST_ROOT: path.join(state.directory, 'data') });
  assert.deepEqual((await state.worker.request('runtime/engines', { ...params, sessionIds: ['one'] })).result, { sessions: {}, overview: null });
  assert(!fs.existsSync(path.join(state.directory, 'data', params.ownerKey)));
});

test('C01 one view takes one batch, however often it is sent', async t => {
  const state = fixture(t); await state.start();
  const chat = state.chat(); await local(chat);
  await chat.send(loginChat);
  const answers = [await chat.submit([loginEntry()]), await chat.submit([loginEntry()]), await chat.submit([loginEntry('anthropic', loginSummary + ' Other.')])];
  assert.deepEqual(answers.map(answer => answer.status), ['pending', 'pending', 'refused']);
  const { sent, reply } = await chat.send(grow(loginChat));
  assert.equal(reply.blocks, 1);
  assert(!JSON.stringify(sent).includes('Other.'));
  assert.deepEqual(await stages(state).then(({ submitted, applied }) => ({ submitted, applied })), { submitted: 1, applied: 1 });
});

test('C01 an unreadable batch is explained at once, and its correction folds without a new notice', async t => {
  const state = fixture(t); await state.start();
  const chat = state.chat(); await local(chat);
  await chat.send(loginChat);
  const broken = JSON.stringify([loginEntry()]).replace('排查', '排查"'), kv = () => JSON.stringify(state.host.kv);
  const first = await chat.submit(broken);
  assert.equal(first.status, 'invalid');
  assert.match(first.message, /Nothing was queued: content is not valid JSON.*once more/);
  assert(!first.message.includes('排查') && !kv().includes('排查'));
  assert.equal((await stages(state)).submitted, 0);
  // The harness sends the answer first. The same refs still name the same messages.
  const second = grow(loginChat);
  await chat.send(second);
  assert.equal((await chat.submit([loginEntry()])).status, 'pending');
  const { reply } = await chat.send(grow(second));
  assert.equal(reply.blocks, 1);
  assert.deepEqual(await stages(state).then(({ submitted, applied }) => ({ submitted, applied })), { submitted: 1, applied: 1 });
});

test('C01 a second unreadable batch in a row ends the retries', async t => {
  const state = fixture(t); await state.start();
  const chat = state.chat(); await local(chat);
  await chat.send(loginChat);
  const answers = [await chat.submit('no range'), await chat.submit('no range'), await chat.submit([loginEntry()])];
  assert.deepEqual(answers.map(answer => answer.status), ['invalid', 'invalid', 'pending']);
  assert.match(answers[1].message, /until a notice asks/);
});

test('C01 two batches that arrive together cannot replace each other', async t => {
  const state = fixture(t); await state.start();
  const chat = state.chat(); await local(chat);
  await chat.send(loginChat);
  const calls = ['first', 'second'];
  await Promise.all(calls.map((callId, index) => state.host.emit({ type: 'tool-call', tool: 'compress', callId,
    args: { content: JSON.stringify([loginEntry('anthropic', loginSummary + (index ? ' Other.' : ''))]), session_context: { session_id: chat.id } } })));
  const answers = calls.map(callId => state.host.verdicts.find(item => item.type === 'tool-result' && item.callId === callId).result.status);
  assert.deepEqual(answers.sort(), ['pending', 'refused']);
  assert.equal((await stages(state)).submitted, 1);
});

for (const [age, usable] of [[59999, true], [60000, false], [60001, false]]) test(`C02 a view that is ${age} ms old is ${usable ? 'still valid' : 'expired'}`, async t => {
  let time = 1_800_000_000_000;
  const state = fixture(t, { now: () => time }); await state.start();
  const chat = state.chat();
  chat.at = async steps => { const event = payloadEvent(chat.id, Array.isArray(steps) ? toRequest('anthropic', steps) : steps); event.deadline = time + 10000; return (await state.host.emit(event))[0]; };
  await chat.at(loginChat); await chat.select('local');
  await chat.at(loginChat);
  // Partial requests and warmups neither use nor extend the view.
  time += 1000;
  assert.equal((await chat.at({ ...toRequest('responses', loginChat), previous_response_id: 'r' })).action, 'allow');
  assert.equal((await chat.at({ type: 'response.create', generate: false })).action, 'allow');
  time += age - 1000;
  assert.equal((await chat.submit([loginEntry()])).status, usable ? 'pending' : 'unavailable');
  assert.equal((await chat.call('search_context', { query: 'x' })).status, usable ? 'ok' : 'unavailable');
  if (usable) {
    assert.equal(count(await chat.at(grow(loginChat)), '[Folded section b1 '), 1);
    // Submitted in time, but the next request comes too late.
    await chat.submit([entry('m00010', 'm00010', 'The first draft was written and is kept in the notes for later use.')]);
    time += 60000;
    assert.equal(count(await chat.at(grow(loginChat, 2)), '[Folded section b'), 1);
  }
});

test('C03 a fold prepared after the deadline is neither sent nor kept', async t => {
  let hold = false;
  const state = fixture(t, { wrap: worker => ({ ...worker, async request(method, params) {
    const reply = await worker.request(method, params);
    if (method === 'bridge/prepare' && hold) await wait(700);
    return reply;
  } }) });
  await state.start();
  const chat = state.chat(); await local(chat);
  await chat.send(loginChat);
  await chat.submit([loginEntry()]);
  hold = true;
  assert.equal((await chat.send(grow(loginChat), { deadlineMs: 400 })).action, 'allow');
  await wait(600);
  hold = false;
  assert.equal(state.host.nodeCalls.filter(item => item.method === 'bridge/confirm').length, 1);
  assert.equal((await stages(state)).applied, 0);
  const { action, reply } = await chat.send(grow(loginChat));
  assert.deepEqual([action, reply.blocks], ['transform', 0]);
});

for (const lost of ['before', 'after']) test(`C04 the worker dies ${lost} the fold is stored`, async t => {
  let armed = false;
  const state = fixture(t, { wrap: (worker, self) => ({ ...worker, async request(method, params) {
    if (method !== 'bridge/confirm' || !armed) return worker.request(method, params);
    armed = false;
    if (lost === 'after') await worker.request(method, params);
    await self.worker.stop();
    self.worker = startWorker({ PATH: process.env.PATH, HOME: self.directory, XDG_CONFIG_HOME: path.join(self.directory, 'config'), BILLION_CANDY_TEST_ROOT: path.join(self.directory, 'data') }, { timeoutMs: 15000 });
    return { error: { message: 'Worker exited' } };
  } }) });
  await state.start();
  const chat = state.chat(); await local(chat);
  await chat.send(loginChat);
  await chat.submit([loginEntry()]);
  armed = true;
  const { sent } = await chat.send(grow(loginChat));
  assert.equal(count(sent, '[Folded section b1 '), 1, 'the request itself was already sent');
  const kept = lost === 'after';
  assert.equal((await stages(state)).applied, kept ? 1 : 0);
  assert.equal((await chat.call('search_context', { query: 'ERR_A_4711' })).status, kept ? 'ok' : 'unavailable');
  const next = await chat.send(grow(loginChat, 2));
  assert.deepEqual([next.reply.engine, next.reply.blocks, count(next.sent, 'ERR_A_4711')], ['local', kept ? 1 : 0, kept ? 0 : 1]);
});

test('C07 a provider switch while a fold is being stored leaves no usable view', async t => {
  const confirming = Promise.withResolvers(), release = Promise.withResolvers();
  let armed = false;
  const state = fixture(t, { wrap: worker => ({ ...worker, async request(method, params) {
    if (method === 'bridge/confirm' && armed) { armed = false; confirming.resolve(); await release.promise; }
    return worker.request(method, params);
  } }) });
  await state.start();
  const chat = state.chat('responses'), here = { model: 'same', providerId: 'here' };
  await chat.send(loginChat, { route: here }); await chat.select('local');
  await chat.send(loginChat, { route: here });
  await chat.submit([loginEntry('responses')]);
  armed = true;
  const pending = chat.send(grow(loginChat), { route: here });
  await confirming.promise;
  const event = payloadEvent(chat.id, { ...toRequest('responses', loginChat), previous_response_id: 'r' });
  event.data.route = { agentKind: 'pi', model: 'same', providerId: 'elsewhere' };
  assert.equal((await state.host.emit(event)).at(-1).action, 'allow');
  release.resolve();
  await pending.catch(() => {});
  assert.equal((await chat.submit([loginEntry('responses')])).status, 'unavailable');
  // A complete request to the new provider may use what was stored, not what
  // was measured or offered before.
  const moved = await chat.send(grow(loginChat, 2), { route: { model: 'same', providerId: 'elsewhere' } });
  assert.deepEqual([moved.reply.blocks, moved.reply.context.measured], [1, false]);
});

test('C08 local adopts Bili b1, adds its own b2, and Bili resumes only an unchanged history', async t => {
  const state = fixture(t, { config: { ...biliTuning, ...tuning } }); await state.start();
  const chat = state.chat(), summary = name => `${name} summary: the logs were read, the gateway configuration is the suspect and nothing was changed.`;
  const { reply } = await chat.send(loginChat);
  const [range] = reply.ranges;
  await chat.submit([entry(range.startRef, range.endRef, summary('NATIVE'))]);
  const native = await chat.send(grow(loginChat));
  assert.equal(count(native.sent, 'NATIVE summary') > 0, true);
  assert.equal((await chat.select('local')).ok, true);
  // Nothing offered by the other engine can be used any more.
  assert.equal((await chat.submit([loginEntry()])).status, 'unavailable');
  assert.equal((await chat.call('decompress', { blockId: 'b1' })).status, 'unavailable');
  const switched = await chat.send(grow(loginChat));
  assert.deepEqual([switched.reply.engine, switched.reply.blocks, count(switched.sent, 'NATIVE summary')], ['local', 1, 1]);
  await chat.submit([entry('m00006','m00008',summary('LOCAL'))]);
  assert.equal(count((await chat.send(grow(loginChat, 2))).sent, 'LOCAL summary'), 1);
  assert.match((await chat.call('search_context', { query: 'summary' })).text, /LOCAL/);
  assert.equal((await chat.status()).currentEngine, undefined, 'a task shows no companion reading');

  assert.equal((await chat.select('bili')).engine, 'bili');
  assert.equal((await chat.call('decompress', { blockId: 'b1' })).status, 'unavailable');
  const back = await chat.send(grow(loginChat, 3));
  assert.notEqual(back.reply.engine, 'local');
  assert.deepEqual([back.reply.nativeSessionId, back.reply.blocks], [native.reply.nativeSessionId, 1]);
  assert.equal(count(back.sent, 'LOCAL summary'), 0);
  // The other engine's calls stay in the history as ordinary messages.
  const content = JSON.stringify([loginEntry('anthropic', summary('LOCAL'))]);
  const recorded = [...grow(loginChat, 3), toolCall('fold', 'mcp__cindy__ghost_call', { ghost_id: 'billion-candy', namespace: 'local', tool: 'compress', args: { content } }), result('fold', 'pending'), say('ok'), user('Go on')];
  assert.equal((await chat.send(recorded)).reply.blocks, 1);
  const edited = grow(loginChat, 3).with(3, result('call_a', 'edited ' + filler('log', 6000)));
  assert.equal((await chat.send(edited)).reply.blocks, 0);
});

test('C09 a storage fault passes the request through once and returns only that chat to Bili', async t => {
  const state = fixture(t); await state.start();
  const chat = state.chat(), healthy = state.chat('responses');
  await local(chat); await local(healthy);
  await chat.send(loginChat);
  // One request it cannot read says nothing about the engine.
  assert.equal((await healthy.send({ ...toRequest('responses', loginChat), input: [{ type: 'compaction_trigger' }] })).action, 'allow');
  assert.equal((await healthy.send(loginChat)).reply.engine, 'local');
  await state.dashboard(); // Flush the activity checkpoint before testing a cold restart.
  await state.worker.stop();
  const directory = path.join(state.account, 'local/v1');
  fs.renameSync(directory, directory + '-away');
  fs.writeFileSync(directory, 'not a directory');
  await state.start();
  assert.equal((await chat.send(loginChat)).action, 'allow');
  const next = await chat.send(loginChat);
  assert.deepEqual([next.action, next.reply.engine], ['transform', undefined]);
  const { engines, events } = await state.dashboard();
  assert.deepEqual([engines.sessions[chat.id].engine, engines.sessions[chat.id].fallback.reason, engines.sessions[healthy.id].engine], ['bili', 'storage', 'local']);
  assert(events.some(event => event.state === 'engine-local'));
  // The user can choose it again once the cause is gone.
  await state.worker.stop();
  fs.rmSync(directory); fs.renameSync(directory + '-away', directory);
  await state.start();
  assert.equal((await healthy.send(loginChat)).reply.engine, 'local');
  assert.equal((await chat.select('local')).ok, true);
  assert.equal((await chat.send(loginChat)).reply.engine, 'local');
});

test('damaged data is set aside when the user chooses the local engine again', async t => {
  const state = fixture(t); await state.start();
  const chat = state.chat(); await local(chat);
  await chat.send(loginChat);
  await state.worker.stop();
  const directory = path.join(state.account, 'local/v1');
  for (const name of fs.readdirSync(directory)) fs.writeFileSync(path.join(directory, name), 'damaged '.repeat(1000));
  await state.start();
  assert.equal((await chat.send(loginChat)).action, 'allow');
  assert.equal((await state.dashboard()).engines.sessions[chat.id].fallback.reason, 'integrity');
  assert.equal((await chat.select('local')).ok, true);
  assert.equal(fs.readdirSync(path.join(state.account, 'local')).filter(name => name.startsWith('damaged-')).length, 1);
  assert.deepEqual([(await chat.send(loginChat)).reply.engine, (await state.dashboard()).engines.sessions[chat.id].fallback], ['local', undefined]);
});

test('the local engine works while Bili cannot start', async t => {
  const state = fixture(t); await state.start();
  const chat = state.chat(), other = state.chat('anthropic', 'other');
  await local(chat); await other.send(loginChat);
  await state.worker.stop();
  const components = path.join(state.account, 'components');
  for (const name of fs.readdirSync(components)) if (name.endsWith('.json')) fs.rmSync(path.join(components, name));
  fs.mkdirSync(path.join(components, 'states', randomUUID()));
  await state.start();
  assert.equal((await other.send(loginChat)).action, 'allow');
  assert.equal((await chat.send(loginChat)).reply.engine, 'local');
});

test('only a chat that Cindy has delivered can be switched, and unsupported settings are named', async t => {
  const state = fixture(t); await state.start();
  const chat = state.chat();
  assert.deepEqual(await chat.select('local'), { ok: false, error: 'session', engine: undefined });
  await chat.send(loginChat);
  assert.equal((await chat.select('other')).ok, false);
  state.target = () => ({ kind: 'bot', id: 'someone' });
  assert.equal((await chat.select('local')).ok, false);
  state.target = id => ({ kind: 'task', id });
  state.setConfig({ messageTimestamps: true });
  assert.deepEqual(await chat.select('local'), { ok: false, error: 'option-messageTimestamps', engine: 'bili' });
  assert.equal(fs.existsSync(path.join(state.account, 'local/selection.json')), false);
  assert.equal((await chat.send(loginChat)).action, 'transform');
  assert((await state.dashboard()).events.some(event => event.state === 'engine-failed'));
  // Set later, it ends the choice instead of being ignored.
  state.setConfig({ turnAligned: false });
  assert.equal((await chat.select('local')).ok, true);
  state.setConfig({ messageTimestamps: true });
  await state.start();
  assert.equal((await chat.send(loginChat)).action, 'allow');
  assert.equal((await state.dashboard()).engines.sessions[chat.id].fallback.reason, 'option-messageTimestamps');
});

test('requireNudge refuses an unprompted summary at once', async t => {
  const state = fixture(t, { config: { requireNudge: true } }); await state.start();
  const chat = state.chat(); await local(chat);
  await chat.send(loginChat);
  assert.equal((await chat.submit([loginEntry()])).status, 'refused');
  assert.equal((await stages(state)).submitted, 0);
});

test('a companion sees local readings, settled usage and its choice in status', async t => {
  const model = 'synthetic-model', bot = { kind: 'bot', id: 'companion', label: 'Synthetic companion' };
  let messages;
  const people = [{ sessionId: 'chat-anthropic', role: 'user', clientId: 'u', createdAt: new Date(Date.now() - 60000).toISOString() }];
  const answer = (id, requests) => ({ role: 'assistant', sessionId: 'chat-anthropic', clientId: id, createdAt: new Date(Date.now() + 1000).toISOString(),
    agentMeta: { replyToClientId: 'u', turnUsageDetails: { trace: { requests }, model, inputTokens: 900, cacheReadTokens: 6100, outputTokens: 80 } } });
  const state = fixture(t, { target: () => bot, capabilities: async () => ({ ok: true, features: { 'models.publicPrices': true } }),
    chatHistory: async (server, tool) => server === 'model-prices'
      ? { structuredContent: { ok: true, quotes: [{ model, quotes: [{ providerId: 'fixture', agents: ['pi'], source: 'provider-reference', currency: 'USD', inputPerMtok: 3, cacheReadPerMtok: 0.3, outputPerMtok: 15 }] }] } }
      : tool === 'list_sessions' ? { structuredContent: { ok: true, sessions: [{ id: 'chat-anthropic', companion: { id: 'companion', role: 'canonical' } }] } }
      : { structuredContent: { ok: true, messages: messages ?? people } } });
  await state.start();
  const chat = state.chat(), route = { model, providerId: 'fixture' };
  const turn = async (steps, id, requests) => {
    await state.host.emit({ type: 'event', name: 'did-turn-start', data: { sessionId: chat.id } });
    const sent = await chat.send(steps, { route });
    messages = [answer(id, requests), ...people];
    await state.host.emit({ type: 'event', name: 'did-turn-end', data: { sessionId: chat.id, endReason: 'completed' } });
    return sent;
  };
  await chat.send(loginChat, { route }); await chat.select('local');
  await chat.send(loginChat, { route });
  const status = await chat.status();
  assert.deepEqual([status.currentContext.source, status.currentCompression.state, status.currentEngine.engine], ['local', 'available', 'local']);
  await chat.submit([loginEntry()]);
  await turn(grow(loginChat), 'several', 2);
  assert.equal((await state.dashboard()).engines.overview.receipts, 0, 'a sum over several requests proves nothing');
  await turn(grow(loginChat, 2), 'single', 1);
  const { overview, sessions } = (await state.dashboard()).engines;
  assert.deepEqual([overview.receipts, overview.priced, overview.inputTokens, overview.cachedTokens], [1, 1, 7000, 6100]);
  assert.equal(overview.net, overview.gross - overview.replay - overview.summaries);
  assert(overview.savedUsd > 0 && overview.spentUsd > 0);
  assert.deepEqual([sessions[chat.id].summary.blocks, sessions[chat.id].summary.receipts], [1, 1]);
  assert.equal((await turn(grow(loginChat, 3), 'next', 1)).reply.context.measured, true);
  // The companion counts as handled, and Bili's own ledger knows nothing of it.
  const native = (await state.host.fromSettings({ type: 'native-overview', reqId: 'n' })).at(-1).overview;
  assert.deepEqual([native.foldsTotal, native.inputTokens], [0, 0]);
  assert.equal((await state.host.fromSettings({ type: 'measured-overview', reqId: 'm' })).at(-1).usage.chats, 1);

  // Claude's own summary request reuses the fold and gets no instructions.
  const prompt = { type: 'text', text: 'Your task is to create a detailed summary of the conversation so far.' };
  const request = toRequest('anthropic', grow(loginChat, 3));
  request.messages.push({ role: 'assistant', content: 'Done' }, { role: 'user', content: [prompt] });
  const summary = await chat.send({ ...request, tools: undefined }, { route });
  assert.equal(count(summary.sent, '[Folded section b1 '), 1);
  assert.equal(count(summary.sent, 'Context folding'), 0);
  assert.equal((await chat.submit([loginEntry()])).status, 'unavailable');
});

test('an account keeps its local folds when it moves to the marketplace copy', async t => {
  const state = fixture(t), hostRoot = path.join(state.directory, 'desktop/owners', 'a'.repeat(20), 'cindy-brain/_ns');
  const env = { PATH: process.env.PATH, HOME: state.directory, XDG_CONFIG_HOME: path.join(state.directory, 'config'), BILLION_CANDY_TEST_ROOT: path.join(state.directory, 'data') };
  const install = (channel, kv) => {
    const node = path.join(hostRoot, channel, 'billion-candy/node');
    fs.cpSync(path.join(root, 'plugin/node'), node, { recursive: true });
    const worker = startWorker(env, { entry: path.join(node, 'worker.cjs'), timeoutMs: 15000 });
    state.extraWorkers.push(worker);
    state.host = createHost({ worker, kv, instanceId: channel === 'local' ? '_ns__local__billion-candy' : '_root__billion-candy', resolveSession: id => ({ kind: 'task', id }) });
    return { host: state.host, worker };
  };
  const source = install('local', { _nativeOwnerKey: randomUUID() }), chat = state.chat();
  await local(chat);
  await chat.send(loginChat); await chat.submit([loginEntry()]);
  assert.equal((await chat.send(grow(loginChat))).reply.blocks, 1);
  const ask = async (host, type) => (await host.fromSettings({ type, reqId: randomUUID() })).at(-1);
  assert.equal((await ask(source.host, 'export-local-state')).maintenance.migration, 'exported');
  const target = install('_root', {});
  assert.equal((await ask(target.host, 'maintenance-status')).maintenance.migration, 'import-ready');
  assert.equal((await ask(target.host, 'import-local-state')).maintenance.migration, 'imported');
  const moved = await chat.send(grow(loginChat, 2));
  assert.deepEqual([moved.reply.engine, moved.reply.blocks, count(moved.sent, 'ERR_A_4711')], ['local', 1, 0]);
  assert.match((await chat.call('decompress', { blockId: 'b1', find: 'ERR_A_4711' })).text, /old log/);
  // The components' own checkpoints never contain local data.
  const packages = fs.readdirSync(path.join(state.directory, 'data'), { recursive: true }).map(String).filter(name => name.includes('state.sqlite'));
  assert(packages.length && packages.every(name => !name.includes('components')));
});

test('large chats use patches and oversized changes travel in pages', async t => {
  const state = fixture(t); await state.start();
  const chat = state.chat('responses');
  // Three bytes per character: the whole request would not fit in one answer.
  const large = [user('Start'), ...Array.from({ length: 8 }, (_, index) => [toolCall('big' + index), result('big' + index, '记录'.repeat(25000)), say('Read ' + index)]).flat(), user('Latest'), ...tailSteps];
  await local(chat, large);
  const { action, sent, reply } = await chat.send(large);
  assert.equal(action, 'transform');
  assert.equal(count(sent, '记录'.repeat(25000)), 8);
  assert(Buffer.byteLength(JSON.stringify(sent)) > 1_100_000 && Buffer.byteLength(JSON.stringify(reply.patch)) < 200_000);
  assert.deepEqual(sent.tools, toRequest('responses', large).tools);
  const pasted = [user('记录'.repeat(200000)), say('ok'), user('Latest'), ...tailSteps];
  assert.equal(count((await chat.send(pasted)).sent, '记录'.repeat(200000)), 1);
  assert(state.host.nodeCalls.some(call => call.method === 'bridge/download'));
  assert.equal((await chat.send(large)).action, 'transform');
});

test('switching one chat leaves the offers of another in place', async t => {
  const state = fixture(t); await state.start();
  const one = state.chat('anthropic', 'one'), two = state.chat('anthropic', 'two');
  await local(one); await two.send(loginChat);
  await one.send(loginChat); await one.submit([loginEntry()]);
  assert.equal((await two.select('local')).ok, true);
  assert.equal((await one.send(grow(loginChat))).reply.blocks, 1);
});

test('C08b first Bili request after restart does not invalidate a different local view', async t => {
  const state = fixture(t); await state.start();
  const one = state.chat('anthropic', 'local-one'), two = state.chat('anthropic', 'bili-two');
  await local(one);
  await state.start();
  await one.send(loginChat);
  assert.equal((await one.submit([loginEntry()])).status, 'pending');
  await two.send(loginChat);
  const folded = await one.send(grow(loginChat));
  assert.equal(folded.reply.blocks, 1);
  const { localRewrite } = await one.status();
  assert.equal(localRewrite.source, 'plugin-verdict');
  assert.equal(localRewrite.outputChars, JSON.stringify(folded.sent).length);
  assert(localRewrite.outputChars < localRewrite.inputChars);
  assert.equal((await two.status()).localRewrite, undefined);
});

test('C03b a late send cannot publish a local draft or count a successful fold', async t => {
  let late = false;
  const state = fixture(t, { onSend: message => { if (late && message.action === 'transform') state.clock += 11000; } });
  await state.start();
  const chat = state.chat(); await local(chat);
  await chat.send(loginChat); await chat.submit([loginEntry()]);
  late = true;
  assert.equal((await chat.send(grow(loginChat))).action, 'transform');
  late = false;
  const status = await chat.status();
  assert.deepEqual([status.state, status.blocks, status.stages.applied, status.localRewrite], ['unconfirmed', 0, 0, undefined]);
  assert.equal((await chat.send(grow(loginChat, 2))).reply.blocks, 0);
});

test('C07b losing the session target invalidates pending writes and readback', async t => {
  const state = fixture(t); await state.start();
  const chat = state.chat(); await local(chat);
  await chat.send(loginChat);
  const resolve = state.target;
  state.target = () => undefined;
  assert.equal((await chat.submit([loginEntry()])).status, 'unavailable');
  state.target = resolve;
  assert.equal((await chat.call('search_context', { query: 'ERR_A_4711' })).status, 'unavailable');
});

// Cindy can reuse one session ID for independent full histories. Model the
// interleaving without inventing a thread identifier on either hook.
const sibling = name => loginChat.with(3, result('call_a', name + ' ' + filler('sibling log', 9000)));
const answered = (steps, content, reply, name = gatewayName, id = 'fold' + steps.length) => [...steps,
  toolCall(id, name, { ghost_id: 'billion-candy', namespace: 'local', tool: 'compress', args: { content } }),
  result(id, JSON.stringify({ ok: true, result: reply }), { name }), say('ok'), user('next')];
for (const format of formats) test('C10 interleaved submissions stay with their full history, ' + format, async t => {
  const state = fixture(t); await state.start();
  const chat = state.chat(format), other = sibling('OTHER_731');
  await local(chat);
  const a = await chat.send(loginChat);
  assert.equal((await chat.submit([loginEntry(format, 'FIRST ' + loginSummary)])).status, 'pending');
  const b = await chat.send(other);
  assert.notEqual(a.reply.nativeSessionId, b.reply.nativeSessionId);
  assert.equal(b.reply.outcome, null);
  assert.deepEqual([b.reply.blocks, count(b.sent, 'FIRST '), count(b.sent, 'ERR_A_4711')], [0, 0, 0]);
  const content = JSON.stringify([loginEntry(format, 'SECOND ' + loginSummary)]);
  const ack = await chat.submit(content);
  assert.equal(ack.status, 'pending');
  assert.ok(ack.receipt);
  assert.equal((await chat.submit(content)).receipt, ack.receipt);
  for (const [steps, own, foreign, original, hidden, copies] of [
    [grow(loginChat), 'FIRST ', 'SECOND ', 'ERR_A_4711', 'OTHER_731', 1],
    // The original tool arguments remain visible alongside the new summary.
    [answered(other, content, ack), 'SECOND ', 'FIRST ', 'OTHER_731', 'ERR_A_4711', 2],
  ]) {
    const { reply, sent } = await chat.send(steps);
    assert.deepEqual([reply.blocks, count(sent, own), count(sent, foreign), count(sent, original)], [1, copies, 0, 0]);
    const page = await chat.call('decompress', { blockId: 'b1', find: original });
    assert.ok(page.text.includes(original) && !page.text.includes(hidden));
    assert.equal(count(await chat.call('search_context', { query: hidden }), hidden), 0);
  }
  const again = await chat.send(grow(loginChat, 2));
  assert.equal(again.reply.outcome, null);
  assert.equal(count(again.sent, 'FIRST '), 1);
  assert.equal((await stages(state)).applied, 2);
});

test('C10 a late call cannot fold the current sibling without its own gateway result', async t => {
  const state = fixture(t); await state.start();
  const chat = state.chat(), other = sibling('OTHER_LATE');
  await local(chat); await chat.send(loginChat); await chat.send(other);
  // The call is from A, but only B is current. Never reassign it to A based
  // on the caller's refs, or apply it to B because both have the same refs.
  const content = JSON.stringify([loginEntry('anthropic', 'LATE_SUMMARY ' + loginSummary)]);
  const ack = await chat.submit(content);
  assert.ok(ack.receipt);
  assert.equal((await chat.send(answered(loginChat, content, ack))).reply.blocks, 0);
  const fake = answered(other, 'unrelated', ack, 'other_tool');
  fake[fake.length - 1] = user('Copied receipt ' + ack.receipt);
  const { sent, reply } = await chat.send(fake);
  assert.deepEqual([reply.blocks, count(sent, 'OTHER_LATE'), count(sent, 'LATE_SUMMARY')], [0, 1, 0]);
  assert.equal((await stages(state)).applied, 0);
});

for (const boundary of ['expiry', 'engine', 'provider', 'target', 'restart']) test('C10 invalidates waiting submissions on ' + boundary, async t => {
  let time = Date.now();
  const state = fixture(t, { now: () => time }); await state.start();
  const chat = state.chat(), other = sibling('OTHER');
  const send = (steps, providerId = 'one') => chat.send(steps, { route: { providerId } });
  await local(chat); await send(loginChat);
  assert.equal((await chat.submit([loginEntry()])).status, 'pending');
  state.clock = 30000; time += 30000;
  await send(other);
  if (boundary === 'expiry') { state.clock += 30000; time += 30000; }
  if (boundary === 'engine') { await chat.select('bili'); await chat.select('local'); }
  if (boundary === 'provider') await send(grow(other), 'two');
  if (boundary === 'target') {
    const restore = state.target;
    state.target = () => undefined;
    assert.equal((await chat.call('decompress', { blockId: 'b1' })).status, 'unavailable');
    state.target = restore;
  }
  if (boundary === 'restart') await state.start();
  const { sent, reply } = await send(grow(loginChat));
  assert.deepEqual([reply.engine, reply.blocks, count(sent, 'ERR_A_4711')], ['local', 0, 1]);
});

test('C10 bounds pending histories without evicting a newer submission', async t => {
  const state = fixture(t); await state.start();
  const chat = state.chat(); await local(chat);
  const histories = Array.from({ length: 5 }, (_, index) => sibling('LINE_' + index));
  const content = JSON.stringify([loginEntry()]);
  let latest;
  for (const steps of histories) {
    assert.equal((await chat.send(steps)).reply.blocks, 0);
    latest = await chat.submit(content);
    assert.equal(latest.status, 'pending');
  }
  assert.equal((await chat.send(grow(histories[0]))).reply.blocks, 0);
  assert.equal((await chat.send(answered(histories[4], content, latest))).reply.blocks, 1);
});

test('W03b Codex transforms advertise the registered local readback tool', async t => {
  const state = fixture(t); await state.start();
  const chat = state.chat('responses'); await local(chat);
  const event = payloadEvent(chat.id, toRequest('responses', loginChat));
  event.data.route.agentKind = 'codex';
  const [verdict] = await state.host.emit(event);
  assert.equal(verdict.action, 'transform');
  assert.equal(verdict.readbackTool, 'decompress');
  assert.equal((await chat.call('search_context', { query: 'before' })).status, 'ok');
});

test('W01c a refreshed Claude catalogue and a plain ToolSearch response get new ranges, never an old binding', async t => {
  const state = fixture(t, { config: { modelContextLimit: 200000, nudgeGrowthTokens: 1000, requireNudge: true } });
  await state.start();
  const chat = state.chat(), route = { agentKind: 'cc', providerId: 'synthetic' };
  await local(chat);
  // Grow beyond the normal reminder interval but stay below first sight.
  await chat.send(loginChat, { route });
  const steps = [...loginChat, say('First part done.'), user('新'.repeat(23000))];
  const first = await chat.send(steps, { route });
  assert.equal(first.reply.nudgeOutcome, 'injected');
  const loaded = toRequest('anthropic', [...steps, toolCall('lookup', 'ToolSearch', { query: 'select:mcp__cindy__ghost_call' }),
    result('lookup', 'Loaded the gateway.')]);
  loaded.messages.unshift({ role: 'system', content: 'Updated catalogue.' });
  const next = await chat.send(loaded, { route });
  assert.notEqual(next.reply.nativeSessionId, first.reply.nativeSessionId);
  assert.equal(next.reply.reminderReason, 'gateway-loaded');
  assert.equal(next.reply.view.accepts, true);
  assert.equal(next.reply.view.noticeTier, undefined);
  assert.equal(next.reply.blocks, 0);
  assert.equal(count(next.sent, '[Context notice,'), 1);
});

// C19: a WebSocket delta changes neither the authorized view nor SQLite.
const codexRoute = { route: { agentKind: 'codex', model: 'synthetic-model', providerId: 'official' } };
const delta = { type: 'response.create', input: [], previous_response_id: 'resp_synthetic' };
test('C19 an accepted Codex submission waits for a full replay without keeping tool access alive', async t => {
  const start = Date.now(), state = fixture(t, { now: () => start + state.clock });
  await state.start();
  const chat = state.chat('responses');
  await local(chat);
  await chat.send(loginChat, codexRoute);
  const content = [loginEntry('responses', 'DELAYED ' + loginSummary)];
  assert.equal((await chat.submit(content)).status, 'pending');
  const before = saved(state);
  for (const age of [3000, 61000, 120000]) {
    state.clock = age;
    assert.equal((await chat.send(delta, codexRoute)).action, 'allow');
  }
  assert.deepEqual(saved(state), before);
  assert.equal((await chat.submit(content)).status, 'unavailable');
  assert.equal((await chat.call('decompress', { blockId: 'b1' })).status, 'unavailable');
  assert.equal((await chat.status()).localRewrite, undefined);
  // Exercise global expiry cleanup, then the same-ID waiting list.
  await state.chat('responses', 'another').send(loginChat, codexRoute);
  const other = await chat.send(sibling('UNRELATED'), codexRoute);
  assert.deepEqual([other.reply.blocks, count(other.sent, 'DELAYED')], [0, 0]);
  state.clock = 899999;
  const replay = await chat.send(grow(loginChat), codexRoute);
  assert.deepEqual([replay.reply.blocks, count(replay.sent, 'DELAYED'), count(replay.sent, 'ERR_A_4711')], [1, 1, 0]);
  assert.equal((await chat.send(grow(loginChat, 2), codexRoute)).reply.outcome, null);
  assert.equal(saved(state).commits.length, 1);
});

for (const stop of ['no delta', 'prewarm', 'conversation', 'too late', 'limit', 'route', 'selection', 'target', 'restart'])
test('C19 no delayed Codex replay after ' + stop, async t => {
  const start = Date.now(), state = fixture(t, { now: () => start + state.clock });
  await state.start();
  const chat = state.chat('responses');
  await local(chat); await chat.send(loginChat, codexRoute);
  assert.equal((await chat.submit([loginEntry('responses')])).status, 'pending');
  state.clock = stop === 'too late' ? 60000 : 1000;
  if (stop !== 'no delta') await chat.send(stop === 'prewarm' ? { ...delta, generate: false }
    : stop === 'conversation' ? { conversation: 'elsewhere' } : delta, codexRoute);
  if (stop === 'route') await chat.send(delta, { route: { ...codexRoute.route, providerId: 'elsewhere' } });
  if (stop === 'selection') { await chat.select('bili'); await chat.select('local'); }
  if (stop === 'target') {
    const resolve = state.target;
    state.target = () => undefined;
    assert.equal((await chat.call('decompress', { blockId: 'b1' })).status, 'unavailable');
    state.target = resolve;
  }
  if (stop === 'restart') await state.start();
  if (stop === 'limit') { state.clock = 899999; await chat.send(delta, codexRoute); }
  state.clock = stop === 'limit' ? 900000 : 65000;
  const replay = await chat.send(grow(loginChat), codexRoute);
  assert.deepEqual([replay.reply.blocks, count(replay.sent, 'ERR_A_4711'), saved(state).commits.length], [0, 1, 0]);
});

// C20–21: structural replay of the official Codex session. All text, IDs
// and encrypted placeholders are synthetic. No account or live model needed.
const codexItems = steps => toRequest('responses', steps).input.map(item =>
  item.role === 'user' ? { ...item, id: 'msg_' + randomUUID() } : item);
const appendCodex = (body, steps) => ({ ...body, input: [...body.input, ...codexItems(steps)] });
const compactCodex = (body, name = 'one') => ({ ...body, input: [
  { role: 'developer', content: 'refreshed tool catalog ' + name },
  ...body.input.filter(item => item.role === 'user'),
  ...codexItems([user('<environment_context>new</environment_context>')]),
  { type: 'compaction', encrypted_content: 'opaque-' + name },
  ...codexItems([user('continue ' + name)]),
] });
async function foldedCodex(t, { ids = true, wrap } = {}) {
  const state = fixture(t, { config: {}, wrap });
  await state.start();
  const chat = state.chat('responses');
  await local(chat);
  const steps = loginChat.with(0, user('RC_ROW_71 ' + filler('synthetic ledger', 6250)));
  const request = toRequest('responses', steps, { prompt_cache_key: 'private synthetic thread' });
  if (ids) request.input = codexItems(steps);
  await chat.send(request, codexRoute);
  const batch = [entry('m00001', 'm00008', 'ARCHIVE_SUMMARY ' + loginSummary)];
  assert.equal((await chat.submit(batch)).status, 'pending');
  const before = appendCodex(request, [say('ok'), user('check the ledger')]);
  const fold = await chat.send(before, codexRoute);
  assert.deepEqual([fold.reply.blocks, count(fold.sent, 'RC_ROW_71'), count(fold.sent, 'ERR_A_4711')], [1, 0, 0]);
  return { state, chat, before, fold, batch };
}

test('C20 Codex checkpoints preserve read-only b1, then b2, across another fold and restart', async t => {
  const { state, chat, before, fold } = await foldedCodex(t);
  const old = await chat.call('decompress', { blockId: 'b1' });
  const body = appendCodex(compactCodex(before), [user(filler('NEW_ROW_17', 6400)), ...tailSteps]);
  const first = await chat.send(body, codexRoute);
  assert.notEqual(first.reply.nativeSessionId, fold.reply.nativeSessionId);
  assert.deepEqual([first.reply.blocks, count(first.sent, 'opaque-one'), count(first.sent, 'ARCHIVE_SUMMARY')], [0, 1, 0]);
  assert.equal(first.reply.context.foldCount, 0);
  const read = (blockId = 'b1', args = {}) => chat.call('decompress', { blockId, ...args });
  assert.deepEqual(await read(), { ...old, archived: true });
  assert.match((await read('b1', { offset: old.nextOffset })).text, /ERR_B_9235/);
  assert.match((await chat.call('search_context', { query: 'ERR_A_4711' })).text, /b1 .archived.*ERR_A_4711/);
  assert.match((await chat.call('search_context', { query: 'ARCHIVE_SUMMARY' })).text, /b1 .archived/);
  const index = body.input.findIndex(item => JSON.stringify(item).includes('NEW_ROW_17')) + 1;
  // A checkpoint switches bindings while the former view may still be in
  // flight. As for a sibling, only the paired gateway receipt can settle it.
  const content = JSON.stringify([entry('m' + index, 'm' + index, 'NEXT_SUMMARY ' + loginSummary)]);
  const ack = await chat.submit(content);
  assert.equal(ack.status, 'pending');
  assert.ok(ack.receipt);
  const after = appendCodex(body, answered([], content, ack));
  const second = await chat.send(after, codexRoute);
  assert.deepEqual([second.reply.blocks, count(second.sent, '[Folded section b2 '), count(second.sent, 'NEW_ROW_17')], [1, 1, 0]);
  assert.match((await read()).text, /RC_ROW_71/);
  assert.match((await read('b2')).text, /NEW_ROW_17/);
  const twice = compactCodex(after, 'two');
  assert.equal((await chat.send(twice, codexRoute)).reply.blocks, 0);
  await state.start();
  assert.equal((await read()).status, 'unavailable');
  const fresh = await chat.send(appendCodex(twice, [say('yes'), user('resume')]), codexRoute);
  assert.equal(fresh.reply.blocks, 0);
  assert.deepEqual(await read(), { ...old, archived: true });
  assert.equal((await read('b2')).archived, true);
  const db = saved(state);
  assert.deepEqual([db.commits.length, db.blocks.map(b => b.id).sort()], [2, [1, 2]]);
  assert.doesNotMatch(JSON.stringify(db.sessions.map(row => row.offer)), /private synthetic thread|msg_|opaque-one|RC_ROW_71|ARCHIVE_SUMMARY/);
});

test('C20 Codex without stable IDs only recovers the retained user text', async t => {
  const { chat, before } = await foldedCodex(t, { ids: false });
  await chat.send(compactCodex(before), codexRoute);
  const page = await chat.call('decompress', { blockId: 'b1', find: 'RC_ROW_71' });
  assert.deepEqual([page.status, page.archived, page.retainedUserTextOnly], ['ok', true, true]);
  assert.match(page.text, /RC_ROW_71/);
  assert.doesNotMatch(page.text, /ERR_A_4711|read_log|ERR_B_9235|ARCHIVE_SUMMARY/);
  for (const query of ['ERR_A_4711', 'ARCHIVE_SUMMARY'])
    assert.equal(count(await chat.call('search_context', { query }), query), 0);
});

for (const change of ['user', 'id', 'cache', 'marker', 'provider', 'selection', 'sibling', 'old revision'])
test('C21 Codex checkpoint cannot grant access across ' + change, async t => {
  const { chat, before } = await foldedCodex(t);
  const body = structuredClone(compactCodex(before));
  if (change === 'user') body.input[1].content[0].text += ' edited';
  if (change === 'id') body.input[1].id = 'msg_' + randomUUID();
  if (change === 'cache') body.prompt_cache_key = 'another thread';
  if (change === 'marker') body.input.splice(-2, 1, ...codexItems([user(JSON.stringify(body.input.at(-2)))]));
  if (change === 'selection') { await chat.select('bili'); await chat.select('local'); }
  if (change === 'sibling') {
    const different = structuredClone(before);
    different.input[3].output = 'never reveal this sibling ' + filler('other', 6100);
    await chat.send(different, codexRoute);
    await chat.send(before, codexRoute);
  }
  if (change === 'old revision') {
    await chat.send(body, codexRoute);
    assert.equal((await chat.call('decompress', { blockId: 'b1' })).archived, true);
    await chat.send(appendCodex(before, [user('changed old history')]), codexRoute);
  }
  const route = change === 'provider' ? { ...codexRoute.route, providerId: 'another' } : codexRoute.route;
  assert.equal((await chat.send(body, { route })).reply.blocks, 0);
  assert.equal((await chat.call('decompress', { blockId: 'b1' })).status, 'not-found');
  assert.equal(count(await chat.call('search_context', { query: 'ERR_A_4711' }), 'ERR_A_4711'), 0);
});

test('C19 identical input on another cache key cannot consume a deferred batch', async t => {
  const start = Date.now(), state = fixture(t, { now: () => start + state.clock });
  await state.start();
  const chat = state.chat('responses');
  await local(chat);
  const source = toRequest('responses', loginChat, { prompt_cache_key: 'A' });
  const first = await chat.send(source, codexRoute);
  await chat.submit([loginEntry('responses')]);
  await chat.send(delta, codexRoute);
  state.clock = 95000;
  const body = appendCodex(source, [user('next')]);
  const foreign = await chat.send({ ...body, prompt_cache_key: 'B' }, codexRoute);
  assert.notEqual(first.reply.nativeSessionId, foreign.reply.nativeSessionId);
  assert.equal(foreign.reply.blocks, 0);
  const own = await chat.send(body, codexRoute);
  assert.equal(own.reply.nativeSessionId, first.reply.nativeSessionId);
  assert.equal(own.reply.blocks, 1);
  assert.equal((await chat.send({ ...body, prompt_cache_key: 'B' }, codexRoute)).reply.blocks, 0);
});

test('C20 only three former Codex generations stay readable and their numbers are never recycled', async t => {
  const { chat, before, state } = await foldedCodex(t);
  let body = before;
  for (let n = 2; n <= 5; n++) {
    const label = 'ledger-' + n;
    const window = appendCodex(compactCodex(body, label), [user(filler(label, 6300)), ...tailSteps]);
    await chat.send(window, codexRoute);
    const ref = 'm' + (window.input.findIndex(item => item.content?.[0]?.text?.startsWith(label)) + 1);
    const content = JSON.stringify([entry(ref, ref, loginSummary)]);
    const ack = await chat.submit(content);
    body = appendCodex(window, answered([], content, ack));
    const next = await chat.send(body, codexRoute);
    assert.equal(count(next.sent, '[Folded section b' + n + ' '), 1);
    assert.equal(next.reply.blocks, 1);
  }
  assert.equal(saved(state).blocks.length, 5);
  assert.equal((await chat.call('decompress', { blockId: 'b1' })).status, 'not-found');
  for (let n = 2; n <= 5; n++) {
    const result = await chat.call('decompress', { blockId: 'b' + n });
    assert.equal(!!result.archived, n < 5);
    assert.ok(result.text.includes('ledger-' + n));
  }
});

test('C21 extra user turns retained from a delta do not prove the hidden tool history', async t => {
  const { chat, before } = await foldedCodex(t);
  const compact = compactCodex(appendCodex(before, [user('not seen in a full request')]));
  await chat.send(compact, codexRoute);
  const page = await chat.call('decompress', { blockId: 'b1' });
  assert.equal(page.retainedUserTextOnly, true);
  assert.match(page.text, /RC_ROW_71/);
  assert.doesNotMatch(page.text, /ERR_A_4711|ERR_B_9235/);
});

test('C22 a foreign Codex delta revokes tool access, including a read already in flight', async t => {
  const reading = Promise.withResolvers(), release = Promise.withResolvers();
  const { chat, before } = await foldedCodex(t, { wrap: worker => ({ ...worker, async request(method, params) {
    const response = await worker.request(method, params);
    if (method === 'bridge/retrieve') { reading.resolve(); await release.promise; }
    return response;
  } }) });
  const pending = chat.call('decompress', { blockId: 'b1' });
  await reading.promise;
  try {
    assert.equal((await chat.send({ ...delta, prompt_cache_key: 'other' }, codexRoute)).action, 'allow');
  } finally { release.resolve(); }
  assert.equal((await pending).status, 'unavailable');
  assert.equal((await chat.status()).localRewrite, undefined);
  assert.equal((await chat.call('search_context', { query: 'ERR_A_4711' })).status, 'unavailable');
  assert.equal((await chat.submit([loginEntry('responses')])).status, 'unavailable');
  await chat.send({ ...delta, prompt_cache_key: before.prompt_cache_key }, codexRoute);
  assert.equal((await chat.call('decompress', { blockId: 'b1' })).status, 'unavailable');
  await chat.send(before, codexRoute);
  assert.match((await chat.call('decompress', { blockId: 'b1' })).text, /RC_ROW_71/);
});

test('C22 a foreign delta cannot extend the waiting time of a Codex submission', async t => {
  const start = Date.now(), state = fixture(t, { now: () => start + state.clock });
  await state.start();
  const chat = state.chat('responses');
  await local(chat);
  const body = toRequest('responses', loginChat, { prompt_cache_key: 'main' });
  await chat.send(body, codexRoute);
  assert.equal((await chat.submit([loginEntry('responses')])).status, 'pending');
  await chat.send({ ...delta, prompt_cache_key: 'sibling' }, codexRoute);
  state.clock = 61000;
  const reply = await chat.send(appendCodex(body, [user('continue')]), codexRoute);
  assert.equal(reply.reply.blocks, 0);
  assert.equal(saved(state).commits.length, 0);
});

test('C23 non-user Responses roles never become retained user text after a checkpoint', async t => {
  const state = fixture(t, { config: {} });
  await state.start();
  const chat = state.chat('responses');
  await local(chat);
  const body = toRequest('responses', loginChat.with(0, user('RETAINED ' + filler('ledger', 6000))));
  body.input.splice(1, 0, { type: 'message', role: 'tool', content: 'TOOL_ONLY_739' });
  await chat.send(body, codexRoute);
  await chat.submit([entry('m00001', 'm00009', loginSummary)]);
  const before = appendCodex(body, [user('continue')]);
  const folded = await chat.send(before, codexRoute);
  assert.equal(folded.reply.blocks, 1);
  assert.equal(count(folded.sent, 'TOOL_ONLY_739'), 1);
  await chat.send(compactCodex(before), codexRoute);
  const page = await chat.call('decompress', { blockId: 'b1' });
  assert.equal(page.retainedUserTextOnly, true);
  assert.match(page.text, /RETAINED/);
  assert.doesNotMatch(page.text, /TOOL_ONLY_739/);
});

// C11 to C17: the model answers a notice, and its summary is lost before a
// confirmed request has settled it.
const wide = { modelContextLimit: 200000 };
const databaseOf = state => path.join(state.account, 'local/v1/state.sqlite');
function saved(state) {
  const db = new DatabaseSync(databaseOf(state));
  try {
    const rows = table => db.prepare('SELECT * FROM ' + table).all().map(row => ({ ...row }));
    return { sessions: rows('sessions ORDER BY binding').map(row => ({ ...row, offer: JSON.parse(row.offer) })),
      blocks: rows('blocks'), originals: rows('originals'), commits: rows('commits') };
  } finally { db.close(); }
}
const notes = state => saved(state).sessions.filter(row => row.offer.recovery?.submitted).length;
// The short opening is confirmed first, so that the log arrives as growth.
async function remind(chat, options) {
  await chat.send(opening, options);
  assert.equal((await chat.select('local')).ok, true);
  await chat.send(opening, options);
  const offered = await chat.send(logChat, options);
  assert.deepEqual(asks(offered), ['growth', 1, 0]);
  return offered;
}
// Answers a notice and returns the history as the harness then continues it.
async function answer(chat, { reply }, steps, name) {
  const content = JSON.stringify(logEntries(reply, name)), ack = await chat.submit(content);
  assert.equal(ack.status, 'pending');
  return (chat.answered ?? answered)(steps, content, ack);
}

for (const format of formats) test('C11 an answered notice comes back once after a restart, ' + format, async t => {
  const state = fixture(t, { config: wide }); await state.start();
  const chat = state.chat(format), shown = state.chat(format, 'shown-' + format);
  const steps = await answer(chat, await remind(chat), logChat, 'FIRST');
  await remind(shown);
  assert.equal(notes(state), 1);
  await state.start();
  // The old call and its result are ordinary history now.
  const again = await chat.send(steps);
  assert.deepEqual([asks(again), again.reply.blocks], [['interrupted', 1, 1], 0]);
  assert.deepEqual([count(again.sent, 'OLD_LOG_6120'), count(again.sent, 'FIRST '), count(again.sent, '[Folded section b1 ')], [1, 1, 0]);
  assert.deepEqual([notes(state), saved(state).blocks.length, (await stages(state)).applied], [0, 0, 0]);
  // A notice that was only shown still waits for new growth.
  assert.deepEqual(asks(await shown.send(grow(logChat))), ['quiet', 0, 0]);
  // Only a new summary creates a section, with the request that confirms it.
  const next = await answer(chat, again, steps, 'SECOND');
  const folded = await chat.send(next);
  assert.deepEqual([asks(folded), folded.reply.blocks, count(folded.sent, 'OLD_LOG_6120')], [['quiet', 0, 0], 1, 0]);
  const { blocks } = saved(state);
  assert.deepEqual([blocks.length, blocks[0].summary.startsWith('SECOND ')], [1, true]);
  assert.match((await chat.call('decompress', { blockId: 'b1', find: 'OLD_LOG_6120' })).text, /OLD_LOG_6120/);
  assert.equal(state.host.summaries.length, 0);
});

for (const [age, folds] of [[59999, true], [60000, false]]) test(`C12 a summary that waited ${age} ms is ${folds ? 'folded' : 'asked for again'}`, async t => {
  let time = Date.now();
  const state = fixture(t, { config: wide, now: () => time }); await state.start();
  const chat = state.chat(), steps = await answer(chat, await remind(chat), logChat, 'FIRST');
  time += age; state.clock += age;
  const next = await chat.send(steps);
  assert.deepEqual([asks(next), next.reply.blocks, count(next.sent, 'OLD_LOG_6120')], folds ? [['quiet', 0, 0], 1, 0] : [['interrupted', 1, 1], 0, 1]);
  assert.equal(notes(state), 0);
  const last = folds ? await chat.send(grow(steps)) : await chat.send(await answer(chat, next, steps, 'SECOND'));
  assert.deepEqual([asks(last), last.reply.blocks, saved(state).blocks.length], [['quiet', 0, 0], 1, 1]);
});

test('C12 a first answer to an expired view is refused and leaves no note', async t => {
  let time = Date.now();
  const state = fixture(t, { config: wide, now: () => time }); await state.start();
  const chat = state.chat(), { reply } = await remind(chat);
  time += 60000; state.clock += 60000;
  assert.equal((await chat.submit(logEntries(reply, 'FIRST'))).status, 'unavailable');
  assert.equal(notes(state), 0);
  assert.deepEqual(asks(await chat.send(grow(logChat))), ['quiet', 0, 0]);
});

test('C13 neither a cancelled fold, a cancelled repeat nor a side request uses up the repeat', async t => {
  let late = false;
  const state = fixture(t, { config: wide, onSend: message => { if (late && message.action === 'transform') state.clock += 11000; } });
  await state.start();
  const chat = state.chat(), steps = await answer(chat, await remind(chat), logChat, 'FIRST');
  const before = saved(state);
  const tooLate = async () => { late = true; const reply = await chat.send(steps); late = false; return reply; };
  assert.equal((await tooLate()).reply.blocks, 1);
  assert.deepEqual(saved(state), before);
  // Without the complete history or the gateway nothing is decided.
  const request = toRequest('anthropic', steps), unarmed = { ...request, tools: undefined };
  const summary = { ...unarmed, messages: [...request.messages, { role: 'assistant', content: 'Done' }, { role: 'user', content: 'Your task is to create a detailed summary of the conversation so far.' }] };
  for (const side of [{ ...toRequest('responses', logChat), previous_response_id: 'r' }, { type: 'response.create', generate: false }, unarmed, summary])
    assert.equal((await chat.send(side)).action, 'allow');
  assert.deepEqual(saved(state), before);
  assert.deepEqual(asks(await tooLate()), ['interrupted', 1, 1]);
  assert.deepEqual(saved(state), before);
  assert.equal((await stages(state)).applied, 0);
  assert.deepEqual(asks(await chat.send(steps)), ['interrupted', 1, 1]);
  assert.deepEqual(asks(await chat.send(grow(steps))), ['quiet', 0, 0]);
  assert.deepEqual(asks(await chat.send([...grow(steps), ...growth])), ['growth', 1, 0]);
});

test('C14 a note that cannot be stored is reported, and a fold that cannot be stored leaves nothing', async t => {
  let locked;
  const state = fixture(t, { config: wide, wrap: (worker, self) => ({ ...worker, async request(method, params) {
    if (method !== locked) return worker.request(method, params);
    const db = new DatabaseSync(databaseOf(self));
    db.exec('BEGIN IMMEDIATE');
    try { return await worker.request(method, params); } finally { db.exec('ROLLBACK'); db.close(); }
  } }) });
  await state.start();
  const chat = state.chat(), offered = await remind(chat), content = JSON.stringify(logEntries(offered.reply, 'FIRST'));
  locked = 'bridge/submitted';
  assert.equal((await chat.submit(content)).status, 'unavailable');
  assert.deepEqual([notes(state), (await stages(state)).submitted], [0, 0]);
  // Nothing was kept as received, so the same call can simply be made again.
  locked = undefined;
  const steps = await answer(chat, offered, logChat, 'FIRST'), before = saved(state);
  assert.equal(notes(state), 1);
  locked = 'bridge/confirm';
  assert.equal((await chat.send(steps)).reply.blocks, 1);
  locked = undefined;
  assert.deepEqual([(await chat.status()).state, (await stages(state)).applied], ['unconfirmed', 0]);
  assert.deepEqual(saved(state), before);
  await state.start();
  const again = await chat.send(steps);
  assert.deepEqual([again.reply.engine, asks(again), again.reply.blocks], ['local', ['interrupted', 1, 1], 0]);
});

for (const losses of [1, 2]) test(`C14 a stored fold is not asked for again when ${losses} of its confirmations are lost`, async t => {
  let lost = 0;
  const state = fixture(t, { config: wide, wrap: worker => ({ ...worker, async request(method, params) {
    const reply = await worker.request(method, params);
    return method === 'bridge/confirm' && lost-- > 0 ? { error: { message: 'Synthetic loss' } } : reply;
  } }) });
  await state.start();
  const chat = state.chat(), steps = await answer(chat, await remind(chat), logChat, 'FIRST');
  lost = losses;
  await chat.send(steps);
  const applied = losses === 1 ? 1 : 0;
  for (const restart of [false, true]) {
    if (restart) await state.start();
    const next = await chat.send(grow(steps, restart ? 2 : 1)), { blocks, commits } = saved(state);
    assert.deepEqual([asks(next), next.reply.blocks, count(next.sent, 'OLD_LOG_6120')], [['quiet', 0, 0], 1, 0]);
    assert.deepEqual([blocks.length, commits.length, notes(state)], [1, 1, 0]);
    if (!restart) assert.equal((await stages(state)).applied, applied);
  }
});

const here = { route: { providerId: 'one' } };
const another = (steps, options = here) => async (state, chat) => asks(await chat.send(steps, options));
for (const [change, meanwhile, returns] of [
  ['another history', another(logChat.with(2, result('old', 'OTHER_731 ' + '新'.repeat(52000)))), true],
  ['an edited opening', another(logChat.with(0, user('换一个开头。'))), true],
  ['another chat', async state => { const other = state.chat('anthropic', 'other'); await local(other, opening); return asks(await other.send(logChat, here)); }, true],
  ['another target', async (state, chat) => {
    const own = state.target;
    state.target = () => ({ kind: 'bot', id: 'someone' });
    const { reply, sent } = await chat.send(logChat, here);
    state.target = own;
    assert.notEqual(reply.engine, 'local');
    return ['quiet', 0, count(sent, interruptedNotice)];
  }, true],
  ['another provider', another(grow(logChat), { route: { providerId: 'two' } }), false],
  ['a return to Bili', async (state, chat) => { for (const engine of ['bili', 'local']) assert.equal((await chat.select(engine)).ok, true); return ['quiet', 0, 0]; }, false],
]) test('C15 a lost answer belongs to its own history and conditions, not to ' + change, async t => {
  const state = fixture(t, { config: wide }); await state.start();
  const chat = state.chat(), steps = await answer(chat, await remind(chat, here), logChat, 'FIRST');
  // Reading the status stores the list of chats that settings can switch.
  await chat.status();
  await state.start();
  assert.deepEqual(await meanwhile(state, chat), ['quiet', 0, 0]);
  const next = await chat.send(change === 'another provider' ? [...grow(logChat), ...grow([])] : steps, here);
  assert.deepEqual([next.reply.engine, asks(next)], ['local', returns ? ['interrupted', 1, 1] : ['quiet', 0, 0]]);
  assert.equal(saved(state).blocks.length, 0);
});

test('C15 a call that may come from another history leaves no note on the current one', async t => {
  const state = fixture(t, { config: wide }); await state.start();
  const chat = state.chat(), other = logChat.with(0, user('另一段历史。'));
  await remind(chat);
  // Give the second history a baseline of its own, then interleave both.
  await chat.send(other.slice(0, 1));
  await chat.send(grow(logChat));
  const offered = await chat.send(other);
  assert.deepEqual([asks(offered), offered.reply.view.recoverable], [['growth', 1, 0], true]);
  const content = JSON.stringify(logEntries(offered.reply, 'LATE')), ack = await chat.submit(content);
  assert.ok(ack.receipt);
  assert.deepEqual([notes(state), state.host.nodeCalls.filter(item => item.method === 'bridge/submitted').length], [0, 0]);
  await state.start();
  for (const steps of [answered(other, content, ack), grow(logChat, 2)]) assert.deepEqual(asks(await chat.send(steps)), ['quiet', 0, 0]);
});

test('C16 a repeat that is lost as well does not come back', async t => {
  const state = fixture(t, { config: wide }); await state.start();
  const chat = state.chat(), first = await answer(chat, await remind(chat), logChat, 'FIRST');
  await state.start();
  const again = await chat.send(first);
  assert.deepEqual([asks(again), again.reply.view.recoverable], [['interrupted', 1, 1], false]);
  const second = await answer(chat, again, first, 'SECOND');
  assert.equal(notes(state), 0);
  await state.start();
  assert.deepEqual(asks(await chat.send(second)), ['quiet', 0, 0]);
});

test('C16 a normal notice takes the place of the repeat and can lose its own answer', async t => {
  const state = fixture(t, { config: wide }); await state.start();
  const chat = state.chat(), first = [...await answer(chat, await remind(chat), logChat, 'FIRST'), ...growth];
  await state.start();
  const normal = await chat.send(first);
  assert.deepEqual([asks(normal), normal.reply.view.recoverable, notes(state)], [['growth', 1, 0], true, 0]);
  const second = await answer(chat, normal, first, 'SECOND');
  await state.start();
  assert.deepEqual(asks(await chat.send(second)), ['interrupted', 1, 1]);
  assert.deepEqual(asks(await chat.send(grow(second))), ['quiet', 0, 0]);
});

test('C17 the note is one fact without text, repeats change nothing, and older snapshots stay usable', async t => {
  const messages = [];
  const state = fixture(t, { config: wide, wrap: worker => ({ ...worker, request(method, params) { messages.push({ method, params }); return worker.request(method, params); } }) });
  await state.start();
  const chat = state.chat(), offered = await remind(chat), before = saved(state);
  const content = JSON.stringify(logEntries(offered.reply, 'CHECKWORD_5518'));
  messages.length = 0;
  for (let round = 0; round < 2; round++) assert.equal((await chat.submit(content)).status, 'pending');
  const sent = messages.filter(item => item.method === 'bridge/submitted');
  assert.equal(sent.length, 1);
  const [{ params }] = sent;
  assert.deepEqual(Object.keys(params).sort(), ['binding', 'epoch', 'format', 'revision', 'sessionId', 'target']);
  assert.equal(count(sent, 'CHECKWORD_5518'), 0);
  const after = saved(state);
  assert.deepEqual(after, { ...before, sessions: before.sessions.map(row => ({ ...row, offer: { ...row.offer, recovery: { ...row.offer.recovery, submitted: true } } })) });
  assert.deepEqual(Object.keys(after.sessions[0].offer.recovery).sort(), ['selection', 'submitted', 'tier']);
  const directory = path.dirname(databaseOf(state));
  for (const name of fs.readdirSync(directory)) for (const text of ['CHECKWORD_5518', 'OLD_LOG_6120'])
    assert(!fs.readFileSync(path.join(directory, name)).includes(text), name + ' ' + text);
  const note = change => state.worker.request('bridge/submitted', { ...params, ...change });
  assert.deepEqual((await note()).result, { state: 'submitted' });
  for (const change of [{ revision: params.revision + 1 }, { binding: 'local-other' }, { epoch: 'other' }, { format: 'openai' }, { target: { kind: 'bot', id: 'x' } }])
    assert((await note(change)).error, JSON.stringify(change));
  assert.deepEqual(saved(state), after);

  // Written before these fields existed, a snapshot has nothing to repeat.
  await state.worker.stop();
  const db = new DatabaseSync(databaseOf(state));
  db.exec("UPDATE sessions SET offer = json_remove(offer, '$.recovery')");
  db.close();
  await state.start();
  const plain = await chat.send(grow(logChat));
  assert.deepEqual([asks(plain), plain.reply.view.recoverable], [['quiet', 0, 0], false]);
  // Folding without a notice works as before and leaves no note either.
  messages.length = 0;
  const next = await answer(chat, plain, grow(logChat), 'MANUAL');
  assert.deepEqual([messages.filter(item => item.method === 'bridge/submitted').length, notes(state)], [0, 0]);
  const folded = await chat.send(next);
  assert.deepEqual([folded.reply.blocks, count(folded.sent, 'OLD_LOG_6120')], [1, 0]);
  assert.match((await chat.call('search_context', { query: 'OLD_LOG_6120' })).text, /\bb1\b/);
});

// C18: harnesses that look for the gateway in a step of its own. Pi's tools and
// results follow Cindy's Pi bridge, Claude's follow Claude Code. How Grok words
// a result is an assumption.
const string = { type: 'string' }, object = { type: 'object' };
const ghostSchema = { type: 'object', properties: { ghost_id: string, namespace: string, tool: string, args: object }, required: ['ghost_id', 'tool'] };
const declare = {
  anthropic: tools => tools.map(({ name, schema }) => ({ name, input_schema: schema })),
  openai: tools => tools.map(({ name, schema }) => ({ type: 'function', function: { name, parameters: schema } })),
  responses: tools => tools.map(({ name, schema }) => ({ type: 'function', name, parameters: schema })),
  google: tools => [{ functionDeclarations: tools.map(({ name, schema }) => ({ name, parametersJsonSchema: schema })) }],
};
const piHarness = format => ({ label: 'Pi ' + format, format, route: { agentKind: 'pi', providerId: 'one' }, inspect: 'First inspect cindy/ghost_call',
  tools: [
    { name: 'cindy_mcp_list_tools', schema: { type: 'object', properties: { server: string, query: string, offset: { type: 'integer' }, limit: { type: 'integer' }, tool: string }, additionalProperties: false } },
    { name: 'cindy_mcp_call_tool', schema: { type: 'object', properties: { server: string, tool: string, args: { type: 'object', additionalProperties: true } }, required: ['server', 'tool'], additionalProperties: false } },
  ],
  lookup: 'cindy_mcp_list_tools', args: { server: 'cindy', tool: 'ghost_call' },
  found: { ok: true, tools: [{ server: 'cindy', name: 'ghost_call', description: 'Calls a plugin tool.', inputSchema: ghostSchema }] },
  gateway: 'cindy_mcp_call_tool', wrap: args => ({ server: 'cindy', tool: 'ghost_call', args }),
  misses: { 'another tool': { args: { server: 'cindy', tool: 'ghost_info' }, found: { ok: true, tools: [{ server: 'cindy', name: 'ghost_info', inputSchema: object }] } },
    'another server': { args: { server: 'other', tool: 'ghost_call' } }, 'a failure': { found: { ok: false, errorCode: 'UNKNOWN_TOOL', availableTools: ['call_tool'] } } } });
const grokHarness = { label: 'Grok', format: 'responses', route: { agentKind: 'acp', harnessId: '_root__grok-acp:grok', providerId: 'one' }, inspect: 'First find the Cindy MCP gateway',
  tools: [{ name: 'search_tool', schema: { type: 'object', properties: { query: string } } }, { name: 'use_tool', schema: { type: 'object', properties: { tool_name: string, tool_input: object } } }],
  lookup: 'search_tool', args: { query: 'cindy__ghost_call' }, found: { tools: [{ name: 'cindy__ghost_call', input_schema: ghostSchema }] },
  gateway: 'use_tool', wrap: args => ({ tool_name: 'cindy__ghost_call', tool_input: args }),
  misses: { 'another tool': { args: { query: 'cindy__ghost_info' }, found: { tools: [{ name: 'cindy__ghost_info', input_schema: object }] } },
    'another server': { found: { tools: [{ name: 'other__ghost_call', input_schema: ghostSchema }] } }, 'a failure': { found: 'No tool matches cindy__ghost_call' } } };
const claudeHarness = { label: 'Claude', format: 'anthropic', route: { agentKind: 'cc', providerId: 'one' }, inspect: 'First load the Cindy MCP gateway',
  lead: [user('<system-reminder>\nThe following deferred tools are now available via ToolSearch.\n\nmcp__cindy__ghost_call\nmcp__cindy__ghost_info\n</system-reminder>')],
  tools: [{ name: 'ToolSearch', schema: { type: 'object', properties: { query: string } } }],
  lookup: 'ToolSearch', args: { query: 'select:mcp__cindy__ghost_call' }, found: 'Loaded the gateway.', after: [user('Tool loaded.')],
  gateway: 'mcp__cindy__ghost_call', wrap: args => args,
  misses: { 'another tool': { args: { query: 'select:mcp__cindy__ghost_info' } }, 'keywords only': { args: { query: 'ghost' } }, 'a failure': { found: 'No matching deferred tools found' } } };

function client(state, harness, id) {
  const chat = state.chat(harness.format, id);
  return { ...chat,
    send: (steps, { route } = {}) => chat.send(toRequest(harness.format, [...harness.lead ?? [], ...steps], { tools: declare[harness.format](harness.tools) }), { route: { ...harness.route, ...route } }),
    answered: (steps, content, ack) => { const id = 'fold' + steps.length; return [...steps,
      toolCall(id, harness.gateway, harness.wrap({ ghost_id: 'billion-candy', namespace: 'local', tool: 'compress', args: { content } })),
      result(id, JSON.stringify({ ok: true, result: ack }), { name: harness.gateway }), say('ok'), user('next')]; },
    lookUp(steps, { name = harness.lookup, args = harness.args, found = harness.found, after = harness.after ?? [] } = {}) {
      const id = 'lookup' + steps.length;
      return [...steps, toolCall(id, name, args), result(id, typeof found === 'string' ? found : JSON.stringify(found), { name }), ...after];
    } };
}
const reselect = async chat => { for (const engine of ['bili', 'local']) assert.equal((await chat.select(engine)).ok, true); };

for (const harness of [...formats.map(piHarness), grokHarness, claudeHarness]) test('C18 finding the gateway keeps a notice for one more request, ' + harness.label, async t => {
  const state = fixture(t, { config: wide }); await state.start();
  const chat = client(state, harness, 'chat'), first = await remind(chat);
  assert.equal(count(first.sent, harness.inspect), 1);
  // The lookup is not an answer. Its result brings the ranges back.
  const found = chat.lookUp(logChat), normal = await chat.send(found);
  assert.deepEqual([asks(normal), normal.reply.view.recoverable, normal.reply.blocks, notes(state)], [['gateway-loaded', 1, 0], true, 0, 0]);
  assert.equal(count(normal.sent, harness.inspect), 0);
  const steps = await answer(chat, normal, found, 'FIRST');
  assert.equal(notes(state), 1);
  await state.start();
  const again = await chat.send(steps);
  assert.deepEqual([asks(again), again.reply.view.recoverable], [['interrupted', 1, 1], false]);
  // The repeat is carried over as well, and then its chance is used up.
  const refound = chat.lookUp(steps), renewed = await chat.send(refound);
  assert.deepEqual([asks(renewed), renewed.reply.view.recoverable, count(renewed.sent, harness.inspect)], [['gateway-loaded', 1, 1], false, 0]);
  const last = await answer(chat, renewed, refound, 'SECOND');
  assert.equal(notes(state), 0);
  await state.start();
  const quiet = await chat.send(last);
  assert.deepEqual([asks(quiet), quiet.reply.blocks, saved(state).blocks.length], [['quiet', 0, 0], 0, 0]);
});

for (const harness of [piHarness('openai'), grokHarness, claudeHarness]) test('C18 other lookups and later messages do not keep a notice, ' + harness.label, async t => {
  const state = fixture(t, { config: wide }); await state.start();
  const cases = { ...harness.misses, 'an unrelated tool': { name: 'read_log' }, 'a new request': { after: [user('换一个任务。')] }, 'a finished step': { after: [say('ok'), user('next')] } };
  for (const [name, change] of Object.entries(cases)) {
    const chat = client(state, harness, name);
    await remind(chat);
    const { reply, sent } = await chat.send(chat.lookUp(logChat, change));
    assert.deepEqual([asks({ reply, sent }), reply.view.recoverable], [['quiet', 0, 0], false], name);
  }
  // Two calls at once leave open what the step was for.
  const pair = client(state, harness, 'pair');
  await remind(pair);
  const [asked, found] = pair.lookUp(logChat).slice(logChat.length);
  assert.deepEqual(asks(await pair.send([...logChat, toolCall('side', 'read_log'), asked, result('side', 'log'), found])), ['quiet', 0, 0]);
  // A second lookup in a row has no notice of its own to keep.
  const twice = client(state, harness, 'twice');
  await remind(twice);
  const once = twice.lookUp(logChat);
  assert.deepEqual([asks(await twice.send(once)), asks(await twice.send(twice.lookUp(once)))], [['gateway-loaded', 1, 0], ['quiet', 0, 0]]);
});

for (const harness of [claudeHarness, piHarness('openai'), grokHarness]) test('C18 a lookup cannot take a notice to another history, route or choice, ' + harness.label, async t => {
  const state = fixture(t, { config: wide }); await state.start();
  const base = grow(logChat), edited = steps => steps.with(0, user('换一个开头。'));
  const changes = {
    nothing: chat => chat.send(chat.lookUp(base)),
    choice: async chat => { await reselect(chat); return chat.send(chat.lookUp(base)); },
    opening: chat => chat.send(chat.lookUp(edited(base))),
    sibling: chat => chat.send(chat.lookUp(base.with(2, result('old', 'OTHER_731 ' + '新'.repeat(52000))))),
    provider: chat => chat.send(chat.lookUp(base), { route: { providerId: 'two' } }),
  };
  for (const [name, run] of Object.entries(changes)) {
    const chat = client(state, harness, name);
    await answer(chat, await remind(chat), logChat, 'FIRST');
    await state.start();
    assert.deepEqual(asks(await chat.send(base)), ['interrupted', 1, 1], name);
    const next = await run(chat);
    assert.deepEqual([next.reply.engine, asks(next), next.reply.view.recoverable], ['local', name === 'nothing' ? ['gateway-loaded', 1, 1] : ['quiet', 0, 0], false], name);
  }
  // A normal notice does not outlive the choice of engine that gave it either.
  const chosen = client(state, harness, 'chosen');
  await remind(chosen); await reselect(chosen);
  assert.deepEqual(asks(await chosen.send(chosen.lookUp(logChat))), ['quiet', 0, 0]);
  // Only Claude refreshes its catalogue in front of the history. That request
  // gets a normal offer of its own, see W01c.
  const moved = client(state, harness, 'moved');
  await remind(moved);
  assert.deepEqual(asks(await moved.send(moved.lookUp(edited(logChat)))), harness === claudeHarness ? ['gateway-loaded', 1, 0] : ['quiet', 0, 0]);
});

// An unmarked chat can be a pre-upgrade Bili chat. Use Cindy history, never
// the model's (possibly compacted) input, as positive evidence of a first turn.
function companionFixture(t, config = tuning) {
  const reads = [], overrides = new Map();
  const state = fixture(t, {config,
    target: id => id.startsWith('task-') ? {kind:'task',id} : {kind:'bot',id:'companion'},
    chatHistory: async (_, tool, args) => {
      if (tool !== 'get_chat_history') return {};
      const id = args.session_ids[0];
      reads.push({id, args});
      const row = {sessionId:id,role:'user',createdAt:new Date().toISOString()};
      return {structuredContent:{ok:true,messages:[row],hasMore:false,...overrides.get(id)}};
    },
  });
  const ask = async engine => (await state.host.fromSettings({reqId:randomUUID(),
    type:engine ? 'companion-default' : 'engines', query:{engine}})).at(-1);
  const send = async id => {
    const sent = await state.chat('anthropic',id).send([user('hello')]);
    const opened = state.host.nodeReplies.filter(item => item.method === 'runtime/open').at(-1).reply.result;
    assert.equal(opened.ready,true);
    assert.ok(sent.reply?.receipt);
    return opened.engine;
  };
  return Object.assign(state,{reads,overrides,ask,send});
}

test('new main chats inherit once, default survives restart, manual choices and tasks win',async t=>{
  const state=companionFixture(t); await state.start();
  assert.equal((await state.ask()).companionDefault,'local');
  assert.equal(await state.send('first'),'local');
  assert.equal(state.reads[0].args.limit,1);
  assert.equal(state.reads[0].args.include_rewound,true);
  assert.equal((await state.ask('other')).ok,false);
  const key=state.host.kv._nativeOwnerKey;
  assert.equal((await state.ask('bili')).ok,true);
  assert.equal(state.host.kv._nativeOwnerKey,key);
  assert.equal(await state.send('first'),'local');
  assert.equal(await state.send('second'),'bili');
  const saved=state.host.kv;
  await state.start(saved);
  assert.equal((await state.ask()).companionDefault,'bili');
  assert.equal((await state.ask('local')).ok,true);
  assert.equal(await state.send('second'),'bili');
  assert.equal(await state.send('first'),'local');
  assert.equal((await state.chat('anthropic','first').select('bili')).ok,true);
  assert.equal(await state.send('first'),'bili');
  assert.equal(await state.send('third'),'local');
  for(const id of ['task-regular','task-delegated'])assert.equal(await state.send(id),'bili');
  assert.deepEqual(state.reads.map(r=>r.id),['first','second','third']);
});

test('upgraded implicit Bili chats, older, partial and denied histories keep Bili',async t=>{
  const state=companionFixture(t); await state.start();
  const params={ownerKey:state.host.kv._nativeOwnerKey,namespace:'local'};
  const snapshot={revision:1,schema:1,sessions:[{id:'legacy',kind:'bot',requests:1}],events:[]};
  assert.equal((await state.worker.request('runtime/activity',{...params,snapshot})).result,1);
  assert.equal(await state.send('legacy'),'bili');
  assert.equal(state.reads.length,0);
  for(const [id,page] of Object.entries({prior:{hasMore:true},partial:{cloud_incomplete:true},denied:{ok:false},
    missing:{messages:[]}, old:{messages:[{sessionId:'old',role:'user',createdAt:'2020-01-01'}]},
    other:{messages:[{sessionId:'x',role:'user',createdAt:new Date().toISOString()}]}})) {
    state.overrides.set(id,page);
    assert.equal(await state.send(id),'bili',id);
  }
  assert.equal(fs.existsSync(path.join(state.account,'local/selection.json')),false);
});

test('a failed first local check uses Bili on the same request and saves the reason',async t=>{
  const state=companionFixture(t,{messageTimestamps:true}); await state.start();
  assert.equal(await state.send('blocked'),'bili');
  const saved=(await state.ask()).engines.sessions.blocked;
  assert.equal(saved.fallback.reason,'option-messageTimestamps');
  state.setConfig(tuning);
  assert.equal(await state.send('blocked'),'bili');
  assert.equal(await state.send('healthy'),'local');
});

test('automatic selection preserves damaged settings and continues on Bili',async t=>{
  const state=companionFixture(t);
  const file=path.join(state.account,'local/selection.json');
  fs.mkdirSync(path.dirname(file),{recursive:true});
  fs.writeFileSync(file,'damaged');
  await state.start();
  assert.equal(await state.send('new'),'bili');
  assert.equal(fs.readFileSync(file,'utf8'),'damaged');
});

test('first choices append across a restart without replacing previous selections',async t=>{
  const state=companionFixture(t); await state.start();
  assert.equal(await state.send('one'),'local');
  assert.equal(await state.send('two'),'local');
  await state.start();
  assert.equal(await state.send('three'),'local');
  assert.equal(await state.send('one'),'local');
  assert.deepEqual(state.reads.map(r=>r.id),['one','two','three']);
});

// Start with a real Bili fold, not a synthetic migration record.
async function foldedBili(state,format='anthropic',extras={}) {
  await state.start();
  const chat=state.chat(format);
  const send=(steps,extra={})=>chat.send(toRequest(format,steps,{...extras,...extra}));
  const [range]=(await send(loginChat)).reply.ranges;
  assert.equal((await chat.submit([entry(range.startRef,range.endRef,loginSummary)])).status,'pending');
  const native=await send(grow(loginChat));
  assert.equal(native.reply.blocks,1);
  const choice=async()=> (await state.dashboard()).engines.sessions[chat.id];
  return {chat,send,choice,native};
}
const handoffTuning={...biliTuning,...tuning};
for(const format of formats)test('Handoff restores the verified Bili originals across restarts, '+format,async t=>{
  const state=fixture(t,{config:handoffTuning});
  const {chat,send,choice}=await foldedBili(state,format);
  assert.equal((await chat.select('local')).ok,true);
  assert.equal((await choice()).transferring,true);
  const selection=fs.readFileSync(path.join(state.account,'local/selection.json'),'utf8');
  assert.ok(!selection.includes(loginSummary)&&!selection.includes('ERR_A_4711'));
  await state.start();
  const first=await send(grow(loginChat,2));
  assert.deepEqual([first.reply.engine,first.reply.blocks,count(first.sent,loginSummary),count(first.sent,'ERR_A_4711')],['local',1,1,0]);
  assert.equal(count(first.sent,constraint),1);
  assert.equal(count(first.sent,'登录一直失败'),1);
  assert.equal((await choice()).transferring,false);
  const db=saved(state);
  assert.deepEqual([db.blocks.length,db.commits.length,db.originals.length],[1,0,3]);
  assert.ok(!JSON.parse(db.sessions[0].last).cost);
  await state.start();
  const again=await send(grow(loginChat,3));
  assert.equal(count(again.sent,loginSummary),1);
  assert.equal(saved(state).blocks.length,1);
  assert.match((await chat.call('search_context',{query:'ERR_A_4711'})).text,/b1/);
  assert.match((await chat.call('decompress',{blockId:'b1'})).text,/ERR_A_4711/);
  assert.equal((await chat.select('bili')).ok,true);
  assert.equal(count((await send(grow(loginChat,4))).sent,loginSummary),1);
  assert.equal((await chat.select('local')).ok,true);
  assert.equal((await send(grow(loginChat,5))).reply.blocks,1);
  assert.equal(saved(state).blocks.length,1);
});

test('Handoff ignores sibling histories, changed cache keys, deltas and unrelated sessions',async t=>{
  const state=fixture(t,{config:handoffTuning});
  const {chat,send,choice}=await foldedBili(state,'responses',{prompt_cache_key:'A'});
  await chat.select('local');
  for(const [steps,extra] of [[grow(loginChat),{previous_response_id:'delta'}],[grow(loginChat),{prompt_cache_key:'B'}],
    [grow(loginChat).with(0,user('unrelated')),{ }]]) {
    const next=await send(steps,extra);
    assert.equal(count(next.sent??{},loginSummary),0);
    assert.equal((await choice()).transferring,true);
    assert.equal(saved(state).blocks.length,0);
  }
  const other=state.chat('responses','another');
  await other.send(loginChat);await other.select('local');
  assert.equal((await other.send(grow(loginChat))).reply.blocks,0);
  assert.equal((await send(grow(loginChat,2))).reply.blocks,1);
  assert.equal((await choice()).transferring,false);
});

for(const fault of ['cancel','write lock'])test('Handoff survives '+fault+' without partial publication',async t=>{
  let interrupt=false;
  const state=fixture(t,{config:handoffTuning,onSend:msg=>{
    if(interrupt && fault==='cancel' && msg.action==='transform')state.clock+=11000;
  },wrap:(worker,self)=>({...worker,async request(method,params){
    if(!interrupt || fault!=='write lock' || method!=='bridge/confirm')return worker.request(method,params);
    const db=new DatabaseSync(databaseOf(self));db.exec('BEGIN IMMEDIATE');
    try{return await worker.request(method,params);}finally{db.exec('ROLLBACK');db.close();}
  }})});
  const {chat,send,choice}=await foldedBili(state);
  await chat.select('local');const before=saved(state);
  interrupt=true;assert.equal((await send(grow(loginChat,2))).reply.blocks,1);interrupt=false;
  assert.deepEqual(saved(state),before);
  assert.equal((await choice()).transferring,true);
  await state.start();
  assert.equal((await send(grow(loginChat,3))).reply.blocks,1);
  assert.equal(saved(state).blocks.length,1);
  assert.equal((await choice()).transferring,false);
});

test('Handoff refuses a damaged source without changing engine or the original file',async t=>{
  const state=fixture(t,{config:handoffTuning});const {chat}=await foldedBili(state);
  const dir=path.join(state.account,'data/billion-context/sessions/anthropic');
  const file=path.join(dir,fs.readdirSync(dir).find(item=>item.endsWith('.json')));
  fs.writeFileSync(file,'unreadable');
  assert.deepEqual(await chat.select('local'),{ok:false,error:'handoff',engine:'bili'});
  assert.equal(fs.readFileSync(file,'utf8'),'unreadable');
});

test('Handoff keeps Bili on the same request if local protection prevents safe adoption',async t=>{
  const state=fixture(t,{config:handoffTuning});const {chat,send,choice}=await foldedBili(state);
  state.setConfig({...handoffTuning,preserveRecentMessages:500});
  assert.equal((await chat.select('local')).ok,true);
  const result=await send(grow(loginChat,2));
  assert.equal(result.reply.handoffFallback,true);
  assert.equal(count(result.sent,loginSummary),1);
  assert.equal(saved(state).blocks.length,0);
  assert.equal((await choice()).engine,'bili');
});

test('Handoff isolates changed sources even if a sibling request arrives first',async t=>{
  const state=fixture(t,{config:handoffTuning});
  const {chat,send,choice}=await foldedBili(state);
  await chat.select('local');
  const dir=path.join(state.account,'data/billion-context/sessions/anthropic');
  const file=path.join(dir,fs.readdirSync(dir).find(item=>item.endsWith('.json')));
  const data=JSON.parse(fs.readFileSync(file,'utf8'));
  data.payload.state.blocks[0].summary='UNVERIFIED_4781';
  fs.writeFileSync(file,JSON.stringify(data));
  const sibling=await send(grow(loginChat).with(0,user('sibling')));
  assert.equal(count(sibling.sent,'UNVERIFIED_4781'),0);
  assert.equal((await choice()).transferring,true);
  const result=await send(grow(loginChat,2));
  assert.equal(result.reply.engine,'local');
  assert.equal(count(result.sent,'UNVERIFIED_4781'),0);
  assert.equal(count(result.sent,'ERR_A_4711'),1);
  assert.equal((await choice()).handoffSkipped,true);
  assert.equal(saved(state).blocks.length,0);
});

test('Handoff on an existing companion uses its saved activity after restart and respects reselection',async t=>{
  const state=fixture(t,{config:biliTuning,target:()=>({kind:'bot',id:'old-companion'})});
  const {chat,send,choice}=await foldedBili(state);
  await state.dashboard(); // Flush the activity checkpoint before stopping the worker.
  await state.start();
  assert.equal((await chat.select('local')).ok,true);
  assert.equal((await chat.select('local')).ok,true);
  assert.equal((await choice()).transferring,true);
  const result=await send(grow(loginChat,2));
  assert.equal(result.reply.engine,'local');
  assert.equal(count(result.sent,loginSummary),1);
  assert.equal(count(result.sent,'ERR_A_4711'),0);
  assert.equal(saved(state).blocks.length,1);
});

function synthetic() {
  const originals = new Map();
  let serial = 0;
  return {
    originals,
    compact(request) {
      const retained = [];
      const body = JSON.parse(JSON.stringify(request, (_, value) => {
        if (typeof value !== 'string' || value.length <= 4000) return value;
        const token = (++serial).toString(16).padStart(16,'0');
        originals.set(token,value);
        retained.push({ token, chars:value.length, preview:value.slice(0,2000) });
        return '__cindy_retained__:' + token;
      }));
      return { request:body, retained };
    },
    async chatHistory(scope, op, args) {
      if(scope !== 'lifecycle' || op !== 'original') return {isError:true};
      const { token, offset, limit } = args, original = originals.get(token) ?? '';
      const from = /[\uDC00-\uDFFF]/.test(original[offset] ?? '') ? offset-1 : offset;
      const end = Math.min(original.length,offset+limit+Number(/[\uD800-\uDBFF]/.test(original[offset+limit-1] ?? '')));
      const text = original.slice(from,end);
      return {content:[{text:JSON.stringify({ok:true,text,chars:original.length,nextOffset:end < original.length ? end : null})}]};
    },
  };
}

async function largeEvent(state, sim, chat, raw, mutate = () => {}) {
  const event = payloadEvent(chat.id,raw,{deadlineMs:5000});
  Object.assign(event.data,sim.compact(raw));
  mutate(event);
  const start = performance.now();
  const verdicts = await state.host.emit(event);
  assert.equal(verdicts.length,1);
  const {action,request:sent} = verdicts[0];
  const ms = Math.round(performance.now()-start);
  assert(!JSON.stringify(sent ?? {}).includes('__cindy_retained__:'));
  return {action,sent,ms,reply:state.host.nodeReplies.findLast(item => item.method === 'bridge/prepare')?.reply.result};
}

function withShot(format, steps, data) {
  const raw = toRequest(format,[...steps,image()]);
  return JSON.parse(JSON.stringify(raw).replace('iVBORw0KGgo=',data));
}

for (const [index,format] of formats.entries()) test('W05 restored history and rotated handles, '+format, async t => {
  const sim = synthetic(), state = fixture(t,sim); await state.start();
  const chat = state.chat(format);
  await local(chat); await chat.send(loginChat);
  assert.equal((await chat.submit([loginEntry(format)])).status,'pending');
  const steps = grow(loginChat);
  const short = await chat.send(steps);
  assert.equal(count(short.sent,'[Folded section b1'),1);
  const data = 'A'.repeat([1100000,2000000,3000000,4100000][index]);
  const raw = withShot(format,steps,data);
  const bytes = JSON.stringify(raw).length;
  const big = await largeEvent(state,sim,chat,raw);
  t.diagnostic(format+' '+bytes+' JSON chars, '+big.ms+' ms');
  assert.equal(big.action,'transform');
  assert.equal(count(big.sent,data),1);
  assert.equal(count(big.sent,'[Folded section b1'),1);
  assert.equal(count(big.sent,'ERR_A_4711'),0);
  assert.equal(count((await chat.send(steps)).sent,'[Folded section b1'),1);
  assert.equal(count((await largeEvent(state,sim,chat,raw)).sent,'[Folded section b1'),1);
  const other = state.chat(format,'other-'+format);
  await local(other);
  assert.equal(count((await largeEvent(state,sim,other,raw)).sent,'[Folded section b1'),0);
  const edit = JSON.parse(JSON.stringify(raw).replace(/(ERR_A_4711.{3000})./,'$1!'));
  assert(JSON.stringify(edit) !== JSON.stringify(raw));
  assert.equal(count((await largeEvent(state,sim,chat,edit)).sent,'[Folded section b1'),0);
});

test('W05 notice and accepted summary with retained screenshot, signed exchange and cache boundary', async t => {
  const sim = synthetic(), state = fixture(t,sim); await state.start();
  const chat = state.chat(); await local(chat,opening); await chat.send(opening);
  const steps = [opening[0],loginChat[1],logChat[1],{...logChat[2],picture:true},...logChat.slice(3)];
  const raw = toRequest('anthropic',steps);
  const parts = raw.messages.flatMap(message => message.content);
  parts.find(part => part.type === 'tool_result').content[1].source.data = 'B'.repeat(1200000);
  parts.at(-1).cache_control = {type:'ephemeral'};
  const first = await largeEvent(state,sim,chat,raw);
  assert.equal(count(first.sent,'[Context notice,'),1);
  assert.equal(count(first.sent,'sig:先看日志'),1);
  const info = (await chat.status()).localRewrite;
  assert(info.readback.pages>=60 && info.readback.ms<=info.elapsedMs && info.elapsedMs<info.budgetMs);
  assert.equal(info.mediaCheck.unchanged,1);
  assert.equal((await chat.submit(logEntries(first.reply,'W05'))).status,'pending');
  const next = await largeEvent(state,sim,chat,raw);
  assert.equal(count(next.sent,'[Folded section b1'),1);
  for(const key of ['sig:先看日志','B'.repeat(1024),'tool_use_id','OLD_LOG_6120']) assert.equal(count(next.sent,key),0,key.slice(0,20));
  assert.equal(count(next.sent,'ephemeral'),1);
  assert.equal((await chat.status()).localRewrite.mediaCheck.foldedToolResults,1);
  const restored = await chat.call('decompress',{blockId:'b1',find:'Tool image unavailable'});
  assert.match(restored.text,/Tool image unavailable/);
  assert.match((await chat.call('decompress',{blockId:'b1',find:'OLD_LOG_6120'})).text,/OLD_LOG_6120/);
  const changed = JSON.parse(JSON.stringify(raw).replace(/B{3001}/,'B'.repeat(3000)+'C'));
  assert.equal(count((await largeEvent(state,sim,chat,changed)).sent,'[Folded section b1'),0);
});

test('W05 refuse incomplete content, stale tokens, reserved literals, timeout and real overflow before prepare', async t => {
  const sim = synthetic(), state = fixture(t,sim); await state.start();
  const chat = state.chat(); await local(chat); await chat.send(loginChat);
  const raw = withShot('anthropic',loginChat,'A'.repeat(1100000));
  const before = state.host.nodeCalls.filter(c=>c.method==='bridge/prepare').length;
  for (const [reason,mutate] of [
    ['retained',()=>sim.originals.clear()],
    ['retained',e=>e.data.retained[0].chars++],
    ['retained',e=>e.data.retained[0].preview='changed'],
    ['retained',e=>e.data.retained.pop()],
    ['retained',e=>e.data.request.system='__cindy_retained__:ffffffffffffffff'],
    ['oversized',e=>e.data.retained.at(-1).chars=4194305],
    ['deadline',e=>e.deadline=Date.now()+5],
  ]) {
    assert.equal((await largeEvent(state,sim,chat,raw,mutate)).action,'allow');
    assert.equal((await state.dashboard()).stats.lastReason,reason);
  }
  assert.equal(state.host.nodeCalls.filter(c=>c.method==='bridge/prepare').length,before);
  assert.equal((await chat.submit([loginEntry('anthropic')])).status,'unavailable');
  const medium = withShot('anthropic',loginChat,'A'.repeat(940000));
  assert.equal((await chat.send(medium)).action,'transform');
  assert.equal((await chat.send({...medium,system:'X'.repeat(4194304)})).action,'allow');
  assert.equal((await state.dashboard()).stats.lastReason,'oversized');
});

test('W05 native Bili returns the original inline image via bounded worker pages', async t => {
  const sim = synthetic(), state = fixture(t,sim); await state.start();
  const chat = state.chat(), data = 'C'.repeat(1120000);
  await chat.send(loginChat);
  const big = await largeEvent(state,sim,chat,withShot('anthropic',grow(loginChat),data));
  assert.equal(big.action,'transform');
  assert.equal(count(big.sent,data),1);
  assert(state.host.nodeCalls.some(call => call.method === 'bridge/download'));
  assert.equal((await chat.submit([loginEntry('anthropic')])).status,'pending');
});

test('W05 previously folded native history survives a retained request and remains readable', async t => {
  const sim = synthetic(), state = fixture(t,{...sim,config:handoffTuning});
  const {chat} = await foldedBili(state);
  const big = await largeEvent(state,sim,chat,withShot('anthropic',grow(loginChat,2),'D'.repeat(1150000)));
  assert.equal(big.action,'transform');
  assert.equal(count(big.sent,'ERR_A_4711'),0);
  assert.equal(count(big.sent,loginSummary),1);
  assert.match((await chat.call('decompress',{blockId:'b1',find:'ERR_A_4711'})).text,/ERR_A_4711/);
});

test('W05 exact prior view only, no stale summary or edited short history after restart', async t => {
  const sim = synthetic(), state = fixture(t,sim); await state.start();
  const chat = state.chat(); await local(chat); await chat.send(loginChat);
  await chat.submit([loginEntry('anthropic')]);
  const steps = grow(loginChat), raw = withShot('anthropic',steps,'E'.repeat(1080000));
  await chat.send(steps);
  await largeEvent(state,sim,chat,raw);
  await state.start();
  const exact = await chat.send(steps);
  assert.equal(exact.reply.blocks,1);
  assert.match((await chat.call('decompress',{blockId:'b1',find:'ERR_A_4711'})).text,/ERR_A_4711/);
  await largeEvent(state,sim,chat,raw);
  assert.equal((await chat.submit([loginEntry('anthropic','UNTRUSTED_PENDING: this summary belongs to a view that no longer applies.')])).status,'pending');
  const changed = await chat.send(steps.with(-1,user('changed tail')));
  assert.equal(changed.reply.blocks,0);
  assert.equal(count(changed.sent,'UNTRUSTED_PENDING'),0);
  assert.equal(count(changed.sent,'ERR_A_4711'),1);
});

test('W05 output overhead over the limit cancels local draft and large input survives page splits', async t => {
  const sim = synthetic(), state = fixture(t,sim); await state.start();
  const chat = state.chat(); await local(chat); await chat.send(loginChat);
  const raw = withShot('anthropic',loginChat,'A');
  const source = raw.messages.at(-1).content.at(-1).source;
  source.data = 'A'.repeat(4194305-JSON.stringify(raw).length);
  assert.equal(JSON.stringify(raw).length,4194304);
  assert.equal((await largeEvent(state,sim,chat,raw)).action,'allow');
  assert.equal((await state.dashboard()).stats.lastReason,'oversized');
  const text = 'X'.repeat(19999)+'🌍'+('"\n\\'.repeat(1000));
  raw.system = text;
  source.data = source.data.slice(0,1200000);
  const {sent} = await largeEvent(state,sim,chat,raw);
  assert.equal(sent.system[0].text,text);
  assert.equal(count(sent,source.data),1);
});

test('W05 mid-read timeout and target revocation never prepare or post a late verdict', async t => {
  const sim = synthetic();
  let revoked = false, slow = true, reads = 0;
  const state = fixture(t,{
    target: id => revoked ? undefined : {kind:'task',id},
    async chatHistory(...args) {
      if (args[0] === 'lifecycle') {
        reads++;
        if (slow) await wait(130);
        else revoked = true;
      }
      return sim.chatHistory(...args);
    },
  });
  await state.start();
  const chat = state.chat(), raw = withShot('anthropic',loginChat,'G'.repeat(1200000));
  const timeout = await largeEvent(state,sim,chat,raw,e=>e.deadline=Date.now()+100);
  assert.equal(timeout.action,'allow');
  await wait(150);
  assert(reads>0 && reads<=6);
  assert.equal(state.host.verdicts.filter(v=>v.type==='event-verdict').length,1);
  assert.equal((await state.dashboard()).stats.lastReason,'deadline');
  slow = false;
  assert.equal((await largeEvent(state,sim,chat,raw)).action,'allow');
  assert.equal((await state.dashboard()).stats.lastReason,'retained');
  assert(!state.host.nodeCalls.some(c=>c.method.startsWith('bridge/')));
});

test('W05 queued short-view summary can commit on first retained turn at a one-second deadline', async t => {
  const sim = synthetic(), state = fixture(t,sim); await state.start();
  const chat = state.chat(); await local(chat); await chat.send(loginChat);
  assert.equal((await chat.submit([loginEntry('anthropic')])).status,'pending');
  const raw = withShot('anthropic',grow(loginChat),'Q'.repeat(1400000));
  const big = await largeEvent(state,sim,chat,raw,e=>e.deadline=Date.now()+1000);
  assert.equal(big.action,'transform');
  assert.equal(count(big.sent,'[Folded section b1'),1);
  assert.equal(count(big.sent,'ERR_A_4711'),0);
  assert.equal(count(big.sent,'Q'.repeat(1400000)),1);
  assert.match((await chat.call('decompress',{blockId:'b1',find:'ERR_A_4711'})).text,/ERR_A_4711/);
  assert(!JSON.stringify(saved(state)).includes('__cindy_retained__:'));
});
