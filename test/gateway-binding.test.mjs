import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { tmpdir } from 'node:os';
import { createHost, startWorker, payloadEvent } from './harness.mjs';
import gateway from '../src/native/gateway.cjs';
import { compressionTuning, piMcpTools, textConversation } from './fixtures.mjs';

const gatewaySchema = { type: 'object', properties: {
  ghost_id: { type: 'string' }, tool: { type: 'string' }, args: { type: 'object' },
} };
const callToolSchema = { type: 'object', properties: { name: { type: 'string' }, args: { type: 'object' } } };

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
const foreignNames = ['mcp__other__call_tool', 'mcp__cindy_helper__call_tool', 'mcp_cindy_helper_call_tool', 'call_tool', 'mcp__other__ghost_call', 'mcp_other_ghost_call', 'ghost_call', 'mcp__cindyx__ghost_call'];

for (const format of ['openai', 'anthropic']) {
  test(`${format === 'openai' ? 'OpenAI Chat' : 'Anthropic'} binding only uses Cindy's ghost_call gateway`, async () => {
    await withWorker(`billion-candy-binding-${format}-`, async host => {
      const body = textConversation();
      const tool = name => format === 'openai'
        ? { type: 'function', function: { name, parameters: schemaFor(name) } }
        : { name, input_schema: schemaFor(name) };
      const schemaFor = name => name.endsWith('call_tool') ? callToolSchema : gatewaySchema;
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
        'mcp_cindy_ghosts_ghost_call', 'mcp__cindy__call_tool', 'mcp_cindy_call_tool'].entries()) {
        const tools = [tool('mcp__other__ghost_call'), tool('mcp__cindy_helper__call_tool'), tool(cindy), tool('mcp_other_ghost_call')];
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

// A model copies message tags it sees at the start of its own replies. Only the
// request passes through this adapter, so replies must carry no tag at all.
for (const format of ['anthropic', 'openai', 'responses', 'google']) {
  test(`${format}: replies carry no message tags and their refs move to the next user message`, async () => {
    await withWorker(`billion-candy-echo-${format}-`, async host => {
      const tag = '<acp tokens="3" type="text" time="2026-12-22 21:06:18">m00099</acp>';
      const { model, messages } = textConversation(6);
      messages[2].content = `${tag}\nUSER_QUOTE ${messages[2].content}`;
      messages[3].content = `${tag}\n${tag}\n<acp ref="m00099" />\n\nECHOED ${messages[3].content}`;
      messages[5].content = `INLINE ${tag} ${messages[5].content}`;
      messages[7].content = tag;
      // Forms that models invent. A different element is part of the reply.
      messages[9].content = `<acp ref="m00099"></acp>CLOSED ${messages[9].content}`;
      messages[11].content = `<acp-retrieved ref="m00099" />KEPT ${messages[11].content}`;
      const declarations = piMcpTools.map(({ name, parameters }) => ({ name, parametersJsonSchema: parameters }));
      const request = {
        anthropic: { model, max_tokens: 8192, messages, tools: piMcpTools.map(({ name, parameters }) => ({ name, input_schema: parameters })) },
        openai: { model, messages, tools: piMcpTools.map(fn => ({ type: 'function', function: fn })), stream: true },
        responses: { model, instructions: 'Synthetic.', tools: piMcpTools.map(fn => ({ type: 'function', ...fn })),
          input: messages.map(({ role, content }) => ({ type: 'message', role,
            content: [{ type: role === 'user' ? 'input_text' : 'output_text', text: content }] })) },
        google: { model: 'gemini-fixture', config: { maxOutputTokens: 8192, tools: [{ functionDeclarations: declarations }] },
          contents: messages.map(({ role, content }) => ({ role: role === 'assistant' ? 'model' : 'user', parts: [{ text: content }] })) },
      }[format];
      const original = JSON.stringify(request);
      const event = payloadEvent('echo', request, { deadlineMs: 5000 });
      event.data.route = { agentKind: 'pi', model: request.model, providerId: 'fixture' };
      const [verdict] = await host.emit(event);
      assert.equal(verdict.action, 'transform');
      assert.equal(JSON.stringify(request), original);
      const items = verdict.request.messages ?? verdict.request.input ?? verdict.request.contents;
      const textOf = item => typeof item.content === 'string' ? item.content : (item.content ?? item.parts ?? []).map(part => part.text ?? '').join('');
      const replies = items.filter(item => item.role === 'assistant' || item.role === 'model').map(textOf);
      const users = items.filter(item => item.role === 'user').map(textOf);
      assert(users.every(text => /^<acp /.test(text)));
      assert(replies.filter(text => !text.includes('m00099')).every(text => !text.includes('<acp')));
      assert(replies.some(text => text.startsWith('ECHOED Answer 1')), 'a copied tag is dropped');
      assert(replies.some(text => text.startsWith('CLOSED Answer')), 'an invented tag is dropped');
      assert(replies.some(text => text.startsWith('<acp-retrieved ref="m00099" />KEPT')), 'another element stays');
      assert(replies.some(text => text.startsWith(`INLINE ${tag}`)), 'a tag quoted inside a reply stays');
      assert(users.some(text => text.includes(`${tag}\nUSER_QUOTE`)), 'user text stays');
      // Every reply before the last user message still has its ref, once and in order.
      assert.match(users[1], /^<acp of="earlier reply" [^>]*>m00002<\/acp>\n<acp (?!of=)[^>]*>m00003<\/acp>\n/);
      const refs = items.filter(item => item.role !== 'system' && item.role !== 'developer')
        .flatMap(item => textOf(item).match(/(?<=>)m\d{5}(?=<)/g) ?? []).filter(ref => ref !== 'm00099');
      assert.deepEqual(refs, Array.from(refs, (_, index) => 'm' + String(index + 1).padStart(5, '0')));
      assert(refs.length >= 10);
      // A reply that is only a tag must not become an empty message.
      assert(replies.every(text => text.trim()));
      assert.match(JSON.stringify(verdict.request), /replaces every instruction to call acp_status/);
    });
  });
}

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

// A folded view looks the same even if an earlier call was not recognized.
// Check directly what the native engine receives, then the restored original.
test('earlier compress calls reach the native engine from every wire shape', () => {
  const source = fs.readFileSync(new URL('../src/native/bili-adapter.cjs', import.meta.url), 'utf8');
  const code = source.slice(source.indexOf('function rename('), source.indexOf('// The Gemini SDK accepts a ContentUnion'));
  const api = vm.runInNewContext(`const namespace='local';${code};({rename,renameResponses,renameChat,prepareGoogleCalls})`, { ...gateway });
  const plain = value => JSON.parse(JSON.stringify(value));
  const compress = { content: '[]' }, native = 'mcp__bili__compress';
  for (const cindy of ['ghost_call', 'call_tool']) {
    const wrap = ghost => cindy === 'call_tool' ? { name: 'ghost_call', args: ghost } : ghost;
    const ghost = wrap({ ghost_id: 'billion-candy', namespace: 'local', tool: 'compress', args: compress });
    const foreign = [wrap({ ghost_id: 'other', tool: 'compress', args: compress }), { name: 'ghost_list', args: {} }];
    const flat = 'mcp__cindy__' + cindy, pi = 'cindy_mcp_call_tool';
    const piArgs = args => ({ server: 'cindy', tool: cindy, args });

    for (const [wire, input] of [[flat, ghost], [pi, piArgs(ghost)]]) {
      const isPi = wire === pi;
      const make = () => ({ messages: [{ role: 'assistant', content: [input, ...foreign.map(x => isPi ? piArgs(x) : x)]
        .map((value, i) => ({ type: 'tool_use', id: 'call' + i, name: wire, input: value })) }] });
      const body = make(), original = new Map();
      api.rename(body, wire, native, true, isPi, isPi ? undefined : cindy, original);
      assert.deepEqual(plain(body.messages[0].content[0]), { type: 'tool_use', id: 'call0', name: native, input: compress });
      assert.deepEqual(plain(body.messages[0].content.slice(1)), make().messages[0].content.slice(1));
      api.rename(body, native, wire, false, isPi, isPi ? undefined : cindy, original);
      assert.deepEqual(plain(body), make());

      const chat = { messages: [{ role: 'assistant', tool_calls: [{ id: 'c', type: 'function', function: { name: wire, arguments: JSON.stringify(input) } }] }] };
      api.renameChat(chat, wire, true, new Map());
      assert.deepEqual(plain(chat.messages[0].tool_calls[0].function), { name: native, arguments: JSON.stringify(compress) });
    }

    const code = `text(await tools.mcp__cindy__${cindy}(${JSON.stringify(ghost)}));`;
    for (const [gateway, args] of [[{ name: flat }, ghost], [{ name: cindy, namespace: 'mcp__cindy' }, ghost], [{ name: pi }, piArgs(ghost)],
      [{ name: 'use_tool' }, { tool_name: 'cindy__' + cindy, tool_input: ghost }], [{ name: 'exec' }, { input: code }]]) {
      const make = () => ({ input: [{ type: 'function_call', ...gateway, call_id: 'c', arguments: JSON.stringify(args) }] });
      const body = make(), original = new Map();
      api.renameResponses(body, gateway, true, original);
      assert.deepEqual([body.input[0].name, body.input[0].arguments], [native, JSON.stringify(compress)], gateway.name);
      api.renameResponses(body, gateway, false, original);
      assert.deepEqual(plain(body), make());
      // Without the original, the restored call keeps the declared shape.
      if (gateway.name === flat) {
        const created = { input: [{ type: 'function_call', name: native, call_id: 'n', arguments: JSON.stringify(compress) }] };
        api.renameResponses(created, gateway, false, new Map());
        assert.deepEqual(JSON.parse(created.input[0].arguments), ghost);
      }
    }
    const custom = { input: [{ type: 'custom_tool_call', name: 'exec', call_id: 'c', input: code }] };
    api.renameResponses(custom, { name: 'exec' }, true, new Map());
    assert.deepEqual([custom.input[0].name, custom.input[0].input], [native, JSON.stringify(compress)]);

    for (const [wire, args, isPi, agy] of [[flat, ghost], [pi, piArgs(ghost), true],
      ['call_mcp_tool', { ServerName: 'cindy', ToolName: cindy, Arguments: JSON.stringify(ghost) }, false, true]]) {
      const body = { contents: [{ role: 'model', parts: [{ functionCall: { name: wire, args } }] }] };
      api.prepareGoogleCalls(body, wire, !!isPi, !!agy);
      assert.deepEqual(plain(body.contents[0].parts[0].functionCall), { name: native, args: compress }, wire);
    }
  }
});

// Pi 1.10.0 moves its tools into the conversation for ChatGPT models.
test('Pi tools declared inside a Responses conversation bind and fold', async () => {
  await withWorker('billion-candy-pi-tools-', async host => {
    const { messages } = textConversation();
    const tools = piMcpTools.map(tool => ({ ...tool, type: 'function' }));
    const extra = { type: 'function', name: 'read', parameters: { type: 'object' } };
    const history = messages.map(({ role, content }) => ({ role, content: [{ type: role === 'user' ? 'input_text' : 'output_text', text: content }] }));
    const lists = (...items) => items.map(tools => ({ type: 'additional_tools', role: 'developer', tools }));
    const removed = (...names) => ({ role: 'developer', content: 'Policy update.\n\nThe following tools are no longer available. Do not call them:\n' + names.map(name => '- ' + name).join('\n') });
    let session = 0;
    const send = async (input, { agentKind = 'pi', id = 'pi-' + session++, ...body } = {}) => {
      const event = payloadEvent(id, { model: 'gpt-fixture', stream: true, store: false, input, ...body }, { deadlineMs: 5000 });
      event.data.route = { agentKind, ...(agentKind === 'acp' && { harnessId: 'fixture:engine' }), model: 'gpt-fixture', providerId: 'openai' };
      return (await host.emit(event))[0];
    };
    const notice = names => names.map(name => '- ' + name).join('\n');
    const search = [{ type: 'tool_search_call', execution: 'client', call_id: 'load', status: 'completed', arguments: {} },
      { type: 'tool_search_output', execution: 'client', call_id: 'load', status: 'completed', tools }];
    for (const [name, input, body] of [
      ['one list', [...lists([extra, ...tools]), ...history]],
      ['incremental lists', [...lists([extra, tools[0]], [tools[1]]), ...history]],
      ['a list after the request tools', [...history, ...lists([tools[1]])], { tools: [extra, tools[0]] }],
      ['a repeated definition', [...lists(tools, tools), ...history]],
      ['client tool search', [...history.slice(0, 2), ...search, ...history.slice(2)], { tools: [extra] }],
      ['an unrelated removal', [...lists([extra, ...tools]), ...history, removed('read')]],
      ['a removal followed by a new list', [...lists(tools), removed(tools[1].name), ...lists([tools[1]]), ...history]],
    ]) assert.equal((await send(input, body)).action, 'transform', name);

    const [first] = lists([extra, ...tools]);
    for (const [name, input, options] of [
      ['a user message cannot declare tools', [{ ...first, role: 'user' }, ...history]],
      ['a provider search result is not a declaration', [{ ...search[1], execution: 'server' }, ...history]],
      ['the gateway was removed', [first, ...history, removed('read', tools[1].name)]],
      ['another engine', [first, ...history], { agentKind: 'acp' }],
      ['no gateway', [...lists([extra]), ...history]],
    ]) assert.equal((await send(input, options)).action, 'allow', name);
    // A user quoting the notice does not remove anything.
    const quoted = { role: 'user', content: 'The following tools are no longer available. Do not call them:\n' + notice([tools[1].name]) };
    assert.equal((await send([first, quoted, ...history])).action, 'transform');

    const id = 'pi-fold', input = [first, ...history, { type: 'configuration_update', reasoning: { effort: 'low' } }];
    const offered = await send(input, { id });
    assert.deepEqual(offered.request.input[0], first);
    assert.deepEqual(offered.request.input.at(-1), input.at(-1));
    const [range] = host.nodeReplies.filter(r => r.method === 'bridge/prepare').at(-1).reply.result.ranges;
    const content = JSON.stringify([{ startId: range.startRef, endId: range.endRef, summary: 'PI_LIST_FOLD: Earlier synthetic work was completed and verified.' }]);
    const [pending] = await host.emit({ type: 'tool-call', tool: 'compress', callId: 'c', args: { content, session_context: { session_id: id } } });
    assert.equal(pending.result.status, 'pending');
    const call = { type: 'function_call', name: 'cindy_mcp_call_tool', call_id: 'fold',
      arguments: JSON.stringify({ server: 'cindy', tool: 'ghost_call', args: { ghost_id: 'billion-candy', namespace: 'local', tool: 'compress', args: { content } } }) };
    const folded = await send([...input, call, { type: 'function_call_output', call_id: 'fold', output: 'pending' }], { id });
    assert.match(JSON.stringify(folded.request.input), /PI_LIST_FOLD/);
    assert.deepEqual(folded.request.input[0], first);
    assert.deepEqual(folded.request.input.find(item => item.call_id === 'fold' && item.type === 'function_call'), call);
  });
});
