import { createHash, hash as oneShot } from 'node:crypto';

// One estimator for ranges, limits and savings, so a recommended range and the
// executed one are always measured alike. CJK text runs close to one token per
// character, other text close to four characters per token.
export function countTokens(text) {
  if (!text) return 0;
  let wide = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x3040) continue;
    if (code <= 0x30ff || (code >= 0x4e00 && code <= 0x9fff) || (code >= 0xac00 && code <= 0xd7af)) wide++;
  }
  return wide + Math.ceil((text.length - wide) / 4);
}

// Images and files have no text to measure. This is only used for the size of
// a request, never for savings.
export const mediaTokens = 1600;

export const digest = typeof oneShot === 'function' ? text => oneShot('sha256', text, 'hex')
  : text => createHash('sha256').update(text).digest('hex');
