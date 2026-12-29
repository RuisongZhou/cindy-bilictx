import { parseRef } from './history.mjs';
import { digest } from './tokens.mjs';

// Reads the content of one compress call. Only data is accepted: nothing here
// evaluates, repairs or guesses what a malformed entry might have meant.
const heading = /^[ \t]*(?:#{1,6}[ \t]+)?([mb]\d+)[ \t]*(?:–|—|-|\.\.|to)[ \t]*([mb]\d+)\b[ \t:|·—-]*(.*)$/i;

function fromText(text) {
  const entries = [];
  for (const line of text.split(/\r?\n/)) {
    const match = heading.exec(line);
    if (match) entries.push({ startId: match[1], endId: match[2], topic: match[3], summary: [] });
    else if (entries.length) entries.at(-1).summary.push(line);
    else if (line.trim()) return;
  }
  return entries.map(entry => ({ ...entry, summary: entry.summary.join('\n') }));
}

function fromJson(text) {
  let value;
  try { value = JSON.parse(text); } catch { return; }
  // Some gateways encode the argument twice.
  if (typeof value === 'string') return parseEntries(value);
  if (value && !Array.isArray(value) && typeof value === 'object') {
    if (typeof value.content === 'string') return parseEntries(value.content);
    value = value.content ?? value.ranges ?? [value];
  }
  return Array.isArray(value) ? value : undefined;
}

function parseEntries(content) {
  const text = content.trim().replace(/^```(?:json)?\s*\n([\s\S]*?)\n?```$/, '$1').trim();
  return /^[[{"]/.test(text) ? fromJson(text) : fromText(text);
}

export function parseSubmission(content) {
  const entries = typeof content === 'string' ? parseEntries(content) : undefined;
  if (!entries?.length || entries.length > 100) return;
  const parsed = [];
  for (const entry of entries) {
    if (!entry || typeof entry !== 'object') return;
    const startRef = entry.startId ?? entry.startRef, endRef = entry.endId ?? entry.endRef;
    if (typeof startRef !== 'string' || typeof endRef !== 'string' || typeof entry.summary !== 'string') return;
    const topic = typeof entry.topic === 'string' ? entry.topic.replace(/\s+/g, ' ').trim().slice(0, 120) : '';
    parsed.push({ startRef: startRef.trim(), endRef: endRef.trim(), start: parseRef(startRef), end: parseRef(endRef), summary: entry.summary.trim(), topic });
  }
  return parsed;
}

// The same batch against the same view is the same submission, however its
// JSON was formatted.
export const submissionKey = (view, entries) => digest(JSON.stringify([view.binding, view.revision, view.epoch,
  entries.map(entry => [entry.startRef.toLowerCase(), entry.endRef.toLowerCase(), entry.summary, entry.topic])]));
