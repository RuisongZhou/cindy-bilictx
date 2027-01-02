// Context folding for Cindy-authorized main chats and individually selected tasks,
// with native Bili or, where the user chose it, the plugin's own local engine.
const channel=new BroadcastChannel('billion-candy');
const stats={requests:0,received:0,transforms:0,blocks:0,errors:0,state:'waiting'};
// Accumulate diagnostic counters across upgrades of this plugin instance.
// Only static reason codes and counts are exposed, never request text or tool arguments.
const stages = { incremental:0, prewarm:0, rangesOffered:0, nudges:0, unreported:0, submitted:0, applied:0 };
const runtimeStatus = () => ({...stats,scope:'instance-history',historyAvailable:!activityError,stages:{...stages}});
function noteStage(reason) {
  stats.lastReason = reason;
  saveActivity();
  if (reason === 'incremental' || reason === 'prewarm') stages[reason]++;
}
function preparedReason(result, wireName, namespace, compaction) {
  if (compaction) return 'compacting';
  if (['disabled-by-bili', 'disabled'].includes(result.state)) return 'disabled';
  if (result.state === 'draft-pending') return 'unconfirmed';
  if (result.state === 'oversized') return 'oversized';
  if (result.request) {
    if (result.ranges?.length) stages.rangesOffered++;
    if (result.nudgeOutcome === 'injected') stages.nudges++;
    if (!result.nudgeOutcome) stages.unreported++;
    if (result.blocks) return 'folded';
    if (result.nudgeOutcome === 'injected') return 'nudged';
    return result.ranges?.length ? 'eligible' : 'no-range';
  }
  if (namespace === undefined) return 'identity';
  const {format,canPrepareResponses,canPrepareGoogle,canPrepareOpenAIChat} = result.receipt;
  if ((format === 'responses' && !canPrepareResponses) || (format === 'google' && !canPrepareGoogle) ||
      (format === 'openai' && !canPrepareOpenAIChat)) return 'unsupported-body';
  return wireName ? 'unsupported-body' : 'no-gateway';
}
const views=new Map();let config,runtimeGeneration,queue=Promise.resolve();
const contextStatusId = 'bili-context';
const usageStatusId = 'bili-usage';
const remoteContextId = 'bili-context-remote';
const contextBySession = new Map();
const historyBySession = new Map();
const cindyUsageBySession = new Map();
const companionStatusSessions = new Set();
const loadingCompanionStatus = new Set();
const statusRefreshTimers = new Map();
const activeTurns = new Map();
const receiptCandidates = new Map();
const latestPayloads = new Map();
// Native compactions requested from the context popover. Display state only.
const compactions = new Map();
// Companions on another computer that are on screen here. Cindy's tools accept
// their chats as device::session, and no local chat ID contains that separator.
const remoteChats = new Map();
const isRemoteChat = id => id.includes('::');
const isCompacting = sessionId => compactions.get(sessionId)?.state === 'running';
// The engine that handled a chat last, as reported by the worker.
const engineBySession = new Map();
const usesLocal = sessionId => engineBySession.get(sessionId)?.engine === 'local';
const listeningSince = Date.now();
const recentSessions = new Map();
const recentEvents = [];
const reportedUsage = {};
const compactTokens = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
const hitRate = new Intl.NumberFormat('en', { maximumFractionDigits: 1 });
const isCount = value => Number.isFinite(value) && value >= 0;
let statusConsumers;
let statusLocale = 'en';

function usageDetails(context, recorded) {
  if (!context && !recorded) return;
  // Cindy's supported harnesses report uncached input separately from
  // cache reads and writes. Match the task chip's denominator.
  const counts = new Map(context?.usage ?? []);
  const { input, output, cached, created } = recorded ?? {
    input: counts.get(0), output: counts.get(1), cached: counts.get(2), created: counts.get(3),
  };
  const measuredInput = isCount(input) && isCount(cached) ? input + cached + (created ?? 0) : undefined;
  return {
    input, output, cached, created,
    total: isCount(measuredInput) && isCount(output) ? measuredInput + output : undefined,
    hitPct: measuredInput > 0 ? 100 * cached / measuredInput : undefined,
    estimatedInput: isCount(input) ? undefined : context?.inputTokens,
  };
}

function routeChanged(previous, next) {
  return ['model', 'providerId', 'agentKind', 'agentDeviceId'].some(key =>
    previous?.[key] && next?.[key] && previous[key] !== next[key]);
}

function currentReply(context, recorded) {
  const reply = recorded?.current;
  if (!reply || (context?.model && context.model !== reply.model) || routeChanged(context, reply)) return;
  if (reply.at >= (context?.requestAt ?? context?.turnStarted ?? 0)) return reply;
}

function turnDetails(context, recorded) {
  if (recorded?.preparing) return;
  // A completed turn can reach the plugin before Cindy persists its reply.
  return usageDetails(context?.requestAt === undefined ? undefined : context,
    context?.usage?.length ? undefined : currentReply(context, recorded)?.counts);
}

function contextDetails(context, recorded) {
  // Every reading taken before a compaction describes the old context.
  if (recorded?.preparing || context?.compactedAt) return;
  const { window, processingMs } = context ?? {};
  // The host measures occupancy even on routes where Bili never sees a
  // request. Never combine a count from one source with another's limit.
  if (!window && recorded?.hostContext) return recorded.hostContext;
  const latest = currentReply(context, recorded);
  // Repeated sends count the prompt multiple times in turn usage. Only a
  // verified single model request can estimate occupied context this way.
  const estimated = context?.estimatedWindow;
  // Only the same Bili snapshot can attest to both usage and capacity.
  const limit = Number.isSafeInteger(window?.windowLimit) && window.windowLimit > 0 ? window.windowLimit : undefined;
  const used = window?.windowTokens ?? estimated ?? (latest?.singleRequest ? usageDetails(undefined, latest.counts).total : undefined);
  if (![limit, used, processingMs].some(isCount)) return;
  return {
    limit,
    used,
    percent: limit > 0 && isCount(used) ? Math.min(100, Math.round(100 * used / limit)) : undefined,
    source: window ? (window.engine === 'local' ? 'local' : 'bili') : isCount(estimated) ? 'request-input' : isCount(used) ? 'last-request' : undefined,
    processingMs,
    compressed: window?.compressedTokens,
    folds: window?.foldCount,
    recentFolds: window?.recentFolds,
  };
}

function compressionDetails(sessionId) {
  const context = contextBySession.get(sessionId);
  // Bili works on the computer that runs the companion. Nothing here can tell
  // whether it is ready there.
  if (isRemoteChat(sessionId)) return { state: 'remote', computer: remoteChats.get(sessionId)?.companion?.computer,
    reason: isCompacting(sessionId) ? 'compacting' : context?.compactedAt ? 'compacted' : undefined };
  if (isCompacting(sessionId)) return { state: 'unavailable', reason: 'compacting' };
  const recorded = cindyUsageBySession.get(sessionId);
  // Another computer sends these requests, so no body will arrive here. A
  // later request on this computer proves the route can be compressed again.
  const { supplier } = recorded ?? {};
  if (supplier && context?.compressionReason !== 'compacted' && !(context?.requestAt > supplier.since))
    return { state: 'unavailable', reason: 'remote-model', computer: supplier.name };
  if (recorded?.preparing) return { state: 'waiting', reason: 'waiting-for-payload' };
  if (context?.compressionReason) return { state: 'unavailable', reason: context.compressionReason };
  // Bili prepared the last request here. Its view expires after a minute, but
  // the next request gets a new one, so an idle chat is still ready. The
  // compress tool checks the age of the view itself.
  if (context?.requestAt !== undefined) return { state: 'available' };
  if (recorded?.missedTurn) return { state: 'unavailable', reason: 'no-payload' };
  return { state: 'waiting', reason: 'waiting-for-payload' };
}

function showHistory(history) {
  if (!history?.turns) return;
  const { total, turns, completeTurns, cacheTurns, cacheInput, cacheHits, input, output, cached, created } = history;
  return {
    turns, cacheTurns, input, output, cached, created,
    total: turns === completeTurns ? total : undefined,
    hitPct: cacheInput > 0 ? 100 * cacheHits / cacheInput : undefined,
  };
}

async function readChatUsagePage(sessionId, args) {
  const result = await cindy.host.call('cindy_helper', 'get_chat_history', {
    session_ids: [sessionId], order: 'desc', include_rewound: false, include_full_history: false, ...args,
  });
  const resultText = result.content?.find(part => part.type === 'text')?.text;
  const page = result.structuredContent ?? JSON.parse(resultText ?? 'null');
  if (result.isError || !page?.ok || !Array.isArray(page.messages))
    throw Object.assign(Error('Cindy history unavailable'), { code: page?.errorCode ?? result.errorCode });
  return page;
}

const isDenied = error => ['PERMISSION_DENIED', 'HISTORY_SCOPE_DENIED'].includes(error?.code);

function historyFailure(state, error) {
  state.historyStatus = isDenied(error) ? 'denied' : 'unavailable';
  state.historyExpires = undefined;
  state.current = undefined;
  state.hostContext = undefined;
  state.missedTurn = false;
  state.liveSample = undefined;
  state.supplier = undefined;
  if (state.historyStatus === 'denied') {
    state.revision = (state.revision ?? 0) + 1;
    state.latest = undefined;
    state.history = undefined;
  }
}

function readRecordedUsage(message, sessionId) {
  if (message.sessionId !== sessionId || message.role !== 'assistant') return;
  const meta = message.agentMeta;
  const usage = meta?.turnUsageDetails;
  if (!usage || meta.failedSamplingAttempt || meta.samplingAttemptPending) return;
  const count = n => Number.isSafeInteger(n) && n >= 0 ? n : undefined;
  const counts = { input: count(usage.inputTokens), output: count(usage.outputTokens),
    cached: count(usage.cacheReadTokens), created: count(usage.cacheCreateTokens ?? usage.cacheCreationTokens) };
  if (!Object.values(counts).some(value => isCount(value) && value > 0)) return;
  const id = message.clientId ?? message.id;
  if (typeof id !== 'string' || !id) return;
  return {
    id, at: Date.parse(message.createdAt), counts, model: usage.model, providerId: usage.providerId,
    costUsd: isCount(meta.turnCostUsd) ? meta.turnCostUsd : undefined,
    replyTo: meta.replyToClientId, singleRequest: (usage.trace?.requests ?? usage.steps) === 1 &&
      (usage.steps == null || usage.steps === 1) && (usage.perModelTokens?.length ?? 1) === 1,
  };
}

function latestReply(messages, sessionId, user) {
  // A newer reply can already exist before Cindy saves its usage.
  const reply = messages.find(message => message.sessionId === sessionId && message.role === 'assistant' &&
    (!user?.clientId || !message.agentMeta?.replyToClientId || message.agentMeta.replyToClientId === user.clientId));
  if (reply?.agentMeta?.turnCompleted === false || reply?.agentMeta?.endReason === 'aborted') return;
  return reply && readRecordedUsage(reply, sessionId);
}

function cindyUsage(sessionId) {
  let state = cindyUsageBySession.get(sessionId);
  if (!state) {
    state = {};
    cindyUsageBySession.set(sessionId, state);
    if (cindyUsageBySession.size > 128) cindyUsageBySession.delete(cindyUsageBySession.keys().next().value);
  }
  return state;
}

const computerName = value => typeof value === 'string' && value.trim().slice(0, 64) || undefined;

// Cindy names the computer whose account runs the model for this chat.
function modelSupplier(runtime, since) {
  const source = runtime?.route_source;
  const device = source?.provider_device_id ?? runtime?.effective?.provider_device_id;
  if ((runtime?.pending && !runtime.active) || (source ? !['device', 'share'].includes(source.kind) : !device || device === 'local')) return;
  return { since, name: computerName(source?.provider_device_name) };
}

// A request carries the model name sent upstream, which can lack the source
// prefix or the [1m] suffix of Cindy's own ID. Two different prefixes are two
// sources whose windows can differ, so those never match.
function sameModel(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !a || !b) return false;
  const [x, y] = [a, b].map(id => id.replace(/\[[^\]]*\]$/, ''));
  return x === y || x.endsWith('/' + y) || y.endsWith('/' + x);
}

// Trust a window only when Cindy reports it for the model that is in use.
function reportedWindow(capacity, model) {
  const limit = capacity?.current_window;
  if (capacity?.available === true && Number.isSafeInteger(limit) && limit > 0 && sameModel(model, capacity.model)) return limit;
}

async function readHost(caps, sessionId, group, name, missed) {
  if (!offersTool(caps, group, name)) return;
  try {
    const reply = await cindy.host.call('cindy_helper', name, { session_id: sessionId });
    const value = reply.isError ? undefined
      : reply.structuredContent ?? JSON.parse(reply.content?.find(part => part.type === 'text')?.text ?? 'null');
    if (value?.ok && value.session_id === sessionId) return value;
  } catch { /* Older hosts may support only a subset of the probes. */ }
  missed?.();
}

// Bili folds relative to the model's window. The user can switch models or
// resize the window at any time, so ask on every request. Cindy allows a hook
// one second per request: only the first request for a model waits, briefly,
// and later ones use the last answer while it refreshes.
const modelWindows = new Map(), latestWindowLookup = new Map();
async function modelWindow(sessionId, route) {
  if (!cindy.host?.capabilities || !route?.model) return;
  const { model, providerId } = route;
  const known = modelWindows.get(sessionId);
  const lookup = (async () => {
    const capacity = await readHost(await cindy.host.capabilities(), sessionId, 'control', 'get_session_context_window');
    // Some request routes leave the provider empty.
    const limit = !providerId || providerId === capacity?.provider_id ? reportedWindow(capacity, model) : undefined;
    // A late answer about the previous model must not replace a newer one.
    if (latestWindowLookup.get(sessionId) !== lookup) return limit;
    modelWindows.delete(sessionId);
    if (limit) modelWindows.set(sessionId, { model, providerId, limit });
    if (modelWindows.size > 128) modelWindows.delete(modelWindows.keys().next().value);
    return limit;
  })().catch(() => {});
  latestWindowLookup.delete(sessionId);
  latestWindowLookup.set(sessionId, lookup);
  if (latestWindowLookup.size > 128) latestWindowLookup.delete(latestWindowLookup.keys().next().value);
  if (known?.model === model && known.providerId === providerId) return known.limit;
  let timer;
  const late = new Promise(resolve => { timer = setTimeout(resolve, 250); });
  return Promise.race([lookup, late]).finally(() => clearTimeout(timer));
}
// Control also contains write operations. Restrict this reader to two
// read-only probes, scoped to the companion session resolved by the caller.
// The only write is the compaction a user confirms in the context popover.
async function readHostState(sessionId) {
  if (!cindy.host?.capabilities) return;
  const caps = await cindy.host.capabilities();
  if (!caps?.ok) return;
  let missed = false;
  const probe = (group, name) => readHost(caps, sessionId, group, name, () => { missed = true; });
  const [digest, runtime, capacity] = await Promise.all([
    probe('history', 'get_task_digest'),
    probe('control', 'get_session_runtime'),
    probe('control', 'get_session_context_window'),
  ]);
  const switchedAt = Math.max(Date.parse(digest?.last_route_change?.at) || 0,
    Date.parse(runtime?.last_route_change?.at) || 0);
  // Messages and route choices waiting behind a running turn do not affect it.
  const waiting = runtime?.active !== true && (digest?.queued_count > 0 || !!runtime?.pending);
  const state = { missed, switchedAt, queued: waiting || digest?.phase === 'provisioning',
    supplier: modelSupplier(runtime, switchedAt), active: runtime?.active === true, compactable: !!runtime && offersTool(caps, 'control', 'control_session') };
  const used = runtime?.context_tokens;
  const route = runtime?.effective;
  if (state.queued || !route || !Number.isSafeInteger(used) || used < 0) return state;
  const started = Date.parse(runtime.started_at);
  // A route switch can precede the next turn. Its initial counter may still
  // belong to the previous route, even after the queued input disappears.
  if (switchedAt && !(started >= switchedAt)) return state;
  const limit = route.harness && route.harness === capacity?.harness && route.model === capacity.model &&
    (route.provider_id ?? null) === (capacity.provider_id ?? null) ? reportedWindow(capacity, route.model) : undefined;
  state.measurement = { source:'cindy', used, ...(limit ? {limit, percent:Math.round(100 * used / limit)} : {}) };
  state.route = { model:route.model, providerId:route.provider_id };
  state.started = started;
  state.completed = runtime.phase === 'completed' && !runtime.active;
  state.running = runtime.phase === 'running' && runtime.active && Number.isFinite(started);
  return state;
}

function updateHostContext(state, host, live, user, reply, active, unseen) {
  const previous = state.liveSample;
  state.liveSample = undefined;
  state.hostContext = undefined;
  state.missedTurn = false;
  if (!host?.measurement || state.preparing || routeChanged(host.route, live) ||
      routeChanged(host.route, state.current)) return;
  if (host.running) {
    // Runtime counters have no per-sample timestamp. A new turn can start
    // with the old counter. Require movement within this turn before use.
    const key = JSON.stringify([host.started, host.switchedAt, host.route, user?.clientId]);
    const used = host.measurement.used;
    const fresh = previous?.key === key && (previous.fresh || previous.used !== used);
    state.liveSample = {key, used, fresh};
    if (fresh && used > 0) state.hostContext = host.measurement;
    return;
  }
  if (!host.completed || active || reply?.agentMeta?.turnCompleted === false ||
      reply?.agentMeta?.endReason === 'aborted' || reply?.agentMeta?.failedSamplingAttempt ||
      reply?.agentMeta?.samplingAttemptPending) return;
  if (user && (!reply || (reply.agentMeta?.replyToClientId && reply.agentMeta.replyToClientId !== user.clientId) ||
      !(Date.parse(reply.createdAt) >= Date.parse(user.createdAt)))) return;
  if (reply && Date.parse(reply.createdAt) < Math.max(host.switchedAt, live?.turnStarted ?? 0)) return;
  // An engine that has just started reports zero until its next turn.
  if (host.measurement.used > 0) state.hostContext = host.measurement;
  // A turn from before the plugin started says nothing about the next one.
  state.missedTurn = unseen;
}

// A lost reply from another computer says nothing about the chat. Keep the last
// complete reading and ask again, a few times in case the answer never comes.
const rereads = 3;
const needsReread = state => state?.missedReads > 0 && state.missedReads <= rereads;

async function refreshCindyUsage(sessionId, { force = false } = {}) {
  if (!cindy.host?.call) return;
  const state = cindyUsage(sessionId);
  if (!force && state.read && state.readRevision === state.revision) return state.read;
  if (!force && Date.now() - (state.checked ?? 0) < 2500) return state;
  state.checked = Date.now();
  const revision = state.revision;
  state.readRevision = revision;
  const read = (async () => {
    // The host returns complete message records. Retain only usage and
    // identifiers, and leave the paginated read to the history popover.
    const previous = contextBySession.get(sessionId);
    const [page, preparation] = await Promise.all([
      readChatUsagePage(sessionId, { roles: ['user', 'assistant'], limit: 8 }),
      readHostState(sessionId).catch(() => undefined),
    ]);
    if (state.read !== read || state.revision !== revision || state !== cindyUsageBySession.get(sessionId)) return state;
    if (isRemoteChat(sessionId)) {
      const missed = !preparation || preparation.missed;
      state.missedReads = missed ? (state.missedReads ?? 0) + 1 : 0;
      if (state.complete && !state.historyStatus && needsReread(state)) return state;
      state.complete ||= !missed;
    }
    state.historyStatus = undefined;
    state.compactable = preparation?.compactable === true;
    state.busy = preparation?.active === true;
    state.supplier = preparation?.supplier;
    const user = page.messages.find(message => message.role === 'user' && message.sessionId === sessionId);
    const latest = latestReply(page.messages, sessionId, user);
    const snapshot = JSON.stringify([latest?.id, latest?.counts]);
    if (state.snapshot !== snapshot) {
      state.snapshot = snapshot;
      state.history = undefined;
      state.historyExpires = undefined;
      state.historyFailedAt = undefined;
    }
    const context = contextBySession.get(sessionId);
    const userAt = Date.parse(user?.createdAt);
    const payload = latestPayloads.get(sessionId);
    const reply = page.messages.find(m => m.sessionId === sessionId && m.role === 'assistant');
    const latestMeasurement = Math.max(context?.requestAt ?? 0, context?.turnStarted ?? 0, latest?.at || 0,
      preparation?.measurement && !context?.requestAt ? Date.parse(reply?.createdAt) || preparation.started || 0 : 0);
    const preparing = preparation?.queued || preparation?.switchedAt > latestMeasurement;
    state.preparing = context === previous && !activeTurns.has(sessionId) && preparing;
    // A delayed reply may be newer than turn-start but answer an older user.
    const previousTurn = payload && userAt <= payload.at && payload.at < context?.turnStarted;
    const answersUser = !user || (latest?.replyTo && user.clientId
      ? latest.replyTo === user.clientId : latest?.at >= userAt);
    // Some routes don't emit turn events. A newer saved user turn supersedes
    // a previous Bili request, even if the model ID stayed the same.
    const lastActivity = context?.compactedAt ?? context?.requestAt ?? context?.turnStarted;
    const afterPayload = !payload || userAt > payload.at;
    if (afterPayload && userAt > (lastActivity ?? payload?.at)) {
      // Preserve a boundary even while an aborted turn is being retried.
      // A page containing only the previous turn must not repopulate it.
      contextBySession.set(sessionId, { turnStarted: userAt });
      activeTurns.delete(sessionId);
      views.delete(sessionId);
      receiptCandidates.delete(sessionId);
      latestPayloads.delete(sessionId);
    }
    state.latest = latest;
    state.current = !activeTurns.has(sessionId) && !previousTurn && answersUser ? latest : undefined;
    const live = contextBySession.get(sessionId);
    updateHostContext(state, context === previous && !previousTurn ? preparation : undefined,
      live, user, reply, activeTurns.has(sessionId), userAt > listeningSince && afterPayload);
    if (!state.preparing && userAt > listeningSince && afterPayload && !live?.compressionReason &&
        live?.requestAt === undefined && currentReply(live, state)) {
      rememberContext(sessionId, { ...live, turnStarted: live?.turnStarted ?? userAt, compressionReason: 'no-payload' });
    } else publishContext(sessionId);
    return state;
  })().catch(error => {
    if (state.read === read && state.revision === revision) historyFailure(state, error);
    publishContext(sessionId);
    return state;
  }).finally(() => {
    if (state.read === read) state.read = undefined;
  });
  state.read = read;
  return read;
}

async function collectHistory(sessionId, stillCurrent = () => true) {
  const history = { turns: 0, cacheTurns: 0, cacheInput: 0, cacheHits: 0, completeTurns: 0, total: 0 };
  const turns = new Set();
  const cursors = new Set();
  let cursor;
  do {
    const page = await readChatUsagePage(sessionId, { roles: ['assistant'], limit: 50, ...(cursor ? { cursor } : {}) });
    if (!stillCurrent()) return;
    for (const message of page.messages) {
      const entry = readRecordedUsage(message, sessionId);
      const key = entry?.replyTo || entry?.id;
      if (!entry || turns.has(key)) continue;
      turns.add(key);
      history.turns++;
      if (isCount(entry.costUsd)) {
        history.costUsd = (history.costUsd ?? 0) + entry.costUsd;
        history.pricedTurns = (history.pricedTurns ?? 0) + 1;
      }
      for (const [field, value] of Object.entries(entry.counts)) {
        if (isCount(value)) history[field] = (history[field] ?? 0) + value;
      }
      const { total, hitPct, input, cached, created, output } = usageDetails(undefined, entry.counts);
      if (isCount(output)) history.outputTurns = (history.outputTurns ?? 0) + 1;
      if (isCount(hitPct)) {
        history.cacheTurns++;
        history.cacheInput += input + cached + (created ?? 0);
        history.cacheHits += cached;
        if (created > 0) history.cacheWrites = (history.cacheWrites ?? 0) + created;
      }
      if (isCount(total)) {
        history.completeTurns++;
        history.total += total;
      }
    }
    cursor = page.nextCursor;
    if ((page.hasMore && !cursor) || (cursor && (typeof cursor !== 'string' || cursors.has(cursor)))) throw Error('Invalid Cindy history cursor');
    if (cursor) cursors.add(cursor);
  } while (cursor);
  return history;
}

// Rebuild from saved replies, never add these totals to the native ledger.
// Multiple Bili lineages can correspond to a single Cindy conversation.
async function measuredOverview() {
  if (!cindy.host?.call) return;
  const cfg = await settings();
  const runtime = await maintenanceRpc('runtime/open', await runtimeParams(cfg));
  const sessions = new Map(), cursors = new Set();
  let cursor;
  do {
    const result = await cindy.host.call('cindy_helper','list_sessions',{
      source:'bot', limit:100, ...(cursor ? {cursor} : {}),
    });
    const page = result.structuredContent ?? JSON.parse(result.content?.find(x=>x.type==='text')?.text ?? 'null');
    if (result.isError || !page?.ok || !Array.isArray(page.sessions)) throw Error('Session directory unavailable');
    const candidates = page.sessions.filter(s=>s.companion?.role==='canonical' && s.companion.id &&
      typeof s.id === 'string' && !s.id.includes('::')).map(s=>({sessionId:s.id,id:s.companion.id}));
    if (candidates.length) {
      const bound = new Set(await maintenanceRpc('runtime/bound-companions',{candidates}));
      for (const {sessionId,id} of candidates) if (bound.has(sessionId)) sessions.set(sessionId,id);
    }
    cursor = page.nextCursor;
    if ((page.hasMore && !cursor) || (cursor && (typeof cursor !== 'string' || cursors.has(cursor)))) throw Error('Invalid directory cursor');
    cursors.add(cursor);
  } while (cursor);
  const totals = { chats:0, turns:0, cacheTurns:0, cacheInput:0, cacheHits:0, pricedTurns:0, outputTurns:0 };
  for (const [sessionId,id] of sessions) {
    const target = await cindy.targets.resolve({session:sessionId}).catch(()=>null);
    if (target?.kind !== 'bot' || target.id !== id) continue;
    const history = await collectHistory(sessionId);
    if (!history.turns) continue;
    totals.chats++;
    for (const k of ['turns','cacheTurns','cacheInput','cacheHits','cacheWrites','output','outputTurns','pricedTurns','costUsd']) {
      if (isCount(history[k])) totals[k] = (totals[k] ?? 0) + history[k];
    }
  }
  const current = await maintenanceRpc('component/status');
  if (current.runtimeId !== runtime.component.runtimeId) throw Error('Component changed');
  return totals;
}

async function readCindyHistory(sessionId, state) {
  if (!state || state.historyStatus) return;
  const snapshot = state.snapshot;
  // The history API does not return a revision. An edit or rewind can
  // change earlier pages without touching the newest assistant reply.
  if (state.historyKey === snapshot && Date.now() < state.historyExpires) return state.history;
  if (state.historyRead) return state.historyRead;
  // The popover asks every few seconds, and a retry starts at the first page.
  if (isRemoteChat(sessionId) && Date.now() - state.historyFailedAt < 15000) return state.history;
  const revision = state.revision;
  state.historyRead = (async () => {
    const current = () => state.revision === revision && state.snapshot === snapshot && !state.historyStatus;
    const history = await collectHistory(sessionId, current);
    if (!history || !current()) return;
    state.historyKey = snapshot;
    // Every page of a remote chat crosses the network. A new reply still
    // starts a new read.
    state.historyExpires = Date.now() + (isRemoteChat(sessionId) ? 600000 : 30000);
    state.history = history;
    state.historyFailedAt = undefined;
    publishContext(sessionId);
    return history;
  })().catch(error => {
    if (error?.code === 'PERMISSION_DENIED' || (state.revision === revision && isDenied(error))) historyFailure(state, error);
    // An earlier page that cannot be read does not affect the current reading.
    else if (state.revision === revision) state.historyFailedAt = Date.now();
    publishContext(sessionId);
    return state.history;
  }).finally(() => { state.historyRead = undefined; });
  return state.historyRead;
}

async function updateUsageHistory(sessionId, sample) {
  const recorded = cindyUsageBySession.get(sessionId);
  const cfg = config ? await config : await (await fetch('/kv')).json();
  if (!/^[a-f0-9-]{36}$/.test(cfg._nativeOwnerKey ?? '')) return;
  const history = await rpc('runtime/companion-usage', { ...await runtimeParams(cfg), sessionId, sample });
  if (recorded && recorded !== cindyUsageBySession.get(sessionId)) return;
  // A read started at mount can finish after a newer turn was recorded.
  if ((history?.turns ?? 0) >= (historyBySession.get(sessionId)?.turns ?? 0)) {
    historyBySession.delete(sessionId);
    historyBySession.set(sessionId, history);
    if (historyBySession.size > 128) historyBySession.delete(historyBySession.keys().next().value);
  }
  return historyBySession.get(sessionId);
}

function forgetCompanion(sessionId) {
  compactions.delete(sessionId);
  receiptCandidates.delete(sessionId);
  latestPayloads.delete(sessionId);
  if (views.get(sessionId)?.target.kind === 'bot') views.delete(sessionId);
  stopCompanionStatus(sessionId);
  contextBySession.delete(sessionId);
  historyBySession.delete(sessionId);
  cindyUsageBySession.delete(sessionId);
  publishContext(sessionId);
}

function usageHistory(sessionId, recorded) {
  if (recorded?.historyStatus === 'denied') return;
  return recorded?.history ?? historyBySession.get(sessionId);
}

function stopCompanionStatus(sessionId) {
  companionStatusSessions.delete(sessionId);
  clearTimeout(statusRefreshTimers.get(sessionId));
  statusRefreshTimers.delete(sessionId);
}

function loadCompanionStatus(sessionId) {
  if (loadingCompanionStatus.has(sessionId) || statusRefreshTimers.has(sessionId)) return;
  loadingCompanionStatus.add(sessionId);
  void cindy.targets.resolve({ session: sessionId }).then(async target => {
    if (target?.kind !== 'bot' || !target.id) return forgetCompanion(sessionId);
    if (!statusConsumers?.has(sessionId)) return;
    const mounted = companionStatusSessions.has(sessionId);
    companionStatusSessions.add(sessionId);
    if (!mounted) publishContext(sessionId);
    const recorded = await refreshCindyUsage(sessionId);
    if (!mounted && companionStatusSessions.has(sessionId) && !recorded?.latest &&
        recorded?.historyStatus !== 'denied' && !historyBySession.has(sessionId)) {
      await updateUsageHistory(sessionId).then(() => publishContext(sessionId)).catch(() => {});
    }
  }).catch(() => forgetCompanion(sessionId)).finally(() => {
    loadingCompanionStatus.delete(sessionId);
    // Hosted Codex may deliver neither turn events nor a payload. Refresh
    // only while the main chat's status bar is mounted, even with no popover.
    if (!cindy.host?.call || !companionStatusSessions.has(sessionId) ||
        cindyUsageBySession.get(sessionId)?.historyStatus === 'denied') return;
    statusRefreshTimers.set(sessionId, setTimeout(() => {
      statusRefreshTimers.delete(sessionId);
      if (statusConsumers?.has(sessionId)) loadCompanionStatus(sessionId);
    }, 3500));
  });
}

function contextTitle(context) {
  const percent = isCount(context?.percent) ? `${context.percent}%`
    : isCount(context?.used) ? `${context.source === 'cindy' ? '' : '≈'}${compactTokens.format(context.used)} tok` : '—';
  return `${statusLocale === 'zh-CN' ? '上下文' : 'Context'} ${percent}`;
}

function contextEntry(sessionId) {
  const recorded = cindyUsageBySession.get(sessionId);
  const context = contextDetails(contextBySession.get(sessionId), recorded);
  if (isRemoteChat(sessionId) ? recorded?.historyStatus === 'denied'
    : !context?.source && !companionStatusSessions.has(sessionId)) return { visible: false };
  const chinese = statusLocale === 'zh-CN';
  if (isCompacting(sessionId)) return { title: chinese ? '上下文 · 压缩中…' : 'Context · Compacting…', visible: true };
  const { reason } = compressionDetails(sessionId);
  const unavailable = reason === 'no-payload' ? (chinese ? ' · 压缩不可用' : ' · Compression unavailable')
    : reason !== 'remote-model' ? '' : usesLocal(sessionId) ? (chinese ? ' · 压缩不可用' : ' · Compression unavailable')
    : (chinese ? ' · Bili 不可用' : ' · Bili unavailable');
  return { title: contextTitle(context) + unavailable, visible: true };
}

function usageEntry(sessionId) {
  const recorded = cindyUsageBySession.get(sessionId);
  if (recorded?.preparing || (isRemoteChat(sessionId) && recorded?.historyStatus === 'denied')) return { visible: false };
  const usage = turnDetails(contextBySession.get(sessionId), recorded);
  const history = showHistory(usageHistory(sessionId, recorded));
  if (!usage && !history && !recorded?.latest && !recorded?.historyStatus) return { visible: false };
  const chinese = statusLocale === 'zh-CN';
  let title = chinese ? 'Token 用量' : 'Token usage';
  if (isCount(usage?.total)) title = compactTokens.format(usage.total) + ' tok';
  else if (isCount(usage?.estimatedInput)) {
    title = (chinese ? '请求输入估算 ≈' : 'Estimated request input ≈') + compactTokens.format(usage.estimatedInput) + ' tok';
  }
  if (isCount(usage?.hitPct)) {
    title += (chinese ? ' · 缓存命中率 ' : ' · Cache hit rate ') + hitRate.format(usage.hitPct) + '%';
  } else if (!usage && isCount(history?.hitPct)) {
    title = (chinese ? '会话累计 · 缓存命中率 ' : 'Session total · Cache hit rate ') + hitRate.format(history.hitPct) + '%';
  }
  return { title, visible: true };
}

function publishContext(sessionId) {
  const chat = remoteChats.get(sessionId);
  if (chat?.shown) publishRemoteChat(sessionId, chat);
  if (!statusConsumers?.has(sessionId)) return;
  void cindy.ui.updateContribution(contextStatusId, () => contextEntry(sessionId), { sessionId }).catch(() => {});
  void cindy.ui.updateContribution(usageStatusId, () => usageEntry(sessionId), { sessionId }).catch(() => {});
}

function rememberContext(sessionId, context) {
  const hadContext = contextBySession.delete(sessionId);
  if (context) {
    contextBySession.set(sessionId, context);
    if (contextBySession.size > 128) {
      const oldest = contextBySession.keys().next().value;
      contextBySession.delete(oldest);
      publishContext(oldest);
    }
    publishContext(sessionId);
  } else if (hadContext) {
    publishContext(sessionId);
  }
}

function clearTurnMetrics(sessionId, turnStarted, details) {
  const recorded = cindyUsageBySession.get(sessionId);
  if (recorded) {
    recorded.revision = (recorded.revision ?? 0) + 1;
    recorded.preparing = false;
    recorded.current = undefined;
    recorded.hostContext = undefined;
    recorded.missedTurn = false;
    recorded.liveSample = undefined;
    recorded.checked = undefined;
  }
  rememberContext(sessionId, { turnStarted, ...details });
}

function rememberBypass(sessionId, payload, route, reason) {
  if (latestPayloads.get(sessionId) !== payload) return;
  const recorded = cindyUsageBySession.get(sessionId);
  if (recorded) recorded.supplier = undefined;
  clearTurnMetrics(sessionId, payload.at, {
    model: route?.model, providerId: route?.providerId, compressionReason: reason,
  });
}

function rememberResult(sessionId, target, result, route, requestAt, compressionReason, gateway) {
  if (target.kind !== 'bot') return rememberContext(sessionId);
  const recorded = cindyUsageBySession.get(sessionId);
  if (recorded) recorded.preparing = false;
  const snapshot = result.context;
  const window = snapshot && [snapshot.windowTokens, snapshot.compressedTokens].every(isCount)
    ? snapshot : undefined;
  const priorMs = activeTurns.has(sessionId) ? contextBySession.get(sessionId)?.processingMs : undefined;
  const processingMs = isCount(result.processingMs) ? (priorMs ?? 0) + result.processingMs : undefined;
  // Only a complete, unchanged Responses input measures what was sent.
  // A transformed request may be much smaller than this pre-fold estimate.
  const { inputTokens, canPrepareResponses } = result.receipt;
  const estimatedWindow = !result.request && canPrepareResponses && isCount(inputTokens) ? inputTokens : undefined;
  rememberContext(sessionId, { window, processingMs, inputTokens, estimatedWindow, gateway, requestAt,
    messages: result.request ? result.receipt.messageCount : undefined,
    turnStarted: activeTurns.get(sessionId)?.startedAt, model: route?.model, providerId: route?.providerId,
    agentKind: route?.agentKind, agentDeviceId: route?.agentDeviceId, compressionReason });
}

// Persist diagnostics separately from live views. Never restore a pending
// compression, active turn, request body, message reference or permission.
const activityCounts = ['requests','received','transforms','errors'];
const usageFields = ['inputTokens','outputTokens','cacheReadTokens','cacheCreationTokens'];
let activityRevision = 0, activityReady, activityWrite, activityTimer;
let activityDirty = false, activityError = false;

function addCounters(dest, source, fields) {
  for (const key of fields) {
    const value = source?.[key];
    if (Number.isSafeInteger(value) && value >= 0) dest[key] = (dest[key] ?? 0) + value;
  }
}

function restoreActivity() {
  activityReady ??= (async () => {
    const params = await runtimeParams(await settings());
    const saved = await maintenanceRpc('runtime/activity',params);
    if (saved?.schema === 1) {
      if (!Number.isSafeInteger(saved.revision) || !Array.isArray(saved.sessions) || !Array.isArray(saved.events))
        throw Error('Invalid activity history');
      // New hooks can finish before this read returns. Merge that prefix
      // exactly once and give the new session details precedence.
      const merged = new Map(saved.sessions.map(session => [session.id,session]));
      for (const [id,session] of recentSessions) {
        const older = merged.get(id);
        merged.delete(id);
        merged.set(id,{...session, requests:session.requests + (older?.requests ?? 0)});
      }
      recentSessions.clear();
      for (const [id,session] of [...merged].slice(-128)) recentSessions.set(id,session);
      recentEvents.push(...saved.events.slice(0,100-recentEvents.length));
      addCounters(stats,saved.counters,activityCounts);
      addCounters(stages,saved.stages,Object.keys(stages));
      addCounters(reportedUsage,saved.usage,usageFields);
      stats.lastReason ??= saved.lastReason;
      activityRevision = saved.revision;
    }
    activityError = false;
    return params;
  })().catch(() => { activityReady = undefined; activityError = true; });
  return activityReady;
}

async function flushActivity() {
  if (activityWrite) return activityWrite;
  activityWrite = (async () => {
    const params = await restoreActivity();
    if (!params) return;
    while (activityDirty) {
      activityDirty = false;
      const snapshot = {
        schema:1, revision:activityRevision + 1, lastReason:stats.lastReason,
        counters:Object.fromEntries(activityCounts.map(key => [key,stats[key]])),
        stages:{...stages}, usage:{...reportedUsage},
        sessions:[...recentSessions.values()], events:recentEvents.slice(),
      };
      const revision = await maintenanceRpc('runtime/activity',{...params,snapshot});
      if (revision !== snapshot.revision) throw Error('Activity checkpoint failed');
      activityRevision = revision;
      activityError = false;
    }
  })().catch(() => {
    activityDirty = true;
    activityError = true;
  }).finally(() => { activityWrite = undefined; });
  return activityWrite;
}

function saveActivity() {
  activityDirty = true;
  // Never start a worker or wait on disk in the request verdict path.
  activityTimer ??= setTimeout(() => {
    activityTimer = undefined;
    void flushActivity();
  }, 50);
}

function recordEvent(event) {
  recentEvents.unshift({ at: Date.now(), ...event });
  if (recentEvents.length > 100) recentEvents.pop();
  saveActivity();
}

function recordRequest(sessionId, target, request, result, state) {
  const previous = recentSessions.get(sessionId);
  const session = {
    id: sessionId,
    label: typeof target.label === 'string' ? target.label.slice(0, 96) : undefined,
    kind: target.kind,
    model: typeof request?.model === 'string' && !reservedHandle.test(request.model) ? request.model.slice(0, 96) : undefined,
    format: result?.receipt.format,
    requests: (previous?.requests ?? 0) + 1,
    at: Date.now(),
    state,
    reason: stats.lastReason,
    processingMs: result?.processingMs,
    inputTokens: result?.receipt.inputTokens,
    context: result?.context,
    engine: result?.engine,
    nativeSessionId: result?.engine === 'local' ? undefined : result?.nativeSessionId,
  };
  recentSessions.delete(sessionId);
  recentSessions.set(sessionId, session);
  if (recentSessions.size > 128) recentSessions.delete(recentSessions.keys().next().value);
  const turn = activeTurns.get(sessionId);
  if (result && turn) turn.kind = target.kind;
  recordEvent({ state, sessionId, reason:session.reason, format: session.format, processingMs: session.processingMs });
}

function selectPrice(snapshot, candidate, latest) {
  const {model,providerId,agentKind,priority} = candidate;
  const provider = latest.providerId || providerId;
  if (!snapshot?.ok || !provider || typeof model !== 'string' || !agentKind) return;
  const quotes = snapshot.quotes?.find(entry => entry.model === model)?.quotes;
  if (!Array.isArray(quotes)) return;
  const matches = quotes.filter(q => q.currency === 'USD' && q.source === 'provider-reference' &&
    q.providerId?.toLowerCase() === provider.toLowerCase());
  const agent = agentKind === 'cc' ? 'claude-code' : agentKind;
  const exact = matches.filter(q => q.agents?.includes(agent));
  const eligible = exact.length ? exact : matches.filter(q => q.agents?.includes('pi'));
  if (eligible.length !== 1) return;
  const tariff = priority ? eligible[0].priority : eligible[0];
  if (!tariff) return;
  const {input,cached,created=0} = latest.counts;
  const total = input + cached + created;
  const bands = (tariff.inputTokenPriceBands ?? []).filter(b => total >= b.minInputTokens &&
    (b.maxInputTokens == null || total < b.maxInputTokens));
  if (bands.length > 1) return;
  const rate = key => bands[0]?.[key] ?? tariff[key];
  const price = {input:rate('inputPerMtok'),output:rate('outputPerMtok'),
    cacheRead:rate('cacheReadPerMtok'),cacheWrite:rate('cacheCreatePerMtok')};
  if (![price.input,price.cacheRead,price.output].every(isCount) || !price.input ||
      (created && !isCount(price.cacheWrite))) return;
  return price;
}

async function receiptPrice(candidate, latest) {
  if (!cindy.host?.capabilities) return;
  const caps = await cindy.host.capabilities();
  if (!caps?.ok || !caps.features?.['models.publicPrices']) return;
  const result = await cindy.host.call('model-prices','quote',{models:[candidate.model]});
  if (result.isError) return;
  const snapshot = result.structuredContent ?? JSON.parse(result.content?.find(x => x.type === 'text')?.text ?? 'null');
  return selectPrice(snapshot,candidate,latest);
}

// Usage is reported by turn. Only a fresh single-request reply with a
// matching user message, model, target and prepared view can enter Bili.
async function settleReply(candidate, eventCounts) {
  const { sessionId, target, model, requestId, at } = candidate;
  const current = () => receiptCandidates.get(sessionId) === candidate && !maintenance.active && Date.now()-at < 300000;
  if (!current()) return;
  const resolved = await cindy.targets.resolve({session:sessionId});
  if (!current() || resolved?.kind !== target.kind || resolved.id !== target.id) return;
  const page = await readChatUsagePage(sessionId, {roles:['user','assistant'],limit:8});
  if (!current()) return;
  const user = page.messages.find(m => m.role === 'user' && m.sessionId === sessionId);
  const latest = latestReply(page.messages, sessionId, user);
  if (!latest || !(latest.at >= at) || !user?.clientId || latest.replyTo !== user.clientId) return;
  if (!(Date.parse(user.createdAt) <= at) || !latest.singleRequest || latest.model !== model || routeChanged(candidate, latest)) return;
  const counts = latest.counts;
  if (eventCounts && Object.keys(counts).some(k => isCount(eventCounts[k]) && eventCounts[k] !== (counts[k] ?? 0))) return;
  if (![counts.input,counts.cached,counts.output].every(isCount)) return;
  // Resolve optional reference rates outside the hook. A slow or missing
  // quote must not prevent the token receipt from reaching the ledger.
  const price = await Promise.race([receiptPrice(candidate,latest).catch(()=>undefined),
    new Promise(resolve=>setTimeout(resolve,1500))]);
  if (!current()) return;
  receiptCandidates.delete(sessionId);
  await rpc('runtime/settle-usage',{sessionId,requestId,messageId:latest.id,counts,price});
}

function checkReceipt(candidate, counts) {
  // A saved reply may arrive shortly after the turn-end event. The next
  // payload invalidates this check even if its own hook is bypassed.
  if (!candidate || !cindy.host?.call) return;
  const check = async attempt => {
    try { await settleReply(candidate,counts); }
    catch { if (receiptCandidates.get(candidate.sessionId) === candidate) receiptCandidates.delete(candidate.sessionId); }
    if (receiptCandidates.get(candidate.sessionId) !== candidate) return;
    const delays = counts ? [500,2000] : [8000,16000,32000];
    if (attempt < delays.length) setTimeout(() => void check(attempt+1),delays[attempt]);
    else receiptCandidates.delete(candidate.sessionId);
  };
  return check(0);
}

async function refreshCompletedTurn(sessionId) {
  // On routes without payloads, the saved reply can arrive after turn-end.
  // Retry once while the same turn is still on screen.
  if (!cindy.host?.call) return;
  const state = cindyUsage(sessionId);
  const revision = state.revision;
  await refreshCindyUsage(sessionId);
  if (revision !== state.revision || state.historyStatus || currentReply(contextBySession.get(sessionId), state)) return;
  setTimeout(() => {
    if (state !== cindyUsageBySession.get(sessionId) || revision !== state.revision ||
        !companionStatusSessions.has(sessionId) || state.historyStatus || activeTurns.has(sessionId)) return;
    state.checked = undefined;
    void refreshCindyUsage(sessionId);
  }, 500);
}

// Payloads are counted on arrival, while turn events wait for the queue. Count
// them on the turn that has begun, even if its start is still waiting.
const arrivedTurns = new Map();
function noteTurnStart(sessionId) {
  arrivedTurns.delete(sessionId);
  arrivedTurns.set(sessionId, { requests: 0, startedAt: Date.now() });
  if (arrivedTurns.size > 128) arrivedTurns.delete(arrivedTurns.keys().next().value);
}

function handleTurn(msg) {
  if (msg.dropped) {
    views.clear();
    activeTurns.clear();
    receiptCandidates.clear();
    for (const id of new Set([...contextBySession.keys(), ...cindyUsageBySession.keys()])) {
      if (!isRemoteChat(id)) clearTurnMetrics(id, Date.now());
    }
  }
  const { sessionId, usage, model } = msg.data ?? {};
  if (!sessionId) return;
  if (msg.name === 'did-turn-start') {
    const turn = msg.turn ?? { requests: 0, startedAt: Date.now() };
    if (arrivedTurns.get(sessionId) === turn) arrivedTurns.delete(sessionId);
    activeTurns.delete(sessionId);
    receiptCandidates.delete(sessionId);
    activeTurns.set(sessionId, turn);
    if (activeTurns.size > 128) activeTurns.delete(activeTurns.keys().next().value);
    // A request of this turn may already have been sent unchanged. Keep why.
    if (turn.requests && contextBySession.get(sessionId)?.turnStarted >= turn.startedAt) return;
    clearTurnMetrics(sessionId, turn.startedAt, { model });
    return;
  }
  const turn = activeTurns.get(sessionId);
  activeTurns.delete(sessionId);
  const recorded = cindyUsageBySession.get(sessionId);
  if (recorded) {
    recorded.revision = (recorded.revision ?? 0) + 1;
    recorded.checked = undefined;
    recorded.history = undefined;
    recorded.historyExpires = undefined;
  }
  if (!turn?.kind) {
    if (msg.data?.endReason && msg.data.endReason !== 'completed') receiptCandidates.delete(sessionId);
    if (routeChanged(contextBySession.get(sessionId), { model })) {
      views.delete(sessionId);
      receiptCandidates.delete(sessionId);
      clearTurnMetrics(sessionId, turn?.startedAt ?? Date.now(), { model });
    }
    if (turn?.requests === 0 && msg.data?.endReason === 'completed' && usageFields.some(field => usage?.[field] > 0)) {
      views.delete(sessionId);
      rememberContext(sessionId, { turnStarted: turn.startedAt, model: model ?? contextBySession.get(sessionId)?.model,
        compressionReason: 'no-payload' });
    }
    if (companionStatusSessions.has(sessionId)) {
      if (turn && msg.data?.endReason === 'completed') void refreshCompletedTurn(sessionId);
      else void refreshCindyUsage(sessionId);
    }
    return;
  }
  // Keep the host's separate uncached, cache-read, and cache-write counts.
  const fields = usageFields;
  const entries = fields.flatMap((field, index) => isCount(usage?.[field]) ? [[index, usage[field]]] : []);
  const session = recentSessions.get(sessionId);
  if (entries.length) {
    const sample = {};
    for (const [index, value] of entries) {
      const field = fields[index];
      sample[field] = value;
      reportedUsage[field] = (reportedUsage[field] ?? 0) + value;
    }
    if (session) session.usage = sample;
    saveActivity();
  }
  const context = contextBySession.get(sessionId);
  if (isCount(context?.processingMs)) rememberContext(sessionId, { ...context, usage: entries });
  const { input, output, cached, created } = usageDetails({usage:entries});
  const counts = { input, output, cached, created };
  if (turn.requests !== 1 || msg.data.endReason !== 'completed') receiptCandidates.delete(sessionId);
  const settle = checkReceipt(receiptCandidates.get(sessionId), counts);
  const save = turn.kind === 'bot' && entries.length
    ? updateUsageHistory(sessionId, counts).then(() => publishContext(sessionId)).catch(() => {}) : undefined;
  return Promise.all([save,settle]);
}

// Called when the engine on this computer changes. It never handles remote chats.
function clearContext(biliOnly = false) {
  for (const id of [...contextBySession.keys()]) if (!isRemoteChat(id) && (!biliOnly || !usesLocal(id))) contextBySession.delete(id);
  statusConsumers?.forEach(publishContext);
}

function invalidateBili() {
  for (const [id, view] of views) if (!view.local) views.delete(id);
  clearContext(true);
  runtimeGeneration = undefined;
}

// Bili's own window stays with the computer that runs the companion. Readings
// of a remote chat come from Cindy's tools.
function publishRemoteChat(key, chat) {
  const entries = {
    [contextStatusId]: () => contextEntry(key),
    [usageStatusId]: () => usageEntry(key),
    // Cindy before 0.1.212 shows plain text here instead of the two buttons.
    // Without a popover, the counts belong in the text.
    [remoteContextId]: () => {
      if (chat.consumers.has(contextStatusId)) return { visible: false };
      const { percent, used, limit } = contextDetails(contextBySession.get(key), cindyUsageBySession.get(key)) ?? {};
      const entry = contextEntry(key);
      return entry.visible && isCount(percent) ? { ...entry,
        title: `${entry.title} · ${compactTokens.format(used)} / ${compactTokens.format(limit)}` } : entry;
    },
  };
  for (const [id, consumer] of chat.consumers) void cindy.ui.updateContribution(id, entries[id], consumer).catch(() => {});
}

// Local chats show these entries only for a companion's main chat.
async function remoteCompanion(key, device) {
  const cursors = new Set();
  let cursor;
  do {
    const result = await cindy.host.call('cindy_helper', 'list_sessions', { source: 'bot', device, limit: 100, ...(cursor ? { cursor } : {}) });
    const page = result.structuredContent ?? JSON.parse(result.content?.find(part => part.type === 'text')?.text ?? 'null');
    const group = page?.groups?.find(item => item.deviceId === device);
    if (result.isError || !group?.ok || !Array.isArray(group.sessions)) throw Error('Remote session directory unavailable');
    const session = group.sessions.find(item => item.id === key);
    if (session) return session.companion?.role === 'canonical' &&
      { computer: computerName(group.deviceName) };
    cursor = group.hasMore ? group.nextCursor : undefined;
    if (cursors.has(cursor)) return false;
    cursors.add(cursor);
  } while (cursor);
  return false;
}

// No turn events arrive from another computer. Poll its small runtime record
// and read recent messages only after a change, once more in case the reply
// was saved late, and otherwise once a minute.
async function watchRemoteChat(key, chat) {
  const current = () => remoteChats.get(key) === chat;
  let delay = 5000;
  try {
    chat.companion ??= await remoteCompanion(key, chat.device);
    if (!current() || !chat.companion) return;
    const runtime = await readHost(await cindy.host.capabilities(), key, 'control', 'get_session_runtime');
    if (!current()) return;
    const seen = runtime && JSON.stringify([runtime.phase, runtime.started_at, runtime.last_activity_at,
      runtime.context_tokens, runtime.generation, runtime.last_route_change?.at, runtime.pending]);
    const changed = seen !== chat.seen;
    if (!changed && chat.settled && Date.now() - chat.readAt < 60000) return;
    chat.seen = seen;
    chat.readAt = Date.now();
    const recorded = await refreshCindyUsage(key, { force: true });
    if (!current()) return;
    chat.settled = !changed && recorded?.historyStatus !== 'unavailable' && !needsReread(recorded);
    // Later reads publish their own result.
    if (!chat.shown) {
      chat.shown = true;
      publishContext(key);
    }
  } catch {
    delay = 15000;
  } finally {
    if (current() && chat.companion !== false) chat.timer = setTimeout(() => void watchRemoteChat(key, chat), delay);
  }
}

function syncRemoteChats(consumers) {
  const wanted = new Map();
  for (const item of consumers) {
    if (![contextStatusId, usageStatusId, remoteContextId].includes(item.id) ||
        !item.sessionId || !item.deviceId || !item.subscriptionId) continue;
    const key = `${item.deviceId}::${item.sessionId}`;
    if (!wanted.has(key)) wanted.set(key, { device: item.deviceId, consumers: new Map() });
    wanted.get(key).consumers.set(item.id, item);
  }
  for (const [key, chat] of remoteChats) {
    const next = wanted.get(key)?.consumers;
    // A new subscription follows a reconnect. Cindy rejects readings that
    // started before it, so begin again without the earlier ones.
    if (next && [...next].every(([id, item]) => (chat.consumers.get(id) ?? item).subscriptionId === item.subscriptionId)) {
      chat.consumers = next;
      if (chat.shown) publishRemoteChat(key, chat);
      continue;
    }
    clearTimeout(chat.timer);
    remoteChats.delete(key);
    // Until the next message, the engine's counter is too low after compacting.
    if (!contextBySession.get(key)?.compactedAt) contextBySession.delete(key);
    cindyUsageBySession.delete(key);
  }
  if (!cindy.host?.call || !cindy.host.capabilities) return;
  for (const [key, chat] of wanted) {
    if (remoteChats.has(key)) continue;
    remoteChats.set(key, chat);
    void watchRemoteChat(key, chat);
  }
}

function syncStatusConsumers(consumers = []) {
  syncRemoteChats(consumers);
  statusConsumers = new Set(consumers.filter(item =>
    [contextStatusId, usageStatusId].includes(item.id) && item.sessionId && !item.deviceId)
    .map(item => item.sessionId));
  for (const sessionId of companionStatusSessions) {
    if (!statusConsumers.has(sessionId)) stopCompanionStatus(sessionId);
  }
  for (const sessionId of statusConsumers) {
    publishContext(sessionId);
    loadCompanionStatus(sessionId);
  }
}

function setStatusLocale(context) {
  statusLocale = (context?.uiLocale ?? context?.locale) === 'zh-CN' ? 'zh-CN' : 'en';
  statusConsumers?.forEach(publishContext);
  remoteChats.forEach((_, key) => publishContext(key));
}

let maintenance={active:false,phase:'idle',component:null,versions:[],migration:null,error:null};
const maintenanceResults=new Map();
let maintenanceStatusRequest;
const publishMaintenance=reqId=>channel.postMessage({from:'brain',type:'maintenance-state',...(reqId?{reqId}:{}),ok:true,maintenance:{...maintenance}});
let namespaceRequest;
async function pluginNamespace() {
  // Cindy's ping id is the installed storage part, including its namespace.
  if (typeof cindy.ping !== 'function') return;
  namespaceRequest ??= cindy.ping().then(({id}) => {
    if (id === 'billion-candy' || id === '_root__billion-candy') return null;
    const match = /^_ns__([a-z0-9](?:[a-z0-9-]{0,126}[a-z0-9])?)__billion-candy$/.exec(id);
    if (match) return match[1];
    throw Error('Plugin instance identity unavailable');
  }).catch(() => { namespaceRequest=undefined; });
  return namespaceRequest;
}
async function runtimeParams(cfg) {
  return {ownerKey:cfg._nativeOwnerKey,namespace:await pluginNamespace()};
}
async function settings(){
  config ??= (async () => {
    const saved = await (await fetch('/kv')).json();
    if (/^[a-f0-9-]{36}$/.test(saved._nativeOwnerKey ?? '')) return saved;
    const next = { ...saved, _nativeOwnerKey: crypto.randomUUID() };
    const reply = await fetch('/kv', { method: 'PUT', body: JSON.stringify(next) });
    if (reply.ok === false) throw Error('Unable to save the engine owner key');
    return next;
  })().catch(error => { config = undefined; throw error; });
  return config;
}
const allow=hookId=>cindy.send({type:'event-verdict',hookId,action:'allow'});
const answer=(msg,result)=>cindy.send({type:'tool-result',callId:msg.callId,ok:true,result});
function piBinding(tools, schemaOf) {
  const calls = tools.filter(tool => tool?.name === 'cindy_mcp_call_tool');
  const lists = tools.filter(tool => tool?.name === 'cindy_mcp_list_tools');
  const call = calls[0];
  const properties = schemaOf(call)?.properties;
  return calls.length === 1 && lists.length === 1 && properties?.server && properties?.tool && properties?.args
    && schemaOf(lists[0])?.properties?.server ? call : undefined;
}
// Only Cindy's own MCP server names may carry the compression summary; another
// server can expose a tool with the same ghost_call suffix and arguments.
// Cindy lists ghost_call itself, or only a call_tool that reaches it by name.
const cindyGatewayName = /^(?:mcp__cindy(?:_ghosts)?__|mcp_cindy(?:_ghosts)?_)(ghost_call|call_tool)$/;
function isCindyGateway(name, properties) {
  const tool = cindyGatewayName.exec(name ?? '')?.[1];
  return tool === 'ghost_call' ? !!(properties?.ghost_id && properties.tool)
    : tool === 'call_tool' && !!(properties?.name && properties.args);
}
function binding(request){
  const gateway=request.tools?.filter(t=>isCindyGateway(t.name,t.input_schema?.properties));
  if(gateway?.length===1)return gateway[0].name;
  const pi=request.tools?.find(t=>t.name==='cindy_mcp_call_tool'&&t.input_schema?.properties?.server&&t.input_schema?.properties?.args);
  return pi&&request.tools?.some(t=>t.name==='cindy_mcp_list_tools')?pi.name:undefined;
}
function claudeDeferredBinding(request, route) {
  if (route?.agentKind !== 'cc' && route?.agentKind !== 'claude-code') return;
  const search = request.tools?.find(tool => tool?.name === 'ToolSearch');
  if (search?.input_schema?.properties?.query?.type !== 'string') return;
  // Claude Code 2.1.355 lists these tools in a system message, together with
  // other notes. Older versions open the first user message with a reminder.
  const names = new Set();
  for (const [index, { role, content }] of request.messages.entries()) {
    if (role !== 'system' && (index || role !== 'user')) continue;
    for (const block of typeof content === 'string' ? [{ type: 'text', text: content }] : content ?? []) {
      if (block?.type !== 'text' || typeof block.text !== 'string') continue;
      if (role === 'system') readDeferredTools(block.text, names);
      else if (block.text.startsWith('<system-reminder>\nThe following deferred tools')) {
        readDeferredTools(block.text.slice(18).split('</system-reminder>', 1)[0], names);
      }
    }
  }
  return ['mcp__cindy__ghost_call', 'mcp__cindy__call_tool'].find(name => names.has(name));
}
// Each announcement is a sentence followed by one tool name per line.
function readDeferredTools(text, names) {
  let change;
  for (const line of text.split('\n')) {
    if (/^The following deferred tools are (?:now )?available via ToolSearch\b/.test(line)) change = 'add';
    else if (/^The following (?:deferred )?tools are no longer available\b/.test(line)) change = 'delete';
    else if (/^[\w.:-]+$/.test(line)) { if (change) names[change](line); }
    else if (line) change = undefined;
  }
}
function codexBinding(tools, input, diagnostic) {
  // Only counts and fixed result codes leave this function in diagnostics.
  const catalogs = [tools];
  diagnostic.match = 'invalid';
  for (const item of input) {
    if (item?.type !== 'additional_tools' || item.role !== 'developer') continue;
    if (!Array.isArray(item.tools)) return;
    catalogs.push(item.tools);
  }
  diagnostic.catalogs = catalogs.length - 1;
  diagnostic.topLevelTools = tools.length;
  diagnostic.groups = 0;
  diagnostic.execs = 0;
  diagnostic.waits = 0;
  let selected, signature, execContract;
  let refreshed = false;
  for (const [index, catalog] of catalogs.entries()) {
    const groups = [{tools:catalog}];
    for (const tool of catalog) {
      if (tool?.type !== 'namespace' || tool.name !== 'functions') continue;
      if (tool.namespace || !Array.isArray(tool.tools)) return;
      groups.push({tools:tool.tools, namespace:'functions'});
    }
    const candidates = groups.filter(group => group.tools.some(t => t?.name === 'exec' || t?.name === 'wait'));
    if (!candidates.length) continue;
    diagnostic.groups += candidates.length;
    for (const candidate of candidates) {
      diagnostic.execs += candidate.tools.filter(t => t?.name === 'exec').length;
      diagnostic.waits += candidate.tools.filter(t => t?.name === 'wait').length;
    }
    if (candidates.length !== 1) return;
    const group = candidates[0];
    const pair = group.tools.filter(t => t?.name === 'exec' || t?.name === 'wait');
    // A hosted round trip can append a developer delta with just the
    // updated functions.exec description. It cannot establish a binding.
    if (pair.length === 1 && pair[0].name === 'exec' && diagnostic.source === 'developer' &&
        selected?.namespace === 'functions' && group.namespace === 'functions' && !selected.custom) {
      if (execSignature(pair[0]) !== execContract) {
        diagnostic.match = 'conflict';
        return;
      }
      refreshed = true;
      continue;
    }
    const binding = codexPair(group);
    if (!binding) return;
    // Complete replays must be identical. Never merge partial pairs or
    // mix a top-level declaration with a developer catalog.
    const contract = JSON.stringify([group.namespace, pair]);
    if (selected && (diagnostic.source === 'top-level' || contract !== signature)) {
      diagnostic.match = 'conflict';
      return;
    }
    selected = binding;
    signature = contract;
    execContract = execSignature(pair.find(tool => tool.name === 'exec'));
    diagnostic.source = index === 0 ? 'top-level' : 'developer';
    diagnostic.namespaced = !!group.namespace;
    diagnostic.custom = !!binding.custom;
  }
  if (refreshed) diagnostic.match = 'exec-refresh';
  else diagnostic.match = !selected ? 'absent' : diagnostic.groups > 1 ? 'repeated' : 'unique';
  return selected;
}

function execSignature(tool) {
  const { description, ...contract } = tool;
  return JSON.stringify(contract);
}

function codexPair(group) {
  const execs = group.tools.filter(t => t?.name === 'exec');
  const waits = group.tools.filter(t => t?.name === 'wait');
  const exec = execs[0], wait = waits[0];
  if (execs.length !== 1 || waits.length !== 1 || wait.type !== 'function' || exec.namespace || wait.namespace) return;
  const binding = { name:'exec', namespace:group.namespace };
  if (exec.type === 'function' && exec.parameters?.properties?.input?.type === 'string') return binding;
  if (exec.type === 'custom' && exec.format?.type === 'grammar' && exec.format.syntax === 'lark' &&
      typeof exec.format.definition === 'string' && exec.format.definition.includes('pragma_source') &&
      exec.format.definition.includes('@exec:') && wait.parameters?.properties?.cell_id?.type === 'string')
    return { ...binding, custom:true };
}
// Pi can declare tools inside the conversation instead of request.tools. Each
// later list adds to the earlier ones, and a developer note removes tools.
function piDeclaredTools(request) {
  const declared = new Map();
  const add = tools => { for (const tool of Array.isArray(tools) ? tools : []) if (tool?.name) declared.set(tool.name, tool); };
  add(request.tools);
  for (const item of request.input) {
    if ((item?.type === 'additional_tools' && item.role === 'developer') ||
        (item?.type === 'tool_search_output' && item.execution === 'client')) add(item.tools);
    else if (['developer', 'system'].includes(item?.role) && typeof item.content === 'string') {
      const removed = item.content.split('The following tools are no longer available. Do not call them:\n')[1];
      for (const line of removed?.split('\n') ?? []) {
        if (!line.startsWith('- ')) break;
        declared.delete(line.slice(2));
      }
    }
  }
  return [...declared.values()];
}
function responsesBinding(request, route, diagnostic) {
  const tools = route?.agentKind === 'pi' ? piDeclaredTools(request) : request.tools ?? [];
  if (!Array.isArray(tools)) return;
  const isGateway = (tool, name) => tool?.type === 'function' && isCindyGateway(name, tool.parameters?.properties);
  const gateways = [];
  for (const tool of tools) {
    if (isGateway(tool, tool?.name)) {
      gateways.push({ name: tool.name });
    }
    if (tool?.type !== 'namespace' || !/^mcp__cindy(?:_ghosts)?$/.test(tool.name ?? '') || !Array.isArray(tool.tools)) continue;
    for (const nested of tool.tools) {
      if (isGateway(nested, `${tool.name}__${nested?.name}`)) {
        gateways.push({ name: nested.name, namespace: tool.name });
      }
    }
  }
  if (gateways.length === 1) return gateways[0];
  if (!gateways.length) {
    const functions = tools.filter(tool => tool?.type === 'function');
    const pi = piBinding(functions, tool => tool?.parameters);
    if (pi) return { name: pi.name };
    if (route?.agentKind === 'codex') return codexBinding(tools, request.input, diagnostic);
    if (route?.agentKind !== 'acp' || !/^(?:_root__|_ns__local__)grok-acp:grok$/.test(route.harnessId)) return;
    const search = functions.filter(tool => tool.name === 'search_tool');
    const use = functions.filter(tool => tool.name === 'use_tool');
    const properties = use[0]?.parameters?.properties;
    if (search.length === 1 && search[0].parameters?.properties?.query?.type === 'string' &&
      use.length === 1 && properties?.tool_name?.type === 'string' && properties?.tool_input?.type === 'object') {
      return { name: 'use_tool' };
    }
  }
}
function openAIChatBinding(request) {
  if (!Array.isArray(request.tools)) return;
  const gateways = request.tools.filter(tool => tool?.type === 'function' &&
    isCindyGateway(tool.function?.name, tool.function?.parameters?.properties));
  if (gateways.length === 1) return gateways[0].function.name;
  if (!gateways.length) return piBinding(request.tools.filter(tool => tool?.type === 'function').map(tool => tool.function),
    tool => tool?.parameters)?.name;
}
function googleBinding(tools, route) {
  if (!Array.isArray(tools)) return;
  const declarations = tools.flatMap(tool => Array.isArray(tool?.functionDeclarations) ? tool.functionDeclarations : []);
  const schemaOf = tool => tool?.parametersJsonSchema ?? tool?.parameters;
  const gateways = declarations
    .filter(tool => isCindyGateway(tool?.name, schemaOf(tool)?.properties));
  if (gateways.length === 1) return gateways[0];
  if (gateways.length > 1) return;
  const pi = piBinding(declarations, schemaOf);
  if (pi) return pi;
  if (route?.agentKind !== 'acp' || !/(?:^|__|:)(?:cindy-antigravity-acp|agy-acp):agy$/.test(route.harnessId ?? '')) return;
  return declarations.find(tool => {
    const schema = schemaOf(tool);
    const fields = schema?.properties;
    return tool?.name === 'call_mcp_tool' && fields?.ServerName?.type === 'string' &&
      fields?.ToolName?.type === 'string' && fields?.Arguments &&
      Array.isArray(schema.required) && ['ServerName', 'ToolName', 'Arguments'].every(field => schema.required.includes(field));
  });
}
async function rpc(method,params){
  const reply=await cindy.node.request({method,params,timeoutMs:1000});
  if(!reply.ok)throw Error('Native worker unavailable');return reply.result;
}

function offersTool(caps, group, name) {
  return caps?.ok === true && !!caps.hostTools?.some(service => service.group === group &&
    service.server === 'cindy_helper' && service.available && service.tools?.includes(name));
}

// Claude Code and its derivatives send their summary request as an ordinary
// turn. Only the instruction in the final user message identifies it.
const summaryPrompt = new RegExp('Your task is to create a detailed summary of (?:the RECENT portion of )?(?:the|this) conversation' +
  '|<analysis> block followed by a <summary> block|Wrap your summary in <summary></summary> tags', 'i');
function isSummaryRequest(request) {
  const last = Array.isArray(request.messages) ? request.messages.at(-1) : undefined;
  if (last?.role !== 'user') return false;
  const parts = Array.isArray(last.content) ? last.content : [{ type: 'text', text: last.content }];
  return parts.some(part => part?.type === 'text' && typeof part.text === 'string' && summaryPrompt.test(part.text));
}

// A rejected call has an unknown outcome. An error result does not.
async function callControl(name, args) {
  const reply = await cindy.host.call('cindy_helper', name, args);
  let value = reply.structuredContent;
  try { value ??= JSON.parse(reply.content?.find(part => part.type === 'text')?.text ?? 'null'); } catch { /* Plain text error. */ }
  return { ok: !reply.isError && value?.ok === true && value.session_id === args.session_id, value,
    code: value?.errorCode ?? reply.errorCode };
}

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

// When the user last wrote, by the clock of the computer that runs the chat.
async function lastUserAt(sessionId) {
  const { messages } = await readChatUsagePage(sessionId, { roles: ['user'], limit: 1 });
  return Date.parse(messages.find(message => message.role === 'user' && message.sessionId === sessionId)?.createdAt) || 0;
}

// A computer that goes to sleep never answers, and Cindy waits 11 minutes for
// the result of a compaction. Give up after a minute without any reply.
const lostContact = (sessionId, entry) => isRemoteChat(sessionId) && Date.now() - entry.seenAt > 60000;

async function contactLoss(sessionId, entry, waiting) {
  while (waiting()) {
    await pause(5000);
    if (!waiting()) return;
    const { ok } = await callControl('get_session_runtime', { session_id: sessionId }).catch(() => ({}));
    if (ok) entry.seenAt = Date.now();
    else if (lostContact(sessionId, entry)) return { lost: true };
  }
}

// Claude Code accepts /compact as a turn and returns before it ends. Its start
// time comes from the computer that runs it, so compare it with the previous
// one and not with the clock here.
async function compactionEnd(sessionId, entry, previousStart) {
  const time = value => Date.parse(value) || 0;
  let started = false, start = 0, idle = 0, checks = 0;
  while (compactions.get(sessionId) === entry && Date.now() - entry.at < 11 * 60000) {
    await pause(2000);
    const { ok, value } = await callControl('get_session_runtime', { session_id: sessionId }).catch(() => ({}));
    if (!ok) {
      if (lostContact(sessionId, entry)) return;
      continue;
    }
    entry.seenAt = Date.now();
    const at = time(value.started_at);
    // A message sent meanwhile gets its own turn as soon as this one ends, so
    // the chat may never look idle. Cindy saves that message when its turn
    // begins. The start time alone can also shift within a turn.
    if (start && at !== start) {
      if (entry.userAt !== undefined && await lastUserAt(sessionId).catch(() => 0) > entry.userAt) return value;
      if (++checks === 3) { start = at; checks = 0; }
    }
    if (at > time(previousStart)) start ||= at;
    started ||= value.active || start > 0;
    if (value.active) idle = 0;
    else if (started) return value;
    else if (++idle >= 5) return;
  }
}

function finishCompaction(sessionId, entry, state, details) {
  if (compactions.get(sessionId) !== entry) return;
  Object.assign(entry, { state, finishedAt: Date.now() }, details);
  if (['completed', 'ended', 'unconfirmed'].includes(state)) {
    views.delete(sessionId);
    receiptCandidates.delete(sessionId);
    const { window, estimatedWindow, ...context } = contextBySession.get(sessionId) ?? {};
    const chat = remoteChats.get(sessionId);
    // A message sent during the compaction may already have an answer.
    if (chat) chat.settled = false;
    // The next message ends this state. On another computer it carries that
    // computer's time, so measure from the last message before the compaction.
    const compactedAt = isRemoteChat(sessionId) && entry.userAt ? entry.userAt : entry.finishedAt;
    rememberContext(sessionId, { ...context, compactedAt, compressionReason: 'compacted' });
  }
  // The activity log covers this computer only.
  if (!isRemoteChat(sessionId)) recordEvent({ state: 'compaction-' + state, sessionId });
  publishContext(sessionId);
}

const compactionFailures = {
  UNSUPPORTED_CAPABILITY: 'unsupported', SESSION_RUNNING: 'busy',
  REMOTE_UNSUPPORTED: 'outdated', REMOTE_DEVICE_OFFLINE: 'offline', REMOTE_UNAVAILABLE: 'offline',
  REMOTE_DISABLED: 'denied', REMOTE_ACCESS_REVOKED: 'denied',
};

async function runCompaction(sessionId, entry) {
  const finish = (state, details) => finishCompaction(sessionId, entry, state, details);
  let runtime;
  try {
    if (!offersTool(await cindy.host.capabilities(), 'control', 'control_session')) return finish('failed', { reason: 'unsupported' });
    [runtime, entry.userAt] = await Promise.all([
      callControl('get_session_runtime', { session_id: sessionId }), lastUserAt(sessionId).catch(() => undefined)]);
  } catch { /* Nothing was sent. */ }
  if (!runtime?.ok) return finish('failed', { reason: compactionFailures[runtime?.code] ?? 'unavailable' });
  if (runtime.value.active) {
    cindyUsage(sessionId).busy = true;
    return finish('failed', { reason: 'busy' });
  }
  // An offer or queued summary refers to the history about to be replaced.
  views.delete(sessionId);
  entry.seenAt = Date.now();
  let waiting = true;
  // Without a result, the reply was lost.
  const request = callControl('control_session', { session_id: sessionId, action: 'compact' })
    .catch(() => undefined).finally(() => { waiting = false; });
  const result = await (isRemoteChat(sessionId)
    ? Promise.race([request, contactLoss(sessionId, entry, () => waiting)]) : request);
  if (result?.lost) return finish('unconfirmed');
  const previousStart = runtime.value.started_at;
  // Another computer can lose the connection after it has started, and only a
  // named error proves that it did not. Never send again.
  if (!result || result.code === 'REMOTE_RESULT_UNKNOWN' || (isRemoteChat(sessionId) && !result.ok && !result.code)) {
    await compactionEnd(sessionId, entry, previousStart);
    return finish('unconfirmed');
  }
  if (!result.ok) return finish('failed', { reason: compactionFailures[result.code] ?? 'rejected' });
  const { noop, tokensBefore, estimatedTokensAfter } = result.value.result ?? {};
  if (noop) return finish('noop');
  const counts = { before: tokensBefore > 0 ? tokensBefore : undefined, after: isCount(estimatedTokensAfter) ? estimatedTokensAfter : undefined };
  if (!['claude-code', 'cc'].includes(runtime.value.effective?.harness)) return finish('completed', counts);
  const end = await compactionEnd(sessionId, entry, previousStart);
  if (!end) return finish('unconfirmed');
  if (end.phase === 'error') return finish('failed', { reason: 'rejected' });
  // The end of that turn alone does not prove the summary was applied.
  const before = runtime.value.context_tokens, after = end.context_tokens;
  // Until the next turn, Claude Code counts only the summary, without the
  // system prompt and tools. It proves the change but not the new size.
  return after > 0 && after < before ? finish('completed') : finish('ended');
}

function compactionState(sessionId) {
  const entry = compactions.get(sessionId);
  const recorded = cindyUsageBySession.get(sessionId);
  const recent = entry && (entry.state === 'running' || Date.now() - entry.finishedAt < 10 * 60000);
  if (!recent && !recorded?.compactable) return;
  const { state, reason, before, after } = recent ? entry : { state: 'idle' };
  return { state, reason, before, after, busy: recorded?.busy === true };
}

// Cindy names the chat bound to the popover, and its device when the companion
// runs on another computer. Only a companion's main chat qualifies.
async function boundCompanion(msg) {
  const { session_id: sessionId, device_id: device } = msg.args?.session_context ?? {};
  if (!sessionId) return;
  if (device) {
    const key = `${device}::${sessionId}`;
    return (remoteChats.get(key)?.companion ?? await remoteCompanion(key, device)) ? key : undefined;
  }
  const target = await cindy.targets.resolve({ session: sessionId });
  return target?.kind === 'bot' && target.id ? sessionId : undefined;
}

async function compactContext(msg) {
  const sessionId = cindy.host?.call && cindy.host.capabilities ? await boundCompanion(msg).catch(() => undefined) : undefined;
  const reply = compaction => answer(msg, { content: [{ type: 'text', text: JSON.stringify({ compaction }) }] });
  if (!sessionId) return reply({ state: 'failed', reason: 'unavailable' });
  if (!isCompacting(sessionId)) {
    const entry = { state: 'running', at: Date.now() };
    compactions.delete(sessionId);
    compactions.set(sessionId, entry);
    for (const [id, item] of compactions) {
      if (compactions.size <= 128) break;
      if (item.state !== 'running') compactions.delete(id);
    }
    publishContext(sessionId);
    const run = runCompaction(sessionId, entry);
    // Most engines reply after the summary finishes, which can take minutes.
    // The popover may close meanwhile and reads the outcome when reopened.
    await Promise.race([run, new Promise(resolve => setTimeout(resolve, 1000))]);
  }
  return reply(compactionState(sessionId));
}

async function companionStatus(sessionId) {
  // A hosted retry can start inside the popover cache interval. Verify
  // a cached measurement against this session before returning it.
  const prior = contextBySession.get(sessionId);
  const recorded = cindyUsageBySession.get(sessionId);
  if (cindy.host?.capabilities || prior?.requestAt !== undefined || recorded?.current || (prior?.compressionReason === 'no-payload' && recorded?.latest)) {
    await refreshCindyUsage(sessionId, { force: true });
  }
  const live = contextBySession.get(sessionId);
  const refreshed = cindyUsageBySession.get(sessionId);
  const context = contextDetails(live, refreshed);
  const expired = live?.requestAt !== undefined && Date.now() - live.requestAt > 60000;
  const status = {};
  if (context?.source && (!expired || context.source === 'cindy') && (!refreshed?.historyStatus || activeTurns.has(sessionId))) {
    status.currentContext = context;
  }
  if (live?.gateway && !expired && !refreshed?.preparing) status.gateway = live.gateway;
  status.currentCompression = compressionDetails(sessionId);
  const chosen = engineBySession.get(sessionId);
  if (chosen) status.currentEngine = chosen;
  return status;
}

// The last few companion chats on this computer, without chat text or IDs.
async function recentCompanions() {
  const seen = new Set([...companionStatusSessions, ...contextBySession.keys()].filter(id => !isRemoteChat(id)));
  const sessions = [...recentSessions.values()].filter(session => session.kind === 'bot').reverse();
  for (const session of sessions) seen.delete(session.id);
  const candidates = [...sessions, ...[...seen].reverse().map(id => ({ id }))].slice(0, 12);
  const resolved = await Promise.all(candidates.map(async session => {
    const target = await cindy.targets.resolve({ session: session.id }).catch(() => undefined);
    return target?.kind === 'bot' && target.id ? { session, target } : undefined;
  }));
  return Promise.all(resolved.filter(Boolean).slice(0, 5).map(async ({ session, target }) => {
    const { currentContext, currentCompression } = await companionStatus(session.id).catch(() => ({}));
    return { name: typeof target.label === 'string' ? target.label.slice(0, 96) : session.label, model: session.model,
      requests: session.requests, lastRequestAt: session.at ? new Date(session.at).toISOString() : undefined,
      lastResult: session.reason, context: currentContext, compression: currentCompression };
  }));
}

const requestLimit = 4_194_304;
const reservedHandle = /__cindy_retained__:[a-f0-9]{16}/;

// Handles are capabilities from this event, never content IDs. Reconstruct the
// exact input before routing, hashing, counting or writing anything to disk.
async function completeRequest(data, wait, deadline) {
  const { request, retained = [] } = data;
  const invalid = () => { throw Error('retained'); };
  if (!Array.isArray(retained)) invalid();
  const fields = new Map();
  for (const field of retained) {
    const { token, chars, preview } = field ?? {};
    if (typeof token !== 'string' || !/^[a-f0-9]{16}$/.test(token) || fields.has(token) ||
        !Number.isSafeInteger(chars) || chars <= 256 || typeof preview !== 'string' || preview.length > Math.min(chars, 2000)) invalid();
    fields.set(token, { chars, preview, uses: 0, pages: [] });
  }
  const body = JSON.stringify(request);
  if (!body || body.length > requestLimit) throw Error('oversized');
  if (!fields.size && !reservedHandle.test(body)) return { request, serialized: body };
  let length = body.length;
  JSON.stringify(request, (key, value) => {
    if (reservedHandle.test(key)) invalid();
    if (typeof value === 'string' && reservedHandle.test(value)) {
      const field = fields.get(value.slice(-16));
      if (!field || value !== '__cindy_retained__:' + value.slice(-16)) invalid();
      length += field.chars - value.length;
      if (length > requestLimit) throw Error('oversized');
      field.uses++;
    }
    return value;
  });
  const readStarted = Date.now();
  const jobs = [];
  for (const [token, field] of fields) {
    if (!field.uses) invalid();
    for (let offset = 0; offset < field.chars; offset += 20000) jobs.push({token, field, offset});
  }
  // Keep the number of outstanding host calls bounded. A failed page stops
  // the other readers too, even when the host replies after the hook expires.
  let next = 0, stopped = false;
  async function reader() {
    while (!stopped && next < jobs.length) {
      if (Date.now()+40 >= deadline) throw Error('Deadline');
      const { token, field, offset } = jobs[next++];
      const reply = await wait(cindy.host.call('lifecycle','original',{ token, offset, limit:20000 }));
      if (reply.isError) invalid();
      const page = JSON.parse(reply.content[0].text);
      // Cindy expands a page on either side to avoid splitting UTF-16
      // pairs. Adjacent fixed-offset reads may therefore share one scalar.
      const end = page.nextOffset ?? field.chars;
      const nominal = Math.min(offset + 20000, field.chars);
      if (page.ok !== true || page.chars !== field.chars || typeof page.text !== 'string' ||
          !Number.isInteger(end) || end > field.chars || (end !== nominal && end !== nominal+1) ||
          (end === field.chars) !== (page.nextOffset === null)) invalid();
      const start = end - page.text.length;
      if (start !== offset && start !== offset-1) invalid();
      field.pages[offset/20000] = {start,text:page.text};
    }
  }
  try { await Promise.all(Array.from({length: Math.min(6, jobs.length)}, reader)); }
  catch (error) { if (error?.message === 'Deadline') throw error; invalid(); }
  finally { stopped = true; }
  for (const field of fields.values()) {
    field.text = '';
    for (const {start,text} of field.pages) {
      const overlap = field.text.length - start;
      if (overlap !== 0 && !(overlap === 2 && /^[\uD800-\uDBFF][\uDC00-\uDFFF]/.test(text) &&
          field.text.endsWith(text.slice(0,2)))) invalid();
      field.text += text.slice(overlap);
    }
    if (field.text.length !== field.chars) invalid();
    if (!field.text.startsWith(field.preview) || reservedHandle.test(field.text)) invalid();
    length += (JSON.stringify(field.text).length - 2 - field.chars) * field.uses;
    if (length > requestLimit) throw Error('oversized');
  }
  const serialized = JSON.stringify(request, (_, value) => typeof value === 'string' && reservedHandle.test(value)
    ? fields.get(value.slice(-16)).text : value);
  return { request: JSON.parse(serialized), serialized, readback: {fields:fields.size, pages:jobs.length, ms:Date.now()-readStarted} };
}

async function preparedReply(id, wait, deadline) {
  const reply = await wait(rpc('bridge/prepare',{id}));
  if (!reply.paged) return reply;
  let text = '';
  while (text.length < reply.paged) {
    if (Date.now()+40 >= deadline) throw Error('Deadline');
    const part = await wait(rpc('bridge/download',{id,offset:text.length}));
    if (typeof part !== 'string' || !part.length || text.length + part.length > reply.paged) throw Error('Invalid page');
    text += part;
  }
  return JSON.parse(text);
}

// The local engine answers with what changed. Everything else is the request
// that Cindy delivered.
function applyPatch(request, { list, items, fields }) {
  return { ...request, ...fields, [list]: items.flatMap(item => Array.isArray(item) ? request[list].slice(...item) : [item.item]) };
}

function noteEngine(sessionId, { engine = 'bili', fallback }) {
  const previous = engineBySession.get(sessionId);
  engineBySession.delete(sessionId);
  engineBySession.set(sessionId, { engine, ...(fallback && { fallback: fallback.reason }) });
  if (engineBySession.size > 128) engineBySession.delete(engineBySession.keys().next().value);
  if (previous?.engine === 'local' && engine === 'bili' && fallback) recordEvent({ state: 'engine-fallback', sessionId });
}

// A target can disappear or change while a verdict is in flight.
async function sameTarget({ sessionId, target }) {
  const current = await cindy.targets.resolve({ session: sessionId }).catch(() => undefined);
  return current?.kind === target.kind && current.id === target.id;
}

// Retry once by idempotency key if the first confirmation was lost.
async function confirmFold(session, id, token) {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const reply = await rpc('bridge/confirm', { ...session, id, token });
      if (reply?.state !== 'committed') return false;
      stats.lastApplied = reply.blocksCreated > 0;
      if (stats.lastApplied) stages.applied++;
      return true;
    } catch {
      if (attempt) break;
      try { await rpc('runtime/open', { ...await runtimeParams(await settings()), session }); } catch { break; }
    }
  }
  return false;
}

// Missing choices include upgraded Bili chats. Only trust a complete first
// turn. No history contents go to the worker, and a slow read yields to Bili.
async function firstCompanionTurn(sessionId, deadline) {
  const budget = Math.min(500, deadline - Date.now() - 200);
  if (budget <= 0 || !cindy.host?.call) return false;
  let timer;
  try {
    const page = await Promise.race([
      readChatUsagePage(sessionId, {roles:['user','assistant'], limit:1, order:'asc', include_rewound:true}),
      new Promise(resolve => { timer = setTimeout(resolve, budget); }),
    ]);
    const first = page?.messages[0];
    return page?.hasMore === false && !page.nextCursor && !page.cloud_incomplete && !page.cloud_failed?.length &&
      !page.query?.scope_filtered_session_ids?.length && page.messages.length === 1 &&
      first?.role === 'user' && first.sessionId === sessionId && !first.rewindAt &&
      Math.abs(Date.now() - Date.parse(first.createdAt)) <= 10 * 60 * 1000;
  } catch { return false; }
  finally { clearTimeout(timer); }
}
const companionDefault = cfg => cfg.companionDefault === 'bili' ? 'bili' : 'local';

// Only the settings page can override an engine, and only for a chat whose
// requests Cindy has already delivered. The switch waits for running requests.
const engineResults = new Map();
function selectEngine({ reqId, type, id: sessionId, query }) {
  if (engineResults.has(reqId)) return engineResults.get(reqId);
  const run = async () => {
    const engine = query?.engine;
    if (type === 'companion-default') {
      if (!['local','bili'].includes(engine)) return {ok:false};
      const cfg = await settings();
      const reply = await fetch('/kv', {method:'PUT', body:JSON.stringify({...cfg, companionDefault:engine})});
      if (reply.ok === false) return {ok:false};
      cfg.companionDefault = engine;
      return {ok:true, engine};
    }
    await restoreActivity();
    const known = recentSessions.get(sessionId);
    if (!known || !['local', 'bili'].includes(engine)) return { ok: false, error: 'session' };
    if (maintenance.active) return { ok: false, error: 'busy' };
    const target = await cindy.targets.resolve({ session: sessionId }).catch(() => undefined);
    if (!target?.id || target.kind !== known.kind || (target.kind === 'task' && target.id !== sessionId)) return { ok: false, error: 'session' };
    const result = await maintenanceRpc('runtime/select-engine', { ...await runtimeParams(await settings()),
      sessionId, target: { kind: target.kind, id: target.id }, engine,
      ...(engine === 'local' && known.nativeSessionId && known.context?.foldCount > 0 && {
        source: { format:known.format, binding:known.nativeSessionId },
      }) });
    if (result.error) {
      recordEvent({ state:'engine-failed', sessionId });
      return { ok:false, engine:result.engine, error:result.error };
    }
    // Nothing offered, queued or measured by one engine is valid for the other.
    views.delete(sessionId);
    receiptCandidates.delete(sessionId);
    contextBySession.delete(sessionId);
    engineBySession.set(sessionId, { engine: result.engine });
    publishContext(sessionId);
    recordEvent({ state: 'engine-' + result.engine, sessionId });
    return { ok: true, engine: result.engine, transferring: result.transferring };
  };
  const next = queue.then(run).catch(() => ({ ok: false, error: 'failed' }));
  queue = next;
  engineResults.set(reqId, next);
  if (engineResults.size > 64) engineResults.delete(engineResults.keys().next().value);
  return next;
}

// A tool call only identifies the Cindy session. Keep readback scoped to its
// latest view. Only already-submitted batches may wait for a different history
// to return. They live on that view so every invalidation drops them too.
// Chats whose last summary could not be read. They get one direct retry.
const unreadable = new Set();
const viewLife = 60000, codexWait = 15 * viewLife;
const batchAlive = (batch, now) => now >= batch.created && now - batch.created < (batch.deferred ? codexWait : viewLife);
const hasWaiting = (view, now) => (view.pending?.deferred && batchAlive(view.pending, now)) ||
  view.waiting?.some(batch => batch.deferred && batchAlive(batch, now));

// WebSocket deltas cannot be folded. Only a batch already accepted by a
// still-valid view may wait longer. Neither the view nor the clock is renewed.
function observeCodexDelta(sessionId, request, route, now) {
  const view = views.get(sessionId);
  if (!view?.local || view.detached || view.format !== 'responses' || view.route?.agentKind !== 'codex') return;
  // A delta may omit the key, but an explicit mismatch disproves continuity.
  // Replace the object to revoke in-flight reads too. Already accepted work
  // keeps only its existing deadline and still needs a matching full replay.
  if (request.prompt_cache_key !== undefined && request.prompt_cache_key !== view.cacheKey) {
    views.set(sessionId, { ...view, detached: true });
    return;
  }
  if (!view.pending || route?.agentKind !== 'codex' || typeof request.previous_response_id !== 'string' || !request.previous_response_id.trim() ||
      request.conversation || now < view.created || now - view.created >= viewLife) return;
  const key = JSON.stringify([route.model ?? request.model, route.providerId, route.agentKind, route.agentDeviceId]);
  if (key === view.routeKey) view.pending.deferred = true;
}

function localSubmissions(prior, routeKey, now, bodyLength) {
  if (prior.routeKey !== routeKey) return [];
  const batches = [];
  // Reserve space for the other fields under the bounded bridge
  // limit. Also bound retained content when JSON escaping expands a batch.
  let room = requestLimit + 150000 - bodyLength, remaining = 128000;
  const waiting = prior.waiting ?? [];
  for (const batch of prior.pending ? [prior.pending, ...waiting] : waiting) {
    if (!batchAlive(batch, now)) continue;
    if (batch.content.length > remaining) continue;
    const size = JSON.stringify(batch).length;
    if (size > room) continue;
    room -= size;
    remaining -= batch.content.length;
    batches.push(batch);
    if (batches.length === 4) break;
  }
  return batches;
}

// Models may send numbers as strings. Anything outside these fields is dropped.
function retrievalArguments(tool, args) {
  const number = value => value === undefined || value === null || value === '' ? undefined : Number(value);
  const text = value => typeof value === 'string' && value.trim() ? value : undefined;
  if (tool === 'search_context') {
    const query = text(args?.query)?.trim();
    if (!query || query.length > 500) return { error: 'query must be 1 to 500 characters of keywords.' };
    const limit = number(args.limit) ?? 5;
    if (!Number.isFinite(limit)) return { error: 'limit must be a number from 1 to 10.' };
    return { query, limit: Math.min(10, Math.max(1, Math.floor(limit))) };
  }
  const blockId = text(args?.blockId)?.trim().toLowerCase();
  if (!/^b\d{1,9}$/.test(blockId ?? '')) return { error: 'blockId must be a block ID such as b1. Use search_context to find it.' };
  const offset = number(args.offset) ?? 0;
  if (!Number.isSafeInteger(offset) || offset < 0) return { error: 'offset must be 0 or the nextOffset of the previous page.' };
  const find = text(args.find);
  if (find?.length > 500) return { error: 'find must be at most 500 characters.' };
  return { blockId, offset, find };
}

async function handle(msg, payload){
  if(msg.type==='tool-call'){
    if (msg.tool === 'status') {
      const sessionId = msg.args?.session_context?.session_id;
      await flushActivity();
      const target = sessionId
        ? await cindy.targets.resolve({session:sessionId}).catch(() => undefined) : undefined;
      const status = runtimeStatus();
      const view = views.get(sessionId);
      if (view?.local && !view.detached && target?.kind === view.target.kind && target.id === view.target.id && Date.now() - view.created < viewLife)
        status.localRewrite = view.rewrite;
      if (target?.kind === 'bot' && target.id) {
        const { gateway, ...reading } = await companionStatus(sessionId);
        Object.assign(status, reading, gateway && { currentGateway: gateway });
      } else if (sessionId && (views.get(sessionId)?.target.kind === 'bot' || cindyUsageBySession.has(sessionId) ||
          contextBySession.get(sessionId)?.requestAt !== undefined)) {
        forgetCompanion(sessionId);
      } else if (!sessionId) {
        // Cindy removes the conversation when another computer calls this tool.
        status.companions = await recentCompanions();
      }
      return answer(msg,status);
    }
    if (msg.tool === 'read_turn_usage') {
      const { session_id: chatId, device_id: device } = msg.args?.session_context ?? {};
      const show = details => answer(msg, { content: [{ type: 'text', text: JSON.stringify(details) }] });
      const empty = () => show({});
      let sessionId;
      try { sessionId = await boundCompanion(msg); } catch {
        if (device) return show({ historyStatus: 'unavailable' });
      }
      if (!sessionId) {
        if (chatId && !device) forgetCompanion(chatId);
        return empty();
      }
      // The status bar already keeps a remote chat current. Reading it again
      // for the popover would only add traffic.
      const recorded = remoteChats.get(sessionId)?.shown ? cindyUsageBySession.get(sessionId) : await refreshCindyUsage(sessionId);
      if (msg.args?.view === 'history') await readCindyHistory(sessionId, recorded);
      if (!device && !usageHistory(sessionId, recorded) && msg.args?.view !== 'context' &&
          !recorded?.latest && recorded?.historyStatus !== 'denied') {
        await updateUsageHistory(sessionId).catch(() => {});
      }
      if (recorded !== cindyUsageBySession.get(sessionId)) return empty();
      const context = contextBySession.get(sessionId);
      const details = { turn: turnDetails(context, recorded), context: contextDetails(context, recorded),
        history: showHistory(usageHistory(sessionId, recorded)),
        historyStatus: recorded?.historyStatus ?? (msg.args?.view === 'history' && recorded?.historyFailedAt ? 'unavailable' : undefined),
        compression: msg.args?.view === 'context' ? compressionDetails(sessionId) : undefined,
        compaction: msg.args?.view === 'context' ? compactionState(sessionId) : undefined,
        engine: usesLocal(sessionId) ? 'local' : undefined };
      return show(details);
    }
    const sessionId = msg.args?.session_context?.session_id;
    const view = views.get(sessionId);
    const authorized = !view?.local || await sameTarget({ sessionId, target: view.target });
    if (!authorized) views.delete(sessionId);
    const age = view && Date.now() - view.created;
    const fresh = authorized && view && !view.detached && views.get(sessionId) === view && age >= 0 && (view.local ? age < viewLife : age <= viewLife) &&
      (view.target.kind !== 'bot' || compressionDetails(sessionId).state === 'available');
    if (msg.tool === 'search_context' || msg.tool === 'decompress') {
      const args = retrievalArguments(msg.tool, msg.args);
      if (args.error) return answer(msg, { status: 'invalid', message: args.error });
      const unavailable = { status: 'unavailable',
        message: 'No fresh authorized Bili view for this conversation. Retry once in your next step. If it still fails, continue without it.' };
      if (!fresh) return answer(msg, unavailable);
      const { target, format, binding } = view;
      try {
        const reply = await rpc('bridge/retrieve', { sessionId, target, format, binding, tool: msg.tool, args });
        if (view.local && (views.get(sessionId) !== view || Date.now() - view.created >= viewLife)) return answer(msg, unavailable);
        return answer(msg, reply);
      } catch { return answer(msg, unavailable); }
    }
    if (msg.tool === 'compress' && fresh && view.local && typeof msg.args?.content === 'string' && msg.args.content.length > 128000)
      return answer(msg,{status:'invalid',applied:false,message:'Nothing was queued: content is longer than 128000 characters. Send shorter summaries or fewer ranges.'});
    if (msg.tool !== 'compress' || !fresh ||
        typeof msg.args?.content !== 'string' || msg.args.content.length > 128000)
      return answer(msg,{status:'unavailable',applied:false,message:'No fresh authorized Bili view for this conversation. Continue normally.'});
    const queued = () => answer(msg, { status: 'pending', applied: false,
      ...(view.pending.view?.receipt && { receipt: view.pending.view.receipt }),
      message: view.local
        ? 'Queued only. The next complete request can fold these ranges if the earlier conversation is unchanged. Continue normally; do not repeat this call.'
        : 'Queued only. The next freshly authorized unchanged-history request commits native compression. Continue normally; do not repeat this call.' });
    // One view takes one batch. Sending it again changes nothing, and another
    // batch cannot replace the first.
    const taken = () => view.pending.content === msg.args.content ? queued()
      : answer(msg,{status:'refused',applied:false,message:'Another summary for this view is already waiting. Continue normally; the next notice offers what is left.'});
    if (view.local && view.pending) return taken();
    if (view.local && !view.local.accepts)
      return answer(msg,{status:'refused',applied:false,message:'The user only allows folding after a context notice. Continue normally.'});
    // A batch that cannot be read as a whole would only fail with the next
    // request, when its summary is already lost. Say so now and keep the view
    // open. Without an answer the next request still decides.
    if (view.local) {
      const { target } = view;
      const { problem, retry } = await rpc('bridge/inspect', { sessionId, target, content: msg.args.content }).catch(() => ({})) ?? {};
      if (views.get(sessionId) !== view)
        return answer(msg, { status: 'unavailable', applied: false, message: 'The summary was not accepted. Continue normally.' });
      if (view.pending) return taken();
      if (problem) {
        const again = retry && !unreadable.has(sessionId);
        unreadable.delete(sessionId);
        if (again) {
          unreadable.add(sessionId);
          if (unreadable.size > 128) unreadable.delete(unreadable.values().next().value);
        }
        return answer(msg, { status: 'invalid', applied: false, message: `Nothing was queued: ${problem} ` +
          (again ? 'Correct this and call compress once more with the same ranges, without waiting for a notice.' : 'Continue normally and do not call compress again until a notice asks for it.') });
      }
      unreadable.delete(sessionId);
    }
    // After a history switch this could be a late call from the former view.
    // Only the calling history will receive the matching tool result.
    const offered = view.local && view.overlapUntil > Date.now()
      ? { ...view.local, receipt: crypto.randomUUID() } : view.local;
    // The summary itself only lives in this process. Store that the notice was
    // answered before saying so, and a later request can ask again if the
    // summary is lost. A call that still has to prove its history leaves no note.
    if (offered?.recoverable && !offered.receipt) {
      const { target, format, binding } = view, { epoch, revision } = offered;
      const noted = await rpc('bridge/submitted', { sessionId, target, format, binding, epoch, revision }).catch(() => undefined);
      if (noted?.state !== 'submitted' || views.get(sessionId) !== view)
        return answer(msg, { status: 'unavailable', applied: false, message: 'The summary was not accepted. Continue normally.' });
      if (view.pending) return taken();
    }
    stages.submitted++;
    saveActivity();
    view.pending={content:msg.args.content,binding:view.binding,count:view.count,view:offered,
      ...(view.local && {created:view.created})};
    return queued();
  }
  if (msg.type !== 'event') return;
  if(msg.name!=='will-model-request'||!msg.hookId)return;
  const {sessionId} = msg.data;
  let request = msg.data.request;
  const started = Date.now();
  let submitted = false;
  let bypassReason;
  let target, timer, preparing;
  // Bound host and worker waits as well as the upload loop. Late replies
  // cannot resume this request after its allow verdict.
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(Error('Deadline')), msg.deadline - Date.now() - 20);
  });
  const wait = operation => Promise.race([operation, timeout]);
  try{
    if (Date.now()+40 >= msg.deadline) { noteStage('deadline'); return allow(msg.hookId); }
    const route=msg.data.route;
    if (route?.agentKind && !['pi','cc','claude-code','codex'].includes(route.agentKind) &&
      !(route.agentKind==='acp' && typeof route.harnessId==='string' && route.harnessId)) { noteStage('route'); return allow(msg.hookId); }
    // With no defaultOn, Cindy dispatches payloads only for a task selection
    // or a companion grant. Resolve the storage boundary for this session.
    target=await wait(cindy.targets.resolve({session:sessionId}));
    if (Date.now()+40 >= msg.deadline) throw Error('Deadline');
    if(!target?.id||(target.kind!=='bot'&&(target.kind!=='task'||target.id!==sessionId))) { noteStage('target'); return allow(msg.hookId); }
    let serialized, readback;
    ({request, serialized, readback} = await completeRequest(msg.data, wait, msg.deadline));
    if (msg.data.retained?.length && !await wait(sameTarget({sessionId,target}))) throw Error('retained');
    const windowLookup=modelWindow(sessionId,route);
    const cfg=await wait(settings());
    const params=await wait(runtimeParams(cfg));
    if (Date.now()+40 >= msg.deadline) throw Error('Deadline');
    const session={sessionId,target:{kind:target.kind,id:target.id}};
    const probe = target.kind === 'bot' && !recentSessions.has(sessionId) && !engineBySession.has(sessionId);
    let runtime=await wait(rpc('runtime/open',{...params,session,...(probe && {probeCompanion:true})}));
    if (probe && runtime.needsHistory) {
      const first = await wait(firstCompanionTurn(sessionId, msg.deadline));
      if (Date.now()+40 >= msg.deadline) throw Error('Deadline');
      runtime=await wait(rpc('runtime/open',{...params,session,...(first && {firstEngine:companionDefault(cfg)})}));
    }
    let local=runtime.engine==='local';
    noteEngine(sessionId,runtime);
    // A chat on the local engine does not start Bili, so there is no version.
    if(!local) {
      const generation=runtime.component?.componentId+':'+runtime.component?.generation+':'+runtime.component?.runtimeId;
      if(runtimeGeneration!==generation){invalidateBili();runtimeGeneration=generation;}
      stats.engineVersion=runtime.component?.version;
      stats.lastRollback=runtime.component?.lastRollback??null;
    }
    // Switch after this request, so it never waits for the new engine.
    void queue.then(() => followBundled(runtime.component));
    const chatGateway=openAIChatBinding(request);
    const google = Array.isArray(request.contents);
    const format=google?'google':Array.isArray(request.input)?'responses':chatGateway?'openai':'anthropic';
    const history=google?request.contents:format==='responses'?request.input:request.messages;
    const diagnostic = format === 'responses' && route?.agentKind === 'codex' ? {} : undefined;
    const responseGateway=format==='responses'?responsesBinding(request,route,diagnostic):undefined;
    if (diagnostic && !diagnostic.match) diagnostic.match = responseGateway ? 'direct' : 'invalid';
    const googleSdk = google && route?.agentKind === 'pi' && request.tools === undefined && Array.isArray(request.config?.tools);
    const googleGateway=google?googleBinding(googleSdk?request.config.tools:request.tools,route):undefined;
    const anthropicGateway=format==='anthropic'&&Array.isArray(history)&&request.max_tokens?binding(request):undefined;
    const deferredGateway=format==='anthropic'&&Array.isArray(history)&&request.max_tokens&&!anthropicGateway
      ?claudeDeferredBinding(request,route):undefined;
    const wireName=params.namespace===undefined?undefined:google?googleGateway?.name:format==='responses'?responseGateway?.name:
      format==='openai'?chatGateway:anthropicGateway??deferredGateway;
    const googleSchema=googleGateway?.parametersJsonSchema??googleGateway?.parameters;
    const wireToolSummary=googleSchema?.required?.includes('toolSummary')===true;
    const prior=views.get(sessionId);
    const match = prior?.target.kind === target.kind && prior.target.id === target.id && !routeChanged(prior.route, route) && !!prior.local === local;
    // Bili stands aside while the harness writes its own summary, whether the
    // user requested it here or the harness started it near its limit.
    const compaction = isCompacting(sessionId) || isSummaryRequest(request);
    const now = Date.now();
    const same = !compaction && wireName && match && prior.format === format && now >= prior.created;
    const continuous = same && now-prior.created < viewLife;
    const routeInfo = local && [route?.model??request.model,route?.providerId,route?.agentKind,route?.agentDeviceId];
    const routeKey = local && JSON.stringify(routeInfo);
    const submissions = local && same ? localSubmissions(prior, routeKey, now, serialized.length) : [];
    const pending = continuous ? prior.pending : undefined;
    const notice = continuous && !pending && prior.routeKey === routeKey && prior.local?.noticeTier ? { tier: prior.local.noticeTier, epoch: prior.local.epoch } : undefined;
    if (compaction || wireName || !match) views.delete(sessionId);
    const label = typeof target.label === 'string' ? target.label.slice(0, 96) : undefined;
    const contextLimit = await wait(windowLookup);
    const id = crypto.randomUUID();
    const metadata = JSON.stringify({sessionId,contextLimit,target:{kind:target.kind,id:target.id,label},wireName,
      wireNamespace:responseGateway?.namespace,wireCustom:responseGateway?.custom,wireToolSummary,deferredGateway,googleSdk,compaction,
      ...(local ? {format,notice,route:routeInfo,submissions,externalized:!!msg.data.retained?.length} : {pending})});
    // Both fragments are JSON.stringify output. Reuse the size-checked body.
    const text = metadata.slice(0,-1) + ',"request":' + serialized + '}';
    preparing = id;
    for(let offset=0;offset<text.length;offset+=40000){
      if(Date.now()+40>=msg.deadline)throw Error('Deadline');
      await wait(rpc('bridge/upload',{id,offset,text:text.slice(offset,offset+40000)}));
    }
    if(Date.now()+40>=msg.deadline)throw Error('Deadline');
    const result=await preparedReply(id, wait, msg.deadline);
    if (result.handoffFallback) {
      local = false;
      preparing = undefined;
      noteEngine(sessionId, {engine:'bili', fallback:{reason:'handoff'}});
    }
    if (result.patch) result.request = applyPatch(request, result.patch);
    if (result.request) {
      const output = JSON.stringify(result.request);
      if (output.length > requestLimit) throw Error('oversized');
      if (reservedHandle.test(output)) throw Error('retained');
    }
    const reason = preparedReason(result, wireName, params.namespace, compaction);
    noteStage(reason);
    stats.nudgeOutcome = result.nudgeOutcome;
    stats.growthThreshold = result.growthThreshold;
    stats.received++;stats.format=result.receipt.format;stats.messageCount=result.receipt.messageCount;
    stats.state=result.confirm?'prepared':result.state;stats.blocks=result.confirm?0:result.blocks??0;
    stats.ranges=(result.ranges??[]).map(({startRef,endRef,count})=>({startRef,endRef,count}));
    if (result.request) {
      if(Date.now()+20>=msg.deadline)throw Error('Deadline');
      // This diagnostic contains only the native apply flag/count, no summary text.
      // Bili also reports "applied" when nothing was left to fold.
      if(result.outcome){try{const outcome=JSON.parse(result.outcome.content[0].text);stats.lastApplied=!result.confirm&&(outcome.blocksCreated??(outcome.outcome==='applied'?1:0))>0;if(stats.lastApplied)stages.applied++;}catch{stats.lastApplied=false;}}
      stats.transforms++;
    }
    const verdict = result.request
      ? cindy.send({type:'event-verdict',hookId:msg.hookId,action:'transform',request:result.request,
          ...(result.view && format === 'responses' && route?.agentKind === 'codex' && {readbackTool:'decompress'})})
      : allow(msg.hookId);
    submitted = true;
    const settled = Promise.resolve(verdict).then(
      async () => {
        const sent = Date.now();
        // Delivery to the hook does not prove adoption or provider usage.
        // Never publish a draft if the send returned after the hook deadline.
        const valid = !result.confirm || (sent < msg.deadline && await sameTarget(session));
        if (!valid) void rpc('bridge/cancel', { id }).catch(() => {});
        const confirmed = !result.confirm || (valid && await confirmFold(session, id, result.confirm));
        if (!confirmed) {
          stats.state = 'unconfirmed';
          stats.lastApplied = false;
          noteStage('unconfirmed');
          recordRequest(sessionId, target, request, undefined, 'unconfirmed');
          if (latestPayloads.get(sessionId) !== payload) return;
          return target.kind === 'bot' ? rememberBypass(sessionId, payload, route, 'unconfirmed') : rememberContext(sessionId);
        }
        stats.state = result.state;
        stats.blocks = result.blocks ?? 0;
        recordRequest(sessionId, target, request, result, result.state);
        if (latestPayloads.get(sessionId) !== payload) return;
        if (compaction) return target.kind === 'bot' ? rememberBypass(sessionId, payload, route, reason) : rememberContext(sessionId);
        if (result.request && result.nativeSessionId) {
          const cleanupAt = Date.now();
          for (const [key,view] of views) if (cleanupAt-view.created >= viewLife && !hasWaiting(view, cleanupAt)) views.delete(key);
          views.set(sessionId,{target:{kind:target.kind,id:target.id},format,created:sent,route,
            binding:result.nativeSessionId,count:history.length,local:result.view,
            ...(result.view && { routeKey,
              cacheKey: route?.agentKind === 'codex' ? request.prompt_cache_key : undefined,
              overlapUntil: continuous && prior.local?.epoch === result.view.epoch
                ? (!prior.detached && prior.binding === result.nativeSessionId ? prior.overlapUntil : prior.created + viewLife) : undefined,
              waiting: submissions.filter(batch =>
                batch.view.epoch === result.view.epoch && batch.binding !== result.nativeSessionId) }),
            rewrite: result.view && { format, blocks: result.blocks, inputChars: serialized.length,
              outputChars: JSON.stringify(result.request).length, source: 'plugin-verdict',
              ...(readback && {readback, elapsedMs:sent-started, budgetMs:msg.deadline-started}),
              ...(result.mediaCheck && {mediaCheck:result.mediaCheck}) }});
        }
        if (result.request && result.usageRequestId && cindy.host?.call) {
          const candidate = {sessionId,target,model:request.model,requestId:result.usageRequestId,at:started,
            agentKind:route?.agentKind,providerId:route?.providerId,
            priority:request.service_tier === 'priority' || Boolean(route?.fastMode)};
          receiptCandidates.set(sessionId,candidate);
          if (receiptCandidates.size>128) receiptCandidates.delete(receiptCandidates.keys().next().value);
          // Some companion routes omit lifecycle events. Still require
          // explicit single-request proof from the persisted turn.
          if (!activeTurns.has(sessionId)) {
            setTimeout(() => void checkReceipt(candidate), 8000);
          }
        }
        // The harness also sends side requests, for example to name the chat.
        // They carry a shorter history or no tools at all, and say nothing
        // about the conversation Bili has just prepared. Codex can keep its
        // tools inside the history, so there only the length counts.
        const main = reason === 'no-gateway' ? contextBySession.get(sessionId)?.messages : undefined;
        if (main > result.receipt.messageCount ||
            (main && ['anthropic','openai'].includes(format) && !request.tools?.length)) return;
        rememberResult(sessionId, target, result, route, started, result.request ? undefined : reason, diagnostic);
      },
      () => {
        if (preparing) void rpc('bridge/cancel',{id:preparing}).catch(() => {});
        rememberBypass(sessionId, payload, route, 'failed');
      },
    );
    // The next request must see this fold decided. The verdict is already out,
    // so nothing here can delay or repeat it.
    if (result.confirm) await settled.catch(() => {});
    return verdict;
  }catch(error){
    bypassReason = ['retained','oversized'].includes(error?.message) ? error.message : error?.message === 'Deadline' ? 'deadline' : 'failed';
    noteStage(bypassReason);
    if (bypassReason === 'failed' || bypassReason === 'deadline') stats.errors++;
    stats.state = bypassReason === 'oversized' ? 'oversized' : 'bypassed';
    if (preparing) void rpc('bridge/cancel',{id:preparing}).catch(() => {});
    if (target) recordRequest(sessionId, target, request, undefined, stats.state);
    return allow(msg.hookId);
  }
  finally {
    clearTimeout(timer);
    if (!submitted && latestPayloads.get(sessionId) === payload) {
      views.delete(sessionId);
      // A slow lookup says nothing about whether the companion still exists.
      if (!target?.id && bypassReason !== 'deadline') forgetCompanion(sessionId);
      else if (target?.kind !== 'task' && bypassReason) rememberBypass(sessionId, payload, msg.data.route, bypassReason);
      else rememberContext(sessionId);
    }
  }
}
cindy.onHostMessage(msg=>{
  if (msg.type === 'ui-consumers' && cindy.ui) return syncStatusConsumers(msg.consumers);
  if (msg.type === 'host-context-changed') return setStatusLocale(msg.context);
  if(msg.type==='event'&&msg.name==='node-notification'&&msg.method==='component-progress'){
    if(maintenance.active&&['validating','probing','preparing-state','activating','rolling-back','failed'].includes(msg.params?.phase)){
      maintenance.phase=msg.params.phase;publishMaintenance();
    }
    return;
  }
  if (msg.type === 'event' && msg.name === 'will-model-request' && msg.hookId) {
    if (maintenance.active || msg.data?.phase !== 'payload') return allow(msg.hookId);
    const { sessionId, request, route } = msg.data;
    if (request?.type === 'response.create' && request.generate === false) {
      noteStage('prewarm');
      return allow(msg.hookId);
    }
    stats.requests++;
    const context = contextBySession.get(sessionId);
    const payload = { at: Date.now() };
    const switched = routeChanged(context, route) || routeChanged(views.get(sessionId)?.route, route);
    if (switched) views.delete(sessionId);
    latestPayloads.delete(sessionId);
    latestPayloads.set(sessionId, payload);
    if (latestPayloads.size>128) latestPayloads.delete(latestPayloads.keys().next().value);
    receiptCandidates.delete(sessionId);
    const turn = arrivedTurns.get(sessionId) ?? activeTurns.get(sessionId);
    if (turn) turn.requests++;
    const bypass = reason => {
      rememberBypass(sessionId, payload, route, reason);
      noteStage(reason);
      return allow(msg.hookId);
    };
    if (request?.previous_response_id || request?.conversation) {
      observeCodexDelta(sessionId, request, route, payload.at);
      return bypass('incremental');
    }
    if (!Number.isFinite(msg.deadline) || Date.now()+40 >= msg.deadline) {
      return bypass('deadline');
    }
    if (switched) clearTurnMetrics(sessionId, payload.at);
    // A shorter budget may expire before another session releases the queue.
    let waiting = true, timer;
    const expired = new Promise(resolve => {
      timer = setTimeout(() => {
        waiting = false;
        resolve(bypass('deadline'));
      }, msg.deadline - Date.now() - 40);
    });
    const next = queue.then(() => {
      clearTimeout(timer);
      if (waiting) return handle(msg, payload);
    });
    queue = next.catch(() => {});
    return Promise.race([next, expired]);
  }
  if (msg.type === 'event' && (msg.name === 'did-turn-start' || msg.name === 'did-turn-end')) {
    // Order turn bookkeeping with payloads. The caller may await the ledger
    // write, but the next model request does not depend on it.
    let write, turn;
    if (msg.name === 'did-turn-start' && msg.data?.sessionId) {
      noteTurnStart(msg.data.sessionId);
      turn = arrivedTurns.get(msg.data.sessionId);
    }
    const applied = queue.then(() => { write = handleTurn({ ...msg, turn }); });
    queue = applied.catch(() => {});
    return applied.then(() => write);
  }
  if (msg.type !== 'tool-call') return;
  if (msg.tool === 'read_turn_usage' || msg.tool === 'status') return handle(msg);
  // The engine sends its summary request before this call can finish. Waiting
  // in the payload queue would hold that request until its deadline.
  if (msg.tool === 'compact_context') return compactContext(msg);
  const next=queue.then(()=>handle(msg));queue=next.catch(()=>{});return next;
});
if (cindy.ui) {
  void cindy.ping().then(reply => {
    if (!statusConsumers) syncStatusConsumers(reply.nativeUiConsumers);
  }).catch(() => {});
  void cindy.request({ kind: 'app-context' }).then(reply => setStatusLocale(reply.context)).catch(() => {});
}

async function maintenanceRpc(method,params={}){
  const reply=await cindy.node.request({method,params,timeoutMs:60000,maxTotalMs:180000});
  if(!reply.ok)throw Error('COMPONENT_WORKER_UNAVAILABLE');return reply.result;
}
// Only a verified component bundled in a plugin update can be activated.
// The worker withholds
// autoUpdate for a release that failed here or that the user left.
let followedFrom;
function followBundled(component) {
  if (!component?.autoUpdate || maintenance.active || followedFrom === component.componentId) return;
  followedFrom = component.componentId;
  return maintain({ type: 'update-component', reqId: crypto.randomUUID(), id: 'v' + component.bundledVersion, automatic: true });
}
async function maintain(data){
  if(maintenanceResults.has(data.reqId)){
    channel.postMessage({from:'brain',reqId:data.reqId,...maintenanceResults.get(data.reqId)});return;
  }
  if(maintenance.active){publishMaintenance(data.reqId);return;}
  if(data.type==='maintenance-status'){
    try {
      maintenanceStatusRequest ??= (async () => {
        const cfg=await settings();
        const params=await runtimeParams(cfg);
        await maintenanceRpc('runtime/open',params);
        const [component,versions,migration]=await Promise.all([
          maintenanceRpc('component/status'),maintenanceRpc('component/versions'),maintenanceRpc('runtime/migration-status',params),
        ]);
        if(!maintenance.active)maintenance={...maintenance,component,versions,migration};
      })().finally(() => { maintenanceStatusRequest=undefined; });
      await maintenanceStatusRequest;
      publishMaintenance(data.reqId);
      // An automatic switch would count as use and withdraw the offered import.
      if (!['import-ready','import-waiting'].includes(maintenance.migration)) void followBundled(maintenance.component);
    } catch {
      channel.postMessage({from:'brain',reqId:data.reqId,type:'maintenance-state',ok:false,
        maintenance:{...maintenance,error:'COMPONENT_WORKER_UNAVAILABLE'}});
    }
    return;
  }
  let failed=false;
  maintenance={...maintenance,active:true,phase:'opening',error:null};publishMaintenance();
  try{
    // Existing payload processing drains first. New payloads bypass immediately
    // while explicit maintenance owns the engine; no chat enters a half-switch.
    await queue;
    const cfg=await settings();
    const params=await runtimeParams(cfg);
    const runtime=await maintenanceRpc('runtime/open',params);
    maintenance.component=runtime.component;
    maintenance.phase='idle';
    try{
      if(data.type==='export-local-state'||data.type==='import-local-state'){
        const importing=data.type==='import-local-state';
        maintenance.phase=importing?'importing':'exporting';
        publishMaintenance();
        const method=importing?'runtime/migration-import':'runtime/migration-export';
        await flushActivity();
        maintenance.migration=await maintenanceRpc(method,params);
        if(importing){
          activityReady=undefined;
          activityRevision=0;
          views.clear();
          clearContext();
          historyBySession.clear();
          runtimeGeneration=undefined;
        }
        maintenance.phase='idle';
      }
      if(data.type==='update-component'){
        const result=await maintenanceRpc('component/activate-bundled',{tag:data.id});
        failed=result.state!=='activated'&&result.state!=='current';
        // Nobody asked for an automatic switch. The old engine keeps working
        // so log the failure only.
        if(failed&&!data.automatic)throw Error(result.error);
        invalidateBili();
        maintenance.phase=failed?'idle':'updated';
      }
      if(data.type==='rollback-component'){
        invalidateBili();
        await maintenanceRpc('component/rollback',{id:data.id});
      }
      if(data.type==='remove-component'){
        await maintenanceRpc('component/remove',{id:data.id});
        maintenance.phase='removed';
      }
    }catch{
      maintenance.error=['export-local-state','import-local-state'].includes(data.type)?'MIGRATION_OPERATION_FAILED':'COMPONENT_OPERATION_FAILED';
    }
    await maintenanceRpc('runtime/open',params);
    maintenance.component=await maintenanceRpc('component/status');
    maintenance.versions=await maintenanceRpc('component/versions');
    maintenance.migration=await maintenanceRpc('runtime/migration-status',params);
    stats.engineVersion=maintenance.component.version;
    stats.lastRollback=maintenance.component.lastRollback;
  }catch{
    maintenance.phase='failed';maintenance.error='COMPONENT_WORKER_UNAVAILABLE';maintenance.component=null;maintenance.versions=[];
  }finally{
    maintenance.active=false;
    recordEvent({ state: maintenance.error || failed ? 'maintenance-failed' : data.type });
    const result={ok:!maintenance.error,type:'maintenance-state',maintenance:{...maintenance}};
    maintenanceResults.set(data.reqId,result);
    if(maintenanceResults.size>64)maintenanceResults.delete(maintenanceResults.keys().next().value);
    channel.postMessage({from:'brain',reqId:data.reqId,...result});
  }
}

const pendingSessionReads = new Set();
let overviewRequest, measuredRequest;
async function readNative(method, params) {
  const cfg = await settings();
  await maintenanceRpc('runtime/open', await runtimeParams(cfg));
  return maintenanceRpc(method, params);
}
const stableTag = /^v(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/;

channel.onmessage = async ({ data }) => {
  if (data?.from !== 'settings' || typeof data.reqId !== 'string') return;
  if(['rollback-component','remove-component'].includes(data.type)&&
    (typeof data.id!=='string'||!/^[a-f0-9]{64}$/.test(data.id)))return;
  if(data.type==='update-component'&&(typeof data.id!=='string'||!stableTag.test(data.id)))return;
  if(['maintenance-status','update-component','rollback-component','remove-component','export-local-state','import-local-state'].includes(data.type))return maintain(data);
  if (data.type === 'select-engine' || data.type === 'companion-default') {
    const result = await selectEngine(data);
    channel.postMessage({ from: 'brain', reqId: data.reqId, ...result });
    return;
  }
  // Which engine each recent chat uses, with the local engine's own figures.
  if (data.type === 'engines') {
    await restoreActivity();
    const engines = await settings().then(runtimeParams).then(params =>
      maintenanceRpc('runtime/engines', { ...params, sessionIds: [...recentSessions.keys()] })).catch(() => null);
    channel.postMessage({ from: 'brain', reqId: data.reqId, ok: !!engines, engines,
      companionDefault: await settings().then(companionDefault).catch(() => null) });
    return;
  }
  if (data.type === 'status' || data.type === 'dashboard') await flushActivity();
  if (data.type === 'status') {
    channel.postMessage({ from: 'brain', reqId: data.reqId, ok: true, stats: runtimeStatus() });
    return;
  }
  if (data.type === 'measured-overview') {
    if (pendingSessionReads.has(data.reqId)) return;
    pendingSessionReads.add(data.reqId);
    measuredRequest ??= measuredOverview().catch(()=>null).finally(()=>{ measuredRequest = undefined; });
    const usage = await measuredRequest;
    pendingSessionReads.delete(data.reqId);
    channel.postMessage({from:'brain',reqId:data.reqId,ok:!!usage,usage});
    return;
  }
  if (data.type === 'native-overview') {
    overviewRequest ??= readNative('runtime/overview').catch(() => null)
      .finally(() => { overviewRequest = undefined; });
    const overview = await overviewRequest;
    channel.postMessage({ from: 'brain', reqId: data.reqId, ok: overview !== null, overview });
    return;
  }
  if (data.type === 'native-sessions' || data.type === 'native-session-detail') {
    if (pendingSessionReads.has(data.reqId)) return;
    pendingSessionReads.add(data.reqId);
    try {
      const result = data.type === 'native-sessions'
        ? await readNative('runtime/sessions', data.query ?? {})
        : await readNative('runtime/session-detail', { id: data.id });
      channel.postMessage({ from: 'brain', reqId: data.reqId, ok: result != null, result });
    } catch {
      channel.postMessage({ from: 'brain', reqId: data.reqId, ok: false });
    } finally {
      pendingSessionReads.delete(data.reqId);
    }
    return;
  }
  if (data.type === 'dashboard') {
    const sessions = [...recentSessions.values()].reverse();
    const compressed = sessions.map(session => session.context?.compressedTokens).filter(isCount);
    const protocols = new Map();
    let recentRecovered = null;
    for (const session of sessions) {
      const format = session.format ?? '';
      const protocol = protocols.get(format) ?? { format, sessions: 0, requests: 0, folds: null };
      protocol.sessions++;
      protocol.requests += session.requests;
      if (isCount(session.context?.foldCount)) protocol.folds = (protocol.folds ?? 0) + session.context.foldCount;
      protocols.set(format, protocol);
      for (const fold of session.context?.recentFolds ?? []) {
        recentRecovered = (recentRecovered ?? 0) + Math.max(0, fold.originalTokens - fold.summaryTokens);
      }
    }
    channel.postMessage({ from: 'brain', reqId: data.reqId, ok: true, stats: {
      requests: stats.requests, received: stats.received, transforms: stats.transforms,
      stages:{...stages}, lastReason:stats.lastReason,
      errors: stats.errors, engineVersion: stats.engineVersion, tracked: sessions.length, historyAvailable:!activityError,
      recentCompressed: compressed.length ? compressed.reduce((sum, count) => sum + count, 0) : null,
      recentRecovered, ...reportedUsage,
    }, protocols: [...protocols.values()], sessions, events: recentEvents.slice() });
    return;
  }
};
