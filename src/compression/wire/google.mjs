import { unit, resultContent, json, unsupported, isObject } from './shared.mjs';

function decodePart(item, role, part, index) {
  const signed = !!(part?.thoughtSignature ?? part?.thought_signature);
  if (typeof part?.text === 'string') {
    if (part.thought) return unit(item, index, 'assistant', 'reasoning', part.text, part, { signed: true });
    return unit(item, index, role, 'text', part.text, part, { signed, editable: !signed });
  }
  if (isObject(part?.functionCall) && role === 'assistant')
    return unit(item, index, role, 'call', json(part.functionCall.args), part, { signed, callId: part.functionCall.id, name: part.functionCall.name });
  if (isObject(part?.functionResponse)) {
    const { id, name, response, parts } = part.functionResponse;
    const { text, other, media } = resultContent(parts, null, 'google', response);
    return unit(item, index, 'tool', 'result', text, part, { callId: id, name, media: media || other === 'media', fixed: other });
  }
  const media = !!(part?.inlineData || part?.fileData);
  return unit(item, index, role, media ? 'media' : 'opaque', '', part, { signed, media, fixed: media ? 'media' : 'opaque' });
}

// Calls without an ID are answered in the next content, by name. Several calls
// of one name cannot be told apart, so they form a single exchange. If the
// counts differ there is no safe pairing and the calls stay open.
function pairImplicit(units) {
  let calls = [], at = 0;
  while (at < units.length) {
    const item = units[at].item, asking = [], answers = [];
    for (; units[at]?.item === item; at++) {
      const entry = units[at];
      if (entry.callId !== undefined) continue;
      if (entry.kind === 'result') answers.push(entry);
      else if (entry.kind === 'call') asking.push(entry);
    }
    if (answers.length) {
      for (const name of new Set(answers.map(entry => entry.name))) {
        const asked = calls.filter(entry => entry.name === name), given = answers.filter(entry => entry.name === name);
        if (asked.length === given.length) for (const entry of [...asked, ...given]) entry.callId = `~${asked[0].item}:${name}`;
      }
      calls = [];
    }
    if (asking.length) calls = asking;
  }
}

const systemKey = holder => 'system_instruction' in holder ? 'system_instruction' : 'systemInstruction';
// The Gemini SDK also accepts text, one part or a list for this field.
function systemParts(instruction) {
  if (instruction === undefined || instruction === null) return [];
  if (Array.isArray(instruction?.parts)) return instruction.parts;
  return (Array.isArray(instruction) ? instruction : [instruction]).map(part => typeof part === 'string' ? { text: part } : part);
}

export const google = {
  decode(request, { sdk }) {
    const holder = sdk ? request.config ?? {} : request;
    const maxOutput = sdk ? holder.maxOutputTokens : request.generationConfig?.maxOutputTokens;
    if (holder.cachedContent) return unsupported('incomplete');
    // Short answers are side requests such as chat titles.
    if (typeof request.model !== 'string' || !request.model || maxOutput <= 200) return unsupported('side-request');
    const units = [];
    request.contents.forEach((content, item) => {
      const role = content?.role === 'model' ? 'assistant' : 'user';
      const parts = Array.isArray(content?.parts) ? content.parts : [];
      parts.forEach((part, index) => units.push(decodePart(item, role, part, index)));
      if (!parts.length) units.push(unit(item, -1, role, 'opaque', '', content, { fixed: 'opaque' }));
    });
    pairImplicit(units);
    const parts = systemParts(holder[systemKey(holder)]);
    return { items: request.contents, units, system: parts.map(part => part?.text ?? '').join('\n'), tools: holder.tools, maxOutput };
  },
  rebuild(content, kept, texts) {
    if (kept.has(-1)) return content;
    return { ...content, parts: content.parts.flatMap((part, index) => !kept.has(index) ? []
      : texts.has(index) ? [{ ...part, text: texts.get(index) }] : [part]) };
  },
  carrier: text => ({ role: 'user', parts: [{ text }] }),
  // Vertex rejects text behind a tool result. Claude models served through
  // Google expect the opposite order.
  tail(contents, text, { model }) {
    const last = contents.at(-1);
    if (!last || last.role === 'model') return;
    const parts = last.parts ?? [], leading = parts.some(part => part?.functionResponse) && !/claude/i.test(model);
    return contents.with(-1, { ...last, parts: leading ? [{ text }, ...parts] : [...parts, { text }] });
  },
  finish(request, contents, note, { sdk }) {
    if (!note) return { ...request, contents };
    const holder = sdk ? request.config ?? {} : request, key = systemKey(holder);
    const instruction = { ...(isObject(holder[key]) && holder[key].parts ? holder[key] : {}), parts: [...systemParts(holder[key]), { text: note }] };
    return sdk ? { ...request, contents, config: { ...holder, [key]: instruction } } : { ...request, contents, [key]: instruction };
  },
};
