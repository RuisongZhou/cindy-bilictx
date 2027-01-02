import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { countTokens } from '../src/compression/tokens.mjs';
import { carrierText } from '../src/compression/prompt.mjs';
import { parseSubmission } from '../src/compression/submission.mjs';
import { createEngine } from '../src/compression/engine.mjs';
import { openStore } from '../src/compression/store.mjs';
import { asks, call, constraint, entry, filler, formats, gatewayName, growth, guide, itemsOf, logChat, logEntries, loginChat, loginSummary, openEngine, opening, outcomeOf, result, say, tailSteps, toRequest, user } from './compression-fixtures.mjs';

const format = 'anthropic';
const chat = steps => toRequest(format, steps);
const more = [...loginChat, say('Written'), user('Go on')];
const later = [...more, say('Going on'), user('And then')];
const count = (request, text) => JSON.stringify(request).split(text).length - 1;
const temporary = t => { const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'candy-local-')); t.after(() => fs.rmSync(directory, { recursive: true, force: true })); return path.join(directory, 'v1/state.sqlite'); };
// The offered chat, one submission, and the reply to the request carrying it.
function submit(entries, { steps = loginChat, next = more, settings = { turnAligned: true }, before } = {}) {
  const host = openEngine({ settings });
  const first = host.send(chat(steps), { format });
  before?.(host, first);
  const second = host.send(chat(next), { format, pending: host.offer(first, entries) });
  return { host, first, second, outcome: outcomeOf(second) };
}

test('F01 one summary replaces the work, the constraint stays, and nothing is folded twice', () => {
  const request = chat(more), before = JSON.stringify(request);
  const { host, second, outcome } = submit([entry('m00002', 'm00008', loginSummary)]);
  assert.deepEqual(outcome, { outcome: 'applied', blocksCreated: 1, rejected: [] });
  for (const reply of [second, host.send(chat(later), { format })]) {
    assert.equal(count(reply.request, '[Folded section b1 '), 1);
    assert.equal(count(reply.request, loginSummary), 1);
    assert.equal(count(reply.request, 'ERR_A_4711') + count(reply.request, 'ERR_B_9235'), 0);
    assert.equal(count(reply.request, constraint), 1);
    assert.equal(reply.blocks, 1);
  }
  const texts = second.request.messages.map(message => JSON.stringify(message.content));
  const position = text => texts.findIndex(value => value.includes(text));
  assert.deepEqual([position('登录一直失败'), position('Folded section'), position(constraint), position('整理发布说明')], [0, 1, 2, 3]);
  assert.equal(JSON.stringify(request), before);
  assert.deepEqual(host.store.current('scope-anthropic').blocks.map(block => [block.covered, block.tier, block.messages]), [[[[2, 4], [6, 8]], 1, 6]]);
  host.close();
});

test('F02 length limits are checked for the whole batch before anything changes', () => {
  const pad = length => 'x'.repeat(length);
  const cases = [
    [[pad(49)], 'summary-too-short'], [[pad(50)], null], [[pad(20000)], null], [[pad(20001)], 'summary-too-long'],
    [[pad(20), pad(30)], null], [['', pad(50)], 'empty-summary'], [[pad(50), pad(20001)], 'summary-too-long'],
  ];
  const long = [user('Start'), say(filler('one', 90000)), user('Second'), say(filler('two', 90000)), user('Third'), ...tailSteps];
  for (const [summaries, reason] of cases) {
    const ranges = [['m00002', 'm00002'], ['m00004', 'm00004']];
    const { host, outcome } = submit(summaries.map((text, index) => entry(...ranges[index], text)), { steps: long, next: [...long, say('ok'), user('next')] });
    assert.equal(outcome.outcome, reason ? 'refused' : 'applied', JSON.stringify(outcome));
    if (reason) assert.equal(outcome.rejected[0].reason, reason);
    assert.equal(host.store.current('scope-anthropic').blocks.length, reason ? 0 : summaries.length);
    host.close();
  }
});

test('F03 valid ranges survive an invalid neighbour, and no range is stretched to fit', () => {
  const work = (label, id) => [user('Task ' + label), call(id), result(id, filler(label, 8000)), say('Done ' + label)];
  const steps = [...work('one', 'a'), ...work('two', 'b'), ...work('three', 'c'), user('Now'), ...tailSteps];
  const next = [...steps, say('ok'), user('next')];
  const text = label => `Summary of ${label}: the log was read and the result recorded for the next step.`;
  const run = entries => { const { host, outcome } = submit(entries, { steps, next }); const covered = host.store.current('scope-anthropic').blocks.map(block => block.covered); host.close(); return { outcome, covered, reasons: outcome.rejected.map(item => item.reason) }; };

  const partial = run([entry('m00002', 'm00004', text('one')), entry('m00021', 'm00021', text('recent'))]);
  assert.deepEqual([partial.outcome.outcome, partial.covered, partial.reasons], ['partial', [[[2, 4]]], ['protected']]);
  const overlap = run([entry('m00002', 'm00004', text('one')), entry('m00003', 'm00004', text('again'))]);
  assert.deepEqual([overlap.outcome.outcome, overlap.covered, overlap.reasons], ['partial', [[[2, 4]]], ['overlap']]);
  for (const [from, to, reason] of [['m00004', 'm00002', 'reversed'], ['m00002', 'm00999', 'unknown-ref'], ['m00002', 'b1', 'mixed-refs'], ['b1', 'b1', 'unknown-ref'], ['m2x', 'm00004', 'unknown-ref'], ['m00002', 'm00008', 'crosses-boundary']]) {
    const refused = run([entry(from, to, text('x'))]);
    assert.deepEqual([refused.outcome.outcome, refused.covered, refused.reasons], ['refused', [], [reason]], from + to);
  }

  // Folding what is already folded changes nothing, and half of it is refused.
  const { host, second } = submit([entry('m00002', 'm00004', text('one'))], { steps, next });
  const again = (entries, grown) => host.send(chat(grown), { format, pending: host.offer(host.latest ?? second, entries) });
  const repeated = again([entry('m00002', 'm00004', text('repeat'))], [...next, say('3'), user('4')]);
  assert.equal(outcomeOf(repeated).outcome, 'noop');
  host.latest = repeated;
  const half = again([entry('m00003', 'm00007', text('half'))], [...next, say('3'), user('4'), say('5'), user('6')]);
  assert.deepEqual(outcomeOf(half).rejected.map(item => item.reason), ['overlaps-block']);
  assert.equal(host.store.current('scope-anthropic').blocks.length, 1);
  host.close();
});

test('F04 four sections become two and then one, with every source message exactly once', () => {
  const steps = [user('Start')];
  for (const label of ['one', 'two', 'three', 'four']) steps.push(call(label), result(label, `RAW_${label} ` + filler(label, 9000)), user(constraint + label), say(`Result ${label} ` + filler(label, 3000)));
  steps.push(user('Now'), ...tailSteps);
  const host = openEngine({ settings: { turnAligned: true } });
  let grown = steps, latest = host.send(chat(grown), { format });
  const apply = entries => {
    grown = [...grown, say('ok ' + grown.length), user('next ' + grown.length)];
    const pending = host.offer(latest, entries);
    latest = host.send(chat(grown), { format, pending });
    return outcomeOf(latest);
  };
  const text = label => (`${label}: the logs were read, the outcome was recorded and the open objective stays with m00001. `).repeat(6);
  const spans = [[2, 5], [6, 9], [10, 13], [14, 17]].map(([from, to], index) => entry('m000' + String(from).padStart(2, '0'), 'm000' + String(to).padStart(2, '0'), text('part ' + index)));
  assert.equal(apply(spans).blocksCreated, 4);
  assert.deepEqual(latest.ranges.filter(range => range.tier === 2).map(range => [range.startRef, range.endRef]), [['b1', 'b4']]);
  const short = label => `${label}: both logs were read and recorded, objective m00001 is open.`;
  assert.equal(apply([entry('b1', 'b2', short('first half')), entry('b3', 'b4', short('second half'))]).blocksCreated, 2);
  assert.deepEqual(outcomeOf(host.send(chat([...grown, say('x'), user('y')]), { format, pending: host.offer(latest, [entry('b5', 'b1', short('bad'))]) })).rejected[0].reason, 'already-folded');
  latest = host.send(chat(grown = [...grown, say('x'), user('y'), say('z'), user('w')]), { format });
  assert.equal(apply([entry('b5', 'b6', 'Four logs read and recorded, objective m00001 is open.')]).blocksCreated, 1);

  const blocks = host.store.current('scope-anthropic').blocks;
  assert.deepEqual(blocks.map(block => [block.id, block.tier, block.active, block.children]), [[1, 1, false, []], [2, 1, false, []], [3, 1, false, []], [4, 1, false, []], [5, 2, false, [1, 2]], [6, 2, false, [3, 4]], [7, 3, true, [5, 6]]]);
  // The four additions in between were never covered.
  assert.deepEqual(blocks.at(-1).covered, [[2, 3], [5, 7], [9, 11], [13, 15], [17, 17]]);
  assert.equal(count(latest.request, '[Folded section b'), 1);
  for (const label of ['one', 'two', 'three', 'four']) assert.equal(count(latest.request, constraint + label), 1);
  let restored = '', offset = 0;
  while (offset !== undefined) { const page = host.read(latest, format, 'decompress', { blockId: 'b7', offset }); restored += page.text; offset = page.nextOffset; }
  for (const step of steps.slice(1, 17)) if (step.text && !step.text.startsWith(constraint)) assert.equal(restored.split(step.text).length, 2);
  assert(!restored.includes(constraint));
  // Three tiers are the end. The final one is not offered again.
  assert(!latest.ranges.some(range => range.startRef === 'b7'));
  assert.equal(apply([entry('b7', 'b7', 'Even shorter than before, objective m00001 is still open.')]).rejected[0].reason, 'final-tier');
  host.close();
});

test('F05 a summary has to be smaller than what it replaces, including its frame', () => {
  const steps = [user('Start'), say('k'.repeat(4000)), user('Next'), ...tailSteps], next = [...steps, say('ok'), user('next')];
  const frame = summary => countTokens(carrierText({ id: 1, tier: 1, covered: [[2, 2]], children: [], topic: '', summary }));
  let summary = 'y'.repeat(60);
  while (frame(summary) < 1000) summary += 'y';
  assert.equal(frame(summary), 1000);
  const settings = { minCompressRangeChars: 1000 };
  for (const [text, expected] of [[summary, 'refused'], [summary + 'y'.repeat(8), 'refused'], [summary.slice(0, -8), 'applied']]) {
    const { host, second, outcome } = submit([entry('m00002', 'm00002', text)], { steps, next, settings });
    assert.equal(outcome.outcome, expected, String(text.length));
    if (expected === 'refused') assert.equal(outcome.rejected[0].reason, 'no-benefit');
    assert.equal(count(second.request, 'k'.repeat(4000)), expected === 'refused' ? 1 : 0);
    host.close();
  }
});

test('F06 search and restore keep the exact text across pages and a restart', t => {
  const file = temporary(t);
  const emoji = '😀'.repeat(7000), literal = '<acp>m00042</acp> typed by the user';
  const steps = [user('Start'), user(literal + ' ' + filler('note', 900)), call('a'), result('a', 'NEEDLE_77 ' + emoji), say('Read'), user('Next'), ...tailSteps], next = [...steps, say('ok'), user('next')];
  let host = openEngine({ file });
  const first = host.send(chat(steps), { format });
  const folded = host.send(chat(next), { format, pending: host.offer(first, [entry('m00002', 'm00005', 'A note and one log were read. The summary keyword is ZEBRA. Continue with the next request.')]) });
  assert.equal(folded.blocks, 1);
  const pages = () => {
    let text = '', offset = 0;
    while (offset !== undefined) {
      const page = host.read(folded, format, 'decompress', { blockId: 'b1', offset });
      assert(page.text.isWellFormed() && page.text.length <= 10000 && (page.nextOffset === undefined || page.nextOffset > offset));
      text += page.text; offset = page.nextOffset;
    }
    return text;
  };
  const before = pages();
  assert(before.includes(emoji) && before.includes(literal));
  const { blocks } = host.store.current('scope-anthropic');
  host.close();
  host = openEngine({ file });
  assert.equal(pages(), before);
  assert.match(host.read(folded, format, 'search_context', { query: 'needle_77', limit: 5 }).text, /b1 \[m00004 · bash result\] NEEDLE_77/);
  assert.match(host.read(folded, format, 'search_context', { query: 'zebra', limit: 5 }).text, /b1 \(tier 1/);
  assert(host.read(folded, format, 'search_context', { query: '😀', limit: 10 }).text.length <= 8000);
  assert.match(host.read(folded, format, 'search_context', { query: 'absent', limit: 5 }).text, /No folded section/);
  const found = host.read(folded, format, 'decompress', { blockId: 'b1', find: 'Read' });
  assert(found.text.includes('Read'));
  assert.equal(host.read(folded, format, 'decompress', { blockId: 'b9' }).status, 'not-found');
  assert.deepEqual(host.store.current('scope-anthropic').blocks, blocks);
  assert.equal(host.send(chat(next), { format }).blocks, 1);
  host.close();
});

test('F08 a small answer to a large offer lets the summaries go first next time', () => {
  const steps = [user('Start')];
  for (let index = 0; index < 30; index++) steps.push(say(`Part ${index} ` + filler('part', 24000)), user('Go ' + index));
  const host = openEngine();
  const first = host.send(chat(steps), { format, trusted: 300000 });
  assert.equal(first.nudgeOutcome, 'injected');
  const reply = host.send(chat([...steps, say('ok'), user('next')]), { format, trusted: 300000, pending: host.offer(first, [entry('m00002', 'm00003', 'Only the first part was summarized here, the others were left alone.')]) });
  assert.equal(outcomeOf(reply).outcome, 'applied');
  assert.equal(host.store.current('scope-anthropic').cadence.stalled, true);
  host.close();
});

test('C04 an unconfirmed fold leaves no trace, a confirmed one survives a lost answer and a restart', t => {
  const file = temporary(t);
  let host = openEngine({ file });
  const first = host.send(chat(loginChat), { format });
  const pending = host.offer(first, [entry('m00002', 'm00008', loginSummary)]);
  host.prepare(chat(more), { format, pending });
  host.close();
  host = openEngine({ file });
  assert.equal(host.store.current('scope-anthropic').blocks.length, 0);
  // The earlier offer died with its process.
  const stale = host.send(chat(more), { format, pending });
  assert.deepEqual([stale.blocks, outcomeOf(stale).rejected[0].reason], [0, 'stale-view']);
  const folded = host.prepare(chat(later), { format, pending: host.offer(stale, [entry('m00002', 'm00008', loginSummary)]) });
  const answer = host.confirm(folded);
  assert.deepEqual([answer.state, answer.blocksCreated], ['committed', 1]);
  host.close();
  host = openEngine({ file });
  const repeated = host.confirm(folded);
  assert.deepEqual([repeated.state, repeated.repeated, repeated.revision, repeated.blocksCreated], ['committed', true, answer.revision, 1]);
  assert.equal(host.engine.confirm({ requestId: folded.usageRequestId, token: 'forged' }).state, 'unknown');
  assert.equal(host.send(chat(later), { format }).blocks, 1);
  assert.equal(host.store.current('scope-anthropic').blocks.length, 1);
  host.close();
});

test('C05 of two writers with one starting point only the first can publish', t => {
  const file = temporary(t);
  const one = openEngine({ file }), two = openEngine({ file });
  const base = one.send(chat(loginChat), { format });
  const drafts = [one, two].map(host => host.prepare(chat(more), { format }));
  assert.equal(one.confirm(drafts[0]).state, 'committed');
  assert.throws(() => two.confirm(drafts[1]), { code: 'stale' });
  assert.equal(two.store.current('scope-anthropic').revision, base.view.revision + 1);
  assert.equal(one.confirm(drafts[0]).repeated, true);
  assert.equal(one.store.current('scope-anthropic').revision, base.view.revision + 1);
  one.close(); two.close();
});

test('C05b an undecided draft holds back the next request, an expired one is discarded', () => {
  let time = 1_000_000;
  const host = openEngine({ now: () => time });
  const draft = host.prepare(chat(loginChat), { format });
  assert.equal(host.prepare(chat(more), { format }).state, 'draft-pending');
  time += 5000;
  assert.equal(host.prepare(chat(more), { format }).state, 'prepared');
  assert.equal(host.confirm(draft).state, 'unknown');
  host.close();
});

for (const step of ['originals', 'blocks', 'revision']) test('C06 a transaction that fails at ' + step + ' leaves the complete earlier state', t => {
  const file = temporary(t);
  let failing = false;
  let host = openEngine({ file, onStep: name => { if (failing && name === step) throw Error('synthetic failure'); } });
  const text = label => (label + ' was read and recorded. ').repeat(12);
  let grown = [user('Start'), say(filler('one', 9000)), user('Two'), say(filler('two', 9000)), user('Three'), ...tailSteps];
  let latest = host.send(chat(grown), { format });
  const next = entries => { grown = [...grown, say('ok'), user('next ' + grown.length)]; return host.prepare(chat(grown), { format, pending: host.offer(latest, entries) }); };
  latest = next([entry('m00002', 'm00002', text('one')), entry('m00004', 'm00004', text('two'))]);
  host.confirm(latest);
  const before = host.store.current('scope-anthropic');
  const distilled = next([entry('b1', 'b2', 'Both parts were read and recorded, nothing is left open.')]);
  assert.equal(outcomeOf(distilled).blocksCreated, 1);
  failing = true;
  assert.throws(() => host.confirm(distilled), /synthetic failure/);
  failing = false;
  assert.deepEqual(host.store.current('scope-anthropic'), before);
  host.close();
  host = openEngine({ file });
  assert.deepEqual(host.store.current('scope-anthropic'), before);
  const reply = host.send(chat(grown), { format });
  assert.equal(reply.blocks, 2);
  assert.match(host.read(reply, format, 'decompress', { blockId: 'b2' }).text, /two generated material/);
  host.close();
});

test('C06b missing or changed original text takes the history out of use', t => {
  const file = temporary(t);
  for (const [damage, during] of [["DELETE FROM originals WHERE seq = 3", 'open'], ["UPDATE originals SET text = 'other' WHERE seq = 3", 'read']]) {
    fs.rmSync(path.dirname(file), { recursive: true, force: true });
    let host = openEngine({ file });
    const first = host.send(chat(loginChat), { format });
    const folded = host.send(chat(more), { format, pending: host.offer(first, [entry('m00002', 'm00008', loginSummary)]) });
    host.close();
    const db = new DatabaseSync(file);
    db.exec(damage);
    db.close();
    host = openEngine({ file });
    if (during === 'open') assert.throws(() => host.prepare(chat(later), { format }), { code: 'integrity' });
    else assert.throws(() => host.read(folded, format, 'decompress', { blockId: 'b1' }), { code: 'integrity' });
    // A later request starts afresh and sends everything.
    const fresh = host.send(chat(later), { format });
    assert.notEqual(fresh.nativeSessionId, folded.nativeSessionId);
    assert.equal(count(fresh.request, 'ERR_A_4711'), 1);
    host.close();
  }
  assert.throws(() => openStore({ DatabaseSync, file, lineage: 'another account' }), { code: 'integrity' });
  fs.writeFileSync(file, 'not a database');
  for (const suffix of ['-wal', '-shm']) fs.rmSync(file + suffix, { force: true });
  assert.throws(() => openStore({ DatabaseSync, file, lineage: 'fixture' }), { code: 'integrity' });
});

test('an edited or shortened history starts over, and the same prefix finds its folds again', () => {
  const { host, second } = submit([entry('m00002', 'm00008', loginSummary)]);
  const pending = host.offer(second, [entry('m00010', 'm00010', 'This summary belongs to a history that no longer exists here.')]);
  const edited = structuredClone(chat(later));
  edited.messages[1].content[1].input.command = 'edited';
  const other = host.send(edited, { format, pending });
  assert.deepEqual([other.blocks, outcomeOf(other).outcome, outcomeOf(other).rejected[0].reason], [0, 'refused', 'stale-view']);
  assert.notEqual(other.nativeSessionId, second.nativeSessionId);
  assert.throws(() => host.read(second, format, 'decompress', { blockId: 'b1' }), { code: 'stale' });
  assert.equal(host.send(chat(loginChat.slice(0, 5)), { format }).blocks, 0);
  assert.equal(host.send(chat(later), { format }).nativeSessionId, second.nativeSessionId);
  host.close();
});

test('a paused conversation keeps its folds beside others, until they are old and unused', t => {
  let time = 1_800_000_000_000;
  const file = temporary(t), host = openEngine({ file, settings: { turnAligned: true }, now: () => time });
  const first = host.send(chat(loginChat), { format });
  host.send(chat(more), { format, pending: host.offer(first, [entry('m00002', 'm00008', loginSummary)]) });
  // Subagents of one chat send histories of their own.
  const side = index => { time += 1000; return host.send(chat([user('Side task ' + index), ...tailSteps]), { format }); };
  for (let index = 0; index < 6; index++) assert.equal(side(index).blocks, 0);
  assert.equal(host.send(chat(later), { format }).blocks, 1);
  time += 8 * 24 * 3600 * 1000;
  for (let index = 6; index < 11; index++) side(index);
  const fresh = host.send(chat(later), { format });
  assert.equal(fresh.blocks, 0);
  assert.equal(count(fresh.request, 'ERR_A_4711'), 1);
  assert.equal(host.engine.overview().sessions, 13, 'counts outlive the cleared text');
  host.close();
});

test('submissions are read as data in each documented form and rejected otherwise', () => {
  const plain = [{ startId: 'm00002', endId: 'm00008', summary: 'text', topic: 'Login' }];
  const refs = value => parseSubmission(value)?.map(item => [item.startRef, item.endRef, item.summary, item.topic]);
  const expected = [['m00002', 'm00008', 'text', 'Login']];
  for (const value of [JSON.stringify(plain), JSON.stringify([{ startRef: 'm00002', endRef: 'm00008', summary: 'text', topic: 'Login' }]), JSON.stringify({ content: plain }), JSON.stringify({ content: JSON.stringify(plain) }),
    JSON.stringify(plain[0]), JSON.stringify(JSON.stringify(plain)), '```json\n' + JSON.stringify(plain) + '\n```', 'm00002–m00008 Login\ntext', '## m00002..m00008: Login\ntext\n']) assert.deepEqual(refs(value), expected, value);
  assert.deepEqual(refs('m00002-m00004 One\nfirst\nm00006 – m00008\nsecond, see m00005'), [['m00002', 'm00004', 'first', 'One'], ['m00006', 'm00008', 'second, see m00005', '']]);
  for (const value of ['', '[]', 'no ranges here', '[{"startId":"m1"}]', '[{"startId":1,"endId":2,"summary":"x"}]', '{"startId":', 'text(await tools.x({}))', '[1]']) assert.equal(refs(value), undefined, value);
});

test('measured usage settles once and only for its own request', () => {
  const { host, first, second } = submit([entry('m00002', 'm00008', loginSummary)]);
  const settle = (reply, receipt, counts = { input: 900, cached: 2100, created: 0, output: 50 }, price = { input: 3, cacheRead: 0.3, output: 15 }) =>
    host.engine.settle({ binding: reply.nativeSessionId, requestId: reply.usageRequestId, receipt, counts, price });
  assert.equal(settle(first, 'old'), false);
  assert.equal(host.engine.overview().receipts, 0);
  assert.equal('net' in host.engine.overview(), false);
  assert.equal(settle(second, 'one'), true);
  assert.equal(settle(second, 'one'), false);
  assert.equal(settle(second, 'two'), false);
  const [block] = host.store.current('scope-anthropic').blocks, once = host.engine.overview();
  assert.equal(once.gross, block.originalTokens - block.carrierTokens);
  assert(once.replay <= 900 && once.replay > 0);
  assert.equal(once.net, once.gross - once.replay - block.summaryTokens);
  assert(Math.abs(once.savedUsd - once.gross * 0.3e-6) < 1e-12);
  assert(Math.abs(once.spentUsd - (once.replay * 2.7 + block.summaryTokens * 15) / 1e6) < 1e-12);

  // The next request is judged by the measured size, and rebuilding is not
  // charged again.
  const third = host.send(chat(later), { format });
  assert.equal(third.context.measured, true);
  assert.equal(host.send(chat(later), { format, route: 'other model' }).context.measured, false);
  const fourth = host.send(chat(later), { format });
  assert.equal(settle(fourth, 'three', undefined, null), true);
  const twice = host.engine.overview();
  assert.deepEqual([twice.receipts, twice.priced, twice.replay, twice.summaries, 'savedUsd' in twice], [2, 1, once.replay, once.summaries, false]);
  assert.equal(settle(host.send(chat(later), { format }), 'bad', { input: -1, cached: 0, created: 0, output: 0 }), false);
  host.close();
});

test('H06b a tool input named cache_control is part of the history', () => {
  const host = openEngine({ settings: { turnAligned: true } });
  try {
    const request = chat(loginChat);
    request.messages[1].content[1].input.cache_control = { value: 1 };
    const first = host.send(request, { format });
    const edited = chat(more);
    edited.messages[1].content[1].input.cache_control = { value: 2 };
    const changed = host.send(edited, { format, pending: host.offer(first, [entry('m2', 'm8', loginSummary)]) });
    assert.equal(outcomeOf(changed).rejected[0].reason, 'stale-view');
    assert.equal(changed.blocks, 0);
    assert.equal(count(changed.request, 'ERR_A_4711'), 1);
  } finally { host.close(); }
});

test('C05c a different conversation cannot consume or replay a confirmation', () => {
  const host = openEngine();
  try {
    const draft = host.prepare(chat(loginChat), { format });
    const other = () => host.engine.confirm({ requestId: draft.usageRequestId, token: draft.confirm, scopes: ['other'] });
    assert.throws(other, { code: 'stale' });
    assert.equal(host.confirm(draft).state, 'committed');
    assert.throws(other, { code: 'stale' });
    assert.equal(host.confirm(draft).repeated, true);
  } finally { host.close(); }
});

test('C06c a restarted engine detects corruption before rendering old folds', t => {
  for (const change of ["UPDATE originals SET text = 'different' WHERE seq = 3",
    "UPDATE blocks SET covered = '[[2,999999999]]'", 'UPDATE blocks SET active = 0']) {
    const file = temporary(t), host = openEngine({ file });
    const first = host.send(chat(loginChat), { format });
    assert.equal(host.send(chat(more), { format, pending: host.offer(first, [entry('m2', 'm8', loginSummary)]) }).blocks, 1);
    host.close();
    const db = new DatabaseSync(file);
    db.exec(change);
    db.close();
    const next = openEngine({ file });
    try { assert.throws(() => next.prepare(chat(later), { format }), { code: 'integrity' }); }
    finally { next.close(); }
  }
});

test('F05b an extra reminder can erase the entire benefit of a fold', () => {
  const steps = [user('Start'), say('k'.repeat(4000)), user('Next'), say('s'.repeat(6000)), user('Then'), ...tailSteps];
  const block = { id: 1, tier: 1, covered: [[2, 2]], children: [], topic: '', summary: '' };
  const summary = 'x'.repeat(3980 - carrierText(block).length);
  const { host, second, outcome } = submit([entry('m2', 'm2', summary)], {
    steps, next: [...steps, say('ok'), user('again')], settings: { minCompressRangeChars: 1000, postComPressTail: true },
  });
  try {
    assert.equal(outcome.rejected[0].reason, 'no-benefit');
    assert.equal(second.blocks, 0);
    assert.equal(count(second.request, 'k'.repeat(4000)), 1);
  } finally { host.close(); }
});

for (const protocol of formats) test('a fold survives restarts and growth, ' + protocol, t => {
  const file = temporary(t), offset = protocol === 'openai' ? 1 : 0, ref = seq => 'm0000' + (seq + offset);
  let host = openEngine({ file, settings: { turnAligned: true } });
  const first = host.send(toRequest(protocol, loginChat), { format: protocol });
  const second = host.send(toRequest(protocol, more), { format: protocol, pending: host.offer(first, [entry(ref(2), ref(8), loginSummary)]) });
  assert.equal(outcomeOf(second).outcome, 'applied');
  host.close();
  host = openEngine({ file, settings: { turnAligned: true } });
  const third = host.send(toRequest(protocol, later), { format: protocol });
  assert.equal(third.blocks, 1);
  assert.equal(count(third.request, 'ERR_A_4711'), 0);
  // Everything sent before the new messages is unchanged, so a cache holds.
  const [old, grown] = [second, third].map(reply => itemsOf(protocol, reply.request));
  assert.deepEqual(grown.slice(0, old.length), old);
  const page = host.read(third, protocol, 'decompress', { blockId: 'b1', find: 'ERR_B_9235' });
  assert.match(page.text, /ERR_B_9235 new log/);
  host.close();
});

// A notice that was answered, and whose summary only exists in `pending`.
const scope = 'scope-' + format, longer = [...logChat, say('ok'), user('next')];
const asked = reply => asks({ reply, sent: reply.request });
function answeredNotice(options, extra) {
  const host = openEngine(options);
  host.send(chat(opening), { format, ...extra });
  const offered = host.send(chat(logChat), { format, ...extra });
  assert.deepEqual(asked(offered), ['growth', 1, 0]);
  assert.deepEqual(host.mark(offered, format), { state: 'submitted' });
  return { host, offered, pending: host.offer(offered, logEntries(offered, 'FIRST')) };
}

test('C12 a prepared fold that outlives its confirmation is dropped and asked for again', () => {
  let time = 1_000_000;
  const { host, pending } = answeredNotice({ now: () => time });
  const before = host.store.current(scope);
  const draft = host.prepare(chat(longer), { format, pending });
  assert.equal(draft.blocks, 1);
  time += 5000;
  assert.equal(host.confirm(draft).state, 'expired');
  assert.deepEqual(host.store.current(scope), before);
  assert.deepEqual(asked(host.send(chat(longer), { format })), ['interrupted', 1, 1]);
  const current = host.store.current(scope);
  assert.equal(host.confirm(draft).state, 'unknown');
  assert.deepEqual(host.store.current(scope), current);
  assert.equal(current.blocks.length, 0);
  host.close();
});

for (const step of ['originals', 'blocks', 'revision']) test('C14 a fold rolled back at ' + step + ' is asked for again after reopening', t => {
  const file = temporary(t);
  let failing = false;
  const { host, pending } = answeredNotice({ file, onStep: name => { if (failing && name === step) throw Error('synthetic failure'); } });
  const before = host.store.current(scope), draft = host.prepare(chat(longer), { format, pending });
  assert.equal(draft.blocks, 1);
  failing = true;
  assert.throws(() => host.confirm(draft), /synthetic failure/);
  host.close();
  const db = new DatabaseSync(file);
  for (const table of ['blocks', 'originals', 'commits']) assert.equal(db.prepare('SELECT count(*) AS n FROM ' + table).get().n, 0, table);
  db.close();

  const next = openEngine({ file });
  assert.deepEqual(next.store.current(scope), before);
  const again = next.send(chat(longer), { format });
  assert.deepEqual([asked(again), again.blocks, count(again.request, 'OLD_LOG_6120')], [['interrupted', 1, 1], 0, 1]);
  const folded = next.send(chat([...longer, say('ok'), user('next')]), { format, pending: next.offer(again, logEntries(again, 'SECOND')) });
  assert.deepEqual([folded.blocks, folded.nudgeOutcome, count(folded.request, 'OLD_LOG_6120')], [1, 'not-injected', 0]);
  assert.equal(next.store.current(scope).offer.recovery, undefined);
  next.close();
});

test('C16 loading the gateway neither adds a second notice nor opens another repeat', () => {
  const options = { format, guide: { ...guide, wireName: gatewayName, inspect: 'First load with ToolSearch. ' } };
  const lookup = (steps, id) => [...steps, call(id, 'ToolSearch', { query: 'select:' + gatewayName }), result(id, 'Loaded the gateway.')];
  const run = (first, second) => {
    const { host, offered } = answeredNotice({}, options), replies = [first, second].map(steps => host.send(chat(steps), options));
    return { host, offered, replies };
  };
  // Both causes at once make one notice, and it cannot be renewed any more.
  const both = run(lookup(logChat, 't1'), lookup(lookup(logChat, 't1'), 't2'));
  assert.deepEqual(both.replies.map(asked), [['interrupted', 1, 1], ['quiet', 0, 0]]);
  both.host.close();

  // Loading the gateway after a repeat carries it over once.
  const after = run(longer, lookup(longer, 't1')), [repeated, renewed] = after.replies;
  assert.deepEqual([asked(repeated), asked(renewed)], [['interrupted', 1, 1], ['gateway-loaded', 1, 1]]);
  for (const reply of [repeated, renewed]) assert.equal(reply.view.recoverable, false);
  assert.throws(() => after.host.mark(renewed, format), { code: 'stale' });
  assert.deepEqual(asked(after.host.send(chat(lookup(lookup(longer, 't1'), 't2')), options)), ['quiet', 0, 0]);
  after.host.close();

  // The same renewal of a normal notice can still lose its answer once.
  const host = openEngine();
  host.send(chat(opening), options); host.send(chat(logChat), options);
  const normal = host.send(chat(lookup(logChat, 't1')), options);
  assert.deepEqual([asked(normal), normal.view.recoverable], [['gateway-loaded', 1, 0], true]);
  host.mark(normal, format);
  assert.deepEqual(asked(host.send(chat([...lookup(logChat, 't1'), say('ok'), user('next')]), options)), ['interrupted', 1, 1]);
  host.close();
});

test('C16 a repeat waits while usage is unproven or no notice fits, and ends without a candidate', t => {
  const held = openEngine(), first = held.send(chat(opening), { format });
  // Requests without a measured size count from the last measured one.
  assert.equal(held.engine.settle({ binding: first.nativeSessionId, requestId: first.usageRequestId, receipt: 'opening',
    counts: { input: first.context.windowTokens, cached: 0, output: 1 } }), true);
  held.mark(held.send(chat(logChat), { format }), format);
  let steps = logChat;
  const send = (host, extra) => { steps = [...steps, say('ok'), user('next')]; return host.send(chat(steps), { format, ...extra }); };
  // Above 75% of a smaller window, estimates alone put a notice off twice.
  for (let round = 0; round < 2; round++) assert.deepEqual(asked(send(held, { trusted: 75000 })), ['waiting-for-usage', 0, 0]);
  assert.deepEqual(asked(send(held)), ['interrupted', 1, 1]);
  assert.deepEqual(asked(send(held)), ['quiet', 0, 0]);
  held.close();

  // A request that ends with the assistant has no place for a notice.
  const closed = answeredNotice().host, open = closed.send(chat([...logChat, say('Unfinished')]), { format });
  assert.deepEqual([open.nudgeOutcome, asked(open)], ['skipped', ['interrupted', 0, 0]]);
  assert.deepEqual(asked(closed.send(chat([...logChat, say('Unfinished'), user('Go on')]), { format })), ['interrupted', 1, 1]);
  closed.close();

  // Without sections there is nothing to merge, and the chance is gone.
  const file = temporary(t), none = answeredNotice({ file }).host, db = new DatabaseSync(file);
  db.exec("UPDATE sessions SET offer = json_set(offer, '$.recovery.tier', 2)");
  db.close();
  steps = logChat;
  assert.deepEqual(asked(send(none)), ['quiet', 0, 0]);
  assert.equal(none.store.current(scope).offer.recovery, undefined);
  none.close();
});

test('C16 other settings end the chance, including reminders that are switched off', t => {
  for (const settings of [{ injectNudge: false }, { turnAligned: true }]) {
    const file = temporary(t);
    answeredNotice({ file }).host.close();
    let steps = logChat;
    for (const current of [settings, {}]) {
      const host = openEngine({ file, settings: current });
      steps = [...steps, say('ok'), user('next')];
      assert.deepEqual(asked(host.send(chat(steps), { format })), ['quiet', 0, 0]);
      host.close();
    }
  }
});

test('C16 a refused summary has its result and is not asked for again', () => {
  const { host, offered } = answeredNotice();
  const refused = host.send(chat(longer), { format, pending: host.offer(offered, 'no ranges here') });
  assert.deepEqual([outcomeOf(refused).outcome, asked(refused)], ['refused', ['quiet', 1, 0]]);
  const steps = [...longer, say('ok'), user('next')];
  assert.deepEqual(asked(host.send(chat(steps), { format })), ['quiet', 0, 0]);
  // The normal rhythm goes on and can lose an answer of its own.
  const later = host.send(chat([...steps, ...growth]), { format });
  assert.deepEqual([asked(later), later.view.recoverable], [['growth', 1, 0], true]);
  host.close();
});

test('C18 a repeated notice is carried over only while its view and conditions last', t => {
  const options = { format, guide: { ...guide, wireName: gatewayName, inspect: 'First load with ToolSearch. ' } };
  const lookup = [...longer, call('t1', 'ToolSearch', { query: 'select:' + gatewayName }), result('t1', 'Loaded the gateway.')];
  for (const { wait = 0, change, settings, carried = false } of [{ wait: 59999, carried: true }, { wait: 60000 }, { change: { route: 'other' } }, { change: { selection: 'other' } }, { settings: { turnAligned: true } }]) {
    let time = 1_000_000;
    const file = temporary(t), now = () => time;
    let { host } = answeredNotice({ file, now }, options);
    assert.deepEqual(asked(host.send(chat(longer), options)), ['interrupted', 1, 1]);
    time += wait;
    if (settings) { host.close(); host = openEngine({ file, now, settings }); }
    const reply = host.send(chat(lookup), { ...options, ...change });
    assert.deepEqual([asked(reply), reply.view.recoverable], [carried ? ['gateway-loaded', 1, 1] : ['quiet', 0, 0], false], JSON.stringify({ wait, change, settings }));
    host.close();
  }
});

test('C20 cancelling a checkpoint with a full prefix grants no archive and consumes no pending fold', t => {
  const host = openEngine({ settings: { turnAligned: true } });
  t.after(() => host.close());
  const options = { format: 'responses', codex: true };
  const request = steps => {
    const body = toRequest('responses', steps);
    body.input.forEach((item, i) => { if (item.role === 'user') item.id = 'msg_synthetic_' + i; });
    return body;
  };
  const original = host.send(request(loginChat), options);
  const folded = host.send(request(more), { ...options, pending: host.offer(original, [entry('m00002', 'm00008', loginSummary)]) });
  assert.equal(folded.blocks, 1);
  const appended = request(more);
  appended.input.push({ type: 'compaction', encrypted_content: 'opaque' }, ...toRequest('responses', [user('after')]).input);
  const next = { ...options, submissions: [host.offer(folded, [entry('m00010', 'm00010', 'DO_NOT_REUSE ' + loginSummary)])] };
  const draft = host.prepare(appended, next);
  assert.equal(draft.blocks, 0);
  assert.equal(count(draft.request, '[archived]'), 1);
  assert.equal(count(draft.request, 'DO_NOT_REUSE'), 0);
  assert.equal(host.engine.cancel({ requestId: draft.usageRequestId }), true);
  const read = reply => host.read(reply, 'responses', 'decompress', { blockId: 'b1' });
  assert.throws(() => read(draft), { code: 'stale' });
  assert.equal(read(folded).archived, undefined);
  const accepted = host.send(appended, next);
  assert.equal(accepted.outcome, null);
  assert.equal(read(accepted).archived, true);
  assert.equal(host.store.totals().folds, 1);
});

// Sixty short tool rounds whose weight is in reasoning that nobody can read.
const sealedRounds = (format, rounds = 60) => {
  const seal = 'A'.repeat(8000);
  if (format === 'responses') return { model: 'x', instructions: 'Synthetic assistant.', input: [{ role: 'user', content: 'Start' },
    ...Array.from({ length: rounds }, (_, index) => [{ type: 'reasoning', id: 'rs' + index, summary: [], encrypted_content: seal },
      { type: 'function_call', call_id: 'c' + index, name: 'bash', arguments: '{}' }, { type: 'function_call_output', call_id: 'c' + index, output: 'ok' }]).flat(),
    { role: 'assistant', content: 'done' }, { role: 'user', content: 'Next' }] };
  return { model: 'x', max_tokens: 100, messages: [{ role: 'user', content: 'Start' },
    ...Array.from({ length: rounds }, (_, index) => [{ role: 'assistant', content: [{ type: 'thinking', thinking: '', signature: seal }, { type: 'tool_use', id: 'c' + index, name: 'bash', input: {} }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'c' + index, content: 'ok' }] }]).flat(),
    { role: 'assistant', content: 'done' }, { role: 'user', content: 'Next' }] };
};
const extend = (format, request) => { const list = format === 'responses' ? 'input' : 'messages';
  return { ...request, [list]: [...request[list], { role: 'assistant', content: 'ok' }, { role: 'user', content: 'Go on' }] }; };

for (const format of ['anthropic', 'responses']) test('F09 a history that is heavy with encrypted reasoning is offered and folded, ' + format, () => {
  const host = openEngine(), request = sealedRounds(format), window = format === 'responses' ? 150000 : 200000;
  const first = host.send(request, { format, trusted: window });
  assert.equal(first.nudgeOutcome, 'injected');
  assert(first.ranges.reduce((sum, range) => sum + range.tokens, 0) > 50000);
  const summary = 'Sixty short commands were run and all of them succeeded. Nothing was changed and the next step is open.';
  const entries = first.ranges.filter(range => range.tier === 1).map(range => entry(range.startRef, range.endRef, summary));
  const second = host.send(extend(format, request), { format, trusted: window, pending: host.offer(first, entries) });
  assert.equal(outcomeOf(second).outcome, 'applied');
  assert(second.context.windowTokens < first.context.windowTokens / 4);
  // What stays keeps its encrypted part, and what left is restored as such.
  assert(count(second.request, 'A'.repeat(8000)) < 10);
  assert(host.read(second, format, 'decompress', { blockId: 'b1' }).text.includes('not readable'));
  host.close();
});

test('F09 a sample from before reasoning was counted is not mistaken for growth', () => {
  const host = openEngine(), format = 'anthropic', request = sealedRounds(format), window = 400000;
  const first = host.send(request, { format, trusted: window });
  host.engine.settle({ binding: first.nativeSessionId, requestId: first.usageRequestId, receipt: 'r1', counts: { input: 130000, cached: 0, output: 10 } });
  const session = host.store.current('scope-' + format), measured = host.prepare(extend(format, request), { format, trusted: window });
  assert.equal(measured.context.measured, true);
  assert(Math.abs(measured.context.windowTokens - 130000) < 200);
  // The same receipt as an older version stored it: no version, reasoning left out.
  session.usage = { request: first.usageRequestId, tokens: 130000, estimate: 2000 };
  const { store } = host, old = createEngine({ store: { ...store, find: (...args) => { const found = store.find(...args); return found && { ...found, usage: session.usage }; } } });
  const reply = old.prepare({ requestId: 'after-update', scope: 'scope-' + format, request: extend(format, request), format, guide, trusted: window });
  assert.equal(reply.context.measured, false);
  assert(reply.context.windowTokens < 135000, String(reply.context.windowTokens));
  host.close();
});

test('F10 beyond the window a small leftover is offered, counted and accepted by one rule', () => {
  const format = 'anthropic', steps = [user('Start'), say('k'.repeat(4400)), user('Next'), ...tailSteps.slice(0, 1), user('Now')];
  const summary = 'The first answer was recorded in full, the objective in m00001 stays open and nothing else has changed.';
  const run = trusted => {
    const host = openEngine({ settings: { preserveRecentMessages: 2, preserveRecentTokens: 100 } });
    const first = host.send(chat(steps), { format, trusted });
    const second = host.send(chat([...steps, say('ok'), user('next')]), { format, trusted, pending: host.offer(first, [entry('m00001', 'm00002', summary)]) });
    host.close();
    return { offered: first.ranges.map(range => [range.startRef, range.endRef]), nudge: first.nudgeOutcome, outcome: outcomeOf(second) };
  };
  const within = run(200000), beyond = run(3000);
  assert.deepEqual([within.offered, within.nudge, within.outcome.outcome, within.outcome.rejected[0].reason], [[], 'not-injected', 'refused', 'too-small']);
  assert.equal(beyond.offered.length, 1);
  assert.deepEqual([beyond.nudge, beyond.outcome.outcome, beyond.outcome.blocksCreated], ['injected', 'applied', 1]);
});

test('F11 a batch nobody can read is described without quoting it', () => {
  const host = openEngine({ settings: { maxSummaryLength: 500 } }), secret = 'SECRET_SUMMARY ';
  const problem = content => host.engine.inspect({ content }).problem;
  const good = JSON.stringify([entry('m00002', 'm00008', secret.repeat(5))]);
  for (const accepted of [good, JSON.stringify(good), '```json\n' + good + '\n```', 'm00002–m00008 Topic\n' + secret.repeat(5)]) assert.deepEqual(host.engine.inspect({ content: accepted }), {});
  // Single ranges are judged with the history, so they never hold up the rest.
  assert.deepEqual(host.engine.inspect({ content: JSON.stringify([entry('m2x', 'm00008', secret.repeat(5)), entry('m00009', 'm00002', secret)]) }), {});
  for (const [content, expected] of [
    [good.replace('SECRET', 'SEC\nRET'), /not valid JSON.*line break/], [good.replace('SECRET', 'SEC"RET'), /not valid JSON.*quotation mark/],
    [good.replace(/]$/, ',]'), /not valid JSON.*comma/], [secret, /which range/], ['', /no range/], ['[]', /no range/], ['{"ranges":5}', /JSON array/],
    [JSON.stringify([entry('m00002', 'm00008', secret), { startId: 'm00009', text: secret }]), /entry 2 of 2 has no text in endId and summary/],
    [JSON.stringify([null]), /entry 1 of 1/], [JSON.stringify([entry('m00002', 'm00008', ' ')]), /entry 1 is empty/],
    [JSON.stringify([entry('m00002', 'm00008', 'x'.repeat(501))]), /501 characters. At most 500/], [JSON.stringify([entry('m00002', 'm00008', 'short')]), /At least 50/],
    [JSON.stringify(Array(101).fill(entry('m00002', 'm00008', secret))), /101 ranges/],
  ]) { const text = problem(content); assert.match(text ?? '', expected); assert(!text.includes('SECRET')); }
  host.close();
});
