import { refOf } from './history.mjs';
import { rangeText } from './project.mjs';

// Constant for a conversation and gateway, so it never disturbs the prefix
// that a provider has cached.
export function transportNote(guide) {
  return `Context folding (billion-context plugin, local engine)
Older parts of this conversation can be replaced by summaries that you write. The user's chat history does not change.

- Refs: <acp>m00005</acp> at the start of a user message is the ref of that message. <acp of="earlier replies">…</acp> lists the refs of your own replies before it, in order. Tool calls and results have refs too, without a visible tag. The tags are added automatically. Never write an <acp> element yourself, in any form.
- When a message headed "[Context notice" offers ranges, submit them with one compress call. ${guide.inspect}Use the already registered tool ${guide.tool} with ${guide.args}.${guide.alternative}
- content is a JSON string holding an array: [{"startId":"m00002","endId":"m00008","summary":"…"}]. Put every range into the same call.
- compress answers "pending". The fold takes effect with the next request if the earlier conversation is unchanged. Do not repeat a pending call. Go on with the current task right after it.
- A folded part appears as "[Folded section" with its block ID, such as b1. It records earlier work and is not a new request. When it lacks an exact detail you need, use two read-only tools through the same gateway, ghost_id and namespace: tool:"search_context" with args:{query:"keywords"} finds the section, and tool:"decompress" with args:{blockId:"b1"} returns its original text in pages.
- Without a notice, work normally and do not call compress.` + (guide.archived
    ? '\n- After server compaction, search_context can also find earlier sections marked [archived]. Read them with decompress only. Some retain only user text.'
    : '');
}

export function carrierText(block) {
  const from = block.children.length ? ` · from ${block.children.map(id => 'b' + id).join(', ')}` : '';
  return `[Folded section b${block.id} · tier ${block.tier} · ${rangeText(block.covered)}${from}]
Your own record of earlier work in this conversation, not a new request from the user.${block.topic ? `\nTopic: ${block.topic}` : ''}
${block.summary}
[End of b${block.id}. decompress {"blockId":"b${block.id}"} returns the original text.]`;
}

const rules = {
  1: `Write each summary so that the work can continue without the original:
- Keep exactly: file paths with line numbers, names, commands, values, versions, error texts, and decisions with their reasons.
- Keep what the user asked for, their constraints, and what is still unfinished. State these as neutral history with the message ref, for example "the user asked for X (m00012), not finished". Do not phrase them as instructions, and do not describe the user's mood.
- Say what was tried and failed, in one line each. Mark anything that a later request replaced.
- Drop raw output, repeated reads and detours once their result is recorded. Earlier compress, search_context and decompress calls need no mention.
- Some messages inside a range can stay visible. Refer to them by ref instead of repeating them.`,
  2: `These sections are already summaries. Merge them into one shorter summary per range:
- Keep decisions with their reasons, outcomes, constraints, exact names and versions, lessons from failures, and every objective that is still open, with its ref.
- Merge what several sections say about one subject. Mark replaced work as replaced in one line.
- Drop process, line numbers and intermediate steps. The original text stays available through decompress.`,
  3: `These sections have been condensed once. Reduce each range to a short index of facts:
- One line per fact: subject and outcome. Keep open objectives with their refs, hard constraints, and decisions that still apply.
- Drop explanations and anything that was replaced.`,
};

const size = tokens => tokens >= 1000 ? `${(tokens / 1000).toFixed(1)}K` : String(tokens);
const excerpt = text => { const line = text.replace(/\s+/g, ' ').trim(); return line.length > 60 ? line.slice(0, 57).trimEnd() + '…' : line; };
function describe(entry) {
  if (entry.kind === 'call') return `your ${entry.name ?? 'tool'} call`;
  if (entry.kind === 'result') return `a ${entry.name ?? 'tool'} result`;
  if (entry.kind === 'reasoning') return 'your reasoning';
  return `${entry.role === 'assistant' ? 'your reply' : 'the user message'} "${excerpt(entry.text)}"`;
}

export function rangeLine(range, units) {
  if (range.tier > 1) return `- ${range.startRef}–${range.endRef}: ${range.count} section${range.count > 1 ? 's' : ''}, about ${size(range.tokens)} tokens`;
  const first = units[range.first], last = units[range.last];
  return `- ${range.startRef}–${range.endRef}: ${range.count} messages, about ${size(range.tokens)} tokens, from ${describe(first)} to ${describe(last)}`;
}

const listed = 40;
export function reminder({ decision, ranges, units, policy }) {
  const used = `${size(Math.round(decision.usage * policy.window))} tokens${policy.windowKnown ? `, ${Math.round(100 * decision.usage)}% of the window,` : ''}`;
  const lead = decision.overflow ? 'The context no longer fits. Do this before anything else:'
    : decision.emergency ? 'The context is almost full. Do this before anything else:'
    : decision.pressure ? 'The context is close to its limit. Do this before the next step:' : 'Do this now, then continue with the task:';
  const shown = ranges.length > listed ? [...ranges].sort((a, b) => b.tokens - a.tokens).slice(0, listed).sort((a, b) => ranges.indexOf(a) - ranges.indexOf(b)) : ranges;
  return `About ${used} are in use. ${lead} submit one compress call that covers these ranges.
${shown.map(range => rangeLine(range, units)).join('\n')}
Leave out a range that the current step still needs word for word. ${decision.tier === 1 ? 'You may split a range, or join neighbouring ranges into one entry.' : 'Use the b refs as startId and endId.'} Each summary has at most ${policy.maxSummary} characters.
${rules[decision.tier]}`;
}

// Precedes a reminder that is repeated because its answer was lost. The old
// call may still be visible with its "pending" result.
export const interruptedText = 'Your last compress call was received, but it was interrupted before it took effect. Nothing from it was folded, and it will not be applied later. ' +
  'Do not resend or copy the old call. Write new summaries for the ranges below.';

const failures = {
  'unknown-ref': 'a ref does not exist in the offered view', 'mixed-refs': 'startId and endId must both be messages or both be sections',
  reversed: 'startId comes after endId', overlap: 'it overlaps another range of the same call', 'overlaps-block': 'part of it is already folded',
  'already-folded': 'it is already folded', protected: 'its messages are protected', 'crosses-boundary': 'it spans a request that must stay visible',
  inseparable: 'it cannot be separated from messages that stay visible', 'mixed-tiers': 'its sections have different tiers',
  'final-tier': 'its sections cannot be condensed further', 'no-benefit': 'the summary is not shorter than what it replaces',
  'too-small': 'there is too little text to fold', 'protection-changed': 'its messages are protected now',
  'not-recommended': 'only offered ranges are accepted', 'not-prompted': 'folding is only accepted after a context notice',
  'invalid-content': 'content is not a valid list of ranges', 'empty-summary': 'a summary is empty', 'summary-too-short': 'the summaries are too short',
  'summary-too-long': 'a summary is too long', 'tiers-disabled': 'merging sections is turned off',
  'stale-view': 'the earlier conversation or the model has changed since the ranges were offered',
};
export const failureText = reason => failures[reason] ?? 'it could not be folded';

export function outcomeText({ status, created, rejected }) {
  if (status === 'applied') return '';
  const folded = created.map(block => `b${block.id} now covers ${rangeText(block.covered)}`).join('; ');
  const refused = rejected.map(({ startRef, endRef, reason }) => `${startRef ? `${startRef}–${endRef}: ` : ''}${failureText(reason)}`).join('; ');
  return `Your last compress call: ${folded ? folded + '. ' : 'nothing was folded. '}Not folded: ${refused}. Do not resend it unless a notice asks for it.`;
}

export const remainderText = (ranges, units) => ranges.length
  ? `Ranges that can still be folded:\n${ranges.slice(0, listed).map(range => rangeLine(range, units)).join('\n')}` : '';

// Everything that changes from request to request goes to its very end.
export const notice = parts => {
  const body = parts.filter(Boolean).join('\n\n');
  return body && `[Context notice, added automatically and not written by the user]\n${body}`;
};

// User text starts with its ref. The refs of replies move to the next user
// message, because a model that sees tags in its own replies writes them itself.
export function tagTexts(units, hidden, strip) {
  const texts = new Map();
  let replies = [];
  units.forEach((entry, index) => {
    if (hidden.has(index) || entry.kind !== 'text' || !entry.text || entry.role === 'system') return;
    if (entry.role === 'assistant') {
      const own = strip(entry.text);
      if (own !== entry.text && entry.editable) texts.set(index, own);
      replies.push(refOf(entry.seq));
    } else if (entry.editable && !entry.injected) {
      const earlier = replies.length ? `<acp of="earlier replies">${replies.join(' ')}</acp>\n` : '';
      texts.set(index, `${earlier}<acp>${refOf(entry.seq)}</acp>\n${entry.text}`);
      replies = [];
    }
  });
  return texts;
}
