import { createView, stillFoldable, toRanges } from './project.mjs';
import { countTokens } from './tokens.mjs';
import { carrierText } from './prompt.mjs';

// Materialize only live Bili summaries. A merged summary becomes a fresh
// local leaf over the original units, never a pointer into the old database.
export function adopt(source, history, policy, at) {
  const byItem = new Map(), seen = new Set(), blocks = [];
  for (const unit of history.units) {
    if (!byItem.has(unit.item)) byItem.set(unit.item, []);
    byItem.get(unit.item).push(unit);
  }
  const view = createView(history, [], policy);
  for (const { summary, topic, refs } of source) {
    if (!summary.trim() || summary.length > policy.maxSummary) return;
    const positions = [];
    for (const ref of refs) {
      const item = byItem.get(ref.item), unit = item?.[ref.index];
      if (!unit || item.length !== ref.size || unit.role !== ref.role || unit.kind !== ref.kind || seen.has(unit.seq)) return;
      seen.add(unit.seq);
      const index = unit.seq - 1;
      // Preserve local turn openings, instructions, recent messages and media.
      if (!view.cut.has(index) && !view.holes.has(index)) positions.push(index);
    }
    positions.sort((a,b) => a-b);
    if (!positions.length || !stillFoldable(view, positions)) return;
    const covered = toRanges(positions.map(i => i+1));
    const block = { id:0, tier:1, active:true, at, summary, topic:typeof topic==='string' ? topic.slice(0,120) : '',
      direct:covered, covered, children:[], messages:positions.length, summaryTokens:countTokens(summary),
      originalTokens:positions.reduce((n,i) => n+history.units[i].tokens,0) };
    blocks.push(block);
  }
  blocks.sort((a,b) => a.covered[0][0]-b.covered[0][0]);
  let last = 0;
  for (const [index,block] of blocks.entries()) {
    if (block.covered[0][0] <= last) return;
    last = block.covered.at(-1)[1];
    block.id = index+1;
    block.carrierTokens = countTokens(carrierText(block));
    if (block.carrierTokens >= block.originalTokens) return;
  }
  return blocks;
}
