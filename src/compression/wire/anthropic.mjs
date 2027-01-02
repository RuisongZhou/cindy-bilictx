import { unit, resultContent, json, lengthOf, plainText } from './shared.mjs';

const textTypes = new Set(['text']);
const partsOf = content => typeof content === 'string' ? [{ type: 'text', text: content }] : Array.isArray(content) ? content : [];

function decodePart(item, role, part, index) {
  if (role === 'system') return unit(item, index, 'system', 'text', part?.text, part, { fixed: 'system' });
  switch (part?.type) {
    case 'text':
      if (typeof part.text === 'string') return unit(item, index, role, 'text', part.text, part, { editable: true });
      break;
    case 'thinking':
      if (role === 'assistant') return unit(item, index, role, 'reasoning', part.thinking, part, { signed: true, sealed: lengthOf(part.signature) });
      break;
    case 'redacted_thinking':
      if (role === 'assistant') return unit(item, index, role, 'reasoning', '', part, { signed: true, sealed: lengthOf(part.data) });
      break;
    case 'tool_use':
      if (role === 'assistant' && part.id) return unit(item, index, role, 'call', json(part.input), part, { callId: part.id, name: part.name });
      break;
    case 'tool_result': {
      if (role !== 'user' || !part.tool_use_id) break;
      const { text, other, media } = resultContent(part.content, textTypes, 'anthropic');
      return unit(item, index, 'tool', 'result', text, part, { callId: part.tool_use_id, media: media || other === 'media', fixed: other });
    }
    case 'image': case 'document':
      return unit(item, index, role, 'media', '', part, { media: true, fixed: 'media' });
  }
  return unit(item, index, role, 'opaque', '', part, { fixed: 'opaque' });
}

// Anthropic accepts a system message inside the conversation only after a user
// message, or an assistant message ending in a server tool result, and only
// before an assistant message or at the very end. One in any other place makes
// it reject the whole request.
const isSystem = message => message.role === 'system';
const beside = (list, from, step) => { while (list[from] && isSystem(list[from])) from += step; return list[from]; };
const opens = message => !message || message.role === 'user' ||
  (Array.isArray(message.content) && !!message.content.at(-1)?.type?.endsWith('tool_result'));
const closes = message => !message || message.role === 'assistant';
const isAllowed = (list, index) => opens(beside(list, index, -1)) && closes(beside(list, index, 1));
const isDirective = message => isSystem(message) && !message.content?.length && !!message.output_config;

export const anthropic = {
  decode(request) {
    const units = [];
    request.messages.forEach((message, item) => {
      const role = message?.role;
      const parts = partsOf(message?.content);
      if (!['user', 'assistant', 'system'].includes(role) || !parts.length)
        units.push(unit(item, -1, ['assistant', 'system'].includes(role) ? role : 'user', 'opaque', '', message, { fixed: 'opaque' }));
      else parts.forEach((part, index) => units.push(decodePart(item, role, part, index)));
    });
    return { items: request.messages, units, system: plainText(request.system, textTypes).text, tools: request.tools,
      // Anthropic checks max_tokens separately from the input, as Bili assumes.
      maxOutput: 0 };
  },
  rebuild(message, kept, texts) {
    if (typeof message.content === 'string') return texts.has(0) ? { ...message, content: texts.get(0) } : message;
    if (!Array.isArray(message.content)) return message;
    return { ...message, content: message.content.flatMap((part, index) => !kept.has(index) ? []
      : texts.has(index) ? [{ ...part, text: texts.get(index) }] : [part]) };
  },
  carrier: text => ({ role: 'user', content: [{ type: 'text', text }] }),
  // System messages always stay. When the reply after one is folded, it moves
  // on to the next reply that is left, unchanged and in order. Positions the
  // harness chose itself are not judged here.
  arrange(messages, original) {
    if (!messages.some(isSystem)) return messages;
    const checked = new Set(original.filter((message, index) => isSystem(message) && isAllowed(original, index)));
    const list = [];
    let waiting = [];
    messages.forEach((message, index) => {
      if (checked.has(message) && !isAllowed(messages, index)) { waiting.push(message); return; }
      const free = message.role === 'assistant' ? opens(beside(list, list.length - 1, -1)) : checked.has(message);
      if (waiting.length && free) { list.push(...waiting); waiting = []; }
      list.push(message);
    });
    if (waiting.length && !opens(beside(list, list.length - 1, -1))) return;
    // Two effort settings in a row are rejected as well. The later one counts.
    return [...list, ...waiting].filter((message, index, all) => !(isDirective(message) && all[index + 1] && isDirective(all[index + 1])));
  },
  // Harness notes can follow the last user message in the system role.
  tail(messages, text) {
    let index = messages.length - 1;
    while (index > 0 && messages[index].role === 'system') index--;
    const message = messages[index];
    if (message?.role !== 'user') return;
    const content = partsOf(message.content).filter(part => part.type !== 'text' || part.text);
    return messages.with(index, { ...message, content: [...content, { type: 'text', text }] });
  },
  finish(request, messages, note) {
    if (!note) return { ...request, messages };
    const system = typeof request.system === 'string' ? (request.system ? [{ type: 'text', text: request.system }] : []) : request.system ?? [];
    return { ...request, messages, system: [...system, { type: 'text', text: note }] };
  },
};
