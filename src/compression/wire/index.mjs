import { anthropic } from './anthropic.mjs';
import { openai } from './openai.mjs';
import { responses } from './responses.mjs';
import { google } from './google.mjs';
import { countTokens, digest, mediaTokens } from '../tokens.mjs';
import { unsupported } from './shared.mjs';

const adapters = { anthropic, openai, responses, google };

export function detect(request) {
  if (Array.isArray(request?.contents)) return 'google';
  if (Array.isArray(request?.input)) return 'responses';
  if (!Array.isArray(request?.messages)) return;
  const chat = request.tools?.some?.(tool => tool?.type === 'function' && tool.function) ||
    request.messages.some(message => ['tool', 'developer'].includes(message?.role) || message?.tool_calls);
  return chat ? 'openai' : 'anthropic';
}

// Cache hints belong to the wire block. A field with the same name inside
// a tool's input or output is application data and must affect the digest.
function withoutMarker(value) {
  if (!value || !Object.hasOwn(value, 'cache_control')) return value;
  const { cache_control, ...rest } = value;
  return rest;
}
const partFields = new Set(['content', 'parts', 'tool_calls', 'reasoning_content', 'reasoning', 'reasoning_details', 'function_call', 'refusal', 'audio', 'cache_control']);
function shell(item) {
  const rest = {};
  for (const key of Object.keys(item)) if (!partFields.has(key)) rest[key] = item[key];
  return JSON.stringify(rest);
}

export function decode(request, { format = detect(request), sdk = false, prints = true } = {}) {
  const adapter = adapters[format];
  if (!adapter) return { format, ...unsupported('format') };
  const decoded = adapter.decode(request, { sdk });
  if (decoded.unsupported) return { format, ...decoded };
  let owner = -1, outline;
  if (prints) for (const entry of decoded.units) {
    if (entry.item !== owner) { owner = entry.item; outline = entry.part === -1 ? '' : shell(decoded.items[owner]); }
    const raw = typeof entry.raw === 'string' ? [{ type: 'text', text: entry.raw }] : entry.raw;
    entry.print = digest(JSON.stringify([entry.item, entry.part, outline, withoutMarker(raw)]));
  }
  return { format, sdk, request, ...decoded };
}

// Tool results must follow their call directly, and a kept exchange may not be
// interrupted. Returns the positions where a new message cannot be inserted.
function closedPositions(units, hidden, pairs) {
  const closed = new Set();
  for (const pair of pairs) {
    const members = [...pair.calls, ...pair.results].filter(index => !hidden.has(index));
    if (members.length < 2) continue;
    const items = members.map(index => units[index].item);
    for (let at = Math.min(...items) + 1; at <= Math.max(...items); at++) closed.add(at);
  }
  return closed;
}

// Builds the outgoing copy, or nothing if the format allows no valid one.
// Untouched items are passed through as they are.
//   hidden    unit positions replaced by a summary
//   carriers  [{ first, text }] in visible order, placed at the first safe gap
//   texts     unit position -> replacement text for editable units
export function render(decoded, { hidden, carriers = [], texts = new Map(), pairs = [], tail, note }) {
  const { units, items, request, sdk } = decoded;
  const adapter = adapters[decoded.format];
  const byItem = items.map(() => ({ kept: new Set(), texts: new Map(), size: 0, first: undefined }));
  units.forEach((entry, index) => {
    const slot = byItem[entry.item];
    slot.size++;
    if (hidden.has(index)) return;
    slot.first ??= index;
    slot.kept.add(entry.part);
    if (texts.has(index)) slot.texts.set(entry.part, texts.get(index));
  });
  const closed = closedPositions(units, hidden, pairs);
  const inserted = new Map();
  for (const { first, text } of carriers) {
    let at = units[first].item;
    if (byItem[at].first < first) at++;
    while (at < items.length && closed.has(at)) at++;
    inserted.set(at, [...inserted.get(at) ?? [], adapter.carrier(text)]);
  }
  let list = [];
  items.forEach((item, index) => {
    const { kept, texts: edits, size } = byItem[index];
    if (inserted.has(index)) list.push(...inserted.get(index));
    if (!kept.size) return;
    list.push(kept.size === size && !edits.size ? item : adapter.rebuild(item, kept, edits));
  });
  if (inserted.has(items.length)) list.push(...inserted.get(items.length));
  if (hidden.size && adapter.arrange) list = adapter.arrange(list, items);
  if (!list) return;
  const noticed = tail ? adapter.tail(list, tail, request) : undefined;
  if (noticed) list = noticed;
  return { request: adapter.finish(request, list, note, { sdk }), tailed: !!noticed };
}

export function sizeOf(units, hidden) {
  let tokens = 0;
  units.forEach((entry, index) => { if (!hidden.has(index)) tokens += entry.tokens + (entry.media ? mediaTokens : 0); });
  return tokens;
}

export const frameTokens = decoded => countTokens(decoded.system) + (decoded.tools?.length ? countTokens(JSON.stringify(decoded.tools)) : 0);
