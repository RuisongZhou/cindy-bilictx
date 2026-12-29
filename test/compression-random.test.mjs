// Random conversations and random ranges. The expected result is derived from
// the steps, never from the code under test, and a failure names its seed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { call, entry, filler, formats, itemsOf, openEngine, outcomeOf, result, say, system, think, toRequest, user, wireRules } from './compression-fixtures.mjs';

function generator(seed) {
  let state = seed * 2654435761 >>> 0;
  const next = () => { state = state + 0x6d2b79f5 >>> 0; let t = Math.imul(state ^ state >>> 15, 1 | state); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  return { next, below: n => Math.floor(next() * n), chance: p => next() < p };
}

// Every step carries a marker of its own, so each text can be counted.
function conversation(random, format, turns) {
  const steps = [];
  let id = 0;
  const mark = () => `MARK${String(++id).padStart(4, '0')}`, text = () => `${mark()} ${filler('text', 100 + random.below(5000))}`;
  for (let turn = 0; turn < turns; turn++) {
    steps.push(user(text()));
    if (format !== 'openai' && format !== 'google' && random.chance(0.3)) steps.push(system(`${mark()} <total_tokens>left</total_tokens>`));
    for (let round = random.below(5); round > 0; round--) {
      if (random.chance(0.5)) steps.push(think(mark()));
      if (random.chance(0.3)) steps.push(say(text()));
      const calls = Array.from({ length: 1 + random.below(3) }, () => mark());
      for (const key of calls) steps.push(call(key, 'tool', { value: key }));
      for (const key of random.chance(0.5) ? calls.toReversed() : calls) steps.push(result(key, text(), random.chance(0.1) ? { picture: true } : {}));
      if (random.chance(0.2)) steps.push(user(text()));
      if (format === 'anthropic' && random.chance(0.4)) steps.push(system(`${mark()} reminder`));
    }
    if (random.chance(0.2)) steps.push({ kind: 'image' });
    steps.push(say(text()));
    if (format === 'responses' && random.chance(0.4)) steps.push({ kind: 'raw', item: { type: 'configuration_update', reasoning: { effort: mark() } } });
  }
  steps.push(user(text()));
  return steps;
}
const markers = value => JSON.stringify(value).match(/MARK\d{4}/g) ?? [];
const settings = [{}, { turnAligned: true }, { minCompressRangeChars: 500, preserveRecentMessages: 1, preserveRecentTokens: 0 }];

for (const format of formats) test('random folds keep every other message, its order and the provider rules, ' + format, async () => {
  const check = await wireRules();
  let folds = 0, distilled = 0;
  for (let seed = 1; seed <= 150; seed++) {
    const random = generator(seed), note = message => `seed ${seed}: ${message}`;
    let steps = conversation(random, format, 4 + random.below(8));
    const host = openEngine({ settings: settings[seed % settings.length] });
    let latest = host.send(toRequest(format, steps), { format });
    for (let round = 0; round < 4; round++) {
      const offered = latest.ranges.length && random.chance(0.6) ? latest.ranges[random.below(latest.ranges.length)] : undefined;
      const total = latest.view.units, from = 1 + random.below(total), to = Math.min(total, from + random.below(25));
      const ref = seq => 'm' + String(seq).padStart(5, '0');
      const range = offered ? [offered.startRef, offered.endRef] : [ref(from), ref(to)];
      steps = [...steps, say(`ANSWER${round} ` + filler('answer', 3000)), user(`QUESTION${round}`)];
      const request = toRequest(format, steps), before = JSON.stringify(request);
      const summary = `SUMMARY${round} ` + (offered?.tier > 1 ? 'merged and shorter than its sources were before.' : 'of the messages in this range, with its result kept for the next step. '.repeat(3));
      latest = host.send(request, { format, pending: host.offer(latest, [entry(...range, summary)]) });
      assert.equal(JSON.stringify(request), before, note('the request was changed in place'));
      const outcome = outcomeOf(latest), blocks = host.store.current('scope-' + format).blocks, active = blocks.filter(block => block.active);
      if (outcome.blocksCreated) { folds++; if (blocks.at(-1).tier > 1) distilled++; }
      // An offered range is always accepted as a whole.
      if (offered?.tier === 1) assert.deepEqual([outcome.outcome, blocks.at(-1).messages], ['applied', offered.count], note(JSON.stringify([range, outcome])));

      const seen = markers(itemsOf(format, latest.request)), all = markers(itemsOf(format, request));
      const restored = active.flatMap(block => {
        let text = '', offset = 0;
        while (offset !== undefined) { const page = host.read(latest, format, 'decompress', { blockId: 'b' + block.id, offset }); text += page.text; offset = page.nextOffset; }
        return markers(text);
      });
      // A call and its result both name the call ID in some formats, so each
      // marker is compared as a set and its first position as the order.
      const kept = new Set(seen), folded = new Set(restored);
      for (const marker of new Set(all)) assert(kept.has(marker) || folded.has(marker), note(marker + ' was lost'));
      const order = [...new Set(all)].filter(marker => kept.has(marker)), moved = new Set(steps.filter(step => step.kind === 'system').flatMap(markers));
      assert.deepEqual([...kept].filter(marker => !moved.has(marker)), order.filter(marker => !moved.has(marker)), note('the order changed'));
      for (const marker of moved) assert(kept.has(marker), note('a system message was folded'));
      for (const step of steps) if (step.kind === 'image') assert(JSON.stringify(latest.request).includes('iVBORw0KGgo='), note('an image was folded'));
      assert.equal(JSON.stringify(itemsOf(format, latest.request)).split('[Folded section b').length - 1, active.length, note('one carrier per active block'));

      const known = new Set(check(format, request).map(problem => problem.slice(0, 6)));
      assert.deepEqual(check(format, latest.request).filter(problem => !known.has(problem.slice(0, 6))), [], note('a provider would reject this'));
      // Neighbouring assistant items must come from one turn. A turn ends at
      // the first step that is neither the assistant's nor a system note.
      const turnOf = new Map();
      let turn = 0;
      for (const step of steps) {
        if (['user', 'image', 'result'].includes(step.kind)) turn++;
        else if (step.kind !== 'system') for (const marker of markers(step)) turnOf.set(marker, turn);
      }
      const speaking = itemsOf(format, latest.request).filter(item => item.role !== 'system' && item.type !== 'configuration_update')
        .map(item => ['assistant', 'model'].includes(item.role) || ['reasoning', 'function_call'].includes(item.type) ? markers(item) : undefined);
      speaking.forEach((own, index) => {
        const previous = speaking[index - 1];
        if (own?.length && previous?.length) assert.equal(turnOf.get(own[0]), turnOf.get(previous.at(-1)), note('two assistant turns were joined'));
      });
      const roles = itemsOf(format, latest.request).map(item => item.role ?? item.type);
      if (format === 'openai') roles.forEach((role, index) => { if (role === 'tool') assert(['tool', 'assistant'].includes(roles[index - 1]), note('a result lost its call')); });
    }
    host.close();
  }
  assert(folds > 200 && distilled > 5, `too few folds to mean anything: ${folds}, ${distilled}`);
});
