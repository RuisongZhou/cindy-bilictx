import { unit, resultContent, json, lengthOf, plainText, unsupported } from './shared.mjs';

const textTypes = new Set(['input_text', 'output_text', 'text']);
const calls = new Map([['function_call', 'arguments'], ['custom_tool_call', 'input'], ['local_shell_call', 'action'],
  ['shell_call', 'action'], ['apply_patch_call', 'operation']]);
const isResult = type => typeof type === 'string' && type.endsWith('_output') && calls.has(type.slice(0, -7));
// Only actual user messages participate in the retained-user proof after a
// checkpoint. Leave unknown message roles untouched like other opaque items.
const roles = new Set(['system', 'developer', 'assistant', 'user']);
const isMessage = item => roles.has(item?.role) && (item.type === undefined || item.type === 'message');
// Codex sends its own compaction as an ordinary turn that ends with this prompt.
const compactPrompt = 'You are performing a CONTEXT CHECKPOINT COMPACTION.';

// Codex estimates its own encrypted reasoning like this: base64 without its
// padding to bytes, less a fixed envelope (estimate_reasoning_length).
const sealedLength = value => Math.max(0, Math.floor(lengthOf(value) * 3 / 4) - 650);

function decodeMessage(message, item, units) {
  const role = ['system', 'developer'].includes(message.role) ? 'system' : message.role === 'assistant' ? 'assistant' : 'user';
  const parts = typeof message.content === 'string' ? [{ type: role === 'assistant' ? 'output_text' : 'input_text', text: message.content }]
    : Array.isArray(message.content) ? message.content : [];
  parts.forEach((part, index) => {
    const text = textTypes.has(part?.type) && typeof part.text === 'string';
    const media = !text && /image|file|audio/.test(part?.type ?? '');
    units.push(unit(item, index, role, text ? 'text' : media ? 'media' : 'opaque', text ? part.text : '', part,
      role === 'system' ? { fixed: 'system' } : text ? { editable: true } : { media, fixed: media ? 'media' : 'opaque' }));
  });
  if (!parts.length) units.push(unit(item, -1, role, 'opaque', '', message, { fixed: 'opaque' }));
}

function decodeItem(entry, item, units) {
  if (isMessage(entry)) return decodeMessage(entry, item, units);
  const type = entry?.type;
  if (type === 'reasoning') {
    const text = [...entry.summary ?? [], ...entry.content ?? []].map(part => part?.text).filter(Boolean).join('\n');
    return units.push(unit(item, -1, 'assistant', 'reasoning', text, entry, { signed: true, sealed: sealedLength(entry.encrypted_content) }));
  }
  if (calls.has(type) && entry.call_id) return units.push(unit(item, -1, 'assistant', 'call', json(entry[calls.get(type)]), entry,
    { callId: entry.call_id, name: entry.name ?? type }));
  if (isResult(type) && entry.call_id) {
    const { text, other, media } = resultContent(entry.output, textTypes, 'responses');
    return units.push(unit(item, -1, 'tool', 'result', text, entry, { callId: entry.call_id, media: media || other === 'media', fixed: other }));
  }
  // Tool catalogs, hosted calls and anything unknown stay exactly as sent.
  // Two configuration updates in a row are rejected.
  const role = /_call$/.test(type ?? '') ? 'assistant' : 'system';
  units.push(unit(item, -1, role, 'opaque', '', entry, { fixed: 'opaque', apart: type === 'configuration_update' }));
}

export const responses = {
  decode(request) {
    const { input } = request;
    if (!Array.isArray(input) || request.previous_response_id || request.conversation) return unsupported('incomplete');
    if (input.some(item => item?.type === 'item_reference')) return unsupported('incomplete');
    const last = input.at(-1);
    if (last?.type === 'compaction_trigger' || (isMessage(last) && last.role === 'user' &&
        plainText(last.content, textTypes).text.trimStart().startsWith(compactPrompt))) return unsupported('native-compaction');
    const units = [];
    input.forEach((item, index) => decodeItem(item, index, units));
    return { items: input, units, system: typeof request.instructions === 'string' ? request.instructions : '', tools: request.tools,
      maxOutput: request.max_output_tokens };
  },
  rebuild(item, kept, texts) {
    if (!isMessage(item) || kept.has(-1)) return item;
    if (!Array.isArray(item.content)) return texts.has(0) ? { ...item, content: texts.get(0) } : item;
    return { ...item, content: item.content.flatMap((part, index) => !kept.has(index) ? []
      : texts.has(index) ? [{ ...part, text: texts.get(index) }] : [part]) };
  },
  carrier: text => ({ type: 'message', role: 'user', content: [{ type: 'input_text', text }] }),
  tail(input, text) {
    const last = input.at(-1);
    if (!last || last.role === 'assistant' || last.type === 'reasoning' || calls.has(last.type)) return;
    return [...input, responses.carrier(text)];
  },
  // The note follows the harness's own leading instructions and tool catalogs,
  // so everything before it keeps its position.
  finish(request, input, note) {
    if (!note) return { ...request, input };
    let at = 0;
    while (at < input.length && (['system', 'developer'].includes(input[at]?.role) || input[at]?.type === 'additional_tools')) at++;
    return { ...request, input: input.toSpliced(at, 0, { type: 'message', role: 'developer', content: [{ type: 'input_text', text: note }] }) };
  },
};
