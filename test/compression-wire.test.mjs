import test from 'node:test';
import assert from 'node:assert/strict';
import { analyse } from '../src/compression/history.mjs';
import { gatewayLookup } from '../src/compression/lookup.mjs';
import { decode } from '../src/compression/wire/index.mjs';
import { call, constraint, entry, filler, formats, gatewayName, history, image, itemsOf, loginChat, loginSummary, openEngine, outcomeOf, result, say, system, tailSteps, think, toRequest, user, wireRules } from './compression-fixtures.mjs';

// Sends a chat, folds [from, to] and returns the request that carries the fold.
function foldOnce(format, request, next, from, to, options = {}) {
  const host = openEngine({ settings: options.settings });
  const first = host.send(request, { format, ...options });
  const second = host.send(next, { format, ...options, pending: host.offer(first, [entry(from, to, loginSummary)]) });
  assert.equal(outcomeOf(second)?.outcome, 'applied', JSON.stringify(outcomeOf(second)));
  return { host, first, second, sent: second.request };
}
const append = (format, request, ...steps) => {
  const key = { anthropic: 'messages', openai: 'messages', responses: 'input', google: 'contents' }[format];
  return { ...request, [key]: [...request[key], ...itemsOf(format, toRequest(format, steps)).slice(format === 'openai' ? 1 : 0)] };
};
const has = (value, text) => JSON.stringify(value).includes(text);

test('W01b a successful ToolSearch renews a missing reminder once for the same gateway', () => {
  const format = 'anthropic', wireName = gatewayName;
  const request = toRequest(format, loginChat);
  const lookup = (body, id, tool = wireName) => {
    const next = append(format, body, think('inspect'), call(id, 'ToolSearch', { query: 'select:' + tool }), result(id, ''));
    next.messages.at(-1).content[0].content = [{ type: 'tool_reference', tool_name: tool }];
    return next;
  };
  const options = { format, guide: { wireName, inspect: 'First load with ToolSearch. ', tool: wireName, args: '{}', alternative: '' } };
  for (const variant of ['loaded', 'unrelated', 'new-user', 'expired', 'different-route']) {
    let time = 1000;
    const host = openEngine({ settings: { modelContextLimit: 22500, nudgeGrowthTokens: 1000, requireNudge: true }, now: () => time });
    try {
      const first = host.send(request, options);
      assert.equal(first.nudgeOutcome, 'injected');
      let next = lookup(request, 'tool1', variant === 'unrelated' ? 'other' : wireName);
      if (variant === 'new-user') next = append(format, next, say('ok'), user('next'));
      if (variant === 'expired') time += 60000;
      const second = host.send(next, { ...options, route: variant === 'different-route' ? 'changed' : '' });
      if (variant !== 'loaded') {
        assert.notEqual(second.reminderReason, 'gateway-loaded');
        continue;
      }
      assert.equal(second.reminderReason, 'gateway-loaded');
      assert.equal(second.view.accepts, true);
      assert(has(second.request, '[Context notice,'));
      assert(!has(second.request, 'First load with ToolSearch.'));
      const third = host.send(lookup(next, 'tool2'), options);
      assert.equal(third.nudgeOutcome, 'not-injected');
    } finally { host.close(); }
  }
});

test('C18 only one new, paired and successful lookup of the bound gateway counts', () => {
  const schema = { type: 'object', properties: { ghost_id: { type: 'string' } } };
  const run = (format, wireName, tail, change = request => request) => {
    const request = change(toRequest(format, [user('Start'), ...tail]));
    return gatewayLookup(analyse(decode(request, { format }).units), { format, wireName });
  };
  // Claude Code answers with a reference and adds a line of its own, or with
  // plain text that has no error flag even if nothing was found.
  const select = [think('load'), call('t', 'ToolSearch', { query: 'select:' + gatewayName }), result('t', 'Loaded.')];
  const block = fields => request => { Object.assign(request.messages.at(-1).content[0], fields); return request; };
  const claude = (tail, change) => run('anthropic', gatewayName, tail, change);
  const reference = tool_name => block({ content: [{ type: 'tool_reference', tool_name }] });
  assert.equal(claude(select), 'ToolSearch');
  assert.equal(claude([...select, user('Tool loaded.')]), 'ToolSearch');
  const keywords = [call('t', 'ToolSearch', { query: 'cindy ghost' }), result('t', '')];
  assert.deepEqual([claude(keywords, reference(gatewayName)), claude(keywords, reference('other')), claude(keywords)], ['ToolSearch', undefined, undefined]);
  for (const tail of [
    [...select.slice(0, 2), result('t', 'No matching deferred tools found. Some MCP servers are still connecting: other')],
    [...select, user('Do something else')], [...select, say('ok'), user('next')],
    [call('a', 'read_log'), ...select.slice(1, 2), result('a', 'log'), select[2]], [...select.slice(0, 2), result('other', 'Loaded.')],
  ]) assert.equal(claude(tail), undefined);
  assert.equal(claude(select, block({ is_error: true })), undefined);
  assert.equal(run('openai', gatewayName, select), undefined);

  const args = { server: 'cindy', tool: 'ghost_call' }, entry = { server: 'cindy', name: 'ghost_call', description: 'Synthetic', inputSchema: schema };
  const pi = (format, asked, reply, change) => run(format, 'cindy_mcp_call_tool', [say('Checking.'), call('p', 'cindy_mcp_list_tools', asked),
    result('p', typeof reply === 'string' ? reply : JSON.stringify(reply), { name: 'cindy_mcp_list_tools' })], change);
  for (const format of formats) {
    assert.equal(pi(format, args, { ok: true, tools: [entry] }), 'cindy_mcp_list_tools', format);
    assert.equal(pi(format, args, { ok: true, tools: [{ ...entry, server: 'Shown name', serverId: 'cindy' }] }), 'cindy_mcp_list_tools', format);
    assert.equal(pi(format, { server: 'cindy', tool: 'call_tool' }, { ok: true, tools: [{ ...entry, name: 'call_tool' }] }), 'cindy_mcp_list_tools', format);
    for (const [asked, reply] of [
      [args, { ok: false, errorCode: 'UNKNOWN_TOOL', availableTools: ['ghost_call'] }], [args, 'ghost_call failed'],
      [args, { ok: true, tools: [{ ...entry, inputSchema: undefined }] }], [args, { ok: true, tools: [{ ...entry, server: 'other' }] }], [args, { ok: true, tools: [entry, entry] }],
      [{ ...args, server: 'other' }, { ok: true, tools: [entry] }], [{ ...args, tool: 'ghost_info' }, { ok: true, tools: [{ ...entry, name: 'ghost_info' }] }],
      [{ server: 'cindy' }, { ok: true, tools: [entry] }],
    ]) assert.equal(pi(format, asked, reply), undefined, format + JSON.stringify([asked, reply]));
  }
  const failed = request => { const part = request.contents.at(-1).parts[0].functionResponse; part.response = { error: part.response.output }; return request; };
  assert.equal(pi('google', args, { ok: true, tools: [entry] }, failed), undefined);

  const grok = (query, reply) => run('responses', 'use_tool', [call('g', 'search_tool', { query }), result('g', typeof reply === 'string' ? reply : JSON.stringify(reply))]);
  const tool = { name: 'cindy__ghost_call', input_schema: schema }, other = { name: 'other__ghost_call', input_schema: schema };
  for (const reply of [{ tools: [other, tool] }, [tool], tool]) assert.equal(grok('cindy__ghost_call', reply), 'search_tool');
  for (const [query, reply] of [['ghost_call', { tools: [tool] }], ['cindy__ghost_info', { tools: [tool] }], ['cindy__ghost_call', { tools: [other] }],
    ['cindy__ghost_call', { tools: [{ name: 'ghost_call', input_schema: schema }] }], ['cindy__ghost_call', { tools: [{ name: 'cindy__ghost_call' }] }], ['cindy__ghost_call', { error: 'offline', tools: [tool] }],
    ['cindy__ghost_call', 'No tool matches cindy__ghost_call']]) assert.equal(grok(query, reply), undefined, JSON.stringify([query, reply]));
});
const withoutTags = value => JSON.parse(JSON.stringify(value).replace(/<acp(?: of=\\"earlier replies\\")?>[m\d ]+<\/acp>\\n/g, ''));

test('W01 Claude keeps signatures, IDs, images, cache markers and deferred tool loads', () => {
  const steps = [user('Start'), system('The following deferred tools are now available via ToolSearch:\n' + gatewayName), think('load'), call('load', 'ToolSearch'), result('load', ''),
    think('look'), call('shot', 'screenshot'), { ...result('shot', 'taken'), picture: true }, ...loginChat];
  const request = toRequest('anthropic', steps);
  // ToolSearch answers with references that keep the tool usable.
  request.messages.flatMap(message => Array.isArray(message.content) ? message.content : []).find(part => part.tool_use_id === 'load').content = [{ type: 'tool_reference', tool_name: gatewayName }];
  request.messages.at(-1).content.at(-1).cache_control = { type: 'ephemeral' };
  const next = append('anthropic', request, say('ok'), user('next'));
  const { sent, second, host } = foldOnce('anthropic', request, next, 'm00009', 'm00017');
  const parts = sent.messages.flatMap(message => Array.isArray(message.content) ? message.content : []), original = next.messages.flatMap(message => Array.isArray(message.content) ? message.content : []);
  for (const id of ['load', 'shot']) for (const field of ['id', 'tool_use_id']) assert.deepEqual(parts.find(part => part[field] === id), original.find(part => part[field] === id));
  assert.deepEqual(parts.filter(part => part.type === 'thinking'), [{ type: 'thinking', thinking: 'load', signature: 'sig:load' }, { type: 'thinking', thinking: 'look', signature: 'sig:look' }]);
  assert.deepEqual(sent.tools, request.tools);
  assert.equal(parts.filter(part => part.cache_control).length, 1);
  assert.deepEqual(sent.messages[1], request.messages[1]);
  assert.equal(sent.system[0].text, request.system);
  assert(!has(sent, 'ERR_A_4711'));

  // The harness writes its own summary: earlier folds apply, nothing is added.
  const prompt = { type: 'text', text: 'Your task is to create a detailed summary of the conversation so far.' };
  const merged = { ...next, tools: undefined, messages: next.messages.with(-1, { ...next.messages.at(-1), content: [...next.messages.at(-1).content, prompt] }) };
  const summary = host.prepare(merged, { format: 'anthropic', compaction: true, guide: undefined });
  assert.equal(summary.confirm, undefined);
  assert.equal(summary.request.system, request.system);
  assert(has(summary.request, loginSummary) && !has(summary.request, '<acp') && !has(summary.request, 'Context notice'));
  assert.deepEqual(summary.request.messages.at(-1).content.at(-1), prompt);
  // Had it failed, the chat goes on with the same folds.
  assert.equal(host.send(append('anthropic', next, say('more'), user('after')), { format: 'anthropic' }).nativeSessionId, second.nativeSessionId);
  assert.equal(host.prepare({ ...merged, messages: [{ role: 'user', content: 'Unrelated' }, { role: 'user', content: [prompt] }] }, { format: 'anthropic', compaction: true }).request, undefined);
  host.close();
});

test('W02 OpenAI Chat keeps one leading system message and pairs every tool call', () => {
  const request = toRequest('openai', [...loginChat.slice(0, 8), call('other', 'mcp__other__ghost_call', { ghost_id: 'x' }), result('other', 'done'), ...loginChat.slice(8)]);
  const next = append('openai', request, say('ok'), user('next'));
  const { sent, host } = foldOnce('openai', request, next, 'm00003', 'm00009');
  assert.equal(sent.messages.filter(message => message.role === 'system').length, 1);
  assert(sent.messages[0].content.startsWith('Synthetic assistant.\n\nContext folding'));
  const calls = sent.messages.flatMap(message => message.tool_calls ?? []).map(item => item.id), answers = sent.messages.filter(message => message.role === 'tool').map(message => message.tool_call_id);
  assert.deepEqual([calls, answers], [['other'], ['other']]);
  assert.deepEqual(sent.tools, request.tools);
  host.close();
  // One reply made two calls. The one that is still open stays, without the
  // text and the other call that were folded.
  const half = toRequest('openai', [user('Start'), say('Reading ' + filler('r')), call('a'), call('b'), result('a', filler('a', 9000)), user('Meanwhile'), ...tailSteps]);
  const partly = foldOnce('openai', half, append('openai', half, say('ok'), user('next')), 'm00003', 'm00006');
  const reply = partly.sent.messages.find(message => message.tool_calls);
  assert.deepEqual([reply.content, reply.tool_calls.map(item => item.id)], [null, ['b']]);
  assert(!has(partly.sent, '"tool_call_id":"a"'));
  partly.host.close();
});

test('W03 Responses keeps catalogs, namespaces, raw code and incomplete requests as sent', () => {
  const code = 'text(await tools.mcp__cindy__ghost_call({"ghost_id":"billion-candy","tool":"compress","args":{"content":"[]"}}));';
  const catalog = { type: 'additional_tools', role: 'developer', tools: [{ type: 'namespace', name: 'functions', tools: [{ type: 'function', name: 'exec' }] }] };
  const steps = toRequest('responses', loginChat);
  const request = { ...steps, input: [catalog, { type: 'message', role: 'developer', content: 'Rules' }, ...steps.input.slice(0, 8),
    { type: 'custom_tool_call', name: 'exec', call_id: 'js', input: code, status: 'completed' }, { type: 'custom_tool_call_output', call_id: 'js', output: 'pending' },
    { type: 'function_call', namespace: 'mcp__cindy', name: 'ghost_call', call_id: 'ns', arguments: '{"tool":"status"}' }, { type: 'function_call_output', call_id: 'ns', output: '{}' }, ...steps.input.slice(8)] };
  const before = JSON.stringify(request), next = append('responses', request, say('ok'), user('next'));
  const { sent, host } = foldOnce('responses', request, next, 'm00004', 'm00010');
  assert.deepEqual(sent.input.slice(0, 2), request.input.slice(0, 2));
  assert.equal(sent.input[2].role, 'developer');
  assert.match(sent.input[2].content[0].text, /^Context folding/);
  assert.equal(sent.instructions, request.instructions);
  for (const id of ['js', 'ns']) assert.deepEqual(sent.input.filter(item => item.call_id === id), request.input.filter(item => item.call_id === id));
  assert(!sent.input.some(item => item.type === 'reasoning'));
  assert.equal(JSON.stringify(request), before);

  const passed = (extra, change = value => value) => host.prepare(change({ ...next, ...extra }), { format: 'responses' });
  for (const reply of [passed({ previous_response_id: 'r' }), passed({ conversation: 'c' }), passed({}, value => ({ ...value, input: [...value.input, { type: 'compaction_trigger' }] })),
    passed({}, value => ({ ...value, input: [...value.input, { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'You are performing a CONTEXT CHECKPOINT COMPACTION. Write a handoff.' }] }] })),
    passed({}, value => ({ ...value, input: [{ type: 'item_reference', id: 'x' }, ...value.input] })), passed({}, value => ({ ...value, input: 'text' }))]) {
    assert.equal(reply.request, undefined);
    assert.equal(reply.receipt.canPrepareResponses, false);
  }
  host.close();
});

test('W04 Gemini pairs calls with and without IDs and never guesses', () => {
  const signed = (id, name) => ({ ...call(id, name), signature: 'sig_' + id }), clean = value => JSON.parse(JSON.stringify(value));
  const steps = [user('Start'), signed('~1', 'read'), call('~2', 'read'), { ...result('~1', 'first ' + filler('x', 6000)), name: 'read' }, { ...result('~2', 'second ' + filler('y', 6000)), name: 'read' }, say('Both read'), user('Latest'), ...tailSteps];
  const request = toRequest('google', steps), next = append('google', request, say('ok'), user('next'));
  const { sent, host } = foldOnce('google', request, next, 'm00002', 'm00006');
  assert(!has(sent, 'functionCall') && !has(sent, 'functionResponse'));
  assert.equal(sent.systemInstruction.parts.length, 2);
  assert.equal(sent.systemInstruction.parts[0].text, 'Synthetic assistant.');
  // One result short: nothing tells which call it answers.
  const ambiguous = toRequest('google', steps.toSpliced(4, 1));
  const reply = host.send(ambiguous, { format: 'google', scope: 'ambiguous' });
  assert.deepEqual(withoutTags(reply.request.contents).slice(1, 3), clean(ambiguous.contents.slice(1, 3)));
  assert.deepEqual(history('google', steps.toSpliced(4, 1)).units.slice(0, 5).map(item => !!item.fixed), [false, true, true, true, false]);
  // The SDK shape keeps its own place for the system instruction.
  const sdk = { model: request.model, contents: request.contents, config: { tools: request.tools, systemInstruction: 'Plain text', maxOutputTokens: 8192 } };
  const prepared = host.send(sdk, { format: 'google', scope: 'sdk', sdk: true }).request;
  assert.equal(prepared.systemInstruction, undefined);
  assert.deepEqual([prepared.config.systemInstruction.parts[0], prepared.config.tools], [{ text: 'Plain text' }, request.tools]);
  assert.equal(host.prepare({ ...request, cachedContent: 'c' }, { format: 'google' }).request, undefined);
  assert.equal(host.prepare({ ...request, generationConfig: { maxOutputTokens: 100 } }, { format: 'google' }).request, undefined);
  host.close();
});

for (const format of formats) test('W05 without anything to fold a crowded request stays whole, ' + format, () => {
  const steps = [user('Start'), say('ok'), user('Read this ' + filler('large', 780000)), image()];
  const request = toRequest(format, steps), host = openEngine();
  for (let round = 0; round < 4; round++) {
    const reply = host.send(request, { format, scope: 'crowded' });
    assert.equal(reply.nudgeOutcome, 'not-injected');
    assert.deepEqual(reply.ranges, []);
    assert.equal(reply.reminderReason, 'nothing-worthwhile');
    assert(has(reply.request, steps[2].text));
    assert.equal(reply.context.windowLimit, 200000);
  }
  // An unconfirmed window still times reminders but is never shown.
  assert.equal(host.send(request, { format, scope: 'unknown', trusted: undefined }).context.windowLimit, undefined);
  host.close();
});

for (const format of formats) test('W06 the tool and reminder switches act separately, ' + format, () => {
  const steps = [user('Start'), ...Array.from({ length: 6 }, (_, index) => [say(`Part ${index} ` + filler('part', 90000)), user('Go ' + index)]).flat()];
  const request = toRequest(format, steps), next = append(format, request, say('ok'), user('next')), offset = format === 'openai' ? 1 : 0;
  const ref = seq => 'm0000' + (seq + offset), run = (settings, from = 2, to = 2) => {
    const host = openEngine({ settings });
    const first = host.send(request, { format, trusted: 260000 });
    const second = first.view && host.send(next, { format, trusted: 260000, pending: host.offer(first, [entry(ref(from), ref(to), loginSummary)]) });
    host.close();
    return { first, second, outcome: second && outcomeOf(second) };
  };
  const normal = run({});
  assert.equal(normal.first.nudgeOutcome, 'injected');
  const items = itemsOf(format, normal.first.request);
  const header = '[Context notice, added';
  assert(has(items.at(-1), header) && !has(items.slice(0, -1), header));
  assert.equal(normal.outcome.outcome, 'applied');

  const off = run({ injectTool: false });
  assert.deepEqual([off.first.request, off.first.state], [undefined, 'disabled']);
  const silent = run({ injectNudge: false });
  assert(!has(silent.first.request, header));
  assert.deepEqual([silent.first.nudgeOutcome, silent.outcome.outcome], ['not-injected', 'applied']);
  const strict = run({ injectNudge: false, requireNudge: true });
  assert.deepEqual([strict.first.view.accepts, strict.outcome.rejected[0].reason], [false, 'not-prompted']);
  assert.equal(run({ requireNudge: true }).outcome.outcome, 'applied');
  assert.equal(run({ requireRecommendation: true }).outcome.outcome, 'applied');
  const outside = run({ requireRecommendation: true, minCompressRangeChars: 100000 }, 2, 2);
  assert.equal(outside.outcome.outcome, 'refused');
  const remainder = run({ postComPressTail: true, nudgeGrowthTokens: 500000 });
  assert.equal(remainder.outcome.outcome, 'applied');
  assert(has(remainder.second.request, 'Ranges that can still be folded'));
  const turns = run({ turnAligned: true });
  assert(turns.first.ranges.every(range => range.count === 1));
});

test('a model that copies tags into its replies never sees them there again', () => {
  const steps = [user('<acp>m00077</acp> is what the user typed'), say('<acp ref="m00004" /> First reply'), user('Next'), say('<acp>m00009</acp>\nSecond reply'), call('a'), result('a', '<acp>m00001</acp> from a file'), say('Third reply'), user('Last')];
  for (const format of formats) {
    const host = openEngine(), offset = format === 'openai' ? 1 : 0, ref = seq => 'm0000' + (seq + offset);
    const sent = JSON.stringify(itemsOf(format, host.send(toRequest(format, steps), { format }).request));
    assert(sent.includes(`<acp>${ref(1)}</acp>\\n<acp>m00077</acp> is what the user typed`));
    assert(sent.includes(`<acp of=\\"earlier replies\\">${ref(4)} ${ref(7)}</acp>\\n<acp>${ref(8)}</acp>\\nLast`));
    assert(sent.includes('"First reply"') && sent.includes('"Second reply"'));
    assert(sent.includes('<acp>m00001</acp> from a file'));
    host.close();
  }
});

test('a constraint that arrives between two halves of one exchange does not separate them', () => {
  const format = 'anthropic';
  const steps = [user('Start'), call('kept'), call('gone'), { ...result('kept', 'r1'), picture: true }, result('gone', filler('gone', 9000)), user(constraint), say('Read'), user('Latest'), ...tailSteps];
  const request = toRequest(format, steps), next = append(format, request, say('ok'), user('next'));
  const { sent, host } = foldOnce(format, request, next, 'm00003', 'm00005');
  // The call and its result stay neighbours. The summary follows them.
  const index = sent.messages.findIndex(message => has(message, '"id":"kept"'));
  assert(has(sent.messages[index + 1], '"tool_use_id":"kept"') && has(sent.messages[index + 1], constraint));
  assert(has(sent.messages[index + 2], '[Folded section b1'));
  assert(!has(sent, 'gone'));
  host.close();
});

test('a system message stays before a reply, and repeated effort settings shrink to the last', async () => {
  const check = await wireRules(), effort = level => ({ role: 'system', content: [], output_config: { effort: level } });
  const steps = [user('Start'), system('first note'), think('p'), call('a'), result('a', filler('a', 9000)), system('second note'), say('Read'), user('More'), say('Sure ' + filler('b', 9000)), user('Latest'), system('last note')];
  const request = toRequest('anthropic', steps);
  // Pi sends one before each reply.
  request.messages.splice(5, 0, effort('low'));
  request.messages.splice(8, 0, effort('high'));
  assert.deepEqual(check('anthropic', request), []);
  const next = append('anthropic', request, say('ok'), user('next'));
  const { sent, host } = foldOnce('anthropic', request, next, 'm00001', 'm00011', { settings: { preserveRecentMessages: 1, preserveRecentTokens: 0 } });
  assert.deepEqual(check('anthropic', sent), []);
  const notes = sent.messages.filter(message => message.role === 'system').map(message => message.output_config?.effort ?? message.content);
  assert.deepEqual(notes, ['first note', 'second note', 'high', 'last note']);
  host.close();
});

test('two configuration updates never end up next to each other', async () => {
  const check = await wireRules(), update = effort => ({ kind: 'raw', item: { type: 'configuration_update', reasoning: { effort } } });
  const steps = [user('Start'), say('Work ' + filler('a', 9000)), update('low'), user('Only message in between'), update('high'), say('More ' + filler('b', 9000)), user('Latest'), ...tailSteps];
  const request = toRequest('responses', steps);
  const { sent, host } = foldOnce('responses', request, append('responses', request, say('ok'), user('next')), 'm00001', 'm00006');
  assert(!check('responses', sent).some(problem => problem.startsWith('WC-011')));
  assert(has(sent, 'Only message in between') && !has(sent, 'More b'));
  host.close();
});

test('a notice precedes a Gemini tool result, except for Claude models behind Google', async () => {
  const check = await wireRules();
  const steps = [user('Start'), ...Array.from({ length: 5 }, (_, index) => [say(filler('part ' + index, 90000)), user('Go ' + index)]).flat(), call('z'), result('z', 'fresh result')];
  for (const [model, order] of [['gemini-4-argon', ['text', 'functionResponse']], ['claude-opus-5-6', ['functionResponse', 'text']]]) {
    const host = openEngine(), reply = host.send({ ...toRequest('google', steps), model }, { format: 'google', trusted: 200000 });
    assert.equal(reply.nudgeOutcome, 'injected');
    assert.deepEqual(reply.request.contents.at(-1).parts.map(part => Object.keys(part)[0]), order);
    if (model.startsWith('gemini')) assert.deepEqual(check('google', reply.request), []);
    host.close();
  }
});

for (const format of formats) test('W05 inline tool screenshots fold atomically, opaque media stay fixed, '+format, () => {
  const request = toRequest(format,loginChat);
  const data = 'Z'.repeat(60000), url = 'data:image/png;base64,'+data;
  let parts;
  if (format === 'google') {
    const answer = request.contents.flatMap(item=>item.parts).find(part=>part.functionResponse).functionResponse;
    parts = answer.parts = [{inlineData:{mimeType:'image/png',data}}];
  } else if (format === 'responses') {
    const answer = request.input.find(item=>item.type==='function_call_output');
    parts = answer.output = [{type:'input_text',text:answer.output},{type:'input_image',image_url:url}];
  } else if (format === 'openai') {
    const answer = request.messages.find(item=>item.role==='tool');
    parts = answer.content = [{type:'text',text:answer.content},{type:'image_url',image_url:{url}}];
  } else {
    const answer = request.messages.flatMap(item=>item.content).find(part=>part.type==='tool_result');
    parts = answer.content = [{type:'text',text:answer.content},{type:'image',source:{type:'base64',media_type:'image/png',data}}];
  }
  const read = () => analyse(decode(request,{format}).units).units.find(item=>item.kind==='result');
  assert.equal(read().fixed,undefined);
  assert(read().tokens < 3000 && read().media);
  parts.push({type:'unknown'});
  assert(read().fixed);
  parts.pop();
  const {host,sent} = foldOnce(format,request,append(format,request,say('ok'),user('next')),format==='openai'?'m00003':'m00002',format==='openai'?'m00009':'m00008',{settings:{turnAligned:true}});
  assert(!has(sent,data) && !has(sent,'call_a') && !has(sent,'ERR_A_4711'));
  assert(has(sent,constraint));
  host.close();
});

// Sizes only. The encrypted text stands for more than the summary beside it.
test('W08 encrypted reasoning counts as input in every form a provider returns it', () => {
  const size = (format, request) => { const entry = analyse(decode(request, { format }).units).units.find(unit => unit.kind === 'reasoning'); return [entry.chars, entry.tokens]; };
  const sealed = 'A'.repeat(8000), ask = { role: 'user', content: 'go' };
  const claude = part => size('anthropic', { model: 'x', max_tokens: 10, messages: [ask, { role: 'assistant', content: [part, { type: 'text', text: 'done' }] }] });
  assert.deepEqual(claude({ type: 'thinking', thinking: '', signature: sealed }), [8000, 2000]);
  assert.deepEqual(claude({ type: 'redacted_thinking', data: sealed }), [8000, 2000]);
  assert.deepEqual(claude({ type: 'thinking', thinking: 'short summary', signature: sealed }), [8000, 2000]);
  // Never the sum: whichever says more.
  assert.deepEqual(claude({ type: 'thinking', thinking: 't'.repeat(9000), signature: sealed }), [9000, 2250]);
  assert.deepEqual(claude({ type: 'thinking', thinking: '推'.repeat(3000), signature: sealed }), [8000, 3000]);
  assert.deepEqual(claude({ type: 'thinking', thinking: 't'.repeat(400) }), [400, 100]);
  const codex = entry => size('responses', { model: 'x', input: [{ role: 'user', content: 'go' }, { type: 'reasoning', id: 'rs', ...entry }, { role: 'assistant', content: 'done' }] });
  assert.deepEqual(codex({ summary: [], encrypted_content: sealed }), [5350, 1338]);
  assert.deepEqual(codex({ summary: [], encrypted_content: 'A'.repeat(800) }), [0, 0]);
  assert.deepEqual(codex({ summary: [], encrypted_content: null }), [0, 0]);
  const chat = fields => size('openai', { model: 'x', messages: [ask, { role: 'assistant', content: 'done', ...fields }] });
  assert.deepEqual(chat({ reasoning_details: [{ type: 'reasoning.encrypted', data: sealed }, { type: 'reasoning.text', text: 't'.repeat(400) }] }), [8400, 2100]);
  assert.deepEqual(chat({ reasoning: 't'.repeat(400), reasoning_details: [{ type: 'reasoning.text', text: 't'.repeat(400) }] }), [400, 100]);
});
