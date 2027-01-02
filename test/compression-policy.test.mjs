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

test('C16 a lost answer skips the wait for growth and no other condition', () => {
  const policy = resolvePolicy({}, { trusted: 200000 }), cadence = { ...freshCadence(), baseline: 60000, shown: 60000, shownByTier: { 1: 60000, 2: 60000 } };
  const ask = (pending, extra) => { const { tier, reason } = decide(policy, cadence, { tokens: 62000, source: 'usage', pending: { 1: 0, 2: 0, 3: 0, ...pending }, ...extra }); return [tier, reason]; };
  assert.deepEqual(ask({ 1: 50000 }), [null, 'quiet']);
  assert.deepEqual(ask({ 1: 50000 }, { resume: 1 }), [1, 'interrupted']);
  assert.deepEqual(ask({ 1: 49999 }, { resume: 1 }), [null, 'quiet']);
  assert.deepEqual([ask({ 2: 75000 }, { resume: 2 }), ask({ 2: 74999 }, { resume: 2 })], [[2, 'interrupted'], [null, 'quiet']]);
  // Another tier does not stand in for the one that was answered.
  assert.deepEqual(ask({ 2: 75000 }, { resume: 1 }), [null, 'quiet']);
  // A normal reason comes first, and high usage keeps its own rules.
  assert.deepEqual(ask({ 1: 50000 }, { resume: 1, tokens: 82500 }), [1, 'growth']);
  assert.deepEqual(ask({ 1: 50000 }, { resume: 1, tokens: 150000, source: 'estimate' }), [null, 'waiting-for-usage']);
  assert.deepEqual(ask({ 1: 4999 }, { resume: 1, tokens: 150000 }), [null, 'nothing-worthwhile']);
});

test('beyond a known window small gains count and an estimate no longer waits', () => {
  const ask = (policy, tokens, pending, extra) => { const { tier, reason, overflow } = decide(policy, freshCadence(), { tokens, source: 'usage', pending: { 1: 0, 2: 0, 3: 0, ...pending }, ...extra }); return [tier, reason, overflow]; };
  const policy = resolvePolicy({}, { trusted: 200000 }), estimate = { source: 'estimate' };
  assert.deepEqual([policy.overflowBenefit, policy.overflowChars], [1000, 1000]);
  // One token below the window every earlier rule stands.
  assert.deepEqual(ask(policy, 199999, { 2: 3250 }), [null, 'nothing-worthwhile', false]);
  assert.deepEqual(ask(policy, 199999, { 1: 60000 }, estimate), [null, 'waiting-for-usage', false]);
  assert.deepEqual(ask(policy, 200000, { 2: 3250 }), [2, 'pressure', true]);
  assert.deepEqual(ask(policy, 200000, { 1: 60000 }, estimate), [1, 'pressure', true]);
  // What a summary costs itself is still no reason to ask.
  assert.deepEqual([ask(policy, 280000, { 1: 999 }), ask(policy, 280000, { 1: 1000 })], [[null, 'nothing-worthwhile', true], [1, 'pressure', true]]);
  // 200K is only assumed here, and the measured size disproves it.
  const unknown = resolvePolicy({}, {});
  assert.deepEqual(ask(unknown, 280000, { 2: 3250 }), [null, 'nothing-worthwhile', false]);
  assert.deepEqual(ask(unknown, 280000, { 1: 60000 }, estimate), [null, 'waiting-for-usage', false]);
  const tuned = resolvePolicy({ minCompressRangeChars: 900, minPressureBenefitTokens: 2000 }, { trusted: 200000 });
  assert.deepEqual([tuned.overflowChars, tuned.overflowBenefit], [180, 400]);
});
