const strings = {
  zh: {
    sections: 'Bili 设置页签',
    overview: '总览',
    sessions: '会话',
    logs: '日志',
    releases: '版本',
    refresh: '刷新',
    activityTitle: '本次运行',
    runtimeScope: '汇总本机当前插件实例收到的请求，后台重启后清零。刷新仅重新读取。增量请求原样放行，预热不计入请求数。',
    stages: (i,r,n,s,a) => `增量放行 ${i} · 有候选范围 ${r} · 已注入提示 ${n} · 摘要提交 ${s} · 原生应用 ${a}`,
    last: '最近处理结果',
    folds: n => `原生账本记录 ${n} 次折叠`,
    reasons: {
      incremental:'增量请求，等待完整历史', prewarm:'预热请求', route:'不支持该路由', target:'无法确认会话',
      deadline:'请求时间不足', retained:'正文含外置内容', oversized:'正文过大', failed:'处理失败，已放行',
      'no-gateway':'未匹配 Cindy 工具入口', 'unsupported-body':'原生引擎不支持此请求形态', identity:'无法确认插件实例',
      disabled:'引擎未提供压缩工具', 'no-range':'暂无候选范围', eligible:'已有候选范围', nudged:'已注入压缩提示', folded:'视图包含压缩块',
    },
    requests: '模型请求',
    received: '已解析',
    transforms: '已准备压缩视图',
    errors: '处理失败',
    tracked: '近期会话',
    recentCompressed: '近期会话压缩量',
    recentRecovered: '近期压缩记录释放量',
    reported: '模型上报用量（本次运行）',
    inputTokens: '输入 tokens',
    outputTokens: '输出 tokens',
    cacheReadTokens: '缓存读 tokens',
    cacheCreationTokens: '缓存写 tokens',
    byProtocol: '按协议汇总',
    protocolEmpty: '暂无协议信息。',
    protocolUnknown: '未识别协议',
    protocolCounts: (sessions, requests, folds) =>
      `${sessions} 个会话 · ${requests} 次请求${folds === null ? '' : ' · ' + folds + ' 个压缩块'}`,
    sessionSearch: '搜索会话名称或 ID',
    logSearch: '过滤会话 ID、协议或事件',
    noMatches: '没有符合筛选条件的记录。',
    latestNotes: tag => `${tag} 发布说明`,
    allSessions: '全部 Bili 会话',
    liveSession: '运行中',
    historySession: '历史',
    sessionState: '会话状态',
    previous: '上一页',
    next: '下一页',
    recentSessions: '本次运行的其他会话',
    nativeSessionsLoading: '正在读取 Bili 会话…',
    nativeSessionsFailed: '暂时无法读取 Bili 历史。可点击刷新重试。',
    nativeSessionsEmpty: '当前引擎的内存和磁盘均无匹配的 Bili 会话。',
    nativeCount: (matched, total) => `${matched} 个匹配会话 · 共 ${total} 个 Bili 会话`,
    detailLoading: '正在读取会话详情…',
    detailFailed: '暂时无法读取详情。可关闭后重新展开。',
    blocks: '压缩块',
    activeBlock: '生效中',
    inactiveBlock: '非活跃',
    messages: '消息数',
    usageSamples: '近期用量样本',
    sessionTokensSaved: '压缩覆盖 token',
    savedSoFar: '累计节省',
    contextUpper: '上下文上界',
    globalTitle: '全局统计',
    globalScope: '仅统计本机当前账号和插件实例中，当前引擎已保存的 Bili 会话。仅解析或放行的请求不计入。命中率、用量明细和回本只统计原生账本里可归因到单次请求的样本。Cindy 轮次累计用量在伙伴主对话的 Token 用量小窗查看。',
    globalUnavailable: '当前引擎暂未返回全局统计。',
    statisticsUpgrade: '当前组件不支持此统计。前往「版本」启用内置组件。',
    billingNote: '带 ≈ 的金额由 Bili 按已知用量和模型价格计算，用于判断压缩是否回本。实际金额以账单为准。',
    global: {
      sessions: '会话总数', requests: '请求总数', gross: '压缩累计节省', net: '净节省', payback: '压缩回本',
      hit: '全局缓存命中率', input: '输入 token', cached: '缓存命中 token', output: '输出 token', cost: '花费（美元）',
      lifetime: (live, history) => `${live} 当前运行中 · ${history} 历史`,
      grossNote: '按折叠释放量 × 后续请求累计（理论上界）',
      legacy: value => `含历史会话估算 ${value}`,
      netNote: (repay, summary) => `已扣除折叠后重建 ${repay} 与摘要成本 ${summary}`,
      paybackNote: (saved, spent, paid) => `省 ${saved} · 花 ${spent} · ${paid ? '已回本' : '尚未回本'}`,
      misses: (fresh, compacted, other) => `未命中构成：新增内容 ${fresh} · 折叠后重建 ${compacted} · 未归因回补 ${other}`,
      missMoney: (fresh, compacted, other) => `折算：新增内容 ${fresh} · 折叠后重建 ${compacted} · 未归因回补 ${other}`,
      freshCost: cost => `其中未命中部分折合 ${cost}`,
      savedMoney: cost => `折合省钱 ${cost}`,
    },
    dashboardError: '暂时无法读取 Bili 运行数据。',
    sessionEmpty: '本次运行尚未处理已授权的会话。',
    logScope: '最近 100 条插件运行事件，随本次运行保留。',
    logEmpty: '本次运行暂无日志。',
    mainChat: '伙伴主对话',
    task: '任务',
    windowUse: '上下文估算 / 窗口上限',
    requestInput: '请求输入估算',
    compressed: '累计压缩',
    time: '最近处理耗时',
    folds: '近期压缩记录',
    foldCount: '压缩块',
    foldCounts: '原文 → 摘要',
    states: {
      received: '已解析请求', prepared: '已准备压缩视图', folded: '已应用压缩视图',
      'disabled-by-bili': '压缩已关闭', oversized: '请求过大，原样放行', bypassed: '处理失败，原样放行',
      'maintenance-failed': '版本操作失败', 'update-component': '已更新引擎',
      'rollback-component': '已执行版本恢复', 'remove-component': '已移除本地版本',
      'export-local-state': '已准备迁移快照', 'import-local-state': '已导入开发版状态',
    },
    title: 'Bili 引擎',
    check: '检查更新',
    checkingBtn: '检查中…',
    bundled: '随包内置',
    local: '本地版本',
    localVersions: '本地版本管理',
    rollback: '恢复此版本',
    active: '使用中',
    protected: '受保护',
    retained: '可恢复',
    cached: '已缓存',
    damaged: '损坏组件',
    remove: '删除',
    confirmDelete: '确认删除',
    confirmRemove: (version, restorable) => restorable
      ? '删除 ' + version + ' 后将无法再从此处恢复该版本。'
      : '确定删除本地组件 ' + version + '？',
    cancel: '取消',
    removed: '已删除所选本地组件。',
    loading: '正在读取组件版本…',
    unavailable: '无法读取当前版本',
    checking: '正在检查上游稳定版…',
    current: version => '已是最新稳定版（' + version + '）。',
    enableBundled: version => '启用内置组件 ' + version,
    bundledAvailable: version => '可手动启用随包提供的 Bili ' + version + '。启用后可在本地版本管理中恢复旧版。',
    migrationTitle: '开发版数据迁移',
    migration: {
      export: '为同一 Cindy 账号的市场版准备当前 Bili 版本、会话和用量的快照。',
      exported: '快照已就绪。在同一账号的市场版打开「版本」页导入。',
      'import-waiting': '如曾使用本地开发版，请先在该副本的「版本」页准备快照。',
      'import-ready': '已找到此账号准备的快照。导入后将继续使用原来的 Bili 版本及状态。',
      imported: '已导入开发版的 Bili 版本、会话和用量。',
      'in-use': '市场版已有本地状态。该副本将继续使用自己的状态。',
    },
    migrationExport: '准备迁移快照',
    migrationImport: '导入开发版状态',
    migrationFailed: '迁移操作未完成，请稍后重试。',
    newer: version => '最新稳定版 ' + version + ' 可以安装。旧版本可在「本地版本管理」中恢复。',
    awaitingBundle: version => '上游已发布 ' + version + '。请更新 Cindy 插件包后再切换引擎。',
    updated: version => '已启用 Bili 引擎 v' + version + '。',
    ahead: latest => '当前版本高于上游最新稳定版（' + latest + '）。',
    checkFailed: '无法检查更新，请稍后重试。',
    failed: '操作未完成，请稍后重试。',
    reverted: '已恢复所选本地版本。',
    automaticRollback: '新版本启动或运行异常，已自动回退到可用版本。',
    phases: {
      opening: '正在读取组件状态…',
      exporting: '正在准备迁移快照…',
      importing: '正在校验并导入迁移快照…',
      validating: '正在校验组件完整性…',
      probing: '正在验证原生折叠能力…',
      'preparing-state': '正在保存回退检查点…',
      activating: '正在启用新版本…',
      'rolling-back': '正在恢复所选版本…',
    },
  },
  en: {
    sections: 'Bili settings tabs',
    overview: 'Overview',
    sessions: 'Sessions',
    logs: 'Logs',
    releases: 'Versions',
    refresh: 'Refresh',
    activityTitle: 'Current run',
    requests: 'Model requests',
    received: 'Parsed',
    transforms: 'Prepared for folding',
    errors: 'Processing failures',
    tracked: 'Recent sessions',
    recentCompressed: 'Compressed tokens in recent sessions',
    recentRecovered: 'Context reclaimed by recent folds',
    reported: 'Model-reported usage in this run',
    inputTokens: 'Input tokens',
    outputTokens: 'Output tokens',
    cacheReadTokens: 'Cache read tokens',
    cacheCreationTokens: 'Cache write tokens',
    byProtocol: 'By protocol',
    protocolEmpty: 'No protocol observations yet.',
    protocolUnknown: 'Unknown protocol',
    protocolCounts: (sessions, requests, folds) =>
      `${sessions} sessions · ${requests} requests${folds === null ? '' : ' · ' + folds + ' folds'}`,
    sessionSearch: 'Search session names or IDs',
    logSearch: 'Filter by session ID, protocol, or event',
    noMatches: 'No records match the filter.',
    latestNotes: tag => `${tag} release notes`,
    allSessions: 'All Bili sessions',
    liveSession: 'Live',
    historySession: 'History',
    sessionState: 'Session state',
    previous: 'Previous',
    next: 'Next',
    recentSessions: 'Other sessions in this run',
    nativeSessionsLoading: 'Reading Bili sessions…',
    nativeSessionsFailed: 'Bili history is unavailable. Refresh to retry.',
    nativeSessionsEmpty: 'No matching Bili sessions in memory or on disk.',
    nativeCount: (matched, total) => `${matched} matching · ${total} Bili sessions total`,
    detailLoading: 'Reading session details…',
    detailFailed: 'Details are unavailable. Close and reopen to retry.',
    blocks: 'Compression blocks',
    activeBlock: 'Active',
    inactiveBlock: 'Inactive',
    messages: 'Messages',
    usageSamples: 'Recent usage samples',
    sessionTokensSaved: 'Tokens covered by compression',
    savedSoFar: 'Saved so far',
    contextUpper: 'Context upper bound',
    runtimeScope: 'Across sessions in this plugin instance on this computer. Restarting the background resets these counters. Refresh only reads them. Incremental requests pass through. Warmups are excluded.',
    stages: (i,r,n,s,a) => `Incremental ${i} · With ranges ${r} · Nudges injected ${n} · Summaries submitted ${s} · Applied by Bili ${a}`,
    last: 'Latest result',
    folds: n => `${n} folds in the native ledger`,
    reasons: {
      incremental:'Incremental request, awaiting full history', prewarm:'Warmup', route:'Unsupported route', target:'Unresolved session',
      deadline:'Insufficient time', retained:'Externalized content', oversized:'Payload too large', failed:'Processing failed, passed through',
      'no-gateway':'No matching Cindy tool gateway', 'unsupported-body':'Unsupported request shape', identity:'Unknown plugin instance',
      disabled:'Compression tool unavailable', 'no-range':'No candidate ranges', eligible:'Candidate ranges available', nudged:'Compression nudge injected', folded:'View contains folded blocks',
    },
    globalTitle: 'Global statistics',
    globalScope: 'Covers sessions saved by the current Bili engine for this account and plugin instance on this computer. Parse-only and bypassed requests are excluded. Cache hit rate, usage details, and payback use native-ledger samples tied to individual requests. Cindy turn totals are available in the companion chat’s Token usage popover.',
    globalUnavailable: 'This engine has yet to return global statistics.',
    statisticsUpgrade: 'This component lacks these statistics. Open Versions to enable the bundled component.',
    billingNote: 'Bili estimates amounts marked ≈ from known usage and model prices. Check your bill for actual charges.',
    global: {
      sessions: 'Sessions', requests: 'Requests', gross: 'Gross token savings', net: 'Net token savings',
      payback: 'Compression payback', hit: 'Global cache hit rate', input: 'Input tokens',
      cached: 'Cache hit tokens', output: 'Output tokens', cost: 'Spend (USD)',
      lifetime: (live, history) => `${live} live · ${history} historical`,
      grossNote: 'Reclaimed tokens per fold × subsequent requests (upper bound)',
      legacy: value => `Includes ${value} estimated for older sessions`,
      netNote: (repay, summary) => `After ${repay} tokens of cache rebuilds and ${summary} tokens for summaries`,
      paybackNote: (saved, spent, paid) => `Saved ${saved} · spent ${spent} · ${paid ? 'paid back' : 'yet to pay back'}`,
      misses: (fresh, compacted, other) => `Cache misses: new content ${fresh} · fold rebuilds ${compacted} · unattributed refill ${other}`,
      missMoney: (fresh, compacted, other) => `Estimated cost: new content ${fresh} · fold rebuilds ${compacted} · unattributed refill ${other}`,
      freshCost: cost => `Estimated uncached input cost ${cost}`,
      savedMoney: cost => `Estimated savings ${cost}`,
    },
    dashboardError: 'Bili activity is currently unavailable.',
    sessionEmpty: 'Bili has yet to process an authorized session in this run.',
    logScope: 'The latest 100 plugin events from this run.',
    logEmpty: 'No events in this run yet.',
    mainChat: 'Companion main chat',
    task: 'Task',
    windowUse: 'Estimated context / limit',
    requestInput: 'Estimated request input',
    compressed: 'Cumulative compressed tokens',
    time: 'Latest processing time',
    folds: 'Recent folds',
    foldCount: 'Fold count',
    foldCounts: 'Original → summary',
    states: {
      received: 'Request parsed', prepared: 'Compression view prepared', folded: 'Compressed view applied',
      'disabled-by-bili': 'Compression disabled', oversized: 'Oversized request passed through',
      bypassed: 'Processing failed, request passed through', 'maintenance-failed': 'Version operation failed',
      'update-component': 'Engine updated', 'rollback-component': 'Version restore requested', 'remove-component': 'Local version removed',
      'export-local-state': 'Migration snapshot prepared', 'import-local-state': 'Development data imported',
    },
    title: 'Bili Engine',
    check: 'Check for updates',
    checkingBtn: 'Checking…',
    bundled: 'Bundled',
    local: 'Local',
    localVersions: 'Local versions',
    rollback: 'Restore',
    active: 'Active',
    protected: 'Protected',
    retained: 'Restorable',
    cached: 'Cached',
    damaged: 'Damaged component',
    remove: 'Delete',
    confirmDelete: 'Confirm delete',
    confirmRemove: (version, restorable) => restorable
      ? 'Deleting ' + version + ' removes it as a restore option.'
      : 'Delete local component ' + version + '?',
    cancel: 'Cancel',
    removed: 'Deleted the selected local component.',
    loading: 'Reading component version…',
    unavailable: 'Version unavailable',
    checking: 'Checking upstream stable releases…',
    current: version => 'Up to date with the latest stable release (' + version + ').',
    enableBundled: version => 'Enable bundled component ' + version,
    bundledAvailable: version => 'Bundled Bili ' + version + ' is available to enable. You can restore your previous version under Local versions.',
    migrationTitle: 'Development data migration',
    migration: {
      export: 'Prepare a snapshot of your current Bili version, sessions, and usage for the marketplace copy under this Cindy account.',
      exported: 'Snapshot ready. Open Versions in the marketplace copy under this account to import it.',
      'import-waiting': 'If you used the local development copy, prepare a snapshot from its Versions tab.',
      'import-ready': 'A snapshot prepared under this account is ready. Import it to keep your original Bili version and state.',
      imported: 'Imported the Bili version, sessions, and usage from the development copy.',
      'in-use': 'This marketplace copy already has local data and will continue to use it.',
    },
    migrationExport: 'Prepare snapshot',
    migrationImport: 'Import development data',
    migrationFailed: 'The migration did not complete. Please try again.',
    newer: version => 'The latest stable release, ' + version + ', is ready to install. You can restore the previous version under Local versions.',
    awaitingBundle: version => 'Upstream ' + version + ' is available. Update the Cindy plugin package to switch to this engine version.',
    updated: version => 'Bili Engine v' + version + ' is now active.',
    ahead: latest => 'Current version is newer than the latest stable release (' + latest + ').',
    checkFailed: 'Could not check for updates. Please try again.',
    failed: 'Operation did not complete. Please try again.',
    reverted: 'Restored the selected local version.',
    automaticRollback: 'The newer component failed to start or run. A working version was restored.',
    phases: {
      opening: 'Reading component status…',
      exporting: 'Preparing the migration snapshot…',
      importing: 'Verifying and importing the snapshot…',
      validating: 'Checking component integrity…',
      probing: 'Verifying native folding…',
      'preparing-state': 'Saving rollback checkpoint…',
      activating: 'Enabling new version…',
      'rolling-back': 'Restoring selected version…',
    },
  },
};

const STATE_TONES = {
  folded: 'badge-success',
  'update-component': 'badge-success',
  'rollback-component': 'badge-success',
  'export-local-state': 'badge-success',
  'import-local-state': 'badge-success',
  prepared: 'badge-info',
  received: 'badge-info',
  oversized: 'badge-warning',
  'disabled-by-bili': 'badge-warning',
  bypassed: 'badge-danger',
  'maintenance-failed': 'badge-danger',
  'remove-component': 'badge-neutral',
};

const channel = new BroadcastChannel('billion-candy');
const pending = new Map();
let renderMaintenance = () => {};

channel.onmessage = ({ data }) => {
  if (data?.from !== 'brain') return;
  if (data.type === 'maintenance-state') renderMaintenance(data.maintenance);
  if (!data.maintenance?.active) pending.get(data.reqId)?.(data);
};

async function ask(type, timeoutMs = 15000, id, query) {
  const reqId = crypto.randomUUID();
  let timeout;
  let retry;
  try {
    await fetch('/wake');
    return await new Promise((resolve, reject) => {
      pending.set(reqId, resolve);
      const send = () => channel.postMessage({ from: 'settings', type, reqId, id, query });
      retry = setInterval(send, 1000);
      timeout = setTimeout(reject, timeoutMs);
      send();
    });
  } finally {
    clearTimeout(timeout);
    clearInterval(retry);
    pending.delete(reqId);
  }
}

async function init() {
  const app = await fetch('/app-context').then(response => response.json()).catch(() => null);
  const locale = String(app?.context?.uiLocale ?? app?.context?.locale ?? '');
  const isZh = locale.toLowerCase().startsWith('zh');
  document.documentElement.lang = isZh ? 'zh-CN' : 'en';
  const labels = isZh ? strings.zh : strings.en;

  for (const element of document.querySelectorAll('[data-label]')) {
    element.textContent = labels[element.dataset.label];
  }
  document.querySelector('[role="tablist"]').setAttribute('aria-label', labels.sections);

  const tabs = [...document.querySelectorAll('[role="tab"]')];
  const refresh = document.querySelector('#refresh');
  const dashboardError = document.querySelector('#dashboard-error');
  const sessionList = document.querySelector('#session-list');
  const eventList = document.querySelector('#event-list');
  const eventCard = document.querySelector('#event-card');
  const sessionSearch = document.querySelector('#session-search');
  const logSearch = document.querySelector('#log-search');
  const sessionEmpty = document.querySelector('#session-empty');
  const logEmpty = document.querySelector('#log-empty');
  const overviewVersion = document.querySelector('#overview-version');
  const number = new Intl.NumberFormat(document.documentElement.lang);
  const date = new Intl.DateTimeFormat(document.documentElement.lang, { dateStyle: 'short', timeStyle: 'medium' });
  const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
  const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 4 });
  const percent = new Intl.NumberFormat(document.documentElement.lang, { maximumFractionDigits: 1 });
  const globalMetrics = document.querySelector('#global-metrics');
  const globalError = document.querySelector('#global-error');
  const nativeList = document.querySelector('#native-session-list');
  const nativeInfo = document.querySelector('#native-sessions-info');
  const stateFilter = document.querySelector('#session-state');
  const pageNav = document.querySelector('#session-pages');
  const prev = document.querySelector('#session-prev');
  const next = document.querySelector('#session-next');
  const recentGroup = document.querySelector('#recent-sessions');
  let dashboardLoading = false;
  let globalLoading = false;
  let nativePage = 1;
  let nativeRevision = 0;
  let nativeAvailable = false;
  let nativeReading = false;
  let queuedSearch;
  let needsStatisticsUpgrade = false;
  let searchTimer;

  function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  function time(at, className) {
    const node = element('time', date.format(at), className);
    node.dateTime = new Date(at).toISOString();
    return node;
  }

  function duration(ms) {
    return ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(2)} s`;
  }

  function meterBar(pct, tone = '') {
    const track = element('div', undefined, 'meter-track');
    const fill = element('span', undefined, 'meter-fill');
    fill.style.width = `${Math.max(0, Math.min(100, pct))}%`;
    if (tone) fill.dataset.tone = tone;
    track.append(fill);
    return track;
  }

  function metric(label, value, note, className) {
    const entry = element('div', undefined, className);
    entry.append(element('dt', label), element('dd', value));
    if (note) entry.append(element('dd', note, 'metric-note'));
    return entry;
  }

  function globalTile(label, value, { notes = [], span = '', hero = '', meterPct = null, meterTone = '' } = {}) {
    const cls = ['gm-tile', span, hero].filter(Boolean).join(' ');
    const entry = element('div', undefined, cls);
    entry.append(element('dt', label), element('dd', value));
    if (Number.isFinite(meterPct)) {
      entry.append(meterBar(meterPct, meterTone));
    }
    const cleanNotes = notes.filter(Boolean);
    if (cleanNotes.length === 1) {
      entry.append(element('dd', cleanNotes[0], 'metric-note'));
    } else if (cleanNotes.length > 1) {
      const box = element('dd', undefined, 'metric-note gm-note-list');
      for (const line of cleanNotes) {
        box.append(element('span', line, 'gm-note-line'));
      }
      entry.append(box);
    }
    return entry;
  }

  function savingsPill(original, summary) {
    if (!Number.isFinite(original) || original <= 0 || !Number.isFinite(summary) || summary >= original) return null;
    const pct = Math.round((1 - summary / original) * 100);
    return pct > 0 ? element('span', `−${pct}%`, 'save-pill') : null;
  }

  function renderGlobal(o) {
    const g = labels.global;
    const amount = value => Number.isFinite(value) ? compact.format(value) : '—';
    const usd = value => Number.isFinite(value) ? '≈ ' + dollars.format(value) : '';
    const live = o?.live;
    const total = o?.sessions;
    const payback = o?.paybackUsdTotal;
    const balance = payback ? payback.saved - payback.spent : null;
    const cost = o?.costUsdSplitTotal;
    const missUsd = o?.missSplitUsdTotal;
    const miss = value => `${amount(value)} (−${percent.format(100 * value / o.missInputTotal)}%)`;
    const missNote = o?.missInputTotal > 0
      ? g.misses(miss(o.missNewTotal), miss(o.missCompTotal), miss(o.missTtlTotal)) : '';
    const missMoney = missUsd ? g.missMoney(usd(missUsd.n), usd(missUsd.c), usd(missUsd.x)) : '';
    const grossNote = o?.hasFoldData ? g.grossNote : '';
    const legacyNote = o?.savedEstimated > 0 ? g.legacy(amount(o.savedEstimated)) : '';
    const hitKnown = Number.isFinite(o?.hitPct);
    const hitTone = hitKnown ? (o.hitPct >= 70 ? 'success' : o.hitPct >= 30 ? '' : 'warning') : '';
    const paybackHero = payback ? (balance >= 0 ? 'is-hero-success' : 'is-hero-warning') : 'is-hero-accent';

    globalMetrics.replaceChildren(
      globalTile(g.payback, usd(balance) || '—', {
        span: 'is-half',
        hero: paybackHero,
        notes: [payback ? g.paybackNote(usd(payback.saved), usd(payback.spent), balance >= 0) : ''],
      }),
      globalTile(g.net, amount(o?.hasFoldData ? o.netSavedTotal : null), {
        span: 'is-half',
        hero: o?.hasFoldData ? 'is-hero-accent' : '',
        notes: o?.hasFoldData ? [g.netNote(amount(o.repayTotal), amount(o.summaryCostTotal)), payback ? usd(o.savedUsdTotal) : ''] : [],
      }),
      globalTile(g.hit, hitKnown ? percent.format(o.hitPct) + '%' : '—', {
        span: 'is-full',
        hero: hitKnown && o.hitPct >= 70 ? 'is-hero-success' : 'is-hero-accent',
        meterPct: hitKnown ? o.hitPct : null,
        meterTone: hitTone,
        notes: [missNote, missMoney],
      }),
      globalTile(g.gross, amount(o?.hasFoldData || o?.savedEstimated > 0 ? o.grossSavedTotal : null), {
        span: 'is-half',
        notes: [grossNote, legacyNote, payback ? usd(o.savedUsdGrossTotal) : ''],
      }),
      globalTile(g.cost, cost ? usd(o.costUsdTotal) : '—', {
        span: 'is-half',
        notes: [payback && g.savedMoney(usd(o.savedUsdTotal))],
      }),
      globalTile(g.input, amount(o?.inputTokens || null), { notes: [cost && g.freshCost(usd(cost.i))] }),
      globalTile(g.cached, amount(o?.inputTokens > 0 && o.hitPct != null ? o.cachedTokens : null), { notes: [cost && usd(cost.r)] }),
      globalTile(g.output, amount(o?.outputTokens || null), { notes: [cost && usd(cost.o)] }),
      globalTile(g.sessions, amount(total), {
        span: 'is-half',
        notes: [Number.isFinite(live) && Number.isFinite(total) ? g.lifetime(amount(live), amount(total - live)) : ''],
      }),
      globalTile(g.requests, amount(o?.requests), { span: 'is-half',
        notes: Number.isFinite(o?.foldsTotal) ? [labels.folds(amount(o.foldsTotal))] : [] }),
    );
  }

  async function refreshGlobal() {
    if (globalLoading) return;
    globalLoading = true;
    globalError.hidden = true;
    try {
      const result = await ask('native-overview');
      if (!result.ok || !result.overview) throw Error('Global statistics unavailable');
      renderGlobal(result.overview);
    } catch {
      globalError.hidden = false;
    } finally {
      globalLoading = false;
    }
  }
  renderGlobal(null);

  function filterRows(input, list, empty, placeholder) {
    const value = input.value.trim().toLowerCase();
    let matches = 0;
    let available = 0;
    for (const row of list.children) {
      const recent = list === sessionList;
      const show = !recent || (stateFilter.value !== 'history' && !(nativeAvailable && row.dataset.nativeSession));
      row.hidden = !show || !row.dataset.search.includes(value);
      if (show) available++;
      if (!row.hidden) matches++;
    }
    if (list === sessionList) recentGroup.hidden = available === 0;
    if (list === eventList) eventCard.hidden = matches === 0;
    empty.hidden = matches > 0;
    empty.textContent = available ? labels.noMatches : placeholder;
  }

  for (const [input, list, empty, placeholder, label] of [
    [sessionSearch, sessionList, sessionEmpty, labels.sessionEmpty, labels.sessionSearch],
    [logSearch, eventList, logEmpty, labels.logEmpty, labels.logSearch],
  ]) {
    input.placeholder = label;
    input.setAttribute('aria-label', label);
    input.addEventListener('input', () => filterRows(input, list, empty, placeholder));
  }
  stateFilter.setAttribute('aria-label', labels.sessionState);

  function renderSessionDetail(panel, session) {
    const metrics = element('dl', undefined, 'metric-grid');
    const context = session.context;
    if (Number.isFinite(context?.tokens)) {
      const limit = session.contextWindow > 0
        ? ` / ${compact.format(session.contextWindow)} (${Math.round(context.tokens / session.contextWindow * 100)}%)` : '';
      const prefix = context.kind === 'usage' ? '' : '≈';
      const contextLabel = context.kind === 'upper' ? labels.contextUpper : labels.windowUse;
      metrics.append(metric(contextLabel, prefix + compact.format(context.tokens) + limit, undefined, session.contextWindow > 0 ? 'is-span-2' : undefined));
    }
    for (const [label, value] of [
      [labels.requests, session.requests], [labels.blocks, session.blocks],
      [labels.sessionTokensSaved, session.tokensSaved], [labels.inputTokens, session.inputTokens || null],
      [labels.cacheReadTokens, session.cacheHitPct != null ? session.cachedTokens : null],
      [labels.outputTokens, session.outputTokens || null], [labels.global.gross, session.grossSaved],
      [labels.global.net, session.netSaved],
    ]) {
      if (Number.isFinite(value)) metrics.append(metric(label, number.format(value)));
    }
    if (Number.isFinite(session.cacheHitPct)) metrics.append(metric(labels.global.hit, percent.format(session.cacheHitPct) + '%'));
    if (Number.isFinite(session.costUsd)) metrics.append(metric(labels.global.cost, '≈ ' + dollars.format(session.costUsd)));
    panel.replaceChildren(metrics);

    if (session.compressionBlocks?.length) {
      const list = element('ul', undefined, 'fold-list');
      for (const b of session.compressionBlocks) {
        const row = element('li');
        const left = element('span', undefined, 'fold-left');
        if (Number.isFinite(b.createdAt) && b.createdAt > 0) left.append(time(b.createdAt, 'fold-time'));
        left.append(
          element('span', `T${b.tier}`, 'mini-chip'),
          element('span', b.active ? labels.activeBlock : labels.inactiveBlock,
            b.active ? 'badge badge-success' : 'badge badge-neutral'),
          element('span', `${labels.messages} ${number.format(b.effectiveMessageCount)}`, 'session-meta'),
        );
        const right = element('span', undefined, 'fold-right');
        right.append(`${compact.format(b.compressedTokens)} → ${compact.format(b.summaryTokens)}`);
        const pill = savingsPill(b.compressedTokens, b.summaryTokens);
        if (pill) right.append(pill);
        row.append(left, right);
        list.append(row);
      }
      panel.append(element('h3', labels.blocks, 'card-title fold-title'), list);
    }

    if (session.folds?.length) {
      const list = element('ul', undefined, 'fold-list');
      for (const f of session.folds) {
        const row = element('li');
        const left = element('span', undefined, 'fold-left');
        if (Number.isFinite(f.at) && f.at > 0) left.append(time(f.at, 'fold-time'));
        left.append(
          element('span', `#${f.seq}`, 'mini-chip'),
          element('span', `${labels.savedSoFar} ${compact.format(f.savedSoFar)}`, 'session-meta'),
        );
        const right = element('span', undefined, 'fold-right');
        right.append(`${compact.format(f.originalTokens)} → ${compact.format(f.summaryTokens)}`);
        const pill = savingsPill(f.originalTokens, f.summaryTokens);
        if (pill) right.append(pill);
        row.append(left, right);
        list.append(row);
      }
      panel.append(element('h3', labels.folds + ' · ' + labels.foldCounts, 'card-title fold-title'), list);
    }

    if (session.usageSamples?.length) {
      const list = element('ul', undefined, 'fold-list');
      for (const s of session.usageSamples) {
        const row = element('li');
        const left = element('span', undefined, 'fold-left');
        if (Number.isFinite(s.at) && s.at > 0) left.append(time(s.at, 'fold-time'));
        left.append(element('span', `#${s.seq}`, 'mini-chip'));
        const right = element('span',
          `${compact.format(s.input)} in · ${compact.format(s.cached)} cache · ${compact.format(s.output)} out`,
          'fold-right session-meta');
        row.append(left, right);
        list.append(row);
      }
      panel.append(element('h3', labels.usageSamples, 'card-title fold-title'), list);
    }
  }

  function contextBarNode(tokens, windowLimit, prefix = '≈') {
    if (!Number.isFinite(tokens)) return null;
    const bar = element('div', undefined, 'session-context-bar');
    const hasLimit = windowLimit > 0;
    const pct = hasLimit ? Math.min(100, Math.round(tokens / windowLimit * 100)) : null;
    if (pct !== null) {
      const tone = pct > 90 ? 'danger' : pct > 70 ? 'warning' : '';
      bar.append(meterBar(pct, tone));
    }
    const text = hasLimit
      ? `${prefix}${compact.format(tokens)} / ${compact.format(windowLimit)} (${pct}%)`
      : `${prefix}${compact.format(tokens)} tok`;
    bar.append(element('span', text, 'session-context-text'));
    return bar;
  }

  function nativeSessionRow(session) {
    const row = element('details', undefined, 'card session-card');
    const summary = element('summary');
    const tail = session.id.slice(-10);
    const label = session.label === 'Cindy authorized companion' ? '' : session.label;

    const head = element('div', undefined, 'session-head');
    const titleGroup = element('div', undefined, 'session-title-group');
    titleGroup.append(
      element('span', label || tail, 'session-name'),
      element('span', session.live ? labels.liveSession : labels.historySession,
        session.live ? 'badge badge-success badge-live' : 'badge badge-neutral'),
    );
    const chevron = element('span', undefined, 'chevron');
    chevron.setAttribute('aria-hidden', 'true');
    head.append(titleGroup, chevron);
    summary.append(head);

    const sub = element('div', undefined, 'session-sub');
    if (session.model) sub.append(element('span', session.model, 'mini-chip'));
    if (session.protocol) sub.append(element('span', session.protocol, 'mini-chip'));
    const at = Date.parse(session.lastSeen);
    if (Number.isFinite(at)) sub.append(time(at));
    if (sub.childNodes.length) summary.append(sub);

    const ctxBar = contextBarNode(session.context?.tokens, session.contextWindow, session.context?.kind === 'usage' ? '' : '≈');
    if (ctxBar) summary.append(ctxBar);

    const body = element('div', undefined, 'session-body');
    const idBar = element('p', undefined, 'session-id-bar');
    idBar.append(element('span', 'ID', 'session-id-tag'), session.id);
    const content = element('div');
    body.append(idBar, content);
    row.append(summary, body);

    let loading = false;
    let ready = false;
    row.addEventListener('toggle', async () => {
      if (!row.open || loading || ready) return;
      loading = true;
      content.replaceChildren(element('p', labels.detailLoading, 'info-hint'));
      try {
        const reply = await ask('native-session-detail', 15000, session.id);
        if (!reply.ok || !reply.result) throw Error('Session detail unavailable');
        renderSessionDetail(content, reply.result);
        ready = true;
      } catch {
        content.replaceChildren(element('p', labels.detailFailed, 'info-hint'));
      } finally {
        loading = false;
      }
    });
    return row;
  }

  async function refreshNativeSessions() {
    const revision = ++nativeRevision;
    prev.disabled = next.disabled = true;
    nativeInfo.textContent = labels.nativeSessionsLoading;
    queuedSearch = { revision, query: { q: sessionSearch.value, state: stateFilter.value, page: nativePage } };
    if (nativeReading) return;
    nativeReading = true;
    while (queuedSearch) {
      const { revision, query } = queuedSearch;
      queuedSearch = undefined;
      if (revision === nativeRevision) await loadNativeSessions(revision, query);
    }
    nativeReading = false;
  }

  async function loadNativeSessions(revision, query) {
    try {
      const { ok, result } = await ask('native-sessions', 60000, undefined, query);
      if (revision !== nativeRevision) return;
      if (!ok || !result) throw Error('Session page unavailable');
      nativeAvailable = true;
      const pages = Math.max(1, Math.ceil(result.total / result.pageSize));
      if (nativePage > pages) {
        nativePage = pages;
        return refreshNativeSessions();
      }
      nativeList.replaceChildren(...result.sessions.map(nativeSessionRow));
      nativeInfo.textContent = result.total
        ? labels.nativeCount(number.format(result.total), number.format(result.unfilteredTotal)) : labels.nativeSessionsEmpty;
      pageNav.hidden = pages <= 1;
      document.querySelector('#session-page').textContent = `${number.format(nativePage)} / ${number.format(pages)}`;
      prev.disabled = nativePage <= 1;
      next.disabled = nativePage >= pages;
    } catch {
      if (revision !== nativeRevision) return;
      nativeAvailable = false;
      nativeList.replaceChildren();
      pageNav.hidden = true;
      nativeInfo.textContent = needsStatisticsUpgrade ? labels.statisticsUpgrade : labels.nativeSessionsFailed;
    }
    filterRows(sessionSearch, sessionList, sessionEmpty, labels.sessionEmpty);
  }

  sessionSearch.addEventListener('input', () => {
    nativePage = 1;
    nativeRevision++;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(refreshNativeSessions, 180);
  });
  stateFilter.addEventListener('change', () => {
    nativePage = 1;
    clearTimeout(searchTimer);
    filterRows(sessionSearch, sessionList, sessionEmpty, labels.sessionEmpty);
    void refreshNativeSessions();
  });
  prev.addEventListener('click', () => { nativePage--; void refreshNativeSessions(); });
  next.addEventListener('click', () => { nativePage++; void refreshNativeSessions(); });

  function renderRunComposition(stats) {
    const parts = [
      ['run-seg-cached', Number.isFinite(stats.cacheReadTokens) ? stats.cacheReadTokens : 0],
      ['run-seg-created', Number.isFinite(stats.cacheCreationTokens) ? stats.cacheCreationTokens : 0],
      ['run-seg-input', Number.isFinite(stats.inputTokens) ? stats.inputTokens : 0],
      ['run-seg-output', Number.isFinite(stats.outputTokens) ? stats.outputTokens : 0],
    ];
    const sum = parts.reduce((acc, [, v]) => acc + Math.max(0, v), 0);
    const bar = document.querySelector('#run-composition');
    bar.hidden = sum <= 0;
    if (sum > 0) {
      for (const [id, val] of parts) {
        const seg = document.getElementById(id);
        seg.hidden = val <= 0;
        seg.style.flexGrow = String(Math.max(0, val));
      }
    }
  }

  function renderDashboard(data) {
    for (const count of document.querySelectorAll('[data-count]')) {
      const value = data.stats[count.dataset.count];
      count.textContent = Number.isFinite(value) ? number.format(value) : '—';
    }
    const errCell = document.querySelector('[data-error-cell]');
    if (errCell) errCell.classList.toggle('is-danger', Number.isFinite(data.stats.errors) && data.stats.errors > 0);
    renderRunComposition(data.stats);
    const {stages, lastReason} = data.stats;
    document.querySelector('#compression-stages').textContent = stages ? labels.stages(
      number.format(stages.incremental), number.format(stages.rangesOffered),
      stages.unreported ? '—' : number.format(stages.nudges),
      number.format(stages.submitted), number.format(stages.applied)) : '';
    document.querySelector('#latest-reason').textContent = labels.reasons[lastReason]
      ? labels.last + ' · ' + labels.reasons[lastReason] : '';

    if (data.stats.engineVersion) {
      overviewVersion.textContent = 'Bili v' + data.stats.engineVersion;
      overviewVersion.hidden = false;
    }
    const protocols = data.protocols ?? [];
    document.querySelector('#protocol-list').replaceChildren(...protocols.map(protocol => {
      const row = element('li', undefined, 'protocol-row');
      const folds = Number.isFinite(protocol.folds) ? number.format(protocol.folds) : null;
      row.append(
        element('span', protocol.format || labels.protocolUnknown, 'proto-tag'),
        element('span', labels.protocolCounts(number.format(protocol.sessions), number.format(protocol.requests), folds), 'session-meta'),
      );
      return row;
    }));
    document.querySelector('#protocol-empty').hidden = protocols.length > 0;

    const open = new Set([...sessionList.querySelectorAll('details[open]')].map(node => node.dataset.session));
    sessionList.replaceChildren(...data.sessions.map(session => {
      const details = element('details', undefined, 'card session-card');
      details.dataset.session = session.id;
      if (session.nativeSessionId) details.dataset.nativeSession = session.nativeSessionId;
      details.open = open.has(session.id);

      const summary = element('summary');
      const kind = session.kind === 'bot' ? labels.mainChat : labels.task;
      const title = session.label || session.id.slice(0, 12);
      details.dataset.search = [title, session.id, session.model, session.format, kind].filter(Boolean).join(' ').toLowerCase();

      const head = element('div', undefined, 'session-head');
      const titleGroup = element('div', undefined, 'session-title-group');
      titleGroup.append(
        element('span', title, 'session-name'),
        element('span', kind, session.kind === 'bot' ? 'badge badge-info' : 'badge badge-neutral'),
      );
      if (session.state && labels.states[session.state]) {
        titleGroup.append(element('span', labels.states[session.state], 'badge ' + (STATE_TONES[session.state] ?? 'badge-neutral')));
      }
      const chevron = element('span', undefined, 'chevron');
      chevron.setAttribute('aria-hidden', 'true');
      head.append(titleGroup, chevron);
      summary.append(head);

      const sub = element('div', undefined, 'session-sub');
      if (session.model) sub.append(element('span', session.model, 'mini-chip'));
      if (session.format) sub.append(element('span', session.format, 'mini-chip'));
      sub.append(time(session.at));
      summary.append(sub);

      const view = session.context;
      if (view) {
        const bar = contextBarNode(view.windowTokens, view.windowLimit, '≈');
        if (bar) summary.append(bar);
      }

      const body = element('div', undefined, 'session-body');
      const metrics = element('dl', undefined, 'metric-grid');
      metrics.append(metric(labels.requests, number.format(session.requests)));
      if (Number.isFinite(session.processingMs)) metrics.append(metric(labels.time, duration(session.processingMs)));
      if (view) {
        const limit = view.windowLimit > 0
          ? ` / ${compact.format(view.windowLimit)} (${Math.round(view.windowTokens / view.windowLimit * 100)}%)`
          : '';
        metrics.append(metric(labels.windowUse, '≈' + compact.format(view.windowTokens) + limit));
        metrics.append(metric(labels.compressed, number.format(view.compressedTokens)));
        if (Number.isFinite(view.foldCount)) metrics.append(metric(labels.foldCount, number.format(view.foldCount)));
      } else if (Number.isFinite(session.inputTokens)) {
        metrics.append(metric(labels.requestInput, '≈' + number.format(session.inputTokens)));
      }
      for (const [field, value] of Object.entries(session.usage ?? {})) {
        metrics.append(metric(labels[field], number.format(value)));
      }
      body.append(metrics);
      if (view?.recentFolds?.length) {
        const heading = element('h3', labels.folds + ' · ' + labels.foldCounts, 'card-title fold-title');
        const folds = element('ul', undefined, 'fold-list');
        for (const fold of view.recentFolds) {
          const item = element('li');
          const left = element('span', undefined, 'fold-left');
          left.append(time(fold.at, 'fold-time'));
          const right = element('span', undefined, 'fold-right');
          right.append(`${compact.format(fold.originalTokens)} → ${compact.format(fold.summaryTokens)}`);
          const pill = savingsPill(fold.originalTokens, fold.summaryTokens);
          if (pill) right.append(pill);
          item.append(left, right);
          folds.append(item);
        }
        body.append(heading, folds);
      }
      details.append(summary, body);
      return details;
    }));
    filterRows(sessionSearch, sessionList, sessionEmpty, labels.sessionEmpty);

    const names = new Map(data.sessions.map(session => [session.id, session.label]));
    eventList.replaceChildren(...data.events.map(event => {
      const row = element('li', undefined, 'event-row');
      const stateLabel = labels.reasons[event.reason] ?? labels.states[event.state] ?? event.state;
      const sessionName = event.sessionId && (names.get(event.sessionId) || event.sessionId.slice(0, 12));
      const main = element('span', undefined, 'event-main');
      main.append(element('span', stateLabel, 'badge ' + (STATE_TONES[event.state] ?? 'badge-neutral')));
      if (sessionName) main.append(element('span', sessionName, 'event-session'));
      if (event.format) main.append(element('span', event.format, 'mini-chip'));
      if (Number.isFinite(event.processingMs)) main.append(element('span', duration(event.processingMs), 'mini-chip'));

      row.dataset.search = [stateLabel, sessionName, event.format, event.sessionId, event.state].filter(Boolean).join(' ').toLowerCase();
      row.append(main, time(event.at));
      return row;
    }));
    filterRows(logSearch, eventList, logEmpty, labels.logEmpty);
  }

  async function refreshDashboard() {
    if (tabs[0].getAttribute('aria-selected') === 'true') void refreshGlobal();
    if (tabs[1].getAttribute('aria-selected') === 'true') void refreshNativeSessions();
    if (dashboardLoading) return;
    dashboardLoading = true;
    refresh.disabled = true;
    refresh.classList.add('is-spinning');
    dashboardError.hidden = true;
    try {
      const result = await ask('dashboard');
      if (!result.ok) throw Error('Dashboard unavailable');
      renderDashboard(result);
    } catch {
      dashboardError.textContent = labels.dashboardError;
      dashboardError.hidden = refresh.hidden;
    } finally {
      dashboardLoading = false;
      refresh.disabled = false;
      refresh.classList.remove('is-spinning');
    }
  }

  function selectTab(tab, focus = false) {
    for (const item of tabs) {
      const selected = item === tab;
      item.setAttribute('aria-selected', String(selected));
      item.tabIndex = selected ? 0 : -1;
      document.getElementById(item.getAttribute('aria-controls')).hidden = !selected;
    }
    if (focus) tab.focus();
    refresh.hidden = tab.id === 'tab-releases';
    dashboardError.hidden = true;
    if (!refresh.hidden) void refreshDashboard();
    else void run(() => ask('maintenance-status', 65000));
  }

  for (const [index, tab] of tabs.entries()) {
    tab.addEventListener('click', () => selectTab(tab));
    tab.addEventListener('keydown', event => {
      const next = { ArrowLeft: (index + tabs.length - 1) % tabs.length, ArrowRight: (index + 1) % tabs.length,
        Home: 0, End: tabs.length - 1 }[event.key];
      if (next === undefined) return;
      event.preventDefault();
      selectTab(tabs[next], true);
    });
  }
  refresh.addEventListener('click', refreshDashboard);
  selectTab(tabs[0]);

  const statusDot = document.querySelector('#status-dot');
  const active = document.querySelector('#active-version');
  const sourceBadge = document.querySelector('#version-source');
  const notice = document.querySelector('#operation');
  const progress = document.querySelector('#progress');
  const check = document.querySelector('#check');
  const update = document.querySelector('#update');
  const updateDot = document.querySelector('#bundled-update-dot');
  const updateHint = document.querySelector('#bundled-update');
  const versionTab = document.querySelector('#tab-releases');
  const migration = document.querySelector('#migration');
  const migrationMessage = document.querySelector('#migration-message');
  const migrationAction = document.querySelector('#migration-action');
  const versions = document.querySelector('#versions');
  const versionCount = document.querySelector('#version-count');
  const versionList = document.querySelector('#version-list');
  const releaseDetails = document.querySelector('#release-details');
  const releaseHeading = document.querySelector('#release-heading');
  const releaseDate = document.querySelector('#release-date');
  const releaseNotes = document.querySelector('#release-notes');

  let component = null;
  let maintenanceActive = false;
  let migrationCommand;
  let busy = false;

  const setNotice = (text, tone = 'info') => {
    if (!text) {
      notice.hidden = true;
      notice.textContent = '';
      notice.removeAttribute('data-tone');
      return;
    }
    notice.hidden = false;
    notice.textContent = text;
    notice.dataset.tone = tone;
  };

  const setActiveDisplay = current => {
    if (current?.version) {
      overviewVersion.textContent = 'Bili v' + current.version;
      overviewVersion.hidden = false;
      statusDot.dataset.state = 'ready';
      active.textContent = 'v' + current.version;
      active.classList.remove('is-placeholder');
      sourceBadge.hidden = false;
      sourceBadge.textContent = current.bundled ? labels.bundled : labels.local;
    } else {
      statusDot.dataset.state = 'error';
      overviewVersion.hidden = true;
      active.textContent = labels.unavailable;
      active.classList.add('is-placeholder');
      sourceBadge.hidden = true;
    }
  };

  statusDot.dataset.state = 'loading';
  active.textContent = labels.loading;
  active.classList.add('is-placeholder');

  const setButtonsDisabled = disabled => {
    check.disabled = disabled;
    update.disabled = disabled || update.hidden;
    migrationAction.disabled = disabled || !migrationCommand;
    for (const button of versionList.querySelectorAll('button')) {
      button.disabled = disabled;
    }
  };

  renderMaintenance = state => {
    if (!state) return;
    component = state.component;
    maintenanceActive = state.active;
    progress.hidden = !state.active;
    update.hidden = !component?.bundledUpdate;
    updateDot.hidden = updateHint.hidden = update.hidden;
    if (!update.hidden) {
      const version = 'v' + component.bundledVersion;
      update.textContent = labels.enableBundled(version);
      updateHint.textContent = labels.bundledAvailable(version);
      versionTab.setAttribute('aria-label', labels.releases + ' · ' + updateHint.textContent);
    } else versionTab.removeAttribute('aria-label');
    const migrationState = state.migration;
    migration.hidden = !labels.migration[migrationState];
    migrationMessage.textContent = labels.migration[migrationState] ?? '';
    migrationCommand = migrationState === 'export' ? 'export-local-state' :
      migrationState === 'import-ready' ? 'import-local-state' : undefined;
    migrationAction.hidden = !migrationCommand;
    migrationAction.textContent = migrationState === 'export' ? labels.migrationExport : labels.migrationImport;
    needsStatisticsUpgrade = Boolean(component?.bundledUpdate && !component.diagnostics);
    globalError.textContent = needsStatisticsUpgrade ? labels.statisticsUpgrade : labels.globalUnavailable;
    if (needsStatisticsUpgrade && !nativeAvailable && nativeInfo.textContent === labels.nativeSessionsFailed)
      nativeInfo.textContent = labels.statisticsUpgrade;
    setButtonsDisabled(busy || state.active);

    if (state.active) {
      statusDot.dataset.state = 'loading';
      setNotice(labels.phases[state.phase] ?? labels.loading, 'info');
      return;
    }

    setActiveDisplay(component);
    renderVersions(state.versions ?? []);

    if (state.error) {
      setNotice(state.error === 'MIGRATION_OPERATION_FAILED' ? labels.migrationFailed : labels.failed, 'error');
    } else if (state.phase === 'updated') {
      setNotice(labels.updated(component.version), 'success');
    } else if (state.phase === 'removed') {
      setNotice(labels.removed, 'success');
    } else if (component?.lastRollback === 'MANUAL_ROLLBACK') {
      setNotice(labels.reverted, 'success');
    } else if (component?.lastRollback) {
      setNotice(labels.automaticRollback, 'warning');
    } else {
      setNotice('');
    }
  };

  function makeButton(label, className, onClick) {
    const element = document.createElement('button');
    element.type = 'button';
    element.className = className;
    element.textContent = label;
    element.disabled = busy;
    element.addEventListener('click', onClick);
    return element;
  }

  function renderVersions(items) {
    versions.hidden = items.length === 0;
    versionCount.textContent = String(items.length);

    const duplicateVersions = new Set(
      items
        .filter((item, index) => item.version && items.findIndex(other => other.version === item.version) !== index)
        .map(item => item.version)
    );

    versionList.replaceChildren(...items.map(item => {
      const li = document.createElement('li');
      li.className = item.active ? 'version-item is-active' : 'version-item';

      const row = document.createElement('div');
      row.className = 'version-row';

      const info = document.createElement('div');
      info.className = 'version-info';

      const name = item.version ? 'v' + item.version : item.id.slice(0, 8);
      const display = item.version && duplicateVersions.has(item.version) ? name + ' · ' + item.id.slice(0, 8) : name;

      const labelEl = document.createElement('span');
      labelEl.className = item.version ? 'version-label' : 'version-label is-damaged';
      labelEl.textContent = display;

      const badge = document.createElement('span');
      if (item.active) {
        badge.className = 'badge badge-success badge-live';
        badge.textContent = labels.active;
      } else if (!item.version) {
        badge.className = 'badge badge-danger';
        badge.textContent = labels.damaged;
      } else if (item.restorable) {
        badge.className = 'badge badge-info';
        badge.textContent = labels.retained;
      } else {
        badge.className = 'badge badge-neutral';
        badge.textContent = labels.cached;
      }

      info.append(labelEl, badge);

      const actions = document.createElement('div');
      actions.className = 'version-actions';

      row.append(info, actions);
      li.append(row);

      let confirmBar = null;
      const closeConfirm = () => {
        confirmBar?.remove();
        confirmBar = null;
      };

      const renderActions = () => {
        closeConfirm();
        actions.replaceChildren();
        if (item.active) {
          const hint = document.createElement('span');
          hint.className = 'protected-hint';
          hint.textContent = labels.protected;
          actions.append(hint);
          return;
        }
        if (item.restorable) {
          actions.append(makeButton(labels.rollback, 'btn btn-sm btn-secondary', () =>
            run(() => ask('rollback-component', 65000, item.id))
          ));
        }
        const deleteBtn = makeButton(labels.remove, 'btn btn-sm btn-ghost-danger', () => {
          if (confirmBar) return;
          confirmBar = document.createElement('div');
          confirmBar.className = 'confirm-bar';

          const message = document.createElement('span');
          message.className = 'confirm-text';
          message.textContent = labels.confirmRemove(display, item.restorable);

          const confirmActions = document.createElement('div');
          confirmActions.className = 'confirm-actions';

          const cancelBtn = makeButton(labels.cancel, 'btn btn-sm btn-secondary', () => {
            closeConfirm();
            deleteBtn.focus();
          });
          const confirmBtn = makeButton(labels.confirmDelete, 'btn btn-sm btn-danger', () =>
            run(() => ask('remove-component', 65000, item.id))
          );

          confirmActions.append(cancelBtn, confirmBtn);
          confirmBar.append(message, confirmActions);
          li.append(confirmBar);
          cancelBtn.focus();
        });
        actions.append(deleteBtn);
      };

      renderActions();
      return li;
    }));
  }

  async function run(action, { checking = false } = {}) {
    if (busy || maintenanceActive) return;
    busy = true;
    setButtonsDisabled(true);
    if (checking) check.textContent = labels.checkingBtn;
    try {
      await action();
    } catch {
      progress.hidden = true;
      setActiveDisplay(component);
      setNotice(labels.failed, 'error');
    } finally {
      busy = false;
      check.textContent = labels.check;
      setButtonsDisabled(maintenanceActive);
    }
  }

  check.addEventListener('click', () => run(async () => {
    releaseDetails.hidden = true;
    const state = await ask('maintenance-status', 65000);
    if (!state.ok) return;
    progress.hidden = false;
    setNotice(labels.checking, 'info');
    try {
      const result = await ask('check-upstream');
      if (result.ok && result.notes) {
        releaseHeading.textContent = labels.latestNotes(result.tag);
        releaseNotes.textContent = result.notes;
        const published = Date.parse(result.publishedAt);
        releaseDate.hidden = !Number.isFinite(published);
        if (!releaseDate.hidden) releaseDate.textContent = date.format(published);
        releaseDetails.hidden = false;
      }
      if (!result.ok) {
        setNotice(labels.checkFailed, 'error');
      } else if (result.installable) {
        setNotice(labels.newer(result.tag), 'info');
      } else if (result.tag === 'v' + component?.version) {
        setNotice(labels.current(result.tag), 'success');
      } else if (result.updateAvailable) {
        setNotice(labels.awaitingBundle(result.tag), 'info');
      } else {
        setNotice(labels.ahead(result.tag), 'info');
      }
    } catch {
      setNotice(labels.checkFailed, 'error');
    } finally {
      progress.hidden = true;
    }
  }, { checking: true }));

  update.addEventListener('click', () => {
    if (component?.bundledUpdate) void run(() => ask('update-component', 65000, 'v' + component.bundledVersion));
  });
  migrationAction.addEventListener('click', () => {
    if (migrationCommand) void run(() => ask(migrationCommand, 65000));
  });

  void run(() => ask('maintenance-status', 65000));
}

void init();
