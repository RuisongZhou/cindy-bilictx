/*! Reminder thresholds and tier arbitration follow the documented behaviour of
 *  billion-context / acp-kernel (https://github.com/ranxianglei/billion-context,
 *  commit 8faf5d9ba6f651ca534fa37c7ebbd86aaf077224), MIT License,
 *  Copyright (c) 2026 ranxianglei. This is a separate implementation. */
import { digest } from './tokens.mjs';

export const policyVersion = 1;
const assumedWindow = 200000;
const ratio = (value, fallback) => value === undefined ? fallback
  : typeof value === 'number' ? value : value.trim().endsWith('%') ? parseFloat(value) / 100 : Number(value);
const positive = value => Number.isFinite(value) && value > 0;

// `trusted` is the window Cindy reports for this model, `maxOutput` the reply
// size this request reserves. Percentages use the full window, token budgets
// use what is left for input.
export function resolvePolicy(settings = {}, { trusted, maxOutput } = {}) {
  const native = positive(trusted) ? trusted : undefined;
  const configured = settings.modelContextLimit;
  const explicit = typeof configured === 'number' ? configured
    : configured === undefined ? undefined : Math.floor((native ?? assumedWindow) * ratio(configured));
  const window = positive(explicit) ? Math.floor(explicit) : native ?? assumedWindow;
  const headroom = Math.min(1, ratio(settings.outputHeadroomMaxPct, 0.25));
  const reserved = positive(maxOutput) && maxOutput < window ? Math.min(maxOutput, headroom * window) : 0;
  const limit = Math.max(1, window - reserved);
  const growth = settings.nudgeGrowthTokens > 0 ? settings.nudgeGrowthTokens : Math.min(50000, Math.max(50000, Math.round(limit * 0.05)));
  return {
    window, limit, windowKnown: native !== undefined || typeof configured === 'number',
    high: ratio(settings.maxContextLimit, 0.75), emergency: ratio(settings.emergencyThresholdPercent, 0.95), firstSight: 0.45,
    growth, growthFloor: Math.max(20000, 0.45 * growth), tierThresholds: { 1: growth, 2: Math.round(1.5 * growth), 3: Math.round(1.5 * growth) },
    minBenefit: settings.minPressureBenefitTokens ?? Math.max(5000, Math.round(limit * 0.01)),
    // Beyond the window a small gain is better than none. A fifth still leaves
    // more than a summary and its frame cost, so no fold is asked for in vain.
    overflowBenefit: Math.ceil((settings.minPressureBenefitTokens ?? Math.max(5000, Math.round(limit * 0.01))) / 5),
    overflowChars: Math.ceil((settings.minCompressRangeChars ?? settings.minCompressRange ?? 5000) / 5),
    holdRounds: Math.floor(settings.maxEstimateHoldRounds ?? 2), requireSample: settings.requireUsageSampleForPressure !== false,
    tiers: settings.tiers !== false, tierCounts: { 2: 1000, 3: 2000 },
    minChars: settings.minCompressRangeChars ?? settings.minCompressRange ?? 5000,
    minSummary: settings.minSummaryLength ?? 50, maxSummary: settings.maxSummaryLength ?? 20000,
    recentMessages: settings.preserveRecentMessages ?? 3, recentTokens: settings.preserveRecentTokens ?? 5000,
    turnAligned: settings.turnAligned === true,
    injectTool: settings.injectTool !== false, injectNudge: settings.injectNudge !== false,
    requireNudge: settings.requireNudge === true, requireRecommendation: settings.requireRecommendation === true,
    remainder: settings.postComPressTail === true,
    version: digest(JSON.stringify([policyVersion, Object.entries(settings).sort()])).slice(0, 16),
  };
}

// One signal for offering, counting and accepting small ranges. An assumed
// window proves nothing: the model may simply have a larger one.
export const overflows = (policy, tokens) => policy.windowKnown && tokens >= policy.window;

export const freshCadence = () => ({ baseline: 0, shown: 0, shownByTier: {}, estimates: 0, stalled: false });

// Raw messages only count once their text reaches the minimum that a fold needs.
export const effectiveTokens = (ranges, minChars) =>
  ranges.reduce((sum, range) => sum + ((range.chars ?? 0) >= minChars ? range.tokens : 0), 0);

// Picks at most one tier to ask for. `pending` holds the foldable tokens and
// block counts of each tier, `source` tells a measured size from an estimate.
// `resume` is the tier of a notice whose answer was lost before it was applied.
export function decide(policy, cadence, { tokens, source, pending, resume }) {
  const usage = tokens / policy.window;
  const overflow = overflows(policy, tokens), minBenefit = overflow ? policy.overflowBenefit : policy.minBenefit;
  const emergency = overflow || usage >= policy.emergency;
  const pressure = emergency || usage >= policy.high;
  const estimates = source === 'estimate' ? cadence.estimates + 1 : 0;
  const held = pressure && source === 'estimate' && policy.requireSample && estimates <= policy.holdRounds && !overflow;
  const amount = { 1: pending[1], 2: pending[2], 3: pending[3] };
  const largest = Math.max(amount[1], amount[2], amount[3]);
  const reference = cadence.shown || cadence.baseline || tokens;
  const grown = tokens - reference >= policy.growthFloor;
  const firstSight = !cadence.shown && !cadence.baseline && usage >= policy.firstSight && largest >= policy.growth;
  const stalled = policy.tiers && cadence.stalled;
  const rested = tier => !cadence.shownByTier[tier] || tokens - cadence.shownByTier[tier] >= policy.growthFloor;
  const massive = tier => amount[tier] >= policy.tierThresholds[tier];
  const crowded = tier => (pending.counts?.[tier] ?? 0) >= policy.tierCounts[tier];

  let tier = null, reason = 'growth';
  if (pressure) {
    reason = held ? 'waiting-for-usage' : 'pressure';
    const skipMessages = stalled && Math.max(amount[2], amount[3]) >= minBenefit;
    let best = null;
    for (const candidate of policy.tiers ? [1, 2, 3] : [1])
      if (!(candidate === 1 && skipMessages) && amount[candidate] > (best ? amount[best] : 0)) best = candidate;
    if (best && amount[best] >= minBenefit) { if (!held) tier = best; } else reason = 'nothing-worthwhile';
  } else if (grown || firstSight) {
    if (stalled && massive(3) && amount[3] > amount[2] && rested(3)) tier = 3;
    else if (stalled && massive(2) && rested(2)) tier = 2;
    else if (massive(1)) tier = 1;
    else if (policy.tiers && (crowded(2) || (massive(2) && amount[2] > amount[1]))) { if (rested(2)) tier = 2; }
    else if (policy.tiers && (crowded(3) || (massive(3) && amount[3] > amount[2] && amount[3] > amount[1]))) { if (rested(3)) tier = 3; }
  }
  // Just below the limit, standing summaries are the part that still shrinks.
  if (tier === null && !pressure && policy.tiers && usage >= policy.high - 0.05) {
    const half = Math.round(policy.tierThresholds[1] / 2);
    if (amount[3] >= half && amount[3] >= amount[2]) tier = 3;
    else if (amount[2] >= half) tier = 2;
    if (tier) reason = 'distill-early';
  }
  // Asking again skips the wait for new growth and nothing else. Under pressure
  // the rules above do not wait for growth, so what they decide stands.
  if (tier === null && !pressure && resume && (massive(resume) || crowded(resume))) {
    tier = resume;
    reason = 'interrupted';
  }
  return { tier, reason: tier || pressure ? reason : 'quiet', overflow, emergency, pressure, held, usage, estimates, amount };
}

// Reference points only move down with the context, so growth is always
// measured from the latest low.
export function advance(cadence, { tokens, decision, shown }) {
  const lower = value => value ? Math.min(value, tokens) : value;
  const next = { ...cadence, estimates: decision.estimates, baseline: cadence.baseline ? lower(cadence.baseline) : tokens,
    shown: lower(cadence.shown), shownByTier: Object.fromEntries(Object.entries(cadence.shownByTier).map(([tier, at]) => [tier, lower(at)])) };
  if (shown) {
    next.shown = tokens;
    next.shownByTier[decision.tier] = tokens;
    if (decision.tier === 1) next.offered = decision.amount[1];
  }
  return next;
}

// A fold restarts the cadence. If it took less than half of what was offered,
// folding messages is not keeping up and existing summaries get their turn.
export function afterFold(cadence, { tokens, distilled }) {
  const next = { ...freshCadence(), estimates: cadence.estimates, stalled: cadence.stalled };
  if (distilled) next.stalled = false;
  else if (cadence.offered > 0) next.stalled = tokens < 0.5 * cadence.offered;
  return next;
}
