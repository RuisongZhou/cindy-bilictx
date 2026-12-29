import test from 'node:test';
import assert from 'node:assert/strict';
import { analyse, prefixDigests } from '../src/compression/history.mjs';
import { createView, messageRanges, project } from '../src/compression/project.mjs';
import { resolvePolicy } from '../src/compression/policy.mjs';
import { decode } from '../src/compression/wire/index.mjs';
import { countTokens } from '../src/compression/tokens.mjs';
import { call, filler, formats, history, image, loginChat, loginSteps, result, say, tailSteps, think, toRequest, user } from './compression-fixtures.mjs';

const aligned = resolvePolicy({ turnAligned: true }, { trusted: 200000 });
const plain = resolvePolicy({}, { trusted: 200000 });
// OpenAI Chat keeps its system prompt in the history, one ref ahead.
const shift = format => format === 'openai' ? 1 : 0;
const fold = (view, format, from, to) => { const reply = project(view, from - 1 + shift(format), to - 1 + shift(format)); return reply.seqs?.map(seq => seq - shift(format)) ?? reply.reason; };
const protectedBy = (view, step, format = 'anthropic') => view.cut.get(step - 1 + shift(format)) ?? view.holes.get(step - 1 + shift(format));

for (const format of formats) test('H01 the login work folds around the added constraint, ' + format, () => {
  const parsed = history(format, loginChat);
  const view = createView(parsed, [], aligned);
  assert.deepEqual(fold(view, format, 2, 8), [2, 3, 4, 6, 7, 8]);
  assert.equal(fold(view, format, 2, 10), 'crosses-boundary');
  const [offered] = messageRanges(view, 5000);
  assert.deepEqual([offered.first, offered.last, offered.count].map((value, index) => index < 2 ? value + 1 - shift(format) : value), [2, 8, 6]);
  // More messages at the end change neither the content nor its protection.
  const later = createView(history(format, [...loginChat, say('More ' + filler('later')), user('Go on')]), [], aligned);
  assert.deepEqual(fold(later, format, 2, 8), [2, 3, 4, 6, 7, 8]);
  // Without turn alignment only the protection from that rule disappears.
  const loose = createView(parsed, [], plain);
  assert.deepEqual(fold(loose, format, 2, 8), [2, 3, 4, 5, 6, 7, 8]);
  assert.deepEqual(fold(loose, format, 1, 9), [1, 2, 3, 4, 5, 6, 7, 8, 9]);
});

test('H02 a user message over 8000 estimated tokens is no longer kept as the start of a turn', () => {
  for (const unit of ['文', '混合 text 😀 ', 'abcd']) {
    const sized = tokens => { let text = unit.repeat(Math.ceil(tokens / countTokens(unit.repeat(100)) * 100) + 4); while (countTokens(text) > tokens) text = text.slice(0, -1).toWellFormed(); return text; };
    for (const [tokens, expected] of [[8000, 'turn'], [8001, undefined]]) {
      const text = sized(tokens);
      assert.equal(countTokens(text), tokens);
      const view = createView(history('anthropic', [user('Start'), say('Ready'), user(text), say('Read it'), user('Latest request'), ...tailSteps]), [], aligned);
      assert.equal(protectedBy(view, 3), expected, unit + tokens);
      assert.deepEqual(fold(view, 'anthropic', 2, 4), expected ? 'crosses-boundary' : [2, 3, 4]);
    }
  }
});

test('H03 recent protection is the larger of three messages and 5000 tokens, plus the latest request', () => {
  const steps = [user('Early ' + filler('a', 9000)), say(filler('b', 9000)), user('The latest request'), call('c1'), result('c1', filler('c', 12000)), call('c2'), result('c2', filler('d', 9000)), say('short'), call('c3'), result('c3', 'short')];
  const recent = (list, policy = plain) => { const view = createView(history('anthropic', list), [], policy); return list.map((_, index) => index + 1).filter(step => ['recent', 'latest-request'].includes(view.cut.get(step - 1))); };
  // The last three are tiny, so protection reaches back until 5000 tokens.
  assert.deepEqual(recent(steps), [3, 5, 6, 7, 8, 9, 10]);
  assert.deepEqual(recent([...steps.slice(0, -1), result('c3', filler('e', 24000))]), [3, 8, 9, 10]);
  // Switched off, the end of the request still stays.
  assert.deepEqual(recent(steps, resolvePolicy({ preserveRecentMessages: 0, preserveRecentTokens: 0 })), [10]);
});

test('H04 equal results pair by call ID, and an open call is folded only after its result', () => {
  const same = filler('identical', 6000);
  const work = [user('Start'), call('one'), call('two'), result('two', same), result('one', same), say('Both read')];
  const { pairs } = history('responses', [...work, ...tailSteps]);
  assert.deepEqual(pairs.map(pair => [pair.calls, pair.results]), [[[1], [4]], [[2], [3]]]);
  const open = [user('Start'), call('one'), call('two'), result('two', same)];
  const view = createView(history('responses', [...open, user('Meanwhile'), ...tailSteps]), [], plain);
  assert.equal(protectedBy(view, 2, 'responses'), 'open');
  // Step 5 stays as well: without it the open call would touch the next reply.
  assert.deepEqual(fold(view, 'responses', 1, 5), [1, 3, 4]);
  // Its result arrives in a later turn that the earlier prefix does not know.
  assert.deepEqual(fold(createView(history('responses', [...work, ...tailSteps]), [], plain), 'responses', 1, 6), [1, 2, 3, 4, 5, 6]);
  // Reused IDs belong to the nearest exchange.
  const reused = history('responses', [call('x'), result('x', 'first'), call('x'), result('x', 'second'), user('End')]);
  assert.deepEqual(reused.pairs.map(pair => [...pair.calls, ...pair.results]), [[0, 1], [2, 3]]);
});

test('H05 signed reasoning, its parallel calls and their results stay or fold together', () => {
  for (const format of formats) {
    const kept = result('p2', filler('kept', 900));
    const steps = [user('Start'), think('Plan'), call('p1'), call('p2'), result('p1', filler('p1', 9000)), format === 'anthropic' ? { ...kept, picture: true } : kept, say('Seen'), ...tailSteps];
    const view = createView(history(format, steps), [], plain);
    assert.deepEqual(fold(view, format, 2, 7), format === 'anthropic' ? [7] : [2, 3, 4, 5, 6, 7], format);
  }
  // Hosted calls stay. Folding the only message between two of them would join
  // two assistant turns, unless a summary takes that place.
  const hosted = id => ({ kind: 'raw', item: { type: 'web_search_call', id } });
  const steps = [user('Start'), say('Work ' + filler('w')), hosted('ws1'), user('One more thing'), hosted('ws2'), say('Found ' + filler('f')), user('Latest'), ...tailSteps];
  const view = createView(history('responses', steps), [], plain);
  assert.deepEqual(fold(view, 'responses', 1, 6), [1, 2, 6]);
  assert.deepEqual(fold(view, 'responses', 4, 6), [4, 6]);
});

test('H06 moving a cache marker keeps the history, any real edit ends it', () => {
  const steps = loginChat;
  const request = toRequest('anthropic', steps);
  const digests = value => prefixDigests(decode(value, { format: 'anthropic' }).units);
  const base = digests(request);
  const marked = structuredClone(request);
  marked.messages[1].content.at(-1).cache_control = { type: 'ephemeral' };
  marked.messages.at(-1).content = marked.messages.at(-1).content[0].text;
  assert.deepEqual(digests(marked), base);
  const longer = digests(toRequest('anthropic', [...steps, say('Next')]));
  assert.equal(longer[steps.length], base.at(-1));
  for (const change of [r => { r.messages[2].content[0].content += '.'; }, r => { r.messages.splice(2, 1); }, r => { r.messages[1].content[1].id = 'other'; }, r => { r.messages[0].role = 'system'; }]) {
    const edited = structuredClone(toRequest('anthropic', [...steps, say('Next')]));
    change(edited);
    assert.notEqual(digests(edited)[steps.length], base.at(-1));
  }
  assert.notEqual(prefixDigests(decode(toRequest('responses', steps), { format: 'responses' }).units).at(-1), base.at(-1));
});

test('H07 folded parts, injected notes and tool results are not user requests', () => {
  const note = '<system-reminder>\nRemember the task list.\n</system-reminder>';
  const steps = [user('<system-reminder>\nProject rules\n</system-reminder>'), user('Start'), call('a'), result('a', filler('a')), user(note), say('Done'), user(note), user('A new task'), call('b'), result('b', filler('b')), user('An addition'), ...tailSteps];
  const view = createView(history('anthropic', steps), [], aligned);
  assert.equal(protectedBy(view, 1), 'instructions');
  assert.equal(protectedBy(view, 2), 'turn');
  assert.equal(protectedBy(view, 4), undefined);
  assert.equal(protectedBy(view, 5), undefined);
  assert.equal(protectedBy(view, 8), 'turn', 'the note before it is not its predecessor');
  assert.equal(protectedBy(view, 11), 'addition');
  // Once the work is folded, its last message no longer precedes anything.
  const folded = createView(history('anthropic', loginChat), [{ id: 1, tier: 1, active: true, covered: [[2, 4], [6, 8]] }], aligned);
  assert.equal(protectedBy(folded, 9), 'addition');
  assert.equal(fold(folded, 'anthropic', 2, 8), 'already-folded');
  assert.equal(fold(folded, 'anthropic', 8, 10), 'overlaps-block');
});

test('H08 cached counts and a full scan agree at every point where a history can grow', () => {
  const same = result('two', filler('twice', 5200));
  const steps = [...loginSteps, think('Again'), call('one'), call('two'), { ...same, id: 'two' }, { ...same, id: 'one' }, say('Same text twice'), image(), user('Same text twice'), ...tailSteps];
  const shape = ({ units, pairs, bundles }, blocks) => {
    const view = createView({ units, pairs, bundles }, blocks, aligned);
    return { units: units.map(({ seq, tokens, chars, fixed, injected, turn, group }) => ({ seq, tokens, chars, fixed, injected, turn, group })), pairs, bundles,
      cut: [...view.cut], holes: [...view.holes], ranges: messageRanges(view, 5000) };
  };
  const units = decode(toRequest('responses', steps), { format: 'responses' }).units;
  const blocks = [{ id: 1, tier: 1, active: true, covered: [[2, 4], [6, 8]] }];
  for (const active of [[], blocks]) {
    const whole = shape(analyse(units), active);
    for (let at = active.length ? 9 : 1; at < units.length; at++) {
      const known = analyse(units.slice(0, at)).units.map(({ print, tokens }) => ({ print, tokens }));
      assert.deepEqual(shape(analyse(units, known), active), whole, 'split after ref ' + at);
    }
  }
});
