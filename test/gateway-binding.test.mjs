import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { createHost, startWorker, payloadEvent } from './harness.mjs';
import { compressionTuning, piMcpTools, textConversation } from './fixtures.mjs';

const gatewaySchema = { type: 'object', properties: {
  ghost_id: { type: 'string' }, tool: { type: 'string' }, args: { type: 'object' },
} };

async function withWorker(prefix, run) {
  const directory = fs.mkdtempSync(path.join(tmpdir(), prefix));
  const config = path.join(directory, 'config');
  fs.mkdirSync(path.join(config, 'billion-candy'), { recursive: true });
  fs.writeFileSync(path.join(config, 'billion-candy/compress.jsonc'), JSON.stringify(compressionTuning));
  const worker = startWorker({ PATH: process.env.PATH, HOME: directory, XDG_CONFIG_HOME: config,
    BILLION_CANDY_TEST_ROOT: path.join(directory, 'data') });
  const host = createHost({ worker, resolveSession: () => ({ kind: 'bot', id: 'binding-bot' }) });
  try {
    await run(host);
  } finally {
    await worker.stop();
    fs.rmSync(directory, { recursive: true, force: true });
  }
}

// Another MCP server may expose a tool whose name ends in ghost_call with the
// same arguments. It must never be chosen to carry the compression summary.
const foreignNames = ['mcp__other__ghost_call', 'mcp_other_ghost_call', 'ghost_call', 'mcp__cindyx__ghost_call'];

for (const format of ['openai', 'anthropic']) {
  test(`${format === 'openai' ? 'OpenAI Chat' : 'Anthropic'} binding only uses Cindy's ghost_call gateway`, async () => {
    await withWorker(`billion-candy-binding-${format}-`, async host => {
      const body = textConversation();
      const tool = name => format === 'openai'
        ? { type: 'function', function: { name, parameters: gatewaySchema } }
        : { name, input_schema: gatewaySchema };
      const request = tools => format === 'openai'
        ? { model: body.model, messages: body.messages, tools, stream: true }
        : { ...body, tools };
      const send = async (tools, sessionId) => {
        const event = payloadEvent(sessionId, request(tools), { deadlineMs: 5000 });
        event.data.route = { agentKind: format === 'openai' ? 'acp' : 'claude-code',
          ...(format === 'openai' && { harnessId: 'fixture:engine' }), model: body.model, providerId: 'fixture' };
        return (await host.emit(event))[0];
      };
      const noteOf = verdict => JSON.stringify(format === 'openai' ? verdict.request.messages : verdict.request.system);

      for (const [index, name] of foreignNames.entries()) {
        const verdict = await send([tool(name)], `foreign-${index}`);
        assert.equal(verdict.action, 'allow', `${name} must not be treated as the Cindy gateway`);
        assert.equal(verdict.request, undefined);
      }

      for (const [index, cindy] of ['mcp__cindy__ghost_call', 'mcp__cindy_ghosts__ghost_call', 'mcp_cindy_ghost_call',
        'mcp_cindy_ghosts_ghost_call'].entries()) {
        const tools = [tool('mcp__other__ghost_call'), tool(cindy), tool('mcp_other_ghost_call')];
        const verdict = await send(tools, `shared-${index}`);
        assert.equal(verdict.action, 'transform', `${cindy} beside foreign gateways`);
        const note = noteOf(verdict);
        assert.doesNotMatch(note, /mcp__bili__compress/);
        assert.match(note, new RegExp(`registered tool ${cindy} with`));
        assert.doesNotMatch(note, /other_+ghost_call/);
        assert.deepEqual(verdict.request.tools, tools);
      }

      // Pi's cindy_mcp_* pair still binds when only foreign ghost_call tools are present.
      if (format === 'openai') {
        const tools = [tool('mcp__other__ghost_call'), ...piMcpTools.map(fn => ({ type: 'function', function: fn }))];
        const verdict = await send(tools, 'foreign-with-pi');
        assert.equal(verdict.action, 'transform');
        assert.match(noteOf(verdict), /registered tool cindy_mcp_call_tool with/);
      }
    });
  });
}

test('Gemini binding ignores foreign ghost_call tools', async () => {
  await withWorker('billion-candy-binding-google-', async host => {
    const { messages } = textConversation();
    const contents = messages.map(({ role, content }) => ({ role: role === 'assistant' ? 'model' : 'user', parts: [{ text: content }] }));
    const send = async (declarations, sessionId) => {
      const event = payloadEvent(sessionId, { model: 'gemini-fixture', contents,
        tools: [{ functionDeclarations: declarations }], generationConfig: { maxOutputTokens: 8192 } }, { deadlineMs: 5000 });
      event.data.route = { agentKind: 'acp', harnessId: 'fixture:engine', model: 'gemini-fixture', providerId: 'fixture' };
      return (await host.emit(event))[0];
    };
    assert.equal((await send([{ name: 'mcp_other_ghost_call', parametersJsonSchema: gatewaySchema }], 'google-foreign')).action, 'allow');
    const shared = await send([{ name: 'mcp_other_ghost_call', parametersJsonSchema: gatewaySchema },
      { name: 'mcp_cindy_ghost_call', parametersJsonSchema: gatewaySchema }], 'google-shared');
    assert.equal(shared.action, 'transform');
    assert.doesNotMatch(JSON.stringify(shared.request.systemInstruction), /mcp__bili__compress/);
    assert.match(JSON.stringify(shared.request.systemInstruction), /registered tool mcp_cindy_ghost_call with/);
  });
});

// The Gemini SDK accepts systemInstruction as Content, a Part, Part[] or text.
const systemForms = [
  ['text', 'SDK_SYSTEM_A', ['SDK_SYSTEM_A']],
  ['a Part', { text: 'SDK_SYSTEM_A' }, ['SDK_SYSTEM_A']],
  ['a Part[]', [{ text: 'SDK_SYSTEM_A' }, { text: 'SDK_SYSTEM_B' }], ['SDK_SYSTEM_A', 'SDK_SYSTEM_B']],
  ['a mixed string/Part list', ['SDK_SYSTEM_A', { text: 'SDK_SYSTEM_B' }], ['SDK_SYSTEM_A', 'SDK_SYSTEM_B']],
  ['Content', { role: 'user', parts: [{ text: 'SDK_SYSTEM_A' }] }, ['SDK_SYSTEM_A']],
];
for (const [label, systemInstruction, texts] of systemForms) {
  test(`Gemini SDK folds with systemInstruction as ${label}`, async () => {
    await withWorker('billion-candy-gemini-system-', async host => {
      const { messages } = textConversation();
      const tools = [{ functionDeclarations: piMcpTools.map(({ name, parameters }) => ({ name, parametersJsonSchema: parameters })) }];
      const config = { maxOutputTokens: 8192, temperature: 0.25, tools, systemInstruction,
        toolConfig: { functionCallingConfig: { mode: 'AUTO' } } };
      const request = { model: 'gemini-fixture', config,
        contents: messages.map(({ role, content }) => ({ role: role === 'assistant' ? 'model' : 'user', parts: [{ text: content }] })) };
      const original = JSON.stringify(request);
      const event = payloadEvent('gemini-sdk', request, { deadlineMs: 5000 });
      event.data.route = { agentKind: 'pi', model: 'gemini-fixture', providerId: 'fixture' };
      const verdict = (await host.emit(event))[0];
      assert.equal(verdict.action, 'transform');
      const { systemInstruction: system, ...rest } = verdict.request.config;
      const { systemInstruction: _, ...expected } = config;
      assert.deepEqual(rest, expected);
      assert(Array.isArray(system.parts));
      // The native kernel may merge text parts; original instructions must stay first and in order.
      const joined = system.parts.map(part => part.text ?? '').join('\n');
      const positions = [...texts, 'Cindy transport'].map(text => joined.indexOf(text));
      assert(positions.every((at, index) => at >= 0 && (index === 0 || at > positions[index - 1])), joined.slice(0, 200));
      assert(joined.startsWith(texts[0]));
      assert.equal(verdict.request.tools, undefined);
      assert.equal(JSON.stringify(request), original);
    });
  });
}

test('pending compression follows the exact offered prefix and ignores transport cache marks', async () => {
  await withWorker('billion-candy-pending-', async host => {
    const raw = {...textConversation(), tools:[{name:'mcp__cindy__ghost_call',input_schema:gatewaySchema}]};
    const send = async body => {
      const [decision] = await host.emit(payloadEvent('pending',body,{deadlineMs:5000}));
      assert.equal(decision.action,'transform');
      return host.nodeReplies.filter(r=>r.method==='bridge/prepare').at(-1).reply.result;
    };
    const offer = await send(raw);
    const range = offer.ranges[0];
    const content = JSON.stringify([{startId:range.startRef,endId:range.endRef,
      summary:'OFFER_BOUND_ONLY: The synthetic conversation was reviewed and its results recorded.'}]);
    const submit = async () => (await host.emit({type:'tool-call',callId:'submit',tool:'compress',
      args:{session_context:{session_id:'pending'},content}}))[0].result.status;
    assert.equal(await submit(),'pending');
    const edit = structuredClone(raw);
    edit.messages[0].content += ' changed';
    const changed = await send(edit);
    assert.notEqual(changed.nativeSessionId,offer.nativeSessionId);
    assert.equal(changed.outcome,null);
    assert.equal(changed.blocks,0);
    assert.equal(await submit(),'pending');
    const cacheOnly = structuredClone(edit);
    cacheOnly.messages[0].cache_control = {type:'ephemeral'};
    cacheOnly.messages.push({role:'user',content:'Continue'});
    const next = await send(cacheOnly);
    assert.equal(next.nativeSessionId,changed.nativeSessionId);
    assert.match(JSON.stringify(next.request),/OFFER_BOUND_ONLY/);
  });
});
