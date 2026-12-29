// Synthetic conversations as plain steps. Step n becomes message ref n, so the
// tests know the expected refs without asking the code under test.
import { DatabaseSync } from 'node:sqlite';
import { createEngine } from '../src/compression/engine.mjs';
import { openStore } from '../src/compression/store.mjs';
import { decode } from '../src/compression/wire/index.mjs';
import { analyse } from '../src/compression/history.mjs';

export const user = text => ({ kind: 'user', text });
export const say = text => ({ kind: 'say', text });
export const think = text => ({ kind: 'think', text });
export const call = (id, name = 'bash', args = { command: 'run ' + id }) => ({ kind: 'call', id, name, args });
export const result = (id, text, extra) => ({ kind: 'result', id, text, ...extra });
export const image = () => ({ kind: 'image' });
export const system = text => ({ kind: 'system', text });
export const filler = (label, length = 4000) => (label + ' ' + 'generated material for the synthetic check ').repeat(Math.ceil(length / 40)).slice(0, length);

export const gatewayName = 'mcp__cindy__ghost_call';
export const gatewaySchema = { type: 'object', properties: { ghost_id: { type: 'string' }, tool: { type: 'string' }, args: { type: 'object' } } };
export const formats = ['anthropic', 'openai', 'responses', 'google'];
const listName = { anthropic: 'messages', openai: 'messages', responses: 'input', google: 'contents' };
export const itemsOf = (format, request) => request[listName[format]];

const assistantStep = step => ['think', 'say', 'call'].includes(step.kind);
const png = 'iVBORw0KGgo=';
const parts = {
  anthropic: {
    user: s => ({ type: 'text', text: s.text }), say: s => ({ type: 'text', text: s.text }),
    think: s => ({ type: 'thinking', thinking: s.text, signature: 'sig:' + s.text }),
    call: s => ({ type: 'tool_use', id: s.id, name: s.name, input: s.args }),
    result: s => ({ type: 'tool_result', tool_use_id: s.id, content: s.picture ? [{ type: 'text', text: s.text }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: png } }] : s.text }),
    image: () => ({ type: 'image', source: { type: 'base64', media_type: 'image/png', data: png } }),
  },
  google: {
    user: s => ({ text: s.text }), say: s => ({ text: s.text }), think: s => ({ text: s.text, thought: true }),
    call: s => ({ functionCall: { ...(s.id.startsWith('~') ? {} : { id: s.id }), name: s.name, args: s.args }, thoughtSignature: s.signature }),
    result: s => ({ functionResponse: { ...(s.id.startsWith('~') ? {} : { id: s.id }), name: s.name ?? 'bash', response: { output: s.text } } }),
    image: () => ({ inlineData: { mimeType: 'image/png', data: png } }),
  },
};

function toItems(format, steps) {
  const items = [];
  let previous;
  for (const step of steps) {
    const assistant = assistantStep(step), joined = previous && assistantStep(previous) === assistant && previous.kind !== 'system' && step.kind !== 'system';
    if (format === 'responses') {
      items.push(...{
        user: () => [{ type: 'message', role: 'user', content: [{ type: 'input_text', text: step.text }] }], system: () => [{ type: 'message', role: 'developer', content: step.text }],
        say: () => [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: step.text }] }],
        think: () => [{ type: 'reasoning', id: 'rs_' + step.text, summary: [{ type: 'summary_text', text: step.text }], encrypted_content: 'enc:' + step.text }],
        call: () => [{ type: 'function_call', call_id: step.id, name: step.name, arguments: JSON.stringify(step.args) }], result: () => [{ type: 'function_call_output', call_id: step.id, output: step.text }],
        raw: () => [step.item],
        image: () => [{ type: 'message', role: 'user', content: [{ type: 'input_image', image_url: 'data:image/png;base64,' + png }] }],
      }[step.kind]());
    } else if (format === 'openai') {
      if (assistant && !joined) items.push({ role: 'assistant', content: null });
      const last = items.at(-1);
      if (step.kind === 'think') last.reasoning_content = step.text;
      else if (step.kind === 'say') last.content = step.text;
      else if (step.kind === 'call') (last.tool_calls ??= []).push({ id: step.id, type: 'function', function: { name: step.name, arguments: JSON.stringify(step.args) } });
      else items.push(step.kind === 'result' ? { role: 'tool', tool_call_id: step.id, content: step.text } : step.kind === 'system' ? { role: 'system', content: step.text }
        : { role: 'user', content: step.kind === 'image' ? [{ type: 'image_url', image_url: { url: 'data:image/png;base64,' + png } }] : step.text });
    } else {
      const google = format === 'google', field = google ? 'parts' : 'content';
      if (step.kind === 'system') { items.push({ role: 'system', content: step.text }); previous = step; continue; }
      if (!joined) items.push({ role: assistant ? (google ? 'model' : 'assistant') : 'user', [field]: [] });
      items.at(-1)[field].push(parts[format][step.kind](step));
    }
    previous = step;
  }
  return items;
}

export function toRequest(format, steps, extra = {}) {
  const items = toItems(format, steps);
  const base = { model: 'synthetic-model' };
  if (format === 'anthropic') return { ...base, max_tokens: 100, system: 'Synthetic assistant.', tools: [{ name: gatewayName, input_schema: gatewaySchema }], messages: items, ...extra };
  if (format === 'openai') return { ...base, tools: [{ type: 'function', function: { name: gatewayName, parameters: gatewaySchema } }], messages: [{ role: 'system', content: 'Synthetic assistant.' }, ...items], ...extra };
  if (format === 'responses') return { ...base, instructions: 'Synthetic assistant.', tools: [{ type: 'function', name: gatewayName, parameters: gatewaySchema }], input: items, ...extra };
  return { ...base, systemInstruction: { parts: [{ text: 'Synthetic assistant.' }] }, tools: [{ functionDeclarations: [{ name: gatewayName, parametersJsonSchema: gatewaySchema }] }], contents: items, ...extra };
}

// The login failure from the design document. Steps 2-4 and 6-8 are the work,
// step 5 is a constraint the user adds meanwhile and step 9 opens a new task.
export const constraint = '不要改数据库';
export const loginSteps = [
  user('登录一直失败，帮我查一下原因。'), think('先看日志'), call('call_a', 'read_log'), result('call_a', 'ERR_A_4711 ' + filler('old log', 6000)), user(constraint),
  call('call_b', 'read_log'), result('call_b', 'ERR_B_9235 ' + filler('new log', 6000)), say('结论：网关配置版本不一致。'), user('下一个任务：整理发布说明。'),
];
export const tailSteps = Array.from({ length: 4 }, (_, index) => [say('Release note draft ' + index + ' ' + filler('draft', 8000)), user('Next section ' + index)]).flat();
export const loginChat = [...loginSteps, ...tailSteps];
export const loginSummary = '排查登录失败时，旧日志与新请求的错误码不一致。复核结果指向网关配置，尚未改动数据库。后续约束见 m00005，下一步核对网关配置版本，并在确认之后再更新发布说明。';

// A log worth folding that stays below 45% of a 200K window. Only the growth
// since the opening request asks for it, and later small steps never do.
export const opening = [user('开始排查旧日志。')];
export const logChat = [...opening, call('old', 'read_log'), result('old', 'OLD_LOG_6120 ' + '旧'.repeat(52000)), say('旧日志已读完。'), user('继续整理发布说明。'), ...tailSteps];
export const logEntries = (reply, name) => [entry(reply.ranges[0].startRef, reply.ranges[0].endRef,
  name + ' 旧日志已完整读过，错误码为 6120，原因指向网关配置，尚未改动任何文件。下一步核对网关配置版本，再继续整理发布说明。')];
export const growth = [say('新日志已读完。'), user('新'.repeat(23000))];
export const interruptedNotice = 'interrupted before it took effect';
// Why a request asked, how many notices it carries, and how many of them say
// that the last summary was lost.
export const asks = ({ reply, sent }) => [reply.reminderReason, ...['[Context notice,', interruptedNotice].map(text => JSON.stringify(sent).split(text).length - 1)];

export const guide = { inspect: '', tool: gatewayName, args: '{args:{content:...}}', alternative: '' };
export const entry = (from, to, summary) => ({ startId: from, endId: to, summary });

export const history = (format, steps) => analyse(decode(toRequest(format, steps), { format }).units);

// One engine with the same calls that the worker makes.
export function openEngine({ settings = {}, file = ':memory:', now, onStep } = {}) {
  const store = openStore({ DatabaseSync, file, lineage: 'fixture', onStep });
  const engine = createEngine({ store, settings, now });
  let sequence = 0;
  const prepare = (request, { format, pending, ...rest }) =>
    engine.prepare({ requestId: 'request-' + ++sequence + '-' + process.hrtime.bigint(), scope: 'scope-' + format, request, format, guide, pending, trusted: 200000, ...rest });
  const confirm = reply => engine.confirm({ requestId: reply.usageRequestId, token: reply.confirm });
  const send = (request, options) => { const reply = prepare(request, options); return { ...reply, confirmed: reply.confirm && confirm(reply) }; };
  const offer = (reply, entries) => ({ ...reply.view, binding: reply.nativeSessionId, content: typeof entries === 'string' ? entries : JSON.stringify(entries) });
  const mark = (reply, format) => engine.submitted({ scope: 'scope-' + format, binding: reply.nativeSessionId, revision: reply.view.revision, selection: '' });
  const read = (reply, format, tool, args) => engine.retrieve({ scope: 'scope-' + format, binding: reply.nativeSessionId, tool, args });
  return { engine, store, prepare, confirm, send, offer, mark, read, close: () => engine.close() };
}
export const outcomeOf = reply => reply.outcome && JSON.parse(reply.outcome.content[0].text);

// Rules collected upstream from requests that real providers rejected. The
// checker shares no code with this plugin. It is part of the pinned release.
export async function wireRules() {
  const { build } = await import('esbuild');
  const { fileURLToPath } = await import('node:url');
  const { outputFiles } = await build({ entryPoints: [fileURLToPath(new URL('../upstream/billion-context/tests/wire-contract-fakes.ts', import.meta.url))],
    bundle: true, platform: 'node', format: 'esm', write: false, logLevel: 'silent' });
  const { VALIDATORS } = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'));
  const wire = { anthropic: 'anthropic', openai: 'openai-chat', responses: 'responses', google: 'google' };
  return (format, body) => VALIDATORS[wire[format]](body);
}
