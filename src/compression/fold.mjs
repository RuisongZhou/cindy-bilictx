import { countTokens } from './tokens.mjs';
import { activeBlocks, createView, fromRanges, mergeable, project, stillFoldable, toRanges } from './project.mjs';
import { carrierText, failureText, outcomeText, notice } from './prompt.mjs';

const refuse = (reason, rejected = [{ reason }]) => ({ status: reason === 'already-folded' ? 'noop' : 'refused', reason, created: [], rejected, blocks: undefined });

function selectBlocks(offered, start, end) {
  const order = offered.active.map(block => block.id);
  const from = order.indexOf(start.number), to = order.indexOf(end.number);
  if (from < 0 || to < 0) {
    const known = id => offered.blocks.some(block => block.id === id);
    return { reason: known(start.number) && known(end.number) ? 'already-folded' : 'unknown-ref' };
  }
  if (from > to) return { reason: 'reversed' };
  const children = offered.active.slice(from, to + 1);
  if (children.some(block => block.tier !== children[0].tier)) return { reason: 'mixed-tiers' };
  if (children[0].tier >= 3) return { reason: 'final-tier' };
  if (!mergeable(offered, children)) return { reason: 'inseparable' };
  return { children, span: [children[0].covered[0][0], children.at(-1).covered.at(-1)[1]] };
}

function selectMessages(offered, now, start, end) {
  const total = offered.units.length;
  if (start.number > total || end.number > total) return { reason: 'unknown-ref' };
  if (start.number > end.number) return { reason: 'reversed' };
  // What the model saw decides the content. Later messages never extend it,
  // and a message that needs protection by now is not folded after all.
  const fold = project(offered, start.number - 1, end.number - 1);
  if (fold.reason) return fold;
  if (!stillFoldable(now, fold.positions)) return { reason: 'protection-changed' };
  return { fold, span: [fold.seqs[0], fold.seqs.at(-1)] };
}

// Turns one submission into new blocks. `offered` is the view the model wrote
// it for, `history` the request that carries it.
export function applySubmission({ entries, offered, history, blocks, policy, offer, nextBlock, at }) {
  if (!entries) return refuse('invalid-content');
  const lengths = entries.map(entry => entry.summary.length);
  if (lengths.some(length => !length)) return refuse('empty-summary');
  if (lengths.some(length => length > policy.maxSummary)) return refuse('summary-too-long');
  if (lengths.reduce((sum, length) => sum + length, 0) < policy.minSummary) return refuse('summary-too-short');
  if (!policy.injectTool || (policy.requireNudge && !offer.nudged)) return refuse('not-prompted');

  const now = createView(history, blocks, policy);
  const recommended = policy.requireRecommendation && new Set(offer.ranges.flatMap(range => range.tier === 1
    ? project(offered, range.first, range.last).seqs ?? [] : []));
  const rejected = [], accepted = [];
  const reject = (entry, reason) => rejected.push({ startRef: entry.startRef, endRef: entry.endRef, reason });
  for (const entry of entries) {
    const { start, end } = entry;
    const pick = !start || !end ? { reason: 'unknown-ref' } : start.kind !== end.kind ? { reason: 'mixed-refs' }
      : start.kind === 'b' ? (policy.tiers ? selectBlocks(offered, start, end) : { reason: 'tiers-disabled' }) : selectMessages(offered, now, start, end);
    if (pick.reason) { reject(entry, pick.reason); continue; }
    if (recommended && !(pick.fold ? pick.fold.seqs.every(seq => recommended.has(seq))
      : offer.ranges.some(range => range.tier === pick.children[0].tier + 1))) { reject(entry, 'not-recommended'); continue; }
    accepted.push({ entry, ...pick });
  }
  accepted.sort((a, b) => a.span[0] - b.span[0]);
  const separate = [];
  for (const pick of accepted) {
    if (separate.length && pick.span[0] <= separate.at(-1).span[1]) reject(pick.entry, 'overlap');
    else separate.push(pick);
  }
  // Raw messages have to be worth a summary. Sections were judged before. The
  // view that offered the ranges decides how little is enough.
  const minChars = offer.overflow ? policy.overflowChars : policy.minChars;
  if (separate.length && separate.every(pick => pick.fold) && separate.reduce((sum, pick) => sum + pick.fold.chars, 0) < minChars) {
    for (const { entry } of separate) reject(entry, 'too-small');
    separate.length = 0;
  }

  const created = [];
  let id = nextBlock, saved = 0;
  for (const { entry, fold, children } of separate) {
    const seqs = fold ? fold.seqs : children.flatMap(block => fromRanges(block.covered));
    const block = { id, tier: fold ? 1 : children[0].tier + 1, topic: entry.topic, summary: entry.summary, active: true, at,
      direct: fold ? toRanges(seqs) : [], children: fold ? [] : children.map(child => child.id), covered: toRanges(seqs),
      originalTokens: seqs.reduce((sum, seq) => sum + history.units[seq - 1].tokens, 0), messages: seqs.length,
      summaryTokens: countTokens(entry.summary) };
    block.carrierTokens = countTokens(carrierText(block));
    const replaced = fold ? fold.tokens : children.reduce((sum, child) => sum + child.carrierTokens, 0);
    if (replaced <= block.carrierTokens) { reject(entry, 'no-benefit'); continue; }
    saved += replaced - block.carrierTokens;
    created.push(block);
    id++;
  }
  const reasons = new Set(rejected.map(item => item.reason));
  if (!created.length) return refuse(reasons.size === 1 ? [...reasons][0] : 'refused', rejected);
  const result = { status: rejected.length ? 'partial' : 'applied', created, rejected };
  // Telling the model what was left out costs tokens as well.
  if (saved <= countTokens(notice([outcomeText(result)]))) return refuse('no-benefit', entries.map(entry => ({ startRef: entry.startRef, endRef: entry.endRef, reason: 'no-benefit' })));
  const consumed = new Set(created.flatMap(block => block.children));
  return { ...result, saved, blocks: [...blocks.map(block => consumed.has(block.id) ? { ...block, active: false } : block), ...created] };
}

export const carriers = blocks => activeBlocks(blocks).map(block => ({ id: block.id, first: block.covered[0][0] - 1, text: carrierText(block) }));

// What Cindy shows and counts. It never contains summary or message text.
export const publicOutcome = ({ status, created = [], rejected = [] }) => ({ outcome: status, blocksCreated: created.length,
  rejected: rejected.map(({ startRef, endRef, reason }) => ({ startRef, endRef, reason, message: failureText(reason) })) });
