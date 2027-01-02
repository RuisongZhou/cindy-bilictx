import { adopt } from './handoff.mjs';
import { randomUUID } from 'node:crypto';
import { decode, frameTokens, render, sizeOf } from './wire/index.mjs';
import { analyse, prefixDigests } from './history.mjs';
import { activeBlocks, blockRanges, createView, fromRanges, messageRanges } from './project.mjs';
import { gatewayLookup } from './lookup.mjs';
import { cacheIdentity, checkpoint, codexHistory } from './codex.mjs';
import { advance, afterFold, decide, effectiveTokens, freshCadence, overflows, resolvePolicy } from './policy.mjs';
import { applySubmission, carriers, publicOutcome } from './fold.mjs';
import { interruptedText, notice, outcomeText, reminder, remainderText, tagTexts, transportNote } from './prompt.mjs';
import { inspectSubmission, parseSubmission, submissionKey } from './submission.mjs';
import { restore, search } from './retrieve.mjs';
import { fault, stateSchema } from './store.mjs';
import { countTokens, digest, estimatorVersion, sizeOfUnit } from './tokens.mjs';
import { echoedTags } from '../native/reply-tags.cjs';

export const engineKind = 'local';
export const algorithmVersion = 1;
const draftLife = 5000;
const stripTags = text => text.replace(echoedTags, '') || text;

const emptyEconomics = () => ({ receipts: 0, priced: 0, gross: 0, replay: 0, summaries: 0, saved: 0, spent: 0, input: 0, cached: 0, output: 0 });

export function createEngine({ store, settings = {}, epoch = randomUUID(), now = Date.now }) {
  const drafts = new Map();
  const bindingOf = (scope, generation) => 'local-' + digest(JSON.stringify([engineKind, stateSchema, scope, generation]));

  function describe(decoded) {
    const { format, units, unsupported } = decoded;
    const receipt = { received: true, format, messageCount: units?.length ?? 0, nativeParser: 'local', applied: false,
      canPrepareResponses: format === 'responses' && !unsupported, canPrepareOpenAIChat: format === 'openai' && !unsupported,
      canPrepareGoogle: format === 'google' && !unsupported };
    // Cindy shows the size of a complete Responses input that is sent as it is.
    if (receipt.canPrepareResponses) receipt.inputTokens = frameTokens(decoded) + units.reduce((sum, entry) => sum + sizeOfUnit(entry), 0);
    return receipt;
  }

  // The folded copy has to keep every remaining call, result and reasoning
  // block exactly as it was, with the same partners.
  function verify(decoded, units, hidden, request) {
    const after = decode(request, { format: decoded.format, sdk: decoded.sdk, prints: false });
    if (after.unsupported) return false;
    const linked = entry => entry.media || ['call', 'result', 'reasoning'].includes(entry.kind);
    const kept = units.filter((entry, index) => !hidden.has(index) && linked(entry));
    const seen = analyse(after.units, [], { measure: false }).units.filter(linked);
    return kept.length === seen.length && kept.every((entry, index) => {
      const other = seen[index];
      return entry.kind === other.kind && (entry.raw === other.raw || JSON.stringify(entry.raw) === JSON.stringify(other.raw)) &&
        ['open', 'orphan'].every(state => (entry.fixed === state) === (other.fixed === state));
    });
  }

  function compose(decoded, history, blocks, policy, { guide, tail, verified = false }) {
    const { units, pairs } = history;
    const list = carriers(blocks);
    const hidden = new Set(activeBlocks(blocks).flatMap(block => fromRanges(block.covered)).map(seq => seq - 1));
    const texts = guide ? tagTexts(units, hidden, stripTags) : new Map();
    const note = guide ? transportNote(guide) : undefined;
    const view = render(decoded, { hidden, carriers: list, texts, pairs, tail, note });
    if (!view || (hidden.size && !verified && !verify(decoded, units, hidden, view.request))) throw fault('unsafe-view');
    let tags = 0;
    for (const [index, text] of texts) tags += Math.ceil((text.length - units[index].text.length) / 4);
    const tokens = frameTokens(decoded) + (note ? countTokens(note) : 0) + sizeOf(units, hidden) + tags + list.reduce((sum, { text }) => sum + countTokens(text), 0);
    return { ...view, hidden, tokens: tokens + (view.tailed ? countTokens(tail) : 0) };
  }

  // Writing a summary and caching the rest again is paid for once per fold.
  const unpaid = session => session?.last.cost && !(session.economics?.paid ?? []).includes(session.last.cost.request) ? session.last.cost : undefined;

  // Tokens behind the first new summary have to be cached again once.
  function suffixTokens(units, hidden, created) {
    const first = Math.min(...created.map(block => block.covered[0][0])) - 1;
    return units.reduce((sum, entry, index) => index >= first && !hidden.has(index) ? sum + entry.tokens : sum, 0) +
      created.reduce((sum, block) => sum + block.carrierTokens, 0);
  }

  // A call that belongs to another view decides nothing about this history.
  const foreign = () => ({ status: 'refused', created: [], rejected: [{ reason: 'stale-view' }], unattributed: true });
  // Reads the summary written for the last confirmed view, and nothing else.
  function consume({ pending, session, decoded, history, policy, binding, route, wireName }) {
    if (!pending) return;
    if (pending.epoch !== epoch || pending.binding !== binding || !session || pending.revision !== session.revision ||
        pending.units !== session.units || route !== session.route || session.policy !== policy.version) return foreign();
    // A late call can arrive with only the shared session ID. A receipt is
    // evidence only in a newly appended, paired result of the actual gateway.
    // User text and results from other tools cannot stand in for it.
    if (pending.receipt && !history.pairs.some(({ calls, results }) =>
        calls.length === 1 && results.length === 1 && calls[0] >= session.units &&
        history.units[calls[0]].name === wireName && history.units[results[0]].text.includes(pending.receipt))) return foreign();
    const entries = parseSubmission(pending.content);
    const key = entries && submissionKey({ binding, revision: session.revision, epoch }, entries);
    if (key && store.submission(binding, key)) return { status: 'noop', created: [], rejected: [{ reason: 'already-folded' }] };
    const offered = createView(analyse(decoded.units.slice(0, session.units), session.known), session.blocks, policy);
    const nextBlock = session.nextBlock + (session.offer.codex?.offset ?? 0);
    return { ...applySubmission({ entries, offered, history, blocks: session.blocks, policy, offer: session.offer, nextBlock, at: now() }), key };
  }

  function measure(session, route, tokens, units) {
    let sample = session?.route === route ? session.usage : undefined;
    // An estimate from before encrypted reasoning was counted would make that
    // reasoning look like new growth. The next receipt replaces the sample.
    if (sample && sample.estimator !== estimatorVersion && units.some(entry => entry.sealed)) sample = undefined;
    if (!sample) return { tokens, source: 'estimate' };
    // A measured request corrects the estimate of the ones that build on it.
    return { tokens: Math.max(0, Math.round(sample.tokens + tokens - sample.estimate)), source: sample.request === session.last.request ? 'usage' : 'estimate' };
  }

  function prepare({ requestId, scope, handoff, externalized = false, chat = {}, request, format, sdk = false, guide, pending, submissions, noticeTier, compaction = false, trusted, route = '', selection = '', codex = false }) {
    const started = performance.now();
    const decoded = decode(request, { format, sdk });
    const receipt = describe(decoded);
    const passed = (state = 'received') => ({ engine: engineKind, receipt, state, blocks: 0, processingMs: performance.now() - started });
    if (decoded.unsupported || !decoded.units.length || (!guide && !compaction)) return passed();
    const waiting = [...drafts.values()].find(draft => draft.scope === scope);
    if (waiting && waiting.expires > now() && !compaction) return passed('draft-pending');
    if (waiting && !compaction) drafts.delete(waiting.requestId);

    const digests = prefixDigests(decoded.units);
    const isCodex = codex && format === 'responses';
    const boundary = isCodex ? checkpoint(decoded.items) : -1;
    const cache = isCodex ? cacheIdentity(request) : undefined;
    let session = store.find(scope, digests, isCodex ? offer => !offer.codex || offer.codex.cache === cache : undefined);
    // Even an appended checkpoint ends the generation. No submission may
    // cross it, even if the server retained every item of the previous input.
    if (session && boundary >= 0 && decoded.units[session.units - 1].item < boundary) session = undefined;
    const policy = resolvePolicy(settings, { trusted, maxOutput: decoded.maxOutput });
    // A screenshot can disappear again. Accept only the exact shorter request
    // confirmed before externalization, with the very same set of folds. A
    // shared prefix alone never authorizes a rewind or a submitted summary.
    let rewind = false;
    if (!session && !externalized && !compaction && !isCodex && !handoff && policy.injectTool) {
      const last = store.current(scope), anchor = last?.offer.beforeLarge;
      if (anchor && last.units > decoded.units.length && anchor.units === decoded.units.length &&
          anchor.digest === digests.at(-1) && anchor.selection === selection && last.route === route &&
          last.policy === policy.version && !last.offer.codex && last.nextBlock === anchor.nextBlock &&
          decoded.units.every((unit, i) => unit.print === last.known[i].print) &&
          last.blocks.every(block => block.covered.every(([, end]) => end <= anchor.units))) {
        rewind = true;
        session = { ...last, units:anchor.units, digest:anchor.digest, offer:{}, usage:undefined, cadence:freshCadence() };
      }
    }
    if (rewind) pending = undefined;
    else if (submissions) pending = session && submissions.find(batch => batch.binding === session.binding);
    const history = analyse(decoded.units, session?.known);
    // What an earlier notice leaves behind is only good for the same route,
    // settings and choice of engine, on top of the same complete history.
    const applies = mark => mark?.selection === selection && session.route === route && session.policy === policy.version;
    // A notice was answered, but no confirmed request has settled that answer:
    // the plugin restarted, the view expired, or the fold was never confirmed.
    // Its text is gone. The same history under the same conditions may be asked
    // once more.
    const answered = session?.offer.recovery?.submitted ? session.offer.recovery : undefined;
    const interrupted = applies(answered) ? answered : undefined;
    // The model spent the step after a notice on finding the gateway. While that
    // view is valid, the notice is given once more, with ranges of this request.
    const lookup = gatewayLookup(history, { format, wireName: guide?.wireName, since: session?.units });
    const renewal = lookup && !pending && !answered && applies(session?.offer.renewal) &&
      now() >= session.seen && now() - session.seen < 60000 ? session.offer.renewal : undefined;
    // Claude's refreshed tool catalogue may invalidate the prefix. Then only the
    // tier of a normal notice survives, and a new T1 offer must qualify by itself.
    // Never carry ranges, readback permissions, a summary or the fact that one
    // was lost into a new history.
    const renewTier = renewal?.tier ?? (!session && lookup === 'ToolSearch' && !pending && noticeTier === 1 ? 1 : undefined);
    // A lookup that no notice asked for leaves the instructions, and with them
    // the cached prefix, as they are.
    if (lookup && (renewTier || interrupted)) guide = { ...guide, inspect: '' };
    const generation = session?.generation ?? randomUUID();
    const binding = bindingOf(scope, generation);
    const standing = session ? activeBlocks(session.blocks).length : 0;
    // The harness writes its own summary, or folding is switched off. Earlier
    // folds still apply, without instructions and without any change of state.
    if (compaction || !policy.injectTool) {
      if (!standing) return passed(compaction ? 'received' : 'disabled');
      const view = compose(decoded, history, session.blocks, policy, {});
      return { ...passed('folded'), request: view.request, blocks: standing, ranges: [], nudgeOutcome: 'not-injected', nativeSessionId: compaction ? binding : undefined, outcome: null };
    }

    const codexState = isCodex ? codexHistory({ store, scope, session, items: decoded.items, boundary, cache, route, selection, policy })
      : session?.offer.codex?.offset ? { offset: session.offer.codex.offset } : undefined;
    if (codexState?.archives?.length) guide = { ...guide, archived: true };
    // Import into an empty lineage only. An already matching local fold wins.
    // Never cross a server checkpoint or charge the old summary a second time.
    const refused = () => ({ ...passed(), handoffRefused:true });
    let inherited;
    if (handoff && !standing) {
      if (boundary >= 0 || codexState?.offset) return refused();
      inherited = adopt(handoff, history, policy, now());
      if (!inherited?.length) return refused();
    }
    let outcome = inherited ? undefined : consume({ pending, session, decoded, history, policy, binding, route, wireName: guide?.wireName });
    let blocks = inherited ?? outcome?.blocks ?? session?.blocks ?? [];
    let plain;
    try { plain = compose(decoded, history, blocks, policy, { guide }); } catch (error) {
      if (inherited && error.code === 'unsafe-view') return refused();
      if (error.code !== 'unsafe-view' || !outcome?.created.length) throw error;
      // The earlier folds were safe before this submission and still are.
      outcome = { status: 'refused', key: outcome.key, created: [], rejected: [{ reason: 'inseparable' }] };
      blocks = session.blocks;
      plain = compose(decoded, history, blocks, policy, { guide });
    }
    // Compare the same input (including historical tool arguments) with and
    // without the proposed change. Include the actual reminder and any tags.
    const before = outcome?.created.length ? compose(decoded, history, session.blocks, policy, { guide, verified: true }) : undefined;
    function planView(blocks, plain, outcome) {
      const created = outcome?.created ?? [];
      let cadence = session?.route === route ? session.cadence : freshCadence();
      if (created.length) cadence = afterFold(cadence, { tokens: created.reduce((sum, block) => sum + (block.tier === 1 ? block.originalTokens : 0), 0),
        distilled: created.some(block => block.tier > 1) });

      const view = createView(history, blocks, policy);
      const size = measure(session, route, plain.tokens, history.units), overflow = overflows(policy, size.tokens);
      const minChars = overflow ? policy.overflowChars : policy.minChars;
      const ranges = { 1: messageRanges(view, minChars), 2: policy.tiers ? blockRanges(view, 1) : [], 3: policy.tiers ? blockRanges(view, 2) : [] };
      const standingTokens = tier => view.active.reduce((sum, block) => block.tier === tier ? sum + block.summaryTokens : sum, 0);
      let decision = decide(policy, cadence, { ...size, resume: outcome ? undefined : interrupted?.tier, pending: { 1: effectiveTokens(ranges[1], minChars), 2: standingTokens(1), 3: standingTokens(2),
        counts: { 2: view.active.filter(block => block.tier === 1).length, 3: view.active.filter(block => block.tier === 2).length } } });
      if (renewTier && !decision.tier && ranges[renewTier]?.length && (session || decision.amount[1] >= policy.growth))
        decision = { ...decision, tier: renewTier, reason: 'gateway-loaded' };
      const asking = decision.tier !== null && policy.injectNudge;
      const resumed = decision.reason === 'interrupted' || (decision.reason === 'gateway-loaded' && !!renewal?.resumed);
      const tail = notice([outcome && outcomeText(outcome), outcome && policy.remainder && !asking && created.length ? remainderText(ranges[1], history.units) : '',
        asking && resumed ? interruptedText : '', asking ? reminder({ decision, ranges: ranges[decision.tier], units: history.units, policy }) : '']);
      const sent = tail ? compose(decoded, history, blocks, policy, { guide, tail, verified: true }) : plain;
      const nudged = asking && sent.tailed;
      cadence = advance(cadence, { tokens: size.tokens, decision, shown: nudged });
      return { created, ranges, size, decision, asking, resumed: nudged && resumed, sent, nudged, cadence };
    }
    let plan = planView(blocks, plain, outcome);
    if (before && plan.sent.tokens >= before.tokens) {
      // Reject the entire submission and base the next offer on the old view.
      outcome = { status: 'refused', created: [], rejected: [{ reason: 'no-benefit' }] };
      blocks = session.blocks;
      plain = compose(decoded, history, blocks, policy, { guide });
      plan = planView(blocks, plain, outcome);
    }
    const { ranges, size, decision, asking, resumed, sent, nudged, cadence } = plan;
    // Compare final wire values as well as pairing. Only counts leave the
    // worker, never image data, hashes, filenames or retention handles.
    let mediaCheck;
    if (history.units.some(entry => entry.media)) {
      if (!verify(decoded,history.units,sent.hidden,sent.request)) throw fault('unsafe-view');
      mediaCheck = { unchanged:0, foldedToolResults:0 };
      history.units.forEach((entry,index) => {
        if (!entry.media) return;
        if (!sent.hidden.has(index)) mediaCheck.unchanged++;
        else if (entry.kind === 'result') mediaCheck.foldedToolResults++;
      });
    }
    if (inherited && sent.tokens >= compose(decoded, history, [], policy, {guide,verified:true}).tokens) return refused();
    const created = inherited ?? plan.created;
    // A notice of its own cause can be repeated once if its answer gets lost. A
    // repeated one cannot, nor its renewal after loading the gateway. An answer
    // that is still open only outlasts this request if asking had to wait.
    const waits = interrupted && (outcome ? outcome.unattributed : asking || decision.held);
    const recovery = nudged ? (resumed ? undefined : { tier: decision.tier, selection }) : waits ? interrupted : undefined;
    const active = activeBlocks(blocks);
    const context = { engine: engineKind, windowTokens: size.tokens + sent.tokens - plain.tokens, windowLimit: policy.windowKnown ? policy.window : undefined,
      compressedTokens: active.reduce((sum, block) => sum + block.originalTokens, 0), foldCount: blocks.length, measured: size.source === 'usage',
      recentFolds: blocks.slice(-3).reverse().map(block => ({ at: block.at, originalTokens: block.originalTokens, summaryTokens: block.summaryTokens })) };
    const token = randomUUID(), at = now(), known = history.units.map(({ print, tokens }) => ({ print, tokens }));
    const offered = [...ranges[1], ...ranges[2], ...ranges[3]];
    const covered = new Set(created.filter(block => block.tier === 1).flatMap(block => fromRanges(block.covered)));
    const outstanding = unpaid(session);
    const cost = !inherited && created.length ? { request: requestId, replay: (outstanding?.replay ?? 0) + suffixTokens(history.units, plain.hidden, created),
      summaries: (outstanding?.summaries ?? 0) + created.reduce((sum, block) => sum + block.summaryTokens, 0) } : outstanding;
    const beforeLarge = externalized && standing && !created.length && !isCodex && !session.offer.codex &&
      session.route === route && session.policy === policy.version && session.offer.selection === selection
      ? session.offer.beforeLarge ?? (!session.offer.externalized && session.units < history.units.length
        ? { units:session.units, digest:session.digest, nextBlock:session.nextBlock, selection } : undefined) : undefined;
    drafts.set(requestId, {
      requestId, scope, binding, rewind, handoff:!!handoff, base: session?.revision ?? 0, expires: at + draftLife, blocks, known, created, status: outcome?.status,
      consumed: created.flatMap(block => block.children), messages: history.units.slice(session?.units ?? 0),
      originals: history.units.filter(entry => covered.has(entry.seq)).map(entry => ({ seq: entry.seq, text: entry.text,
        raw: entry.kind === 'reasoning' ? JSON.stringify(entry.raw) : undefined })),
      submission: outcome?.key && created.length ? { key: outcome.key, status: outcome.status, saved: before.tokens - sent.tokens } : undefined,
      session: {
        binding, scope, generation, revision: (session?.revision ?? 0) + 1, units: history.units.length, digest: digests.at(-1),
        nextBlock: (session?.nextBlock ?? 1) + created.length, confirmed: digest(requestId + token), format: decoded.format, policy: policy.version, route, cadence,
        offer: { nudged, overflow: decision.overflow || undefined, selection, externalized, beforeLarge, codex: codexState, renewal: nudged && !lookup ? { tier: decision.tier, selection, resumed: resumed || undefined } : undefined, recovery,
          ranges: offered.map(({ tier, startRef, endRef, first, last }) => ({ tier, startRef, endRef, first, last })) },
        last: { request: requestId, estimate: sent.tokens, estimator: estimatorVersion, avoided: active.reduce((sum, block) => sum + block.originalTokens - block.carrierTokens, 0), cost },
        usage: session?.route === route ? session.usage : undefined, economics: session?.economics, context,
        requests: (session?.requests ?? 0) + 1, kind: chat.kind ?? 'task', label: chat.label, model: typeof request.model === 'string' ? request.model.slice(0, 96) : undefined,
        created: session?.created ?? at, seen: at,
      },
    });
    return { ...passed(active.length ? 'folded' : 'prepared'), request: sent.request, blocks: active.length, nativeSessionId: binding, ...(mediaCheck && {mediaCheck}),
      ranges: offered.map(({ tier, startRef, endRef, count, tokens }) => ({ tier, startRef, endRef, count, tokens })),
      nudgeOutcome: nudged ? 'injected' : asking ? 'skipped' : 'not-injected', growthThreshold: policy.growthFloor, reminderReason: decision.reason, context,
      outcome: outcome ? { content: [{ type: 'text', text: JSON.stringify(publicOutcome(outcome)) }], isError: false } : null,
      view: { epoch, revision: (session?.revision ?? 0) + 1, units: history.units.length, accepts: !policy.requireNudge || nudged,
        noticeTier: nudged && !lookup && !resumed ? decision.tier : undefined, recoverable: nudged && !resumed }, confirm: token, usageRequestId: requestId };
  }

  // Says what makes a whole batch unusable, while the model can still correct
  // it. Anything that only concerns single ranges is decided with the history.
  function inspect({ content }) {
    const { problem } = inspectSubmission(content, resolvePolicy(settings));
    return problem ? { problem, retry: settings.requireNudge !== true } : {};
  }

  // The model has answered the notice of the confirmed view. Only this fact is
  // stored, never the answer, and it applies nothing by itself.
  function submitted(view) {
    store.markSubmitted(view);
    return { state: 'submitted' };
  }

  // This confirms our local rewrite, not delivery to the model provider.
  function confirm({ requestId, token, scopes }) {
    const key = digest(requestId + token), draft = drafts.get(requestId);
    if (draft) {
      if (draft.session.confirmed !== key || (scopes && !scopes.includes(draft.scope))) throw fault('stale');
      drafts.delete(requestId);
      if (draft.expires <= now()) return { state: 'expired' };
      store.publish(draft);
      return { state: 'committed', binding: draft.binding, revision: draft.session.revision, status: draft.status, blocksCreated: draft.handoff ? 0 : draft.created.length, ...(draft.handoff && {handoff:true}) };
    }
    const saved = store.confirmation(key);
    if (saved && scopes && !scopes.includes(saved.scope)) throw fault('stale');
    return saved ? { state: 'committed', repeated: true, binding: saved.binding, revision: saved.revision, status: saved.status, blocksCreated: saved.created } : { state: 'unknown' };
  }

  function retrieve({ scope, binding, tool, args, selection = '' }) {
    const session = store.current(scope);
    if (!session || session.binding !== binding) throw fault('stale');
    function* readable() {
      yield session;
      const codex = session.offer.codex;
      if (!codex || codex.selection !== selection) return;
      for (const link of codex.archives ?? []) {
        const source = store.archive(session, link);
        if (source) yield source;
      }
    }
    if (tool === 'search_context') return search(store, readable(), args);
    if (tool === 'decompress') return restore(store, readable(), args);
    throw fault('stale');
  }

  function settle({ binding, requestId, receipt, counts, price }) {
    const { input, cached, created = 0, output } = counts;
    const total = input + cached + created;
    if (![input, cached, created, output, total].every(value => Number.isSafeInteger(value) && value >= 0) || !total) return false;
    return store.settle(binding, receipt, { input, cached, created, output, at: now() }, session => {
      if (session.last.request !== requestId || session.usage?.request === requestId) return;
      const sum = { ...emptyEconomics(), ...session.economics };
      sum.input += total; sum.cached += cached; sum.output += output;
      if (session.last.avoided > 0) {
        const { avoided } = session.last, due = unpaid(session);
        // Only the request that applied a fold shows what was cached again.
        const replay = due ? (due.request === requestId ? Math.min(due.replay, input + created) : due.replay) : 0, summaries = due?.summaries ?? 0;
        sum.receipts++; sum.gross += avoided; sum.replay += replay; sum.summaries += summaries;
        if (due) sum.paid = [...sum.paid ?? [], due.request].slice(-8);
        if (price) {
          sum.priced++;
          sum.saved += avoided * price.cacheRead / 1e6;
          sum.spent += (replay * Math.max(0, (price.cacheWrite ?? price.input) - price.cacheRead) + summaries * price.output) / 1e6;
        }
      }
      return { usage: { request: requestId, tokens: total, estimate: session.last.estimate, estimator: session.last.estimator }, economics: sum };
    });
  }

  function summary(session) {
    const economics = session.economics?.receipts ? session.economics : undefined;
    return { format: session.format, model: session.model, requests: session.requests, seen: session.seen, blocks: session.context.foldCount,
      compressedTokens: session.context.compressedTokens, context: { tokens: session.context.windowTokens, limit: session.context.windowLimit, measured: session.context.measured },
      receipts: economics?.receipts ?? 0, gross: economics?.gross, net: economics && economics.gross - economics.replay - economics.summaries };
  }
  function overview() {
    const { economics, ...totals } = store.totals();
    const sum = emptyEconomics();
    for (const entry of economics) for (const field of Object.keys(sum)) sum[field] += entry[field] ?? 0;
    const complete = sum.receipts > 0 && sum.priced === sum.receipts;
    return { engine: engineKind, ...totals, receipts: sum.receipts, priced: sum.priced, inputTokens: sum.input, cachedTokens: sum.cached, outputTokens: sum.output,
      ...(sum.receipts ? { gross: sum.gross, net: sum.gross - sum.replay - sum.summaries, replay: sum.replay, summaries: sum.summaries } : {}),
      ...(complete ? { savedUsd: sum.saved, spentUsd: sum.spent } : {}) };
  }

  return {
    epoch, prepare, inspect, submitted, confirm, retrieve, settle, overview,
    cancel: ({ requestId }) => drafts.delete(requestId),
    // Drops unconfirmed work of one conversation when its engine changes.
    release({ scopes }) { for (const draft of [...drafts.values()]) if (scopes.includes(draft.scope)) drafts.delete(draft.requestId); return true; },
    bound: groups => groups.map(scopes => store.list({ scopes }).length > 0),
    sessions: groups => groups.map(scopes => { const [latest] = store.list({ scopes }).sort((a, b) => b.seen - a.seen); return latest && summary(latest); }),
    close() { drafts.clear(); store.close(); },
  };
}
