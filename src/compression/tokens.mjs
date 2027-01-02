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

// Counts of an older version cannot be compared with the ones of this version.
export const estimatorVersion = 2;

// Providers return reasoning encrypted, next to a short summary or to no text
// at all. They still count all of it as input. `sealed` is the length of text
// that the encrypted part stands for. It includes what the summary says, so the
// larger one of the two counts, never their sum.
export const sealedTokens = entry => Math.ceil((entry.sealed ?? 0) / 4);
export const sizeOfUnit = entry => Math.max(countTokens(entry.text), sealedTokens(entry));

// Images and files have no text to measure. This is only used for the size of
// a request, never for savings.
export const mediaTokens = 1600;

export const digest = typeof oneShot === 'function' ? text => oneShot('sha256', text, 'hex')
  : text => createHash('sha256').update(text).digest('hex');
