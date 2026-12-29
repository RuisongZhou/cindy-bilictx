// A unit is one independently judged piece of a wire item: a text block, a
// reasoning block, one tool call or one result. Units keep a locator into the
// original item instead of a copy of it.
//
//   role   system | user | assistant | tool
//   kind   text | reasoning | call | result | media | opaque
//   fixed  why this unit can never be folded, if it cannot
export function unit(item, part, role, kind, text, raw, extra) {
  return { item, part, role, kind, text: text ?? '', raw, ...extra };
}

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
