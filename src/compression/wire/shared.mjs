// A unit is one independently judged piece of a wire item: a text block, a
// reasoning block, one tool call or one result. Units keep a locator into the
// original item instead of a copy of it.
//
//   role   system | user | assistant | tool
//   kind   text | reasoning | call | result | media | opaque
//   fixed  why this unit can never be folded, if it cannot
//   sealed length of the text behind encrypted reasoning, if there is any
export function unit(item, part, role, kind, text, raw, extra) {
  return { item, part, role, kind, text: text ?? '', raw, ...extra };
}

export const lengthOf = value => typeof value === 'string' ? value.length : 0;
export const isObject = value => !!value && typeof value === 'object' && !Array.isArray(value);
export const json = value => typeof value === 'string' ? value : JSON.stringify(value ?? {});

// Joins text parts, or reports that something other than text is present.
export function plainText(content, types) {
  if (content === undefined || content === null) return { text: '' };
  if (typeof content === 'string') return { text: content };
  if (!Array.isArray(content)) return { text: JSON.stringify(content) };
  const texts = [];
  let other;
  for (const part of content) {
    if (typeof part === 'string') texts.push(part);
    else if (types.has(part?.type) && typeof part.text === 'string') texts.push(part.text);
    else other ??= /image|file|audio|document|video/.test(part?.type ?? '') ? 'media' : 'opaque';
  }
  return { text: texts.join('\n'), other };
}

// Text that a harness writes into the user channel. It is not something the
// user asked for, so it neither starts a turn nor counts as the latest request.
const wrapper = /^\s*<(system-reminder|environment_context|user_instructions|turn_context|permissions instructions|skills_instructions|apps_instructions|plugins_instructions|collaboration_mode|local-command-caveat|task-notification)\b[^>]*>[\s\S]*<\/\1>\s*$/;
const instructions = /^\s*(?:# AGENTS\.md instructions\b|<(?:user_instructions|permissions instructions|skills_instructions|apps_instructions|plugins_instructions)\b)/;
export const isInjected = text => wrapper.test(text) || instructions.test(text);
export const isInstruction = text => instructions.test(text);

export const unsupported = reason => ({ unsupported: reason });

// Only recognised inline screenshots inside a paired tool exchange qualify.
// Raw wire data still determines the history digest. The searchable archive
// stores the accompanying text and explicitly states the limit of readback.
const imageData = /^data:image\/(?:png|jpeg|gif|webp);base64,[A-Za-z0-9+/]+={0,2}$/;
function screenshot(part, format) {
  if (format === 'responses') return part?.type === 'input_image' && typeof part.image_url === 'string' && imageData.test(part.image_url);
  if (format === 'openai') return part?.type === 'image_url' && typeof part.image_url?.url === 'string' && imageData.test(part.image_url.url);
  const source = format === 'google' ? part?.inlineData : part?.type === 'image' && part.source?.type === 'base64' && part.source;
  return typeof source?.data === 'string' && /^image\/(?:png|jpeg|gif|webp)$/.test(source.mimeType ?? source.media_type) && /^[A-Za-z0-9+/]+={0,2}$/.test(source.data);
}
export function resultContent(content, types, format, response) {
  const google = format === 'google';
  const { text, other } = google ? {text:json(response), other:content?.length ? 'media' : undefined} : plainText(content, types);
  if (other !== 'media' || !Array.isArray(content) || !content.every(part => screenshot(part, format) ||
      (!google && (typeof part === 'string' || (types.has(part?.type) && typeof part.text === 'string'))))) return { text, other };
  return { text: [text, '[Tool image unavailable in decompress. See original conversation.]'].filter(Boolean).join('\n'), media:true };
}
