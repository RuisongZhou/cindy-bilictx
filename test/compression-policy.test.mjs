import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { advance, afterFold, decide, effectiveTokens, freshCadence, resolvePolicy } from '../src/compression/policy.mjs';

const fixture = JSON.parse(fs.readFileSync(new URL('fixtures/compression-policy.json', import.meta.url), 'utf8'));

// The expectations are written by hand and were checked against the pinned
// upstream snapshot. This runs the local policy alone.
for (const row of fixture.cases) test('policy ' + row.id, () => {
  const [messages, first, second] = row.pending;
  const policy = resolvePolicy({ tiers: row.tiers }, { trusted: fixture.window, maxOutput: row.inputLimit && fixture.window - row.inputLimit });
  assert.equal(policy.limit, row.inputLimit ?? fixture.window);
  const cadence = { ...freshCadence(), baseline: row.baseline ?? 0, estimates: row.priorEstimates ?? 0, stalled: row.stall ?? false };
  const ranges = messages ? [{ tokens: messages, chars: row.chars ?? messages }] : [];
  const source = row.source ?? 'usage';
  const decision = decide(policy, cadence, { tokens: row.input, source, pending: { 1: effectiveTokens(ranges, policy.minChars), 2: first, 3: second, counts: { 2: first ? 1 : 0, 3: second ? 1 : 0 } } });
  assert.equal(decision.tier, row.tier);
  assert.deepEqual([decision.amount[1], decision.amount[2], decision.amount[3]], [row.expectedP1 ?? messages, first, second]);
  assert.equal(decision.estimates, source === 'estimate' ? (row.priorEstimates ?? 0) + 1 : 0);
  if ('held' in row) assert.equal(decision.held, row.held);
  if ('emergency' in row) assert.equal(decision.emergency, row.emergency);
});

test('a reminder rests until the context has grown again, and a drop lowers the reference', () => {
  const policy = resolvePolicy({}, { trusted: 200000 });
  const ask = (cadence, tokens) => decide(policy, cadence, { tokens, source: 'usage', pending: { 1: 60000, 2: 0, 3: 0 } });
  const first = ask(freshCadence(), 100000);
  assert.equal(first.tier, 1);
  let cadence = advance(freshCadence(), { tokens: 100000, decision: first, shown: true });
  assert.equal(ask(cadence, 122499).tier, null);
  assert.equal(ask(cadence, 122500).tier, 1);
  cadence = advance(cadence, { tokens: 60000, decision: ask(cadence, 60000), shown: false });
  assert.equal(ask(cadence, 82499).tier, null);
  assert.equal(ask(cadence, 82500).tier, 1);
});

// F08: the flag itself. P19 and P20 only read it.
test('folding less than half of an offer marks the message tier as stalled until a distillation', () => {
  const policy = resolvePolicy({}, { trusted: 200000 });
  const decision = decide(policy, freshCadence(), { tokens: 160000, source: 'usage', pending: { 1: 20000, 2: 0, 3: 0 } });
  const offered = advance(freshCadence(), { tokens: 160000, decision, shown: true });
  assert.equal(afterFold(offered, { tokens: 10000 }).stalled, false);
  const stalled = afterFold(offered, { tokens: 9999 });
  assert.equal(stalled.stalled, true);
  assert.equal(afterFold(stalled, { tokens: 0, distilled: true }).stalled, false);
});

test('explicit settings replace the defaults and the reported window', () => {
  assert.equal(resolvePolicy({}, {}).window, 200000);
  assert.equal(resolvePolicy({}, {}).windowKnown, false);
  assert.equal(resolvePolicy({ modelContextLimit: 300000 }, { trusted: 1000000 }).window, 300000);
  assert.equal(resolvePolicy({ modelContextLimit: '50%' }, { trusted: 1000000 }).window, 500000);
  assert.equal(resolvePolicy({ outputHeadroomMaxPct: '10%' }, { trusted: 200000, maxOutput: 64000 }).limit, 180000);
  const tuned = resolvePolicy({ nudgeGrowthTokens: 1000, maxContextLimit: '60%', minCompressRange: 700, tiers: false, turnAligned: true }, { trusted: 200000 });
  assert.deepEqual([tuned.growth, tuned.growthFloor, tuned.high, tuned.minChars, tuned.tiers, tuned.turnAligned], [1000, 20000, 0.6, 700, false, true]);
  assert.equal(resolvePolicy({ minCompressRangeChars: 900, minCompressRange: 700 }).minChars, 900);
});
