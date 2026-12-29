// Opt-in reference check. The pinned release checkout and npm test stay independent
// of the unreleased upstream object. Only the kernel's nudge node is exercised.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('../', import.meta.url));
const upstream = path.join(root, 'upstream/billion-context');
const fixture = JSON.parse(readFileSync(path.join(root, 'test/fixtures/compression-policy.json'), 'utf8'));
assert.match(fixture.reference, /^[0-9a-f]{40}$/);

async function loadKernel(dir) {
  const git = args => execFileSync('git', ['-C', upstream, ...args], { maxBuffer: 16 * 1024 * 1024 });
  // Export just the sources from the local Git object. No fetch or checkout.
  const source = git(['archive', '--format=tar', fixture.reference, 'kernel/src']);
  execFileSync('tar', ['-xf', '-', '-C', dir], { input: source });
  const outfile = path.join(dir, 'reference.mjs');
  await build({
    stdin: { resolveDir: path.join(dir, 'kernel/src'), contents: [
      'export { createCore } from "./compress.ts";',
      'export { defaultConfig } from "./config.ts";',
      'export { createInitialState } from "./state.ts";',
    ].join('\n') },
    platform: 'node', target: 'node22', format: 'esm', bundle: true, outfile,
  });
  return import(pathToFileURL(outfile).href);
}

function verify(kernel, node, row) {
  const [messages, firstTier, secondTier] = row.pending;
  const config = kernel.defaultConfig(row.inputLimit ?? fixture.window, {
    bandBaseLimit: fixture.window, tiers: { enabled: row.tiers ?? true },
  });
  const state = kernel.createInitialState();
  Object.assign(state.nudge, {
    lastPerMessageNudgeTokens: row.baseline ?? 0,
    estimateHoldStreak: row.priorEstimates ?? 0,
    t1HarvestStall: row.stall ?? false,
  });
  // These samples start after recommendation. Each synthetic character is
  // worth one token, so policy expectations do not depend on a tokenizer.
  for (const [tier, tokens] of [[1, firstTier], [2, secondTier]]) {
    if (tokens) state.blocks.push({ blockId: 'b' + tier, tier, active: true,
      summary: '文'.repeat(tokens), effectiveMessageIds: [] });
  }
  const recommendedRanges = messages ? [{ startRef: 'm00001', endRef: 'm00002',
    tokens: messages, chars: row.chars ?? messages }] : [];
  const recommendation = { recommendedRanges, contextRanges: { protected: [] } };
  const source = row.source ?? 'usage';
  const { effects: { nudge } } = node.run({ messages: [], state, effects: { recommendation } }, {
    config, tokenCount: row.input, tokenCountSource: source, countTokens: text => text.length,
  });
  const b = nudge.breakdown;
  assert.equal(nudge.shouldInject, row.tier !== null, row.id);
  assert.equal(nudge.tier, row.tier, row.id);
  assert.deepEqual([b.pendingT1, b.pendingT2, b.pendingT3],
    [row.expectedP1 ?? messages, firstTier, secondTier], row.id);
  assert.equal(b.estimateHoldStreak, source === 'estimate' ? (row.priorEstimates ?? 0) + 1 : 0, row.id);
  if ('held' in row) assert.equal(b.pressureDeferredNoSample, Number(row.held), row.id);
  if ('emergency' in row) assert.equal(b.emergencyOverride, Number(row.emergency), row.id);
}

const dir = mkdtempSync(path.join(tmpdir(), 'candy-policy-'));
try {
  const kernel = await loadKernel(dir);
  const node = kernel.createCore().defaultNodes().find(n => n.name === 'nudge-inject');
  assert.ok(node, 'Missing upstream nudge-inject node');
  assert.ok(fixture.cases.length > 0);
  assert.equal(new Set(fixture.cases.map(row => row.id)).size, fixture.cases.length);
  for (const row of fixture.cases) verify(kernel, node, row);
  console.log('Verified %d nudge cases against %s', fixture.cases.length, fixture.reference);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
