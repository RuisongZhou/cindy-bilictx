// Decides what a range would fold. Recommending and executing a range both run
// through project(), so an offered range is never rejected for its shape.
import { refOf, blockRef } from './history.mjs';

// A pasted log must not pin the context for good, however it was sent.
const turnProtectionLimit = 8000;
const isRequest = entry => entry.role === 'user' && entry.kind === 'text' && !entry.injected;

export const activeBlocks = blocks => blocks.filter(block => block.active)
  .sort((a, b) => a.covered[0][0] - b.covered[0][0] || a.id - b.id);

export function toRanges(seqs) {
  const ranges = [];
  for (const seq of [...seqs].sort((a, b) => a - b)) {
    const last = ranges.at(-1);
    if (last && seq <= last[1] + 1) last[1] = Math.max(last[1], seq);
    else ranges.push([seq, seq]);
  }
  return ranges;
}
export function fromRanges(ranges) {
  const seqs = [];
  for (const [from, to] of ranges) for (let seq = from; seq <= to; seq++) seqs.push(seq);
  return seqs;
}
export const rangeText = ranges => ranges.map(([from, to]) => from === to ? refOf(from) : `${refOf(from)}–${refOf(to)}`).join(', ');

// The user message that opens a turn is a boundary. Text the user adds while
// the assistant is still working stays visible but does not end the range.
function classifyTurns(units, covered) {
  const anchors = [], additions = [];
  let previous;
  units.forEach((entry, index) => {
    if (covered.has(index) || entry.injected || entry.role === 'system') return;
    if (isRequest(entry) && entry.tokens <= turnProtectionLimit)
      (previous && (previous.role === 'user' || previous.kind === 'call' || previous.kind === 'result') ? additions : anchors).push(index);
    previous = entry;
  });
  return { anchors, additions };
}

// cut: positions a range can never span. holes: kept inside a range.
export function createView(history, blocks, policy) {
  const { units, bundles } = history;
  const active = activeBlocks(blocks);
  const covered = new Map(), openings = new Set();
  for (const block of active) {
    openings.add(block.covered[0][0] - 1);
    for (const seq of fromRanges(block.covered)) covered.set(seq - 1, block.id);
  }
  const cut = new Map(), holes = new Map();
  for (const index of covered.keys()) cut.set(index, 'covered');

  // Whatever the settings, the end of the request answers the model's last step.
  let zone = units.length ? units.findIndex(entry => entry.item === units.at(-1).item) : 0;
  let messages = 0, tokens = 0;
  for (let index = units.length - 1; index >= 0 && (messages < policy.recentMessages || tokens < policy.recentTokens); index--) {
    const entry = units[index];
    if (covered.has(index) || entry.injected || entry.role === 'system') continue;
    zone = Math.min(zone, index);
    messages++;
    tokens += entry.tokens;
  }
  for (let index = zone; index < units.length; index++) if (!cut.has(index)) cut.set(index, 'recent');
  if (policy.recentMessages > 0) {
    const latest = units.findLastIndex((entry, index) => isRequest(entry) && !covered.has(index));
    if (latest >= 0 && !cut.has(latest)) cut.set(latest, 'latest-request');
  }
  if (policy.turnAligned) {
    const { anchors, additions } = classifyTurns(units, covered);
    for (const index of anchors) if (!cut.has(index)) cut.set(index, 'turn');
    for (const index of additions) holes.set(index, 'addition');
  }
  units.forEach((entry, index) => { if (entry.fixed) holes.set(index, entry.fixed); });

  const bundlesAt = new Map();
  for (const bundle of bundles) for (const index of bundle) bundlesAt.set(index, [...bundlesAt.get(index) ?? [], bundle]);
  return { units, blocks, active, covered, openings, cut, holes, bundlesAt };
}

// Two assistant turns must not become neighbours once everything between them
// is folded, and neither may two items that their format wants apart. System
// notes do not count as something in between, because they can move. Looks
// around the given positions and returns the `own` part of the first such gap.
const turnsClash = (a, b) => a.role === 'assistant' && b.role === 'assistant' && a.turn !== b.turn;
function openGap({ units, covered }, from, to, own, opens) {
  const gone = index => covered.has(index) || own(index), passing = index => gone(index) || units[index].role === 'system';
  let low = from - 1, high = to + 1;
  while (low >= 0 && passing(low)) low--;
  while (high < units.length && passing(high)) high++;
  const start = entry => ({ entry, gap: [], summary: false });
  const touches = ({ entry, gap, summary }) => entry && gap.length && !summary;
  let talk = start(), item = start();
  for (let index = Math.max(0, low); index <= Math.min(high, units.length - 1); index++) {
    if (gone(index)) {
      for (const last of [talk, item]) { if (own(index)) last.gap.push(index); last.summary ||= opens(index); }
      continue;
    }
    const entry = units[index];
    if (entry.apart && touches(item)) return item.gap;
    item = start(entry.apart ? entry : undefined);
    if (entry.role === 'system') continue;
    if (touches(talk) && turnsClash(talk.entry, entry)) return talk.gap;
    talk = start(entry);
  }
}

// Keeps one user message in such a gap, or gives up that part of the range.
function separate(view, taken) {
  const { units, openings, bundlesAt } = view, sorted = [...taken].sort((a, b) => a - b);
  const gap = openGap(view, sorted[0], sorted.at(-1), index => taken.has(index), index => openings.has(index) || index === sorted[0]);
  if (!gap) return false;
  const separator = gap.find(at => units[at].role === 'user' && units[at].kind === 'text' && !bundlesAt.has(at));
  for (const at of separator === undefined ? gap : [separator]) taken.delete(at);
  return true;
}

// Merged blocks share the first one's summary. The others leave their places,
// so none of them may be what keeps two turns apart.
export function mergeable(view, blocks) {
  const places = new Set(blocks.slice(1).map(block => block.covered[0][0] - 1)), ids = new Set(blocks.map(block => block.id));
  return [...places].every(at => !openGap(view, at, at, index => ids.has(view.covered.get(index)), index => view.openings.has(index) && !places.has(index)));
}

// Withdraws whatever cannot be folded without leaving half of something behind,
// until nothing changes any more.
function settle(view, taken) {
  for (let changed = true; changed && taken.size;) {
    changed = false;
    for (const index of [...taken]) for (const bundle of taken.has(index) ? view.bundlesAt.get(index) ?? [] : []) {
      if (bundle.every(member => taken.has(member))) continue;
      for (const member of bundle) taken.delete(member);
      changed = true;
    }
    if (!changed && taken.size) changed = separate(view, taken);
  }
  return taken;
}

// Positions are zero based and inclusive. Returns either the exact fold or the
// reason why there is none.
export function project(view, from, to) {
  const { units, cut, holes, covered } = view;
  const free = index => !cut.has(index) && !holes.has(index);
  let low = from, high = to;
  while (low <= high && !free(low) && !covered.has(low)) low++;
  while (high >= low && !free(high) && !covered.has(high)) high--;
  const inside = Array.from({ length: Math.max(0, high - low + 1) }, (_, offset) => low + offset);
  const folded = [...new Set(inside.filter(index => covered.has(index)).map(index => covered.get(index)))];
  if (!inside.some(free)) return { reason: folded.length ? 'already-folded' : 'protected', blocks: folded };
  if (folded.length) return { reason: 'overlaps-block', blocks: folded };
  const boundary = inside.find(index => cut.has(index));
  if (boundary !== undefined) return { reason: 'crosses-boundary', at: units[boundary].seq };
  const taken = settle(view, new Set(inside.filter(free)));
  if (!taken.size) return { reason: 'inseparable' };
  const positions = [...taken].sort((a, b) => a - b);
  return {
    positions, seqs: positions.map(index => units[index].seq),
    retained: inside.filter(index => !taken.has(index)).map(index => units[index].seq),
    chars: positions.reduce((sum, index) => sum + units[index].chars, 0),
    tokens: positions.reduce((sum, index) => sum + units[index].tokens, 0),
  };
}

// Checks an earlier fold against a longer history. It may not grow or shrink.
export const stillFoldable = (view, positions) =>
  positions.every(index => !view.cut.has(index) && !view.holes.has(index)) && settle(view, new Set(positions)).size === positions.length;

// Offers each stretch between two boundaries. Long stretches are split where a
// new request starts, so that a summary covers one subject and can be found
// again. Every offered range reaches the character minimum on its own.
const subject = 12000;
export function messageRanges(view, minChars) {
  const { units, cut, bundlesAt } = view;
  const joined = new Uint8Array(units.length + 1);
  for (const bundle of new Set([...bundlesAt.values()].flat())) for (let at = bundle[0] + 1; at <= bundle.at(-1); at++) joined[at] = 1;
  const ranges = [];
  const offer = (from, to) => {
    const fold = project(view, from, to);
    if (!fold.positions || fold.chars < minChars) return;
    ranges.push({ tier: 1, startRef: refOf(fold.seqs[0]), endRef: refOf(fold.seqs.at(-1)), count: fold.seqs.length,
      tokens: fold.tokens, chars: fold.chars, first: fold.positions[0], last: fold.positions.at(-1) });
  };
  for (let from = 0; from < units.length; from++) {
    if (cut.has(from)) continue;
    let to = from;
    while (to + 1 < units.length && !cut.has(to + 1)) to++;
    const whole = project(view, from, to);
    if (whole.positions && whole.chars >= minChars) {
      const size = Math.max(subject, whole.tokens / 10), taken = new Set(whole.positions), parts = [];
      let start = from, chars = 0, tokens = 0;
      for (let at = from; at <= to; at++) {
        if (at > start && !joined[at] && chars >= minChars && (tokens >= 3 * size || (tokens >= size && isRequest(units[at])))) {
          parts.push([start, at - 1]);
          start = at; chars = tokens = 0;
        }
        if (taken.has(at)) { chars += units[at].chars; tokens += units[at].tokens; }
      }
      if (chars >= minChars || !parts.length) parts.push([start, to]);
      else parts.at(-1)[1] = to;
      for (const part of parts) offer(...part);
    }
    from = to;
  }
  return ranges;
}

// Neighbouring blocks of one tier can be merged into the next one.
export function blockRanges(view, tier) {
  const ranges = [];
  let run = [];
  const close = () => {
    if (run.length) ranges.push({ tier: tier + 1, startRef: blockRef(run[0].id), endRef: blockRef(run.at(-1).id), count: run.length,
      tokens: run.reduce((sum, block) => sum + block.summaryTokens, 0) });
    run = [];
  };
  for (const block of view.active) {
    if (block.tier !== tier) { close(); continue; }
    if (run.length && !mergeable(view, [...run, block])) close();
    run.push(block);
  }
  close();
  return ranges;
}
