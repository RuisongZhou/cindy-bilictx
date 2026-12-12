// Native Bili adapter for Cindy-authorized main chats and individually selected tasks.
const channel=new BroadcastChannel('billion-candy');
const stats={requests:0,received:0,transforms:0,blocks:0,errors:0,state:'waiting'};
// These counters describe this brain's lifetime, across its authorized sessions.
// Only static reason codes and counts are exposed, never request text or tool arguments.
const stages = { incremental:0, prewarm:0, rangesOffered:0, nudges:0, unreported:0, submitted:0, applied:0 };
const runtimeStatus = () => ({...stats,scope:'instance-runtime',stages:{...stages}});
function noteStage(reason) {
  stats.lastReason = reason;
  if (reason === 'incremental' || reason === 'prewarm') stages[reason]++;
}
function preparedReason(result, wireName, namespace) {
  if (result.state === 'disabled-by-bili') return 'disabled';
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
const contextBySession = new Map();
const historyBySession = new Map();
const cindyUsageBySession = new Map();
const companionStatusSessions = new Set();
const loadingCompanionStatus = new Set();
const activeTurns = new Map();
const recentSessions = new Map();
const recentEvents = [];
const reportedUsage = {};
const compactTokens = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
const hitRate = new Intl.NumberFormat('en', { maximumFractionDigits: 1 });
const isCount = value => Number.isFinite(value) && value >= 0;
let statusConsumers;
let statusLocale = 'en';
let modelCatalog;

async function readModelWindow(route) {
  if (!route?.agentKind || !route.model) return;
  if (!modelCatalog || Date.now() >= modelCatalog.expires) {
    modelCatalog = {
      expires: Date.now() + 60000,
      models: fetch('/agent-models')
        .then(response => response.json())
        .then(reply => Array.isArray(reply.models) ? reply.models : [])
        .catch(() => []),
    };
  }
  const agent = kind => kind === 'claude-code' ? 'cc' : kind;
  const matches = (await modelCatalog.models).filter(model =>
    model.id === route.model && agent(model.agent) === agent(route.agentKind) &&
    (!route.providerId || model.providerId === route.providerId));
  if (matches.length === 1 && Number.isSafeInteger(matches[0].contextWindow) && matches[0].contextWindow > 0)
    return matches[0].contextWindow;
}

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

function turnDetails(context, recorded) {
  // A completed turn can reach the plugin before Cindy persists its reply.
  return usageDetails(context, context?.usage?.length ? undefined : recorded?.current?.counts);
}

function contextDetails(context, recorded) {
  if (!context && !recorded?.latest) return;
  const { window, modelWindow, processingMs, model } = context ?? {};
  const latest = !model || model === recorded?.latest?.model ? recorded?.latest : undefined;
  const limit = window?.windowLimit > 0 ? window.windowLimit : modelWindow ?? (latest && recorded.modelWindow);
  // Repeated sends count the prompt multiple times in turn usage. Only a
  // verified single model request can estimate occupied context this way.
  const used = window?.windowTokens ?? (latest?.singleRequest ? usageDetails(undefined, latest.counts).total : undefined);
  return {
    limit,
    used,
    percent: limit > 0 && isCount(used) ? Math.min(100, Math.round(100 * used / limit)) : undefined,
    source: window ? 'bili' : isCount(used) ? 'last-request' : undefined,
    processingMs,
    compressed: window?.compressedTokens,
    folds: window?.foldCount,
    recentFolds: window?.recentFolds,
  };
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

function historyFailure(state, error) {
  state.historyStatus = error?.code === 'PERMISSION_DENIED' ? 'denied' : 'unavailable';
  state.historyExpires = undefined;
  if (state.historyStatus === 'denied') {
    state.revision = (state.revision ?? 0) + 1;
    state.current = undefined;
    state.latest = undefined;
    state.history = undefined;
  }
}

function readRecordedUsage(message, sessionId) {
  if (message.sessionId !== sessionId || message.role !== 'assistant') return;
  const meta = message.agentMeta;
  const usage = meta?.turnUsageDetails;
  if (!usage || meta.failedSamplingAttempt || meta.samplingAttemptPending) return;
  const counts = { input: usage.inputTokens, output: usage.outputTokens, cached: usage.cacheReadTokens, created: usage.cacheCreateTokens };
  if (!Object.values(counts).some(value => isCount(value) && value > 0)) return;
  const id = message.clientId ?? message.id;
  if (typeof id !== 'string' || !id) return;
  return {
    id, at: Date.parse(message.createdAt), counts, model: usage.model, providerId: usage.providerId,
    replyTo: meta.replyToClientId, singleRequest: (usage.steps ?? usage.trace?.requests) === 1,
  };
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

async function refreshCindyUsage(sessionId) {
  if (!cindy.host?.call) return;
  const state = cindyUsage(sessionId);
  if (state.read) return state.read;
  if (Date.now() - (state.checked ?? 0) < 2500) return state;
  state.checked = Date.now();
  const revision = state.revision;
  state.read = (async () => {
    // The host returns complete message records. Retain only usage and
    // identifiers, and leave the paginated read to the history popover.
    const page = await readChatUsagePage(sessionId, { roles: ['user', 'assistant'], limit: 8 });
    if (state.revision !== revision) return state;
    state.historyStatus = undefined;
    const latest = page.messages.map(message => readRecordedUsage(message, sessionId)).find(Boolean);
    const user = page.messages.find(message => message.role === 'user' && message.sessionId === sessionId);
    const snapshot = JSON.stringify([latest?.id, latest?.counts]);
    if (state.snapshot !== snapshot) {
      state.snapshot = snapshot;
      state.history = undefined;
      state.historyExpires = undefined;
    }
    state.latest = latest;
    state.current = !activeTurns.has(sessionId) && latest && (!user || (latest.replyTo && user.clientId
      ? latest.replyTo === user.clientId : latest.at >= Date.parse(user.createdAt))) ? latest : undefined;
    const agentKind = page.sessions?.[sessionId]?.agentKind;
    const lookupKey = JSON.stringify([agentKind, latest?.model, latest?.providerId]);
    if (state.windowKey !== lookupKey || (!state.modelWindow && Date.now() - (state.windowChecked ?? 0) >= 60000)) {
      state.windowKey = lookupKey;
      state.windowChecked = Date.now();
      state.modelWindow = latest ? await readModelWindow({ agentKind, model: latest.model, providerId: latest.providerId }) : undefined;
    }
    publishContext(sessionId);
    return state;
  })().catch(error => {
    if (state.revision === revision || error?.code === 'PERMISSION_DENIED') historyFailure(state, error);
    publishContext(sessionId);
    return state;
  }).finally(() => { state.read = undefined; });
  return state.read;
}

async function readCindyHistory(sessionId, state) {
  if (!state || state.historyStatus) return;
  const snapshot = state.snapshot;
  // The history API does not return a revision. An edit or rewind can
  // change earlier pages without touching the newest assistant reply.
  if (state.historyKey === snapshot && Date.now() < state.historyExpires) return state.history;
  if (state.historyRead) return state.historyRead;
  const revision = state.revision;
  state.historyRead = (async () => {
    const history = { turns: 0, cacheTurns: 0, cacheInput: 0, cacheHits: 0, completeTurns: 0, total: 0 };
    const turns = new Set();
    const cursors = new Set();
    let cursor;
    do {
      const page = await readChatUsagePage(sessionId, { roles: ['assistant'], limit: 50, ...(cursor ? { cursor } : {}) });
      if (state.revision !== revision || state.snapshot !== snapshot || state.historyStatus) return;
      for (const message of page.messages) {
        const entry = readRecordedUsage(message, sessionId);
        const key = entry?.replyTo || entry?.id;
        if (!entry || turns.has(key)) continue;
        turns.add(key);
        history.turns++;
        for (const [field, value] of Object.entries(entry.counts)) {
          if (isCount(value)) history[field] = (history[field] ?? 0) + value;
        }
        const { total, hitPct, input, cached, created } = usageDetails(undefined, entry.counts);
        if (isCount(hitPct)) {
          history.cacheTurns++;
          history.cacheInput += input + cached + (created ?? 0);
          history.cacheHits += cached;
        }
        if (isCount(total)) {
          history.completeTurns++;
          history.total += total;
        }
      }
      cursor = page.nextCursor;
      if (cursor && (typeof cursor !== 'string' || cursors.has(cursor))) throw Error('Invalid Cindy history cursor');
      if (cursor) cursors.add(cursor);
    } while (cursor);
    state.historyKey = snapshot;
    state.historyExpires = Date.now() + 30000;
    state.history = history;
    publishContext(sessionId);
    return history;
  })().catch(error => {
    if (state.revision === revision || error?.code === 'PERMISSION_DENIED') historyFailure(state, error);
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
  if (views.get(sessionId)?.target.kind === 'bot') views.delete(sessionId);
  companionStatusSessions.delete(sessionId);
  contextBySession.delete(sessionId);
  historyBySession.delete(sessionId);
  cindyUsageBySession.delete(sessionId);
  publishContext(sessionId);
}

function usageHistory(sessionId, recorded) {
  if (recorded?.historyStatus === 'denied') return;
  return recorded?.history ?? historyBySession.get(sessionId);
}

function loadCompanionStatus(sessionId) {
  if (companionStatusSessions.has(sessionId) || loadingCompanionStatus.has(sessionId)) return;
  loadingCompanionStatus.add(sessionId);
  void cindy.targets.resolve({ session: sessionId }).then(async target => {
    if (target?.kind !== 'bot' || !target.id) return forgetCompanion(sessionId);
    if (!statusConsumers?.has(sessionId)) return;
    companionStatusSessions.add(sessionId);
    publishContext(sessionId);
    const recorded = await refreshCindyUsage(sessionId);
    if (companionStatusSessions.has(sessionId) && !recorded?.latest &&
        recorded?.historyStatus !== 'denied' && !historyBySession.has(sessionId)) {
      await updateUsageHistory(sessionId).then(() => publishContext(sessionId)).catch(() => {});
    }
  }).catch(() => forgetCompanion(sessionId)).finally(() => loadingCompanionStatus.delete(sessionId));
}

function publishContext(sessionId) {
  if (!statusConsumers?.has(sessionId)) return;
  void cindy.ui.updateContribution(contextStatusId, () => {
    const context = contextDetails(contextBySession.get(sessionId), cindyUsageBySession.get(sessionId));
    if (!context && !companionStatusSessions.has(sessionId)) return { visible: false };
    const label = statusLocale === 'zh-CN' ? '上下文' : 'Context';
    const percent = isCount(context?.percent) ? `${context.source === 'last-request' ? '≈' : ''}${context.percent}%` : '—';
    return { title: `${label} ${percent}`, visible: true };
  }, { sessionId }).catch(() => {});
  void cindy.ui.updateContribution(usageStatusId, () => {
    const recorded = cindyUsageBySession.get(sessionId);
    const usage = turnDetails(contextBySession.get(sessionId), recorded);
    const history = showHistory(usageHistory(sessionId, recorded));
    if (!usage && !history && !recorded?.latest && !recorded?.historyStatus) return { visible: false };
    const chinese = statusLocale === 'zh-CN';
    let title = chinese ? 'Token 用量' : 'Token usage';
    if (isCount(usage?.total)) title = compactTokens.format(usage.total) + ' tok';
    else if (isCount(usage?.estimatedInput)) {
      title = (chinese ? '输入 ≈' : 'Input ≈') + compactTokens.format(usage.estimatedInput) + ' tok';
    }
    if (isCount(usage?.hitPct)) {
      title += (chinese ? ' · 缓存命中 ' : ' · Cache hit ') + hitRate.format(usage.hitPct) + '%';
    } else if (!usage && isCount(history?.hitPct)) {
      title = (chinese ? '累计缓存命中 ' : 'Session cache hit ') + hitRate.format(history.hitPct) + '%';
    }
    return { title, visible: true };
  }, { sessionId }).catch(() => {});
}

function rememberContext(sessionId, context) {
  const hadContext = contextBySession.delete(sessionId);
  if (context?.window || context?.modelWindow > 0 || isCount(context?.processingMs)) {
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

function clearTurnMetrics(sessionId) {
  const recorded = cindyUsageBySession.get(sessionId);
  if (recorded) {
    recorded.revision = (recorded.revision ?? 0) + 1;
    recorded.current = undefined;
    recorded.checked = undefined;
  }
  const context = contextBySession.get(sessionId);
  if (!context) return publishContext(sessionId);
  rememberContext(sessionId, { window: context.window, modelWindow: context.modelWindow, model: context.model });
}

function rememberResult(sessionId, target, result, route) {
  if (target.kind !== 'bot') return rememberContext(sessionId);
  const snapshot = result.context;
  const window = snapshot && [snapshot.windowTokens, snapshot.compressedTokens].every(isCount)
    ? snapshot : undefined;
  const priorMs = activeTurns.has(sessionId) ? contextBySession.get(sessionId)?.processingMs : undefined;
  const processingMs = isCount(result.processingMs) ? (priorMs ?? 0) + result.processingMs : undefined;
  const catalogWindow = window ? undefined : readModelWindow(route);
  rememberContext(sessionId, { window, processingMs, inputTokens: result.receipt.inputTokens, catalogWindow, model: route?.model });
  // Read the catalog after the hook verdict. Late replies belong only to the
  // matching request and must not overwrite its reported usage or a new model.
  void catalogWindow?.then(modelWindow => {
    const displayed = contextBySession.get(sessionId);
    if (modelWindow && displayed?.catalogWindow === catalogWindow) {
      rememberContext(sessionId, { ...displayed, modelWindow });
    }
  }).catch(() => {});
}

function recordEvent(event) {
  recentEvents.unshift({ at: Date.now(), ...event });
  if (recentEvents.length > 100) recentEvents.pop();
}

function recordRequest(sessionId, target, request, result, state) {
  const previous = recentSessions.get(sessionId);
  const session = {
    id: sessionId,
    label: typeof target.label === 'string' ? target.label.slice(0, 96) : undefined,
    kind: target.kind,
    model: typeof request?.model === 'string' ? request.model.slice(0, 96) : undefined,
    format: result?.receipt.format,
    requests: (previous?.requests ?? 0) + 1,
    at: Date.now(),
    state,
    reason: stats.lastReason,
    processingMs: result?.processingMs,
    inputTokens: result?.receipt.inputTokens,
    context: result?.context,
    nativeSessionId: result?.nativeSessionId,
  };
  recentSessions.delete(sessionId);
  recentSessions.set(sessionId, session);
  if (recentSessions.size > 128) recentSessions.delete(recentSessions.keys().next().value);
  const turn = activeTurns.get(sessionId);
  if (result && turn) turn.kind = target.kind;
  recordEvent({ state, sessionId, reason:session.reason, format: session.format, processingMs: session.processingMs });
}

function handleTurn(msg) {
  if (msg.dropped) {
    views.clear();
    activeTurns.clear();
    for (const id of [...contextBySession.keys()]) clearTurnMetrics(id);
  }
  const { sessionId, usage } = msg.data ?? {};
  if (!sessionId) return;
  if (msg.name === 'did-turn-start') {
    activeTurns.delete(sessionId);
    activeTurns.set(sessionId, {});
    if (activeTurns.size > 128) activeTurns.delete(activeTurns.keys().next().value);
    clearTurnMetrics(sessionId);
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
    if (companionStatusSessions.has(sessionId)) void refreshCindyUsage(sessionId);
    return;
  }
  // Keep the host's separate uncached, cache-read, and cache-write counts.
  const fields = ['inputTokens', 'outputTokens', 'cacheReadTokens', 'cacheCreationTokens'];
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
  }
  const context = contextBySession.get(sessionId);
  if (isCount(context?.processingMs)) rememberContext(sessionId, { ...context, usage: entries });
  if (turn.kind === 'bot' && entries.length) {
    const usage = usageDetails({ usage: entries });
    const { input, output, cached, created } = usage;
    return updateUsageHistory(sessionId, { input, output, cached, created })
      .then(() => publishContext(sessionId)).catch(() => {});
  }
}

function clearContext() {
  contextBySession.clear();
  statusConsumers?.forEach(publishContext);
}

function syncStatusConsumers(consumers = []) {
  statusConsumers = new Set(consumers.filter(item =>
    [contextStatusId, usageStatusId].includes(item.id) && item.sessionId)
    .map(item => item.sessionId));
  for (const sessionId of companionStatusSessions) {
    if (!statusConsumers.has(sessionId)) companionStatusSessions.delete(sessionId);
  }
  for (const sessionId of statusConsumers) {
    publishContext(sessionId);
    loadCompanionStatus(sessionId);
  }
}

function setStatusLocale(context) {
  statusLocale = (context?.uiLocale ?? context?.locale) === 'zh-CN' ? 'zh-CN' : 'en';
  statusConsumers?.forEach(publishContext);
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
const cindyGatewayName = /^(?:mcp__cindy(?:_ghosts)?__ghost_call|mcp_cindy(?:_ghosts)?_ghost_call)$/;
function binding(request){
  const gateway=request.tools?.filter(t=>cindyGatewayName.test(t.name??'')&&t.input_schema?.properties?.ghost_id&&t.input_schema?.properties?.tool);
  if(gateway?.length===1)return gateway[0].name;
  const pi=request.tools?.find(t=>t.name==='cindy_mcp_call_tool'&&t.input_schema?.properties?.server&&t.input_schema?.properties?.args);
  return pi&&request.tools?.some(t=>t.name==='cindy_mcp_list_tools')?pi.name:undefined;
}
function claudeDeferredBinding(request, route) {
  if (route?.agentKind !== 'cc' && route?.agentKind !== 'claude-code') return;
  const search = request.tools?.find(tool => tool?.name === 'ToolSearch');
  if (search?.input_schema?.properties?.query?.type !== 'string') return;
  const first = request.messages?.[0];
  if (first?.role !== 'user' || !Array.isArray(first.content)) return;
  const inventory = first.content.find(block => block?.type === 'text' &&
    block.text?.startsWith('<system-reminder>\nThe following deferred tools are now available via ToolSearch.'));
  const names = inventory?.text.split('</system-reminder>', 1)[0].split('\n');
  return names?.includes('mcp__cindy__ghost_call') ? 'mcp__cindy__ghost_call' : undefined;
}
function responsesBinding(request, route) {
  if (!Array.isArray(request.tools)) return;
  const isGateway = tool => tool?.type === 'function' &&
    tool.parameters?.properties?.ghost_id && tool.parameters?.properties?.tool;
  const gateways = [];
  for (const tool of request.tools) {
    if (isGateway(tool) && cindyGatewayName.test(tool.name ?? '')) {
      gateways.push({ name: tool.name });
    }
    if (tool?.type !== 'namespace' || !/^mcp__cindy(?:_ghosts)?$/.test(tool.name ?? '') || !Array.isArray(tool.tools)) continue;
    for (const nested of tool.tools) {
      if (nested?.name === 'ghost_call' && isGateway(nested)) {
        gateways.push({ name: nested.name, namespace: tool.name });
      }
    }
  }
  if (gateways.length === 1) return gateways[0];
  if (!gateways.length) {
    const functions = request.tools.filter(tool => tool?.type === 'function');
    const pi = piBinding(functions, tool => tool?.parameters);
    if (pi) return { name: pi.name };
    if (route?.agentKind === 'codex') {
      const execs = request.tools.filter(tool => tool?.name === 'exec');
      const waits = request.tools.filter(tool => tool?.name === 'wait');
      const exec = execs[0], wait = waits[0];
      if (execs.length === 1 && waits.length === 1 && wait.type === 'function' && !exec.namespace && !wait.namespace) {
        if (exec.type === 'function' && exec.parameters?.properties?.input?.type === 'string') return { name: 'exec' };
        // Codex code mode also exposes a raw JS tool with a Lark grammar.
        if (exec.type === 'custom' && exec.format?.type === 'grammar' && exec.format.syntax === 'lark' &&
            typeof exec.format.definition === 'string' && exec.format.definition.includes('pragma_source') &&
            exec.format.definition.includes('@exec:') && wait.parameters?.properties?.cell_id?.type === 'string')
          return { name:'exec', custom:true };
      }
    }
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
    cindyGatewayName.test(tool.function?.name ?? '') &&
    tool.function?.parameters?.properties?.ghost_id && tool.function?.parameters?.properties?.tool);
  if (gateways.length === 1) return gateways[0].function.name;
  if (!gateways.length) return piBinding(request.tools.filter(tool => tool?.type === 'function').map(tool => tool.function),
    tool => tool?.parameters)?.name;
}
function googleBinding(tools, route) {
  if (!Array.isArray(tools)) return;
  const declarations = tools.flatMap(tool => Array.isArray(tool?.functionDeclarations) ? tool.functionDeclarations : []);
  const schemaOf = tool => tool?.parametersJsonSchema ?? tool?.parameters;
  const gateways = declarations
    .filter(tool => {
      const properties = schemaOf(tool)?.properties;
      return cindyGatewayName.test(tool?.name ?? '') &&
        properties?.ghost_id && properties?.tool;
    });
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
async function handle(msg){
  if(msg.type==='tool-call'){
    if(msg.tool==='status')return answer(msg,runtimeStatus());
    if (msg.tool === 'read_turn_usage') {
      // Cindy supplies this session context for the bound App view.
      const sessionId = msg.args?.session_context?.session_id;
      const empty = () => answer(msg, {content:[{type:'text',text:'{}'}]});
      if (!sessionId) return empty();
      const target = await cindy.targets.resolve({session:sessionId}).catch(() => undefined);
      if (target?.kind !== 'bot' || !target.id) {
        forgetCompanion(sessionId);
        return empty();
      }
      const recorded = await refreshCindyUsage(sessionId);
      if (msg.args?.view === 'history') await readCindyHistory(sessionId, recorded);
      if (!usageHistory(sessionId, recorded) && msg.args?.view !== 'context' &&
          !recorded?.latest && recorded?.historyStatus !== 'denied') {
        await updateUsageHistory(sessionId).catch(() => {});
      }
      if (recorded !== cindyUsageBySession.get(sessionId)) return empty();
      const context = contextBySession.get(sessionId);
      const details = { turn: turnDetails(context, recorded), context: contextDetails(context, recorded),
        history: showHistory(usageHistory(sessionId, recorded)), historyStatus: recorded?.historyStatus };
      return answer(msg, { content: [{ type: 'text', text: JSON.stringify(details) }] });
    }
    const view=views.get(msg.args?.session_context?.session_id);
    if(msg.tool!=='compress'||!view||Date.now()-view.created>60000||typeof msg.args?.content!=='string'||msg.args.content.length>128000)
      return answer(msg,{status:'unavailable',applied:false,message:'No fresh authorized Bili view for this conversation. Continue normally.'});
    stages.submitted++;
    view.pending={content:msg.args.content,binding:view.binding,count:view.count};
    return answer(msg,{status:'pending',applied:false,message:'Queued only. The next freshly authorized unchanged-history request commits native compression. Continue normally; do not repeat this call.'});
  }
  if (msg.type !== 'event') return;
  if(msg.name!=='will-model-request'||!msg.hookId)return;
  const {sessionId, request} = msg.data;
  let submitted = false;
  let target, timer;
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
    if(!target?.id||(target.kind!=='bot'&&(target.kind!=='task'||target.id!==sessionId))) { noteStage('target'); return allow(msg.hookId); }
    const serialized = msg.data.retained?.length ? undefined : JSON.stringify(request);
    if(!serialized || serialized.length>950000){
      noteStage(msg.data.retained?.length ? 'retained' : 'oversized');
      stats.state='oversized';
      recordRequest(sessionId, target, request, undefined, stats.state);
      return allow(msg.hookId);
    }
    const cfg=await wait(settings());
    const params=await wait(runtimeParams(cfg));
    const runtime=await wait(rpc('runtime/open',params));
    const generation=runtime.component?.componentId+':'+runtime.component?.generation+':'+runtime.component?.runtimeId;
    if(runtimeGeneration!==generation){views.clear();clearContext();runtimeGeneration=generation;}
    stats.engineVersion=runtime.component?.version;
    stats.lastRollback=runtime.component?.lastRollback??null;
    const chatGateway=openAIChatBinding(request);
    const google = Array.isArray(request.contents);
    const format=google?'google':Array.isArray(request.input)?'responses':chatGateway?'openai':'anthropic';
    const history=google?request.contents:format==='responses'?request.input:request.messages;
    const responseGateway=format==='responses'?responsesBinding(request,route):undefined;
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
    const match = prior?.target.kind === target.kind && prior.target.id === target.id;
    const pending = wireName && match && prior.format === format && Date.now()-prior.created < 60000
      ? prior.pending : undefined;
    if (wireName || !match) views.delete(sessionId);
    const label = typeof target.label === 'string' ? target.label.slice(0, 96) : undefined;
    const id = crypto.randomUUID();
    const metadata = JSON.stringify({sessionId,target:{kind:target.kind,id:target.id,label},wireName,
      wireNamespace:responseGateway?.namespace,wireCustom:responseGateway?.custom,wireToolSummary,deferredGateway,googleSdk,pending});
    // Both fragments are JSON.stringify output. Reuse the size-checked body.
    const text = metadata.slice(0,-1) + ',"request":' + serialized + '}';
    for(let offset=0;offset<text.length;offset+=16000){
      if(Date.now()+40>=msg.deadline)throw Error('Deadline');
      await wait(rpc('bridge/upload',{id,offset,text:text.slice(offset,offset+16000)}));
    }
    if(Date.now()+40>=msg.deadline)throw Error('Deadline');
    const result=await wait(rpc('bridge/prepare',{id}));
    noteStage(preparedReason(result, wireName, params.namespace));
    stats.nudgeOutcome = result.nudgeOutcome;
    stats.growthThreshold = result.growthThreshold;
    stats.received++;stats.format=result.receipt.format;stats.messageCount=result.receipt.messageCount;
    stats.state=result.state;stats.blocks=result.blocks??0;
    stats.ranges=(result.ranges??[]).map(({startRef,endRef,count})=>({startRef,endRef,count}));
    if (result.request) {
      if(Date.now()+20>=msg.deadline)throw Error('Deadline');
      // This diagnostic contains only the native apply flag/count, no summary text.
      if(result.outcome){try{const outcome=JSON.parse(result.outcome.content[0].text);stats.lastApplied=outcome.outcome==='applied';if(stats.lastApplied)stages.applied++;}catch{stats.lastApplied=false;}}
      stats.transforms++;
    }
    const verdict = result.request
      ? cindy.send({type:'event-verdict',hookId:msg.hookId,action:'transform',request:result.request})
      : allow(msg.hookId);
    submitted = true;
    void Promise.resolve(verdict).then(
      () => {
        if (result.request && result.nativeSessionId) {
          for (const [key,view] of views) if (Date.now()-view.created >= 60000) views.delete(key);
          views.set(sessionId,{target:{kind:target.kind,id:target.id},format,created:Date.now(),
            binding:result.nativeSessionId,count:history.length});
        }
        recordRequest(sessionId, target, request, result, result.state);
        rememberResult(sessionId, target, result, msg.data.route);
      },
      () => rememberContext(sessionId),
    );
    return verdict;
  }catch(error){
    noteStage(error?.message === 'Deadline' ? 'deadline' : 'failed');
    stats.errors++;
    stats.state='bypassed';
    if (target) recordRequest(sessionId, target, request, undefined, stats.state);
    return allow(msg.hookId);
  }
  finally {
    clearTimeout(timer);
    if (!submitted) {
      views.delete(sessionId);
      if (!target?.id) forgetCompanion(sessionId);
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
    const request = msg.data?.request;
    if (maintenance.active || msg.data?.phase !== 'payload') return allow(msg.hookId);
    if (request?.type === 'response.create' && request.generate === false) {
      noteStage('prewarm');
      return allow(msg.hookId);
    }
    stats.requests++;
    if (request?.previous_response_id || request?.conversation) {
      noteStage('incremental');
      return allow(msg.hookId);
    }
    if (!Number.isFinite(msg.deadline) || Date.now()+40 >= msg.deadline) {
      noteStage('deadline');
      return allow(msg.hookId);
    }
    // A shorter budget may expire before another session releases the queue.
    let waiting = true, timer;
    const expired = new Promise(resolve => {
      timer = setTimeout(() => {
        waiting = false;
        noteStage('deadline');
        resolve(allow(msg.hookId));
      }, msg.deadline - Date.now() - 40);
    });
    const next = queue.then(() => {
      clearTimeout(timer);
      if (waiting) return handle(msg);
    });
    queue = next.catch(() => {});
    return Promise.race([next, expired]);
  }
  if (msg.type === 'event' && (msg.name === 'did-turn-start' || msg.name === 'did-turn-end')) {
    // Order turn bookkeeping with payloads. The caller may await the ledger
    // write, but the next model request does not depend on it.
    let write;
    const applied = queue.then(() => { write = handleTurn(msg); });
    queue = applied.catch(() => {});
    return applied.then(() => write);
  }
  if (msg.type !== 'tool-call') return;
  if (msg.tool === 'read_turn_usage') return handle(msg);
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
    } catch {
      channel.postMessage({from:'brain',reqId:data.reqId,type:'maintenance-state',ok:false,
        maintenance:{...maintenance,error:'COMPONENT_WORKER_UNAVAILABLE'}});
    }
    return;
  }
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
        maintenance.migration=await maintenanceRpc(method,params);
        if(importing){
          views.clear();
          clearContext();
          historyBySession.clear();
          runtimeGeneration=undefined;
        }
        maintenance.phase='idle';
      }
      if(data.type==='update-component'){
        const result=await maintenanceRpc('component/activate-bundled',{tag:data.id});
        if(result.state!=='activated'&&result.state!=='current')throw Error(result.error);
        views.clear();
        clearContext();
        runtimeGeneration=undefined;
        maintenance.phase='updated';
      }
      if(data.type==='rollback-component'){
        views.clear();
        clearContext();
        runtimeGeneration=undefined;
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
    recordEvent({ state: maintenance.error ? 'maintenance-failed' : data.type });
    const result={ok:!maintenance.error,type:'maintenance-state',maintenance:{...maintenance}};
    maintenanceResults.set(data.reqId,result);
    if(maintenanceResults.size>64)maintenanceResults.delete(maintenanceResults.keys().next().value);
    channel.postMessage({from:'brain',reqId:data.reqId,...result});
  }
}

const pendingChecks = new Set();
const pendingSessionReads = new Set();
let overviewRequest;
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
  if (data.type === 'status') {
    channel.postMessage({ from: 'brain', reqId: data.reqId, ok: true, stats: runtimeStatus() });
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
      errors: stats.errors, engineVersion: stats.engineVersion, tracked: sessions.length,
      recentCompressed: compressed.length ? compressed.reduce((sum, count) => sum + count, 0) : null,
      recentRecovered, ...reportedUsage,
    }, protocols: [...protocols.values()], sessions, events: recentEvents.slice() });
    return;
  }
  if (data.type !== 'check-upstream') return;
  if (pendingChecks.has(data.reqId)) return;
  pendingChecks.add(data.reqId);
  const respond = result => channel.postMessage({ from: 'brain', reqId: data.reqId, ...result });
  try {
    const reply = await cindy.fetch({
      url: 'https://api.github.com/repos/ranxianglei/billion-context/releases/latest',
      headers: { Accept: 'application/vnd.github+json' },
      timeoutMs: 10000,
    });
    if (!reply.ok || reply.status !== 200) throw new Error('GitHub HTTP ' + (reply.status ?? 'unknown'));
    const release = JSON.parse(reply.body);
    if (release.draft || release.prerelease || !stableTag.test(release.tag_name)) {
      throw new Error('Expected an official stable release');
    }
    const { version: activeVersion, bundledVersion } = maintenance.component ?? {};
    const latest = release.tag_name.slice(1).split('.').map(BigInt);
    const active = activeVersion?.split('.').map(BigInt);
    const differing = active ? latest.findIndex((part, index) => part !== active[index]) : -1;
    const updateAvailable = differing >= 0 && latest[differing] > active[differing];
    respond({ ok: true, tag: release.tag_name, updateAvailable,
      publishedAt: typeof release.published_at === 'string' ? release.published_at : undefined,
      notes: typeof release.body === 'string' ? release.body.trim().slice(0, 2400) : undefined,
      installable: updateAvailable && release.tag_name === 'v' + bundledVersion });
  } catch (error) {
    respond({ ok: false, error: String(error?.message || error) });
  } finally {
    pendingChecks.delete(data.reqId);
  }
};
