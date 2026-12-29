// The window Bili works with must be the one Cindy reports for this model.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';
import { createHost, startWorker, payloadEvent } from './harness.mjs';

const sessionId = 'canonical';
const gateway = { name:'mcp__cindy__ghost_call', input_schema:{ type:'object', properties:{ ghost_id:{}, tool:{} } } };
const vocabulary = ['build','the','parser','returns','an','error','when','input','index','42','is','missing','file','src/main.ts','line','then','retry'];
const words = (count, seed) => Array.from({ length:count }, (_, i) => vocabulary[(seed * 7919 + i * i * 31 + i) % vocabulary.length]).join(' ');
function conversation(turns) {
  return { model:'fixture', max_tokens:100, system:'Synthetic', tools:[gateway], messages:Array.from({ length:turns }, (_, i) => [
    { role:'user', content:'Question ' + i + ' ' + words(200, i) }, { role:'assistant', content:'Answer ' + i + ' ' + words(1200, i + 500) },
  ]).flat().concat({ role:'user', content:'Continue' }) };
}

async function fixture(run, { config, capacity = {}, answer } = {}) {
  const directory = fs.mkdtempSync(path.join(tmpdir(), 'billion-candy-window-'));
  const env = { PATH:process.env.PATH, HOME:directory, XDG_CONFIG_HOME:path.join(directory, 'config'), BILLION_CANDY_TEST_ROOT:path.join(directory, 'data') };
  if (config) {
    fs.mkdirSync(path.join(directory, 'config/billion-candy'), { recursive:true });
    fs.writeFileSync(path.join(directory, 'config/billion-candy/compress.jsonc'), JSON.stringify(config));
  }
  const worker = startWorker(env, { timeoutMs:15000 });
  const reported = { ok:true, session_id:sessionId, harness:'claude-code', model:'fixture', provider_id:'local', available:true, current_window:1_000_000, ...capacity };
  const host = createHost({ worker, contextStatus:true, resolveSession:() => ({ kind:'bot', id:'fixture-bot' }),
    capabilities:async () => ({ ok:true, hostTools:[{ group:'control', server:'cindy_helper', available:true, tools:['get_session_context_window'] }] }),
    chatHistory:async (_, name) => {
      if (name !== 'get_session_context_window') throw Error('unexpected tool');
      return answer ? answer(reported) : { structuredContent:{ ...reported } };
    } });
  const send = async (request, route = {}) => {
    const event = payloadEvent(sessionId, request, { deadlineMs:8000 });
    event.data.route = { agentKind:'cc', model:'fixture', providerId:'local', ...route };
    const [verdict] = await host.emit(event);
    await new Promise(setImmediate);
    return { verdict, ...host.nodeReplies.filter(entry => entry.method === 'bridge/prepare').at(-1).reply.result };
  };
  const read = async () => {
    const callId = randomUUID();
    const replies = await host.emit({ type:'tool-call', tool:'read_turn_usage', callId, args:{ view:'context', session_context:{ session_id:sessionId } } });
    return JSON.parse(replies.find(reply => reply.callId === callId).result.content[0].text).context;
  };
  try { await run({ send, read, reported }); }
  finally { await worker.stop(); fs.rmSync(directory, { recursive:true, force:true }); }
}

test('the reported window reaches Bili and the popover, and follows a resize or a model switch', () => fixture(async ({ send, read, reported }) => {
  const request = conversation(4);
  assert.equal((await send(request)).context.windowLimit, 1_000_000);
  const shown = await read();
  assert.equal(shown.limit, 1_000_000);
  assert.equal(shown.percent, Math.round(100 * shown.used / 1_000_000));
  // The last answer is used at once while the new one is fetched.
  reported.current_window = 500_000;
  assert.equal((await send(request)).context.windowLimit, 1_000_000);
  assert.equal((await send(request)).context.windowLimit, 500_000);
  Object.assign(reported, { model:'small', current_window:272_000 });
  assert.equal((await send({ ...request, model:'small' }, { model:'small' })).context.windowLimit, 272_000);
  assert.equal((await read()).limit, 272_000);
}));

test('request names match Cindy’s model ID without mixing sources', async () => {
  for (const [model, route, expected] of [
    ['chatgpt/fixture', {}, 1_000_000], ['chatgpt/fixture', { providerId:'' }, 1_000_000], ['fixture[1m]', {}, 1_000_000],
    ['remote/codex/fixture', { model:'codex/fixture' }, 1_000_000], ['auto/fixture', { model:'codex/fixture' }, undefined],
    ['big-fixture', {}, undefined],
  ]) await fixture(async ({ send }) => {
    assert.equal((await send(conversation(4), route)).context.windowLimit, expected, model);
  }, { capacity:{ model } });
});

test('a window Cindy cannot confirm is not shown', async () => {
  for (const capacity of [{ available:false, current_window:null }, { model:'other' }, { provider_id:'other' }, { session_id:'other' }, { current_window:0 }]) {
    await fixture(async ({ send, read }) => {
      const { verdict, context } = await send(conversation(4));
      assert.equal(verdict.action, 'transform');
      assert.equal(context.windowLimit, undefined);
      const shown = await read();
      assert(shown.used > 0);
      assert.equal(shown.limit, undefined);
      assert.equal(shown.percent, undefined);
    }, { capacity });
  }
});

test('a slow window lookup does not hold up the request, and its answer serves the next one', () => fixture(async ({ send }) => {
  const started = Date.now();
  assert.equal((await send(conversation(4))).context.windowLimit, undefined);
  assert(Date.now() - started < 2000);
  await sleep(2200);
  assert.equal((await send(conversation(4))).context.windowLimit, 1_000_000);
}, { answer:async reported => { await sleep(2000); return { structuredContent:{ ...reported } }; } }));

test('a window set in the Bili configuration still takes precedence', () => fixture(async ({ send }) => {
  assert.equal((await send(conversation(4))).context.windowLimit, 300_000);
}, { config:{ modelContextLimit:300_000 } }));

const textOf = message => typeof message.content === 'string' ? message.content : message.content.map(part => part.text ?? '').join('\n');
// Grow one chat to several times the size at which Bili used to cut old text.
async function grow(send, rounds = 8) {
  const request = conversation(10);
  let last;
  for (let round = 0; round < rounds; round++) {
    if (round) request.messages.push(...conversation(10).messages.slice(0, -1), { role:'user', content:'Next ' + round });
    last = await send(request);
  }
  return { ...last, request, sent:last.verdict.request.messages.map(textOf).join('\n') };
}

test('urgency follows the real window and older text is never cut', async () => {
  const urgent = {};
  for (const current_window of [200_000, 1_000_000, null]) await fixture(async ({ send }) => {
    const { request, sent, context } = await grow(send);
    assert(context.windowTokens > 130_000, 'unexpected size ' + context.windowTokens);
    assert.doesNotMatch(sent, /truncated for context space/);
    for (const message of request.messages) assert(sent.includes(textOf(message)));
    urgent[current_window] = /Context limit reached/.test(sent);
  }, { capacity:{ current_window, available:current_window !== null } });
  assert.equal(urgent[200_000], true);
  assert.equal(urgent[1_000_000], false);
});

test('an explicit Bili emergency threshold keeps its native behavior', () => fixture(async ({ send }) => {
  assert.match((await grow(send)).sent, /truncated for context space/);
}, { capacity:{ current_window:200_000 }, config:{ emergencyThresholdPercent:'95%' } }));
