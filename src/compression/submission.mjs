import { parseRef } from './history.mjs';
import { digest } from './tokens.mjs';

// Reads the content of one compress call. Only data is accepted: nothing here
// evaluates, repairs or guesses what a malformed entry might have meant.
const heading = /^[ \t]*(?:#{1,6}[ \t]+)?([mb]\d+)[ \t]*(?:–|—|-|\.\.|to)[ \t]*([mb]\d+)\b[ \t:|·—-]*(.*)$/i;

const shape = '[{"startId":"m00002","endId":"m00008","summary":"..."}]';
const problem = text => ({ problem: text });

function fromText(text) {
  const entries = [];
  for (const line of text.split(/\r?\n/)) {
    const match = heading.exec(line);
    if (match) entries.push({ startId: match[1], endId: match[2], topic: match[3], summary: [] });
    else if (entries.length) entries.at(-1).summary.push(line);
    else if (line.trim()) return problem(`content does not say which range it covers. Send a JSON array such as ${shape}.`);
  }
  return { entries: entries.map(entry => ({ ...entry, summary: entry.summary.join('\n') })) };
}

// The engine's own message can quote the summary. Only the position is passed on.
function syntaxProblem(error) {
  const at = /at position (\d+)/.exec(error.message)?.[1];
  const cause = /control character/i.test(error.message) ? 'A line break inside a string has to be written as \\n.'
    : 'Inside a string, write a quotation mark as \\" and a line break as \\n. Do not leave a comma after the last entry.';
  return problem(`content is not valid JSON${at ? `, at character ${at}` : ''}. ${cause}`);
}

function fromJson(text) {
  let value;
  try { value = JSON.parse(text); } catch (error) { return syntaxProblem(error); }
  // Some gateways encode the argument twice.
  if (typeof value === 'string') return readEntries(value);
  if (value && !Array.isArray(value) && typeof value === 'object') {
    if (typeof value.content === 'string') return readEntries(value.content);
    value = value.content ?? value.ranges ?? [value];
  }
  return Array.isArray(value) ? { entries: value } : problem(`content has to be a JSON array such as ${shape}.`);
}

function readEntries(content) {
  const text = content.trim().replace(/^```(?:json)?\s*\n([\s\S]*?)\n?```$/, '$1').trim();
  return /^[[{"]/.test(text) ? fromJson(text) : fromText(text);
}

// Returns the entries, or the reason why none of them can be used. With
// `limits` the lengths that refuse a whole batch are checked as well.
export function inspectSubmission(content, limits) {
  if (typeof content !== 'string') return problem(`content has to be a string that holds a JSON array such as ${shape}.`);
  const read = readEntries(content);
  if (read.problem) return read;
  if (!read.entries.length) return problem('content holds no range.');
  if (read.entries.length > 100) return problem(`content holds ${read.entries.length} ranges. At most 100 are accepted in one call.`);
  const entries = [];
  for (const [index, entry] of read.entries.entries()) {
    const startRef = entry?.startId ?? entry?.startRef, endRef = entry?.endId ?? entry?.endRef;
    const missing = [['startId', startRef], ['endId', endRef], ['summary', entry?.summary]].filter(([, value]) => typeof value !== 'string').map(([name]) => name);
    if (missing.length) return problem(`entry ${index + 1} of ${read.entries.length} has no text in ${missing.join(' and ')}.`);
    const topic = typeof entry.topic === 'string' ? entry.topic.replace(/\s+/g, ' ').trim().slice(0, 120) : '';
    entries.push({ startRef: startRef.trim(), endRef: endRef.trim(), start: parseRef(startRef), end: parseRef(endRef), summary: entry.summary.trim(), topic });
  }
  if (limits) {
    const lengths = entries.map(entry => entry.summary.length), total = lengths.reduce((sum, length) => sum + length, 0);
    const empty = lengths.indexOf(0), long = lengths.findIndex(length => length > limits.maxSummary);
    if (empty >= 0) return problem(`the summary of entry ${empty + 1} is empty.`);
    if (long >= 0) return problem(`the summary of entry ${long + 1} has ${lengths[long]} characters. At most ${limits.maxSummary} are accepted.`);
    if (total < limits.minSummary) return problem(`the summaries have ${total} characters in total. At least ${limits.minSummary} are needed.`);
  }
  return { entries };
}

export const parseSubmission = content => inspectSubmission(content).entries;

// The same batch against the same view is the same submission, however its
// JSON was formatted.
export const submissionKey = (view, entries) => digest(JSON.stringify([view.binding, view.revision, view.epoch,
  entries.map(entry => [entry.startRef.toLowerCase(), entry.endRef.toLowerCase(), entry.summary, entry.topic])]));
