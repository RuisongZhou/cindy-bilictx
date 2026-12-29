import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { createHost, startWorker, payloadEvent } from './harness.mjs';
import { compressionTuning, textConversation } from './fixtures.mjs';

// The real engine folds these conversations. Only Cindy's side is simulated.
async function withHost(run) {
  const directory = fs.mkdtempSync(path.join(tmpdir(), 'billion-candy-retrieval-'));
  fs.mkdirSync(path.join(directory, 'config/billion-candy'), { recursive: true });
  fs.writeFileSync(path.join(directory, 'config/billion-candy/compress.jsonc'), JSON.stringify(compressionTuning));
  const worker = startWorker({ PATH: process.env.PATH, HOME: directory, XDG_CONFIG_HOME: path.join(directory, 'config'),
    BILLION_CANDY_TEST_ROOT: path.join(directory, 'data') });
  let clock = 0;
  const host = createHost({ worker, contextStatus: true, now: () => Date.now() + clock,
    resolveSession: id => id === 'canonical' ? { kind: 'bot', id: 'synthetic-bot' } : { kind: 'task', id } });
  const call = async (sessionId, tool, args) => (await host.emit({ type: 'tool-call', tool, callId: randomUUID(),
    args: { ...args, ...(sessionId ? { session_context: { session_id: sessionId } } : {}) } }))[0].result;
  const send = async (sessionId, request) => {
    const [verdict] = await host.emit(payloadEvent(sessionId, request, { deadlineMs: 5000 + clock }));
    return { verdict, reply: host.nodeReplies.filter(item => item.method === 'bridge/prepare').at(-1)?.reply.result };
  };
  const fold = async (sessionId, request, summary) => {
    const { reply } = await send(sessionId, request);
    const { startRef, endRef } = reply.ranges[0];
    const pending = await call(sessionId, 'compress', { content: JSON.stringify([{ startId: startRef, endId: endRef, summary }]) });
    assert.equal(pending.status, 'pending');
    const next = structuredClone(request);
    if (next.contents) next.contents.push({ role: 'user', parts: [{ text: 'Continue the synthetic task' }] });
    else (next.messages ?? next.input).push({ role: 'user', content: 'Continue the synthetic task' });
    const folded = await send(sessionId, next);
    assert.equal(folded.reply.blocks, 1);
    return { next, ...folded };
  };
  try {
    await run({ host, worker, directory, call, send, fold, advance: ms => { clock += ms; } });
  } finally {
    await worker.stop();
    fs.rmSync(directory, { recursive: true, force: true });
  }
}

const summary = 'SYNTHETIC_SUMMARY: Artificial modules were reviewed and their checks completed. Keep the latest exchange and continue.';
function conversation(detail) {
  const request = textConversation(35);
  request.tools = [{ name: 'mcp__cindy__ghost_call', input_schema: { type: 'object',
    properties: { ghost_id: { type: 'string' }, tool: { type: 'string' }, args: { type: 'object' } } } }];
  request.messages[1].content = detail + ' ' + request.messages[1].content;
  return request;
}
const listFiles = directory => fs.readdirSync(directory, { recursive: true }).map(String);

test('the model finds and restores exact folded text, and the fold stays in place', () => withHost(async ({ call, send, fold, directory }) => {
  // The literal tag belongs to the conversation and must survive unchanged.
  const detail = 'ERR_SYNTHETIC_4711: code=0x1F 😀 说明 <acp type="text">m00042</acp> at lib/a.ts:12';
  const request = conversation(detail);
  const { next, verdict, reply } = await fold('canonical', request, summary);
  assert(!JSON.stringify(verdict.request).includes('ERR_SYNTHETIC_4711'));
  const note = JSON.stringify(verdict.request.system);
  assert.match(note, /search_context/);
  assert.match(note, /decompress/);

  const found = await call('canonical', 'search_context', { query: 'ERR_SYNTHETIC_4711' });
  assert.equal(found.status, 'ok');
  assert.match(found.text, /\bb1\b/);
  assert(found.text.length <= 8000);
  assert.match((await call('canonical', 'search_context', { query: 'reviewed', limit: '3' })).text, /SYNTHETIC_SUMMARY/);

  // Walk every page. Together they contain each folded message in full.
  let restored = '', offset = 0, pages = 0;
  while (offset !== undefined) {
    const page = await call('canonical', 'decompress', { blockId: 'b1', offset });
    assert.equal(page.status, 'ok');
    assert(page.text.length <= 10000 && page.text.length > 0);
    assert.equal(page.offset, offset);
    restored += page.text;
    offset = page.nextOffset;
    pages++;
  }
  assert(pages > 1);
  assert(restored.includes(request.messages[1].content));
  assert.equal(restored.match(/<acp\b/g).length, 1);

  const located = await call('canonical', 'decompress', { blockId: ' B1 ', find: 'err_synthetic_4711' });
  assert(located.text.includes(detail));
  assert(located.text.indexOf(detail) <= 500);
  assert.equal((await call('canonical', 'decompress', { blockId: 'b1', find: 'absent text' })).status, 'not-found');
  assert.equal((await call('canonical', 'decompress', { blockId: 'b99' })).status, 'not-found');

  assert(!listFiles(directory).some(name => path.basename(name).startsWith('restore-')));
  // Reading changes neither the fold nor the next request. Bili may add a
  // nudge to a repeated request, so compare with a chat that read nothing.
  const again = await send('canonical', next);
  assert.equal(again.reply.blocks, reply.blocks);
  await fold('control-task', request, summary);
  const control = await send('control-task', next);
  assert.deepEqual(again.verdict.request, control.verdict.request);
}));

test('a page never splits a character', () => withHost(async ({ call, fold }) => {
  const request = conversation('');
  request.messages[1].content = 'x' + '😀'.repeat(9000);
  await fold('canonical', request, summary);
  let offset = 0, restored = '';
  while (offset !== undefined) {
    const page = await call('canonical', 'decompress', { blockId: 'b1', offset });
    assert(page.text.isWellFormed());
    restored += page.text;
    offset = page.nextOffset;
  }
  assert(restored.includes(request.messages[1].content));
}));

test('retrieval stays inside the authorized conversation', () => withHost(async ({ host, worker, directory, call, send, fold, advance }) => {
  const { next } = await fold('canonical', conversation('SECRET_OF_COMPANION'), summary);
  await fold('selected-task', conversation('SECRET_OF_TASK'), summary);
  const bindings = host.nodeReplies.filter(item => item.method === 'bridge/prepare').map(item => item.reply.result.nativeSessionId);

  for (const [own, other] of [['canonical', 'SECRET_OF_TASK'], ['selected-task', 'SECRET_OF_COMPANION']]) {
    for (const foreign of [undefined, ...bindings]) {
      const { text } = await call(own, 'search_context', { query: other, conversation_id: foreign });
      assert.match(text, /No blocks matched/);
    }
    const { text } = await call(own, 'decompress', { blockId: 'b1', find: 'SECRET_OF' });
    assert(!text.includes(other));
  }

  // Unsupported native arguments never reach Bili.
  const target = path.join(directory, 'chosen-by-model.txt');
  const page = await call('canonical', 'decompress', { blockId: 'b1', toFile: target, imageRef: 'list' });
  assert.equal(page.status, 'ok');
  assert(!page.text.includes('Restorable images'));
  assert.equal(fs.existsSync(target), false);

  const calls = host.nodeCalls.length;
  for (const [tool, args] of [['search_context', {}], ['search_context', { query: 'x'.repeat(501) }],
    ['search_context', { query: 'x', limit: 'many' }], ['decompress', { blockId: '../b1' }],
    ['decompress', { blockId: 'b1', offset: -1 }]]) {
    assert.equal((await call('canonical', tool, args)).status, 'invalid');
  }
  for (const id of [undefined, 'unselected-task']) {
    assert.equal((await call(id, 'search_context', { query: 'SECRET' })).status, 'unavailable');
  }
  assert.equal(host.nodeCalls.length, calls);

  // The worker checks the binding itself, whatever the caller passes.
  const forged = { sessionId: 'selected-task', target: { kind: 'task', id: 'selected-task' }, format: 'anthropic',
    binding: bindings[0], tool: 'search_context', args: { query: 'SECRET', limit: 5 } };
  assert((await worker.request('bridge/retrieve', forged)).error);
  assert((await worker.request('bridge/retrieve', { ...forged, binding: bindings.at(-1), tool: 'acp_status' })).error);
  assert((await worker.request('bridge/retrieve', { ...forged, binding: bindings.at(-1) })).result);

  // A view older than a minute no longer proves authorization.
  advance(61000);
  assert.equal((await call('canonical', 'search_context', { query: 'SECRET' })).status, 'unavailable');
  await send('canonical', next);
  assert.equal((await call('canonical', 'search_context', { query: 'SECRET' })).status, 'ok');
}));

test('rewritten history starts over without the earlier folds', () => withHost(async ({ call, send, fold }) => {
  const { next } = await fold('canonical', conversation('BEFORE_EDIT_DETAIL'), summary);
  const edited = structuredClone(next);
  edited.messages[0].content = 'Edited opening question';
  await send('canonical', edited);
  assert.match((await call('canonical', 'search_context', { query: 'BEFORE_EDIT_DETAIL' })).text, /No compressed blocks exist yet/);
  assert.equal((await call('canonical', 'decompress', { blockId: 'b1' })).status, 'not-found');
}));

const gatewaySchema = { type: 'object', properties: { ghost_id: { type: 'string' }, tool: { type: 'string' }, args: { type: 'object' } } };
const gatewayName = 'mcp__cindy__ghost_call';
const toolOutput = 'TOOL_ERR_0815: exact failure at src/main.ts:88\n' + 'log line of the synthetic run\n'.repeat(120);
const turns = textConversation(35).messages;
const wireFormats = {
  anthropic: { model: 'synthetic-model', max_tokens: 100, system: 'Synthetic.', tools: [{ name: gatewayName, input_schema: gatewaySchema }],
    messages: [turns[0], { role: 'assistant', content: [{ type: 'tool_use', id: 'call_1', name: 'bash', input: { command: 'run' } }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'call_1', content: toolOutput }] }, ...turns.slice(1)] },
  openai: { model: 'synthetic-model', tools: [{ type: 'function', function: { name: gatewayName, parameters: gatewaySchema } }],
    messages: [turns[0], { role: 'assistant', content: null, tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'bash', arguments: '{"command":"run"}' } }] },
      { role: 'tool', tool_call_id: 'call_1', content: toolOutput }, ...turns.slice(1)] },
  responses: { model: 'synthetic-model', instructions: 'Synthetic.', tools: [{ type: 'function', name: gatewayName, parameters: gatewaySchema }],
    input: [turns[0], { type: 'function_call', call_id: 'call_1', name: 'bash', arguments: '{"command":"run"}' },
      { type: 'function_call_output', call_id: 'call_1', output: toolOutput }, ...turns.slice(1)] },
  google: { model: 'synthetic-model', tools: [{ functionDeclarations: [{ name: gatewayName, parametersJsonSchema: gatewaySchema }] }],
    contents: [{ role: 'user', parts: [{ text: turns[0].content }] },
      { role: 'model', parts: [{ functionCall: { id: 'call_1', name: 'bash', args: { command: 'run' } } }] },
      { role: 'user', parts: [{ functionResponse: { id: 'call_1', name: 'bash', response: { output: toolOutput } } }] },
      ...turns.slice(1).map(({ role, content }) => ({ role: role === 'user' ? 'user' : 'model', parts: [{ text: content }] }))] },
};
for (const [format, request] of Object.entries(wireFormats)) {
  test(`folded tool output can be found and restored, ${format}`, () => withHost(async ({ call, fold }) => {
    const { verdict } = await fold('canonical', request, summary);
    const sent = JSON.stringify(verdict.request);
    assert(!sent.includes('TOOL_ERR_0815'));
    assert.match(sent, /tool:\\"search_context\\"/);
    const found = await call('canonical', 'search_context', { query: 'TOOL_ERR_0815' });
    const blockId = /\bb\d+\b/.exec(found.text)[0];
    const page = await call('canonical', 'decompress', { blockId, find: 'TOOL_ERR_0815' });
    assert.match(page.text, /TOOL_ERR_0815: exact failure at src\/main\.ts:88/);
    assert(!page.text.includes('<acp'));
  }));
}
