import { unit, resultContent, json, lengthOf, plainText } from './shared.mjs';

const textTypes = new Set(['text']);
const reasoningFields = ['reasoning_content', 'reasoning', 'reasoning_details'];

// A detail carries readable text, a summary, encrypted data or a signature.
const sealedLength = details => !Array.isArray(details) ? 0 : details.reduce((sum, detail) =>
  sum + Math.max(lengthOf(detail?.text), lengthOf(detail?.summary), lengthOf(detail?.data), lengthOf(detail?.signature)), 0);

function decodeAssistant(message, item, units) {
  const reasoning = reasoningFields.filter(field => message[field] !== undefined && message[field] !== null && message[field] !== '');
  if (reasoning.length) {
    const text = reasoning.map(field => message[field]).find(value => typeof value === 'string') ?? '';
    units.push(unit(item, 'reasoning', 'assistant', 'reasoning', text, reasoning.map(field => [field, message[field]]),
      { signed: true, sealed: sealedLength(message.reasoning_details) }));
  }
  const { text, other } = plainText(message.content, textTypes);
  if (text || other) units.push(unit(item, 'content', 'assistant', other ? 'opaque' : 'text', text, message.content,
    { fixed: other, editable: typeof message.content === 'string' }));
  // These forms have no counterpart that could be removed on its own.
  for (const field of ['function_call', 'refusal', 'audio'])
    if (message[field]) units.push(unit(item, field, 'assistant', 'opaque', '', message[field], { fixed: 'opaque' }));
  (Array.isArray(message.tool_calls) ? message.tool_calls : []).forEach((call, index) => {
    const body = call?.function ?? call?.custom;
    units.push(call?.id && body
      ? unit(item, 'call:' + index, 'assistant', 'call', json(body.arguments ?? body.input), call, { callId: call.id, name: body.name })
      : unit(item, 'call:' + index, 'assistant', 'opaque', '', call, { fixed: 'opaque' }));
  });
}

function decodeMessage(message, item, units) {
  const start = units.length;
  switch (message?.role) {
    case 'system': case 'developer':
      units.push(unit(item, 'content', 'system', 'text', plainText(message.content, textTypes).text, message.content, { fixed: 'system' }));
      break;
    case 'user':
      (Array.isArray(message.content) ? message.content : [{ type: 'text', text: message.content }]).forEach((part, index) => {
        const text = part?.type === 'text' && typeof part.text === 'string';
        const media = !text && /image|audio|file|video/.test(part?.type ?? '');
        units.push(unit(item, index, 'user', text ? 'text' : media ? 'media' : 'opaque', text ? part.text : '', part,
          text ? { editable: true } : { media, fixed: media ? 'media' : 'opaque' }));
      });
      break;
    case 'assistant':
      decodeAssistant(message, item, units);
      break;
    case 'tool':
      if (message.tool_call_id) {
        const { text, other, media } = resultContent(message.content, textTypes, 'openai');
        units.push(unit(item, 'content', 'tool', 'result', text, message.content, { callId: message.tool_call_id, name: message.name, media: media || other === 'media', fixed: other }));
      }
  }
  if (units.length === start) units.push(unit(item, -1, message?.role === 'assistant' ? 'assistant' : 'user', 'opaque', '', message, { fixed: 'opaque' }));
}

export const openai = {
  decode(request) {
    const units = [];
    request.messages.forEach((message, item) => decodeMessage(message, item, units));
    return { items: request.messages, units, system: '', tools: request.tools, maxOutput: request.max_completion_tokens ?? request.max_tokens };
  },
  rebuild(message, kept, texts) {
    if (message.role === 'user') {
      if (!Array.isArray(message.content)) return texts.has(0) ? { ...message, content: texts.get(0) } : message;
      return { ...message, content: message.content.flatMap((part, index) => !kept.has(index) ? []
        : texts.has(index) ? [{ ...part, text: texts.get(index) }] : [part]) };
    }
    if (message.role !== 'assistant' || kept.has(-1)) return message;
    const next = { ...message };
    if (texts.has('content')) next.content = texts.get('content');
    else if (!kept.has('content') && next.content) next.content = null;
    if (Array.isArray(message.tool_calls)) {
      next.tool_calls = message.tool_calls.filter((_, index) => kept.has('call:' + index));
      if (!next.tool_calls.length) delete next.tool_calls;
    }
    return next;
  },
  carrier: text => ({ role: 'user', content: text }),
  tail(messages, text) {
    const last = messages.at(-1);
    if (!last || last.role === 'assistant') return;
    if (last.role !== 'user') return [...messages, { role: 'user', content: text }];
    return messages.with(-1, { ...last, content: Array.isArray(last.content) ? [...last.content, { type: 'text', text }] : [last.content, text].filter(Boolean).join('\n\n') });
  },
  // Some chat templates accept a single system message, at the very start.
  finish(request, messages, note) {
    if (!note) return { ...request, messages };
    const first = messages[0];
    if (!['system', 'developer'].includes(first?.role)) return { ...request, messages: [{ role: 'system', content: note }, ...messages] };
    const content = Array.isArray(first.content) ? [...first.content, { type: 'text', text: note }] : [first.content, note].filter(Boolean).join('\n\n');
    return { ...request, messages: messages.with(0, { ...first, content }) };
  },
};
