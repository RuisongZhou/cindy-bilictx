import { refOf } from './history.mjs';
import { activeBlocks, fromRanges, rangeText } from './project.mjs';
import { page, clip } from '../native/page.cjs';
import { isInjected } from './wire/shared.mjs';

const speaker = { user: 'user message', assistant: 'your reply', system: 'system message' };
function heading({ seq, role, kind, name }) {
  const what = kind === 'call' ? `your ${name ?? 'tool'} call` : kind === 'result' ? `${name ?? 'tool'} result` : kind === 'reasoning' ? 'your reasoning' : speaker[role];
  return `[${refOf(seq)} · ${what}]`;
}
const body = entry => entry.text || (entry.kind === 'reasoning' ? '(stored in encrypted form, not readable)' : '(empty)');

// The weaker, ID-less link only proves the user text still present in the
// current request. It must not expose even an excerpt of an old summary.
function originals(store, session, block) {
  const entries = store.originals(session.binding, fromRanges(block.covered));
  return session.usersOnly ? entries.filter(entry => entry.role === 'user' && entry.kind === 'text' && !isInjected(entry.text)) : entries;
}

export function restore(store, sessions, { blockId, offset, find }) {
  for (const session of sessions) {
    const block = session.blocks.find(entry => 'b' + entry.id === blockId);
    if (!block) continue;
    const entries = originals(store, session, block);
    if (!entries.length) break;
    const text = entries.map(entry => `${heading(entry)}\n${body(entry)}`).join('\n\n');
    return { blockId, ...(session.archived && { archived: true }), ...(session.usersOnly && { retainedUserTextOnly: true }),
      ...page(text, { offset, find }) };
  }
  return { status: 'not-found', message: `This conversation has no restorable block ${blockId}. Use search_context to find the current block IDs.` };
}

function excerpt(text, at, length) {
  const from = Math.max(0, at - 80), to = Math.min(text.length, at + length + 120);
  return `${from ? '…' : ''}${text.slice(from, to).replace(/\s+/g, ' ').trim().toWellFormed()}${to < text.length ? '…' : ''}`;
}

// Whole phrases rank before single words. Reading never changes a fold.
export function search(store, sessions, { query, limit }) {
  const phrase = query.trim().toLowerCase(), terms = [...new Set(phrase.split(/\s+/))];
  const rate = text => {
    const lower = text.toLowerCase();
    const at = lower.indexOf(phrase);
    if (at >= 0) return { score: 1000 + terms.length, at, length: phrase.length };
    const hits = terms.map(term => [lower.indexOf(term), term.length]).filter(([position]) => position >= 0);
    return hits.length ? { score: hits.length, at: hits[0][0], length: hits[0][1] } : undefined;
  };
  const best = found => found.sort((a, b) => b.score - a.score || a.order - b.order).slice(0, limit);
  const summaries = [], messages = [];
  let folded = false;
  for (const session of sessions) for (const block of activeBlocks(session.blocks)) {
    const entries = originals(store, session, block);
    if (!entries.length) continue;
    folded = true;
    const label = 'b' + block.id + (session.archived ? ' [archived]' : '');
    const text = [block.topic, block.summary].filter(Boolean).join('\n'), hit = !session.usersOnly && rate(text);
    if (hit) summaries.push({ ...hit, order: block.id, line: `${label} (tier ${block.tier}, ${rangeText(block.covered)}): ${excerpt(text, hit.at, hit.length)}` });
    for (const entry of entries) {
      const match = rate(entry.text);
      if (match) messages.push({ ...match, order: entry.seq, line: `${label} ${heading(entry)} ${excerpt(entry.text, match.at, match.length)}` });
    }
  }
  if (!summaries.length && !messages.length) return { status: 'ok', text: folded
    ? 'No folded section matches these keywords.' : 'Nothing has been folded in this conversation yet.' };
  const sections = [summaries.length && `Summaries:\n${best(summaries).map(hit => hit.line).join('\n')}`,
    messages.length && `Original messages:\n${best(messages).map(hit => hit.line).join('\n')}`, 'Read a section with decompress and its block ID.'];
  return clip(sections.filter(Boolean).join('\n\n'));
}
