import { digest, sizeOfUnit } from './tokens.mjs';
import { isInjected, isInstruction } from './wire/shared.mjs';

export const refOf = seq => 'm' + String(seq).padStart(5, '0');
export const blockRef = id => 'b' + id;
export function parseRef(value) {
  const match = /^\s*([mb])0*(\d{1,9})\s*$/i.exec(value ?? '');
  return match && Number(match[2]) > 0 ? { kind: match[1].toLowerCase(), number: Number(match[2]) } : undefined;
}

// Running digests: entry n covers the first n units, so one stored value tells
// whether an earlier history is still a complete prefix of a request.
export function prefixDigests(units) {
  const digests = [digest('')];
  for (const { print } of units) digests.push(digest(digests.at(-1) + print));
  return digests;
}

// Matches every result to the nearest unanswered call with its ID. Harnesses
// may reuse an ID in a later turn, and equal text never pairs anything.
function pairExchanges(units) {
  const pairs = [], latest = new Map();
  units.forEach((entry, index) => {
    if (entry.kind !== 'call' && entry.kind !== 'result') return;
    let pair = entry.callId === undefined ? undefined : latest.get(entry.callId);
    if (entry.kind === 'call') {
      if (!pair || pair.results.length || units[pair.calls.at(-1)].turn !== entry.turn) {
        pair = { calls: [], results: [] };
        pairs.push(pair);
        if (entry.callId !== undefined) latest.set(entry.callId, pair);
      }
      pair.calls.push(index);
    } else if (pair && pair.results.length < pair.calls.length) {
      // Most formats name the tool only in the call.
      entry.name ??= units[pair.calls[0]].name;
      pair.results.push(index);
    }
    else entry.fixed ??= 'orphan';
  });
  for (const pair of pairs) if (pair.results.length !== pair.calls.length)
    for (const index of [...pair.calls, ...pair.results]) units[index].fixed ??= 'open';
  return pairs;
}

// Analyses a decoded history in one pass and leaves the decoded units alone.
// `known` holds the token counts of an unchanged prefix. Whatever can cross the
// end of that prefix, such as a call still waiting for its result, is derived
// again. `measure: false` skips the token counts.
export function analyse(source, known = [], { measure = true } = {}) {
  const units = source.map((entry, index) => ({
    ...entry, seq: index + 1, fixed: entry.fixed || undefined, chars: Math.max(entry.text.length, entry.sealed ?? 0),
    // Older versions stored encrypted reasoning as empty. Count it again.
    tokens: !measure ? 0 : !entry.sealed && known[index]?.print === entry.print && entry.print ? known[index].tokens : sizeOfUnit(entry),
    injected: entry.kind === 'text' && entry.role === 'user' && isInjected(entry.text),
  }));
  // An assistant turn is an unbroken run of assistant units. A reasoning block
  // belongs to the calls and text that follow it.
  let turn = -1, group = -1;
  units.forEach((entry, index) => {
    if (entry.role !== 'assistant') return;
    const previous = units[index - 1];
    if (previous?.role !== 'assistant') { turn++; group++; }
    else if (entry.kind === 'reasoning' && previous.kind !== 'reasoning') group++;
    entry.turn = turn;
    entry.group = group;
  });
  const pairs = pairExchanges(units);

  // Project instructions reach some harnesses through the user channel, ahead
  // of the first request.
  const opening = units.findIndex(entry => entry.role === 'user' && entry.kind === 'text' && !entry.injected);
  units.forEach((entry, index) => {
    if (entry.injected && (opening < 0 || index < opening || isInstruction(entry.text))) entry.fixed ??= 'instructions';
  });

  // Bundles fold together or not at all: a call with its result, and signed
  // reasoning with everything it precedes. One fixed member keeps them all.
  const pairOf = new Map(), groups = new Map();
  for (const pair of pairs) for (const index of [...pair.calls, ...pair.results]) pairOf.set(index, pair);
  const collect = (map, key, index) => { if (map.has(key)) map.get(key).push(index); else map.set(key, [index]); };
  units.forEach((entry, index) => { if (entry.group !== undefined) collect(groups, entry.group, index); });
  const bundles = [], used = new Set();
  for (const members of groups.values()) {
    if (!members.some(index => units[index].signed || units[index].kind === 'reasoning')) continue;
    const bundle = new Set(members);
    for (const index of members) for (const other of pairOf.has(index) ? [...pairOf.get(index).calls, ...pairOf.get(index).results] : []) bundle.add(other);
    for (const index of bundle) if (pairOf.has(index)) used.add(pairOf.get(index));
    bundles.push([...bundle].sort((a, b) => a - b));
  }
  for (const pair of pairs) if (!used.has(pair) && pair.results.length) bundles.push([...pair.calls, ...pair.results].sort((a, b) => a - b));
  // User content that comes with an image is kept whole.
  const items = new Map();
  units.forEach((entry, index) => { if (entry.role === 'user') collect(items, entry.item, index); });
  for (const members of items.values()) if (members.length > 1 && members.some(index => units[index].media)) bundles.push(members);
  for (let changed = true; changed;) {
    changed = false;
    for (const bundle of bundles) {
      if (!bundle.some(index => units[index].fixed) || bundle.every(index => units[index].fixed)) continue;
      for (const index of bundle) units[index].fixed ??= 'linked';
      changed = true;
    }
  }
  return { units, pairs, bundles };
}
